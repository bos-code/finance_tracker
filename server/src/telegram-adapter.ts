import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ChatDraft } from "../../src/features/drafts/chat-confirmation.ts";
import {
  MAX_RECEIPT_BYTES,
  safeReceiptFilename,
  sniffImageType,
} from "../../src/features/channels/telegram-media.ts";
import {
  createAssistant,
  type AiFeature,
  type AssistantQuotaStore,
} from "../../supabase/functions/telegram-webhook/assistant.ts";
import {
  handleTelegramUpdate,
  type ActiveConnection,
  type ChannelStore,
  type ClaimOutcome,
  type ConfirmOutcome,
  type DiscardOutcome,
  type HandlerResult,
  type LinkOutcome,
  type ReceiptImage,
  type ReceiptPort,
  type ReportTransaction,
  type TelegramUpdate,
  type UndoOutcome,
} from "../../supabase/functions/telegram-webhook/handler.ts";
import { RECEIPT_BUCKET } from "./storage.ts";

const JSON_HEADERS = { "content-type": "application/json" };
const PROVIDER = "telegram";
const REVIEWABLE_LIFECYCLES = ["draft", "pending_confirmation", "needs_review"];
const DRAFT_COLUMNS =
  "id, owner_user_id, workspace_id, lifecycle, extracted_fields, missing_fields, original_text, expires_at";
const TRANSACTION_COLUMNS =
  "id, type, amount, base_amount, currency_code, base_currency_code, category_id, note, transaction_date, source, created_at";
const REPORT_PAGE_SIZE = 500;

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Downloads a photo sent via Telegram. Bot tokens appear in Telegram URLs, so
 * errors only log fixed text and HTTP status codes.
 */
export function createNodeReceiptPort(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): ReceiptPort {
  const unavailable = { ok: false, reason: "unavailable" } as const;
  return {
    async download(media) {
      try {
        const info = await fetchImpl(
          `https://api.telegram.org/bot${botToken}/getFile`,
          {
            body: JSON.stringify({ file_id: media.fileId }),
            headers: JSON_HEADERS,
            method: "POST",
            signal: AbortSignal.timeout(8_000),
          },
        );
        if (!info.ok) {
          console.error("telegram getFile failed", info.status);
          return unavailable;
        }
        const result = (await info.json())?.result;
        if (typeof result?.file_path !== "string" || !result.file_path) {
          return unavailable;
        }
        if (
          typeof result.file_size === "number" &&
          result.file_size > MAX_RECEIPT_BYTES
        ) {
          return { ok: false, reason: "too_large" } as const;
        }

        const file = await fetchImpl(
          `https://api.telegram.org/file/bot${botToken}/${result.file_path}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        if (!file.ok) {
          console.error("telegram file download failed", file.status);
          return unavailable;
        }
        if (Number(file.headers.get("content-length") ?? 0) > MAX_RECEIPT_BYTES) {
          return { ok: false, reason: "too_large" } as const;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.length > MAX_RECEIPT_BYTES) {
          return { ok: false, reason: "too_large" } as const;
        }

        const mimeType = sniffImageType(bytes);
        if (!mimeType) return { ok: false, reason: "not_image" } as const;

        return {
          image: {
            bytes,
            filename: safeReceiptFilename(mimeType, media.filename),
            mimeType,
            providerMediaId: media.providerMediaId,
            sha256: sha256Hex(bytes),
          },
          ok: true,
        } as const;
      } catch {
        console.error("telegram receipt download failed");
        return unavailable;
      }
    },
  };
}

async function keepReceipt(
  admin: SupabaseClient,
  draft: { owner_user_id: string; workspace_id: string },
  draftId: string,
  receipt: ReceiptImage,
): Promise<boolean> {
  const attachmentId = randomUUID();
  const path = `${draft.owner_user_id}/${draft.workspace_id}/${attachmentId}/${receipt.filename}`;

  const { error: uploadError } = await admin.storage
    .from(RECEIPT_BUCKET)
    .upload(path, receipt.bytes, {
      contentType: receipt.mimeType,
      upsert: false,
    });
  if (uploadError) {
    console.error("receipt upload failed");
    return false;
  }

  const { error: rowError } = await admin.from("draft_receipts").insert({
    draft_id: draftId,
    file_hash: receipt.sha256,
    file_size_bytes: receipt.bytes.length,
    id: attachmentId,
    mime_type: receipt.mimeType,
    original_filename: receipt.filename,
    owner_user_id: draft.owner_user_id,
    provider_media_id: receipt.providerMediaId,
    storage_path: path,
    workspace_id: draft.workspace_id,
  });
  if (rowError) {
    console.error("receipt record failed");
    await admin.storage.from(RECEIPT_BUCKET).remove([path]);
    return false;
  }
  return true;
}

export function createNodeChannelStore(admin: SupabaseClient): ChannelStore {
  return {
    async claimEvent(eventId, actorId) {
      const { data, error } = await admin.rpc("claim_channel_webhook_event", {
        p_actor_id: actorId,
        p_event_id: eventId,
        p_provider: PROVIDER,
      });
      if (error) throw error;
      return data as ClaimOutcome;
    },

    async finishEvent(eventId, status, errorCode) {
      const { error } = await admin
        .from("channel_webhook_events")
        .update({
          error_code: errorCode ?? null,
          processed_at: new Date().toISOString(),
          status,
        })
        .eq("provider", PROVIDER)
        .eq("external_event_id", eventId);
      if (error) throw error;
    },

    async findConnection(providerUserId) {
      const { data: connection, error } = await admin
        .from("channel_connections")
        .select("id, owner_user_id, workspace_id, ai_assist_enabled")
        .eq("provider", PROVIDER)
        .eq("provider_user_id", providerUserId)
        .eq("status", "active")
        .maybeSingle();
      if (error) throw error;
      if (!connection) return null;

      const [workspaceResult, accountResult] = await Promise.all([
        admin
          .from("workspaces")
          .select("default_currency")
          .eq("id", connection.workspace_id)
          .maybeSingle(),
        admin
          .from("financial_accounts")
          .select("id")
          .eq("workspace_id", connection.workspace_id)
          .eq("is_default", true)
          .eq("is_archived", false)
          .maybeSingle(),
      ]);
      if (workspaceResult.error) throw workspaceResult.error;
      if (accountResult.error) throw accountResult.error;

      return {
        aiAssistEnabled: connection.ai_assist_enabled !== false,
        defaultAccountId: accountResult.data?.id ?? null,
        defaultCurrency: workspaceResult.data?.default_currency ?? "USD",
        id: connection.id,
        ownerUserId: connection.owner_user_id,
        workspaceId: connection.workspace_id,
      } satisfies ActiveConnection;
    },

    async consumeLinkCode(code, providerUserId, chatId) {
      const { data, error } = await admin.rpc("consume_channel_link_code", {
        p_code: code,
        p_provider: PROVIDER,
        p_provider_chat_id: chatId,
        p_provider_user_id: providerUserId,
      });
      if (error) throw error;
      return data as LinkOutcome;
    },

    async disconnect(providerUserId) {
      const { data, error } = await admin.rpc(
        "revoke_channel_connection_for_actor",
        { p_provider: PROVIDER, p_provider_user_id: providerUserId },
      );
      if (error) throw error;
      return data === true;
    },

    async setAiAssist(providerUserId, enabled) {
      const { data, error } = await admin
        .from("channel_connections")
        .update({ ai_assist_enabled: enabled })
        .eq("provider", PROVIDER)
        .eq("provider_user_id", providerUserId)
        .eq("status", "active")
        .select("id");
      if (error) throw error;
      return (data?.length ?? 0) > 0;
    },

    async insertDraft(draft, receipt) {
      const { data, error } = await admin
        .from("transaction_drafts")
        .insert(draft)
        .select("id")
        .single();
      if (error) {
        if (error.code === "23505") return { draftId: null, duplicate: true };
        throw error;
      }
      const draftId: string | null = data?.id ?? null;
      const receiptStored =
        receipt && draftId
          ? await keepReceipt(admin, draft, draftId, receipt)
          : false;
      return { draftId, duplicate: false, receiptStored };
    },

    async getDraft(connection, draftId) {
      const { data, error } = await admin
        .from("transaction_drafts")
        .select(DRAFT_COLUMNS)
        .eq("id", draftId)
        .eq("owner_user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .maybeSingle();
      if (error) throw error;
      return (data as ChatDraft | null) ?? null;
    },

    async listOpenDrafts(connection, limit) {
      const { data, error } = await admin
        .from("transaction_drafts")
        .select(DRAFT_COLUMNS)
        .eq("owner_user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .in("lifecycle", REVIEWABLE_LIFECYCLES)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as ChatDraft[];
    },

    async confirmDraft(providerUserId, draftId, transaction) {
      const { data, error } = await admin.rpc("telegram_confirm_draft", {
        p_account_id: transaction.account_id,
        p_amount: transaction.amount,
        p_base_currency_code: transaction.base_currency_code,
        p_category_id: transaction.category_id,
        p_currency_code: transaction.currency_code,
        p_draft_id: draftId,
        p_exchange_rate: transaction.exchange_rate,
        p_note: transaction.note,
        p_provider_user_id: providerUserId,
        p_transaction_date: transaction.transaction_date,
        p_type: transaction.type,
      });
      if (error) throw error;
      const row = (
        data as { outcome: ConfirmOutcome; result_transaction_id: string | null }[]
      )[0];
      return { outcome: row.outcome, transactionId: row.result_transaction_id };
    },

    async discardDraft(providerUserId, draftId) {
      const { data: connection, error } = await admin
        .from("channel_connections")
        .select("owner_user_id, workspace_id")
        .eq("provider", PROVIDER)
        .eq("provider_user_id", providerUserId)
        .eq("status", "active")
        .maybeSingle();
      if (error) throw error;
      if (!connection) return "not_linked";

      let held: { id: string; storage_path: string } | null = null;
      try {
        const { data } = await admin
          .from("draft_receipts")
          .select("id, storage_path")
          .eq("draft_id", draftId)
          .eq("owner_user_id", connection.owner_user_id)
          .is("attached_at", null)
          .maybeSingle();
        held = data;
      } catch {
        // Not being able to look must not stop the person discarding.
      }

      const { data: removed, error: removeError } = await admin
        .from("transaction_drafts")
        .delete()
        .eq("id", draftId)
        .eq("owner_user_id", connection.owner_user_id)
        .eq("workspace_id", connection.workspace_id)
        .neq("lifecycle", "confirmed")
        .select("id");
      if (removeError) throw removeError;
      if (removed && removed.length > 0) {
        if (held) {
          const { error: storageError } = await admin.storage
            .from(RECEIPT_BUCKET)
            .remove([held.storage_path]);
          if (!storageError) {
            await admin.from("draft_receipts").delete().eq("id", held.id);
          }
        }
        return "discarded";
      }

      const { data: remaining, error: readError } = await admin
        .from("transaction_drafts")
        .select("lifecycle")
        .eq("id", draftId)
        .eq("owner_user_id", connection.owner_user_id)
        .eq("workspace_id", connection.workspace_id)
        .maybeSingle();
      if (readError) throw readError;
      return remaining?.lifecycle === "confirmed"
        ? "already_confirmed"
        : "not_found";
    },

    async countReviewableDrafts(connection) {
      const { count, error } = await admin
        .from("transaction_drafts")
        .select("id", { count: "exact", head: true })
        .eq("owner_user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .in("lifecycle", REVIEWABLE_LIFECYCLES)
        .gt("expires_at", new Date().toISOString());
      if (error) throw error;
      return count ?? 0;
    },

    async listConfirmedTransactionsInRange(connection, fromDate, toDate) {
      const rows: ReportTransaction[] = [];
      for (let offset = 0; ; offset += REPORT_PAGE_SIZE) {
        const { data, error } = await admin
          .from("transactions")
          .select(TRANSACTION_COLUMNS)
          .eq("user_id", connection.ownerUserId)
          .eq("workspace_id", connection.workspaceId)
          .eq("lifecycle", "confirmed")
          .is("deleted_at", null)
          .gte("transaction_date", fromDate)
          .lte("transaction_date", toDate)
          .order("transaction_date", { ascending: false })
          .order("created_at", { ascending: false })
          .range(offset, offset + REPORT_PAGE_SIZE - 1);
        if (error) throw error;
        const page = (data ?? []) as ReportTransaction[];
        rows.push(...page);
        if (page.length < REPORT_PAGE_SIZE) break;
      }
      return rows;
    },

    async listRecentTransactions(connection, limit) {
      const { data, error } = await admin
        .from("transactions")
        .select(TRANSACTION_COLUMNS)
        .eq("user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .eq("lifecycle", "confirmed")
        .is("deleted_at", null)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as ReportTransaction[];
    },

    async findLastUndoableTransaction(connection) {
      const { data, error } = await admin
        .from("transactions")
        .select(TRANSACTION_COLUMNS)
        .eq("user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .eq("source", PROVIDER)
        .eq("lifecycle", "confirmed")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as ReportTransaction | null) ?? null;
    },

    async undoTransaction(providerUserId, transactionId) {
      const { data, error } = await admin.rpc(
        "telegram_undo_last_transaction",
        {
          p_provider_user_id: providerUserId,
          p_transaction_id: transactionId,
        },
      );
      if (error) throw error;
      const row = (data as { outcome: UndoOutcome }[])[0];
      return row.outcome;
    },

    async updateDraftFields(connection, draftId, update) {
      const { data, error } = await admin
        .from("transaction_drafts")
        .update(update)
        .eq("id", draftId)
        .eq("owner_user_id", connection.ownerUserId)
        .eq("workspace_id", connection.workspaceId)
        .neq("lifecycle", "confirmed")
        .gt("expires_at", new Date().toISOString())
        .select(DRAFT_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      return (data as ChatDraft | null) ?? null;
    },
  };
}

export function createNodeQuotaStore(
  admin: SupabaseClient,
  limits: { userLimit?: number; globalLimit?: number } = {},
): AssistantQuotaStore {
  const userLimit = limits.userLimit ?? 30;
  const globalLimit = limits.globalLimit ?? 300;

  return {
    async claim(ownerUserId: string, feature: AiFeature, model: string) {
      const { data, error } = await admin.rpc("claim_ai_quota", {
        p_feature: feature,
        p_global_daily_limit: globalLimit,
        p_model: model,
        p_owner_user_id: ownerUserId,
        p_user_daily_limit: userLimit,
      });
      if (error) throw error;
      const row = (
        data as { quota_outcome: string; quota_usage_id: string | null }[]
      )[0];
      return { outcome: row.quota_outcome, usageId: row.quota_usage_id };
    },

    async finish(usageId, outcome, inputTokens, outputTokens) {
      const { error } = await admin.rpc("finish_ai_usage", {
        p_input_tokens: inputTokens,
        p_outcome: outcome,
        p_output_tokens: outputTokens,
        p_usage_id: usageId,
      });
      if (error) throw error;
    },
  };
}

export type TelegramProcessorConfig = {
  admin: SupabaseClient;
  botToken: string;
  webhookSecret: string;
  geminiApiKey?: string;
  geminiModel?: string;
  geminiDailyUserLimit?: number;
  geminiDailyGlobalLimit?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/**
 * Builds the Node Telegram update processor reusing `handleTelegramUpdate` and
 * `createAssistant` directly without Deno globals.
 */
export function createTelegramUpdateProcessor(
  config: TelegramProcessorConfig,
): (update: TelegramUpdate) => Promise<HandlerResult> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const store = createNodeChannelStore(config.admin);
  const receipts = createNodeReceiptPort(config.botToken, fetchImpl);
  const assistant = createAssistant(
    {
      apiKey: config.geminiApiKey,
      fetchImpl,
      model: config.geminiModel,
    },
    createNodeQuotaStore(config.admin, {
      globalLimit: config.geminiDailyGlobalLimit,
      userLimit: config.geminiDailyUserLimit,
    }),
  );

  let webhookChecked: Promise<void> | null = null;
  function ensureButtonTapsAllowed() {
    webhookChecked ??= (async () => {
      try {
        const base = `https://api.telegram.org/bot${config.botToken}`;
        const info = await (
          await fetchImpl(`${base}/getWebhookInfo`, {
            signal: AbortSignal.timeout(5_000),
          })
        ).json();
        const url: string | undefined = info?.result?.url;
        const allowed: string[] | undefined = info?.result?.allowed_updates;
        if (!url || !allowed?.length || allowed.includes("callback_query")) {
          return;
        }
        await fetchImpl(`${base}/setWebhook`, {
          body: JSON.stringify({
            allowed_updates: [...allowed, "callback_query"],
            secret_token: config.webhookSecret,
            url,
          }),
          headers: JSON_HEADERS,
          method: "POST",
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        // Ignore: best-effort check must never block message processing.
      }
    })();
    return webhookChecked;
  }

  const callTelegram = async (
    method: string,
    body: Record<string, unknown>,
  ) => {
    const response = await fetchImpl(
      `https://api.telegram.org/bot${config.botToken}/${method}`,
      {
        body: JSON.stringify(body),
        headers: JSON_HEADERS,
        method: "POST",
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!response.ok) console.error(`telegram ${method} failed`, response.status);
  };

  return async (update) => {
    await ensureButtonTapsAllowed();
    return handleTelegramUpdate(update, {
      answerCallback: (callbackQueryId, text) =>
        callTelegram("answerCallbackQuery", {
          callback_query_id: callbackQueryId,
          ...(text ? { text } : {}),
        }),
      assistant,
      editMessage: (chatId, messageId, text) =>
        callTelegram("editMessageText", {
          chat_id: chatId,
          disable_web_page_preview: true,
          message_id: messageId,
          reply_markup: { inline_keyboard: [] },
          text,
        }),
      now: config.now,
      receipts,
      sendMessage: (chatId, text, options) =>
        callTelegram("sendMessage", {
          chat_id: chatId,
          disable_web_page_preview: true,
          ...(options?.buttons
            ? {
                reply_markup: {
                  inline_keyboard: options.buttons.map((row) =>
                    row.map((button) => ({
                      callback_data: button.data,
                      text: button.text,
                    })),
                  ),
                },
              }
            : {}),
          text,
        }),
      store,
    });
  };
}
