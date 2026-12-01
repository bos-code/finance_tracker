export type ServerEnv = {
  port: number;
  host: "0.0.0.0";
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  telegramBotToken: string;
  telegramWebhookSecret: string;
  geminiApiKey: string | undefined;
  geminiModel: string | undefined;
  geminiDailyUserLimit: number;
  geminiDailyGlobalLimit: number;
  cronSecretToken: string;
  databaseUrl: string | undefined;
  disableInternalCron: boolean;
};

function trimOrEmpty(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function trimOrUndefined(value: string | undefined): string | undefined {
  const trimmed = trimOrEmpty(value);
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(trimOrEmpty(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isTruthyFlag(value: string | undefined): boolean {
  const normalized = trimOrEmpty(value).toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

/**
 * Reads and normalizes backend runtime configuration from Node environment
 * variables (binding 0.0.0.0:$PORT as required by PXXL web services).
 */
export function readServerEnv(
  env: Record<string, string | undefined> = process.env,
): ServerEnv {
  return {
    cronSecretToken:
      trimOrEmpty(env.CRON_SECRET_TOKEN) ||
      trimOrEmpty(env.RECEIPT_CLEANUP_SECRET),
    databaseUrl: trimOrUndefined(env.DATABASE_URL),
    disableInternalCron: isTruthyFlag(env.DISABLE_INTERNAL_CRON),
    geminiApiKey: trimOrUndefined(env.GEMINI_API_KEY),
    geminiDailyGlobalLimit: parsePositiveInt(env.GEMINI_DAILY_GLOBAL_LIMIT, 300),
    geminiDailyUserLimit: parsePositiveInt(env.GEMINI_DAILY_USER_LIMIT, 30),
    geminiModel: trimOrUndefined(env.GEMINI_MODEL),
    host: "0.0.0.0",
    port: parsePositiveInt(env.PORT, 3000),
    supabaseAnonKey: trimOrEmpty(env.SUPABASE_ANON_KEY),
    supabaseServiceRoleKey: trimOrEmpty(env.SUPABASE_SERVICE_ROLE_KEY),
    supabaseUrl: trimOrEmpty(env.SUPABASE_URL),
    telegramBotToken: trimOrEmpty(env.TELEGRAM_BOT_TOKEN),
    telegramWebhookSecret: trimOrEmpty(env.TELEGRAM_WEBHOOK_SECRET),
  };
}
