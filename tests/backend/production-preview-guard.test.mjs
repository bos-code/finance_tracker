import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveRuntimeEnv } from "../../src/config/runtime.ts";

test("production builds strictly forbid preview/fixture mode even if preview flag is passed", () => {
  const explicitProd = resolveRuntimeEnv({
    EXPO_PUBLIC_APP_ENV: "production",
    EXPO_PUBLIC_UI_PREVIEW: "1",
    EXPO_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    EXPO_PUBLIC_SUPABASE_KEY: "anon-key",
  });
  assert.equal(explicitProd.appEnvironment, "production");
  assert.equal(explicitProd.uiPreviewEnabled, false);

  const nodeProd = resolveRuntimeEnv({
    EXPO_PUBLIC_UI_PREVIEW: "1",
    NODE_ENV: "production",
  });
  assert.equal(nodeProd.appEnvironment, "production");
  assert.equal(nodeProd.uiPreviewEnabled, false);

  const previewBuild = resolveRuntimeEnv({
    EXPO_PUBLIC_APP_ENV: "preview",
    EXPO_PUBLIC_UI_PREVIEW: "1",
  });
  assert.equal(previewBuild.appEnvironment, "preview");
  assert.equal(previewBuild.uiPreviewEnabled, true);
});

test("profile screen displays real app version instead of hardcoded placeholder", async () => {
  const profileSource = await readFile(
    new URL("../../src/screens/profile/profile-screen.tsx", import.meta.url),
    "utf8",
  );
  assert.match(profileSource, /import Constants from "expo-constants"/);
  assert.match(profileSource, /Constants\.expoConfig\?\.version/);
  assert.match(profileSource, /v\$\{appVersion\}/);
});
