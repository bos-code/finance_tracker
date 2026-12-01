export const ROUTES = {
  ONBOARDING: "/onboarding",
  AUTH: "/",
  FORGOT_PASSWORD: "/forgot-password",
  UPDATE_PASSWORD: "/update-password",
  DRAFTS: "/drafts",
  DRAFT_FINALIZE: "/draft-finalize",
  IMPORTS: "/imports",
  RECONCILIATION: "/reconciliation",
  TABS_HOME: "/(tabs)/home",
  TABS_CALENDAR: "/(tabs)/calender",
  TABS_GOALS: "/(tabs)/goals",
  TABS_STATS: "/(tabs)/chartpie",
  TABS_PROFILE: "/(tabs)/user",
} as const;

export type AppRoute = (typeof ROUTES)[keyof typeof ROUTES];
