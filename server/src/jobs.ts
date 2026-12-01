import PgBoss from "pg-boss";

import type { TelegramUpdate } from "../../supabase/functions/telegram-webhook/handler.ts";
import type { CleanupResult } from "./cleanup.ts";

export const TELEGRAM_PROCESS_QUEUE = "telegram.process-update";
export const CLEANUP_ORPHANS_QUEUE = "cleanup.orphans";
export const CLEANUP_CRON_EXPRESSION = "0 2 * * *";

export type BossJob<T> = {
  data: T;
  id: string;
};

export type QueueBoss = {
  createQueue: (name: string) => Promise<void>;
  on: (event: "error", listener: (error: Error) => void) => unknown;
  schedule: (
    name: string,
    cron: string,
    data?: Record<string, unknown>,
    options?: { tz?: string },
  ) => Promise<void>;
  send: (
    name: string,
    data: Record<string, unknown>,
    options?: {
      retryBackoff?: boolean;
      retryLimit?: number;
      singletonKey?: string;
    },
  ) => Promise<string | null>;
  start: () => Promise<unknown>;
  stop: (options?: { graceful?: boolean; timeout?: number }) => Promise<void>;
  work: <T>(
    name: string,
    handler: (jobs: BossJob<T>[]) => Promise<void>,
  ) => Promise<string>;
};

export type JobSystemConfig = {
  boss?: QueueBoss;
  createBoss?: (databaseUrl: string) => QueueBoss;
  databaseUrl?: string;
  disableInternalCron?: boolean;
  onError?: (error: Error) => void;
  processTelegramUpdate: (update: TelegramUpdate) => Promise<unknown>;
  runCleanup: (options: { dryRun: boolean }) => Promise<CleanupResult>;
};

export type JobSystemHandle = {
  enabled: boolean;
  enqueueTelegramUpdate?: (update: TelegramUpdate) => Promise<void>;
  stop: () => Promise<void>;
};

function defaultCreateBoss(databaseUrl: string): QueueBoss {
  return new PgBoss({ connectionString: databaseUrl }) as unknown as QueueBoss;
}

/**
 * Starts the Postgres-backed pg-boss worker pool and optional daily cleanup
 * schedule when `DATABASE_URL` (or an injected `boss`) is configured.
 *
 * When `DATABASE_URL` is unset, falls back cleanly so `/webhooks/telegram` runs
 * inline and external cron services (such as PXXL Cron) can invoke `POST /jobs/cleanup`.
 */
export async function startJobSystem(
  config: JobSystemConfig,
): Promise<JobSystemHandle> {
  if (!config.boss && !config.databaseUrl) {
    return {
      enabled: false,
      enqueueTelegramUpdate: undefined,
      stop: async () => {},
    };
  }

  const boss =
    config.boss ??
    (config.createBoss ?? defaultCreateBoss)(config.databaseUrl as string);

  boss.on("error", (error) => {
    if (config.onError) {
      config.onError(error);
      return;
    }
    console.error("pg-boss error", error);
  });

  await boss.start();

  await boss.createQueue(TELEGRAM_PROCESS_QUEUE);
  await boss.work<TelegramUpdate>(TELEGRAM_PROCESS_QUEUE, async (jobs) => {
    for (const job of jobs) {
      await config.processTelegramUpdate(job.data);
    }
  });

  if (!config.disableInternalCron) {
    await boss.createQueue(CLEANUP_ORPHANS_QUEUE);
    await boss.work<Record<string, never>>(CLEANUP_ORPHANS_QUEUE, async () => {
      await config.runCleanup({ dryRun: false });
    });
    await boss.schedule(
      CLEANUP_ORPHANS_QUEUE,
      CLEANUP_CRON_EXPRESSION,
      {},
      { tz: "UTC" },
    );
  }

  return {
    enabled: true,
    enqueueTelegramUpdate: async (update) => {
      await boss.send(
        TELEGRAM_PROCESS_QUEUE,
        update as unknown as Record<string, unknown>,
        {
          retryBackoff: true,
          retryLimit: 3,
          singletonKey: `telegram-update-${update.update_id}`,
        },
      );
    },
    stop: async () => {
      await boss.stop({ graceful: true, timeout: 10_000 });
    },
  };
}
