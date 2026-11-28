# Finance Tracker — Android deployment

## Application identity

- Expo project ID: `11ce149b-518e-4577-982b-33a9de6a82fe`
- Android package: `com.johndera.financetracker`
- Production build output: Android App Bundle (`.aab`)
- Internal install build output: Android package (`.apk`)

Do not change the Android package after the first Google Play release.

## Required EAS environment variables

Configure these in the EAS `production` environment before building:

- `EXPO_PUBLIC_APP_ENV=production`
- `EXPO_PUBLIC_UI_PREVIEW=0`
- `EXPO_PUBLIC_SUPABASE_URL=<production Supabase URL>`
- `EXPO_PUBLIC_SUPABASE_KEY=<production Supabase anon/publishable key>`
- `EXPO_PUBLIC_TELEGRAM_BOT_USERNAME=<bot handle without @>` (optional; enables the "Open Telegram" button)

Do not commit service-role keys, database passwords, Telegram bot tokens, AI provider keys, or Google Play service-account JSON to the repository.

## Preflight

```bash
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm lint
pnpm test:backend
npx expo-doctor
```

The backend connection test must pass against the intended production Supabase project before a production release.

## Build an APK for device testing

```bash
npx eas-cli@latest build -p android --profile production-apk
```

Install the generated APK on a physical Android device and verify authentication, transactions, budgets, persistence, network/offline behavior, and app relaunch.

## Build the Play Store AAB

```bash
npx eas-cli@latest build -p android --profile production
```

## Submit to Google Play

After the Play Console app exists and its service account is configured:

```bash
npx eas-cli@latest submit -p android --profile production
```

Start with the Google Play internal testing track before promoting the same release through closed/open testing or production.
