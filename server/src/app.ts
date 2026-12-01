import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";

import { apiFailure } from "../../src/contracts/backend.ts";
import type {
  DeleteAccountRequest,
  DeleteAccountResult,
} from "../../supabase/functions/delete-account/handler.ts";
import type {
  HandlerResult,
  TelegramUpdate,
} from "../../supabase/functions/telegram-webhook/handler.ts";
import type { CleanupResult } from "./cleanup.ts";

export type ServerAppDeps = {
  cronSecretToken: string;
  deleteAccount: (request: DeleteAccountRequest) => Promise<DeleteAccountResult>;
  enqueueTelegramUpdate?: (update: TelegramUpdate) => Promise<void>;
  processTelegramUpdate: (update: TelegramUpdate) => Promise<HandlerResult>;
  runCleanup: (options: { dryRun: boolean }) => Promise<CleanupResult>;
  telegramWebhookSecret: string;
};

function secretsMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

function extractBearerToken(authorization: string | undefined): string {
  if (!authorization) return "";
  const match = authorization.trim().match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

/**
 * Builds the standalone Hono HTTP app for PXXL deployment and unit tests.
 */
export function createServerApp(deps: ServerAppDeps): Hono {
  const app = new Hono();

  app.get("/health", (c) => {
    return c.json({ ok: true, service: "finance-tracker-backend" }, 200);
  });

  app.post("/account/delete", async (c) => {
    const requestId = randomUUID();
    let body: unknown = {};
    try {
      const raw = await c.req.text();
      body = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return c.json(
        apiFailure(
          {
            code: "VALIDATION_FAILED",
            message: "Invalid JSON request body.",
            retryable: false,
          },
          requestId,
        ),
        400,
      );
    }

    const result = await deps.deleteAccount({
      authorization: c.req.header("authorization") ?? null,
      body,
      method: c.req.method,
      requestId,
    });

    return c.json(result.body, result.status as 200);
  });

  app.post("/webhooks/telegram", async (c) => {
    const providedSecret =
      c.req.header("x-telegram-bot-api-secret-token") ?? "";
    if (!secretsMatch(providedSecret, deps.telegramWebhookSecret)) {
      return c.json({ error: "UNAUTHORIZED", ok: false }, 401);
    }

    let update: TelegramUpdate;
    try {
      update = await c.req.json<TelegramUpdate>();
    } catch {
      return c.json({ error: "INVALID_JSON", ok: false }, 400);
    }

    if (!update || typeof update.update_id !== "number") {
      return c.json({ error: "INVALID_UPDATE", ok: false }, 400);
    }

    if (deps.enqueueTelegramUpdate) {
      await deps.enqueueTelegramUpdate(update);
      return c.json({ ok: true, queued: true }, 200);
    }

    const result = await deps.processTelegramUpdate(update);
    return c.json({ ok: true, status: result.status }, 200);
  });

  app.post("/jobs/cleanup", async (c) => {
    const requestId = randomUUID();
    const bearer = extractBearerToken(c.req.header("authorization"));
    const headerSecret = c.req.header("x-cleanup-secret")?.trim() ?? "";
    const providedSecret = bearer || headerSecret;

    if (!secretsMatch(providedSecret, deps.cronSecretToken)) {
      return c.json(
        { error: "UNAUTHORIZED", ok: false, request_id: requestId },
        401,
      );
    }

    const dryRun = c.req.query("dry_run") === "true";
    const summary = await deps.runCleanup({ dryRun });
    return c.json({ ok: true, request_id: requestId, ...summary }, 200);
  });

  return app;
}
