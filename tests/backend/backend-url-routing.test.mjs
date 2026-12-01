import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { resolveRuntimeEnv } from "../../src/config/runtime.ts";
import {
  ACCOUNT_DELETION_CONFIRMATION_TEXT,
  buildDeleteAccountTargetUrl,
  deleteAccountViaBackend,
} from "../../src/features/auth/account-deletion.ts";
import { BackendError } from "../../src/services/backend/errors.ts";

const ROOT = new URL("../../", import.meta.url);

async function readRepoFile(relativePath) {
  return readFile(new URL(relativePath, ROOT), "utf8");
}

test("resolveRuntimeEnv normalizes trailing slashes on EXPO_PUBLIC_BACKEND_URL", () => {
  const unset = resolveRuntimeEnv({});
  assert.equal(unset.backendUrl, undefined);

  const blank = resolveRuntimeEnv({ EXPO_PUBLIC_BACKEND_URL: "   " });
  assert.equal(blank.backendUrl, undefined);

  const trailingSlash = resolveRuntimeEnv({
    EXPO_PUBLIC_BACKEND_URL: "https://finance-api.pxxl.app/",
  });
  assert.equal(trailingSlash.backendUrl, "https://finance-api.pxxl.app");

  const multiTrailingSlash = resolveRuntimeEnv({
    EXPO_PUBLIC_BACKEND_URL: "http://localhost:3000///",
  });
  assert.equal(multiTrailingSlash.backendUrl, "http://localhost:3000");
});

test("resolveRuntimeEnv rejects non-http(s) and malformed EXPO_PUBLIC_BACKEND_URL", () => {
  assert.throws(
    () => resolveRuntimeEnv({ EXPO_PUBLIC_BACKEND_URL: "ftp://bad" }),
    /EXPO_PUBLIC_BACKEND_URL/i,
  );
  assert.throws(
    () => resolveRuntimeEnv({ EXPO_PUBLIC_BACKEND_URL: "not-a-url" }),
    /EXPO_PUBLIC_BACKEND_URL/i,
  );
  assert.throws(
    () => resolveRuntimeEnv({ EXPO_PUBLIC_BACKEND_URL: "javascript:alert(1)" }),
    /EXPO_PUBLIC_BACKEND_URL/i,
  );
});

test("buildDeleteAccountTargetUrl appends /account/delete without double slashes", () => {
  assert.equal(
    buildDeleteAccountTargetUrl("https://finance-api.pxxl.app"),
    "https://finance-api.pxxl.app/account/delete",
  );
  assert.equal(
    buildDeleteAccountTargetUrl("https://finance-api.pxxl.app/"),
    "https://finance-api.pxxl.app/account/delete",
  );
});

test("deleteAccountViaBackend posts bearer token, JSON headers, and confirmation payload", async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ init, url });
    return new Response(
      JSON.stringify({
        data: {
          deleted: true,
          deleted_storage_objects: 2,
          user_id: "user-123",
        },
        meta: { request_id: "req-1", timestamp: "2026-12-01T00:00:00.000Z" },
        ok: true,
      }),
      {
        headers: { "Content-Type": "application/json" },
        status: 200,
      },
    );
  };

  const result = await deleteAccountViaBackend({
    accessToken: "jwt-token-abc",
    backendUrl: "https://finance-api.pxxl.app/",
    confirmation: ACCOUNT_DELETION_CONFIRMATION_TEXT,
    fetchImpl: mockFetch,
    password: "SecretPassword123!",
  });

  assert.deepEqual(result, {
    deleted: true,
    deleted_storage_objects: 2,
    user_id: "user-123",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://finance-api.pxxl.app/account/delete");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer jwt-token-abc");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    confirmation: "DELETE",
    password: "SecretPassword123!",
  });
});

test("deleteAccountViaBackend maps ApiResult errors and transport errors into BackendError", async () => {
  await assert.rejects(
    () =>
      deleteAccountViaBackend({
        accessToken: "jwt-token-abc",
        backendUrl: "https://finance-api.pxxl.app",
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "ATTACHMENT_DELETE_FAILED",
                field_errors: [
                  {
                    code: "STORAGE_BUSY",
                    field: "storage",
                    message: "Bucket unavailable",
                  },
                ],
                message: "Could not remove all private receipt files.",
                retryable: true,
              },
              meta: {
                request_id: "req-2",
                timestamp: "2026-12-01T00:00:00.000Z",
              },
              ok: false,
            }),
            {
              headers: { "Content-Type": "application/json" },
              status: 500,
            },
          ),
        password: "SecretPassword123!",
      }),
    (error) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.code, "ATTACHMENT_DELETE_FAILED");
      assert.equal(error.message, "Could not remove all private receipt files.");
      assert.equal(error.retryable, true);
      assert.equal(error.fieldErrors?.length, 1);
      return true;
    },
  );

  await assert.rejects(
    () =>
      deleteAccountViaBackend({
        accessToken: "jwt-token-abc",
        backendUrl: "https://finance-api.pxxl.app",
        fetchImpl: async () => {
          throw new TypeError("Network request failed");
        },
        password: "SecretPassword123!",
      }),
    (error) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.code, "NETWORK_UNAVAILABLE");
      assert.equal(error.retryable, true);
      return true;
    },
  );
});

test("auth-service routes supabaseDeleteAccount via BACKEND_URL when configured with Edge Function fallback", async () => {
  const authServiceSource = await readRepoFile("src/services/supabase/auth-service.ts");
  assert.match(authServiceSource, /BACKEND_URL/);
  assert.match(authServiceSource, /getSession\(\)/);
  assert.match(authServiceSource, /functions\.invoke/);
  assert.match(authServiceSource, /delete-account/);
});

test("Dockerfile, .dockerignore, and pxxl.toml configure Node 24 PXXL packaging without Expo bloat", async () => {
  const dockerfile = await readRepoFile("Dockerfile");
  assert.match(dockerfile, /^FROM node:24-alpine/m);
  assert.match(dockerfile, /WORKDIR \/app/);
  assert.match(dockerfile, /corepack enable pnpm/);
  assert.match(dockerfile, /pnpm --dir server install --frozen-lockfile --prod/);
  assert.match(dockerfile, /PORT=3000/);
  assert.match(dockerfile, /EXPOSE 3000/);
  assert.match(dockerfile, /0\.0\.0\.0/);
  assert.match(dockerfile, /server\/src\/index\.ts/);
  assert.doesNotMatch(dockerfile, /COPY\s+package\.json\s+\./);

  const dockerignore = await readRepoFile(".dockerignore");
  for (const excluded of [
    "node_modules",
    ".git",
    "android",
    "ios",
    ".expo",
    "docs",
    "tests",
    ".env*",
    "server/node_modules",
  ]) {
    assert.ok(
      dockerignore.includes(excluded),
      `.dockerignore must exclude ${excluded}`,
    );
  }

  const pxxlToml = await readRepoFile("pxxl.toml");
  assert.match(pxxlToml, /port\s*=\s*3000/);
  assert.match(pxxlToml, /0\.0\.0\.0/);
  assert.match(pxxlToml, /\$PORT|PORT/);
  assert.match(pxxlToml, /\/health/);
  assert.match(pxxlToml, /\/jobs\/cleanup/);
});
