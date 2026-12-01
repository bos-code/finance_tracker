import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { createServerApp } from "./app.ts";
import { runFullOrphanCleanup, type CleanupAdminClient } from "./cleanup.ts";
import { createDeleteAccountRunner } from "./delete-account-adapter.ts";
import { readServerEnv, type ServerEnv } from "./env.ts";
import { startJobSystem, type QueueBoss } from "./jobs.ts";
import { createTelegramUpdateProcessor } from "./telegram-adapter.ts";

export type ServerRuntimeDeps = {
  boss?: QueueBoss;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
};

export type ServerRuntime = {
  app: ReturnType<typeof createServerApp>;
  env: ServerEnv;
  jobsEnabled: boolean;
  stop: () => Promise<void>;
};

function defaultCreateAdminClient(
  url: string,
  serviceRoleKey: string,
): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function assertRequiredServerEnv(env: ServerEnv): void {
  const missing: string[] = [];
  if (!env.supabaseUrl) missing.push("SUPABASE_URL");
  if (!env.supabaseServiceRoleKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (!env.supabaseAnonKey) missing.push("SUPABASE_ANON_KEY");
  if (missing.length > 0) {
    throw new Error(
      `Missing required backend environment variables: ${missing.join(", ")}`,
    );
  }
}

/**
 * Constructs the Hono HTTP app and optional pg-boss worker runtime without
 * binding a listening TCP socket (safe for tests and programmatic mounting).
 */
export async function createServerRuntime(
  env: ServerEnv = readServerEnv(),
  deps: ServerRuntimeDeps = {},
): Promise<ServerRuntime> {
  assertRequiredServerEnv(env);

  const createAdmin = deps.createAdminClient ?? defaultCreateAdminClient;
  const admin = createAdmin(env.supabaseUrl, env.supabaseServiceRoleKey);

  const deleteAccount = createDeleteAccountRunner({
    supabaseAnonKey: env.supabaseAnonKey,
    supabaseServiceRoleKey: env.supabaseServiceRoleKey,
    supabaseUrl: env.supabaseUrl,
  });

  const processTelegramUpdate = createTelegramUpdateProcessor({
    admin,
    botToken: env.telegramBotToken,
    geminiApiKey: env.geminiApiKey,
    geminiDailyGlobalLimit: env.geminiDailyGlobalLimit,
    geminiDailyUserLimit: env.geminiDailyUserLimit,
    geminiModel: env.geminiModel,
    webhookSecret: env.telegramWebhookSecret,
  });

  const runCleanup = ({ dryRun }: { dryRun: boolean }) =>
    runFullOrphanCleanup(admin as unknown as CleanupAdminClient, { dryRun });

  const jobs = await startJobSystem({
    boss: deps.boss,
    databaseUrl: env.databaseUrl,
    disableInternalCron: env.disableInternalCron,
    processTelegramUpdate,
    runCleanup,
  });

  const app = createServerApp({
    cronSecretToken: env.cronSecretToken,
    deleteAccount,
    enqueueTelegramUpdate: jobs.enqueueTelegramUpdate,
    processTelegramUpdate,
    runCleanup,
    telegramWebhookSecret: env.telegramWebhookSecret,
  });

  return {
    app,
    env,
    jobsEnabled: jobs.enabled,
    stop: jobs.stop,
  };
}

/**
 * Starts the HTTP listener bound to `0.0.0.0:$PORT` for PXXL and installs
 * graceful shutdown handlers on `SIGINT` and `SIGTERM`.
 */
export async function startServer(
  env: ServerEnv = readServerEnv(),
  deps: ServerRuntimeDeps = {},
): Promise<void> {
  const runtime = await createServerRuntime(env, deps);

  const server = serve(
    {
      fetch: runtime.app.fetch,
      hostname: runtime.env.host,
      port: runtime.env.port,
    },
    (info) => {
      console.log(
        `finance-tracker backend listening on http://${runtime.env.host}:${info.port} (pg-boss: ${runtime.jobsEnabled ? "enabled" : "inline"}, internal-cron: ${runtime.jobsEnabled && !runtime.env.disableInternalCron ? "enabled" : "disabled"})`,
      );
    },
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`received ${signal}, shutting down`);

    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
    await runtime.stop();
    process.exit(0);
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectExecution) {
  startServer().catch((error) => {
    console.error("fatal backend startup error", error);
    process.exit(1);
  });
}
