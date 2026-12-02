export const APP_ENVIRONMENTS = [
  "local",
  "development",
  "preview",
  "production",
] as const;

export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

export type RuntimeEnvInput = Record<string, string | undefined>;

export type ResolvedRuntimeEnv = {
  appEnvironment: AppEnvironment;
  backendUrl: string | undefined;
  telegramBotUsername: string | undefined;
  uiPreviewEnabled: boolean;
};

function resolveBackendUrl(rawUrl: string | undefined): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid EXPO_PUBLIC_BACKEND_URL: ${trimmed}. Expected an http:// or https:// URL.`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid EXPO_PUBLIC_BACKEND_URL: ${trimmed}. Expected an http:// or https:// URL.`,
    );
  }

  return trimmed.replace(/\/+$/, "");
}

function resolveAppEnvironment(env: RuntimeEnvInput): AppEnvironment {
  const configured = env.EXPO_PUBLIC_APP_ENV?.trim();
  if (configured) {
    if (APP_ENVIRONMENTS.includes(configured as AppEnvironment)) {
      return configured as AppEnvironment;
    }
    throw new Error(
      `Invalid EXPO_PUBLIC_APP_ENV: ${configured}. Expected ${APP_ENVIRONMENTS.join(
        ", ",
      )}.`,
    );
  }

  if (env.NODE_ENV === "production") {
    return "production";
  }

  if (env.EXPO_PUBLIC_UI_PREVIEW === "1") {
    return "preview";
  }

  return "development";
}

/**
 * Resolves runtime environment flags. Production builds strictly forbid preview
 * fixture mode even when EXPO_PUBLIC_UI_PREVIEW=1 is present.
 */
export function resolveRuntimeEnv(
  env: RuntimeEnvInput = process.env,
): ResolvedRuntimeEnv {
  const appEnvironment = resolveAppEnvironment(env);
  const uiPreviewEnabled =
    appEnvironment !== "production" && env.EXPO_PUBLIC_UI_PREVIEW === "1";

  return {
    appEnvironment,
    backendUrl: resolveBackendUrl(env.EXPO_PUBLIC_BACKEND_URL),
    telegramBotUsername: env.EXPO_PUBLIC_TELEGRAM_BOT_USERNAME?.trim() || undefined,
    uiPreviewEnabled,
  };
}

const resolvedRuntime = resolveRuntimeEnv({
  EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
  EXPO_PUBLIC_BACKEND_URL: process.env.EXPO_PUBLIC_BACKEND_URL,
  EXPO_PUBLIC_TELEGRAM_BOT_USERNAME:
    process.env.EXPO_PUBLIC_TELEGRAM_BOT_USERNAME,
  EXPO_PUBLIC_UI_PREVIEW: process.env.EXPO_PUBLIC_UI_PREVIEW,
  NODE_ENV: process.env.NODE_ENV,
});

export const APP_ENVIRONMENT = resolvedRuntime.appEnvironment;
export const BACKEND_URL = resolvedRuntime.backendUrl;
export const UI_PREVIEW_ENABLED = resolvedRuntime.uiPreviewEnabled;

/** Public bot handle (no "@"); only used to build the t.me deep link. */
export const TELEGRAM_BOT_USERNAME = resolvedRuntime.telegramBotUsername;

/** Optional hosted Privacy Policy URL for Google Play & external viewing. */
export const PRIVACY_POLICY_URL =
  process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL?.trim() || undefined;

/** Optional hosted Account Deletion instructions URL for Google Play Data Safety. */
export const ACCOUNT_DELETION_URL =
  process.env.EXPO_PUBLIC_ACCOUNT_DELETION_URL?.trim() || undefined;

export function getSupabaseRuntimeConfig() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_KEY?.trim();

  if (!url || !anonKey) {
    throw new Error(
      "Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_KEY.",
    );
  }

  return { anonKey, environment: APP_ENVIRONMENT, url } as const;
}
