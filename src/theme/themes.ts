/**
 * Colour themes. Pure data: no React Native imports, so the contrast of every
 * light and dark variant can be verified in unit tests (tests/backend/theme.test.mjs).
 *
 * Every text and semantic token meets WCAG AA (4.5:1) on every surface it can
 * appear on, primary text meets 7:1, and interactive borders meet 3.0:1.
 */

export type AppPalette = {
  canvas: string;
  canvasRaised: string;
  surface: string;
  surfaceRaised: string;
  surfacePressed: string;
  navigation: string;
  text: string;
  textMuted: string;
  textQuiet: string;
  line: string;
  lineStrong: string;
  signalAmber: string;
  signalViolet: string;
  signalCyan: string;
  signalMoss: string;
  income: string;
  expense: string;
  warning: string;
  info: string;
  /** Primary branded CTA fill (secondary/accent per theme) and its accessible foreground. */
  action: string;
  onAction: string;
  /** Highlight accent fill (10% brief accent) and its accessible foreground. */
  accent: string;
  onAccent: string;
  /** Text and icons placed on a `text`-coloured fill. */
  onPrimary: string;
  /** Faint overlay used to lift a surface: white on dark themes, black on light. */
  tint: string;
  white: string;
  black: string;
};

export type ThemeId =
  | "aqua-ocean"
  | "bottle-bone"
  | "spring-plum"
  | "ink-mint"
  | "coastal-coral"
  | "mango-violet"
  | "cream-navy";

export type ThemeVariant = "light" | "dark";

export type ThemeDefinition = {
  id: ThemeId;
  label: string;
  description: string;
  defaultMode: ThemeVariant;
  isDark: boolean;
  /** Themes that must never show decorative background lines. */
  forceEffectsOff: boolean;
  palette: AppPalette;
  modes: Record<ThemeVariant, AppPalette>;
};

export const THEME_IDS: readonly ThemeId[] = [
  "aqua-ocean",
  "bottle-bone",
  "spring-plum",
  "ink-mint",
  "coastal-coral",
  "mango-violet",
  "cream-navy",
];

export const DEFAULT_THEME_ID: ThemeId = "aqua-ocean";

const AQUA_OCEAN_LIGHT: AppPalette = {
  accent: "#2FD3A0",
  action: "#194B78",
  black: "#000000",
  canvas: "#E5F0F8",
  canvasRaised: "#EDF5FB",
  expense: "#B52D24",
  income: "#096D4D",
  info: "#194B78",
  line: "#C2D7E8",
  lineStrong: "#6B8FAD",
  navigation: "#F4F9FD",
  onAccent: "#06291F",
  onAction: "#F5FAFF",
  onPrimary: "#F5FAFF",
  signalAmber: "#8E5108",
  signalCyan: "#194B78",
  signalMoss: "#096D4D",
  signalViolet: "#4F3F9E",
  surface: "#F4F9FD",
  surfacePressed: "#D7E6F3",
  surfaceRaised: "#FFFFFF",
  text: "#0D2338",
  textMuted: "#315270",
  textQuiet: "#446582",
  tint: "#0D2338",
  warning: "#8C5004",
  white: "#FFFFFF",
};

const AQUA_OCEAN_DARK: AppPalette = {
  accent: "#2FD3A0",
  action: "#2FD3A0",
  black: "#000000",
  canvas: "#091826",
  canvasRaised: "#0D2033",
  expense: "#FF857D",
  income: "#5CE6B9",
  info: "#7DC7FA",
  line: "#234768",
  lineStrong: "#5B8DB8",
  navigation: "#0E2134",
  onAccent: "#06291F",
  onAction: "#06291F",
  onPrimary: "#091826",
  signalAmber: "#F0B663",
  signalCyan: "#7DC7FA",
  signalMoss: "#5CE6B9",
  signalViolet: "#B8AEFA",
  surface: "#102438",
  surfacePressed: "#1B3B59",
  surfaceRaised: "#16314B",
  text: "#EBF4FB",
  textMuted: "#B6D2EA",
  textQuiet: "#96B9D6",
  tint: "#EBF4FB",
  warning: "#F5BD56",
  white: "#FFFFFF",
};

const BOTTLE_BONE_LIGHT: AppPalette = {
  accent: "#E8392B",
  action: "#0F372B",
  black: "#000000",
  canvas: "#EFE7DA",
  canvasRaised: "#F5EFE5",
  expense: "#B32419",
  income: "#0F6646",
  info: "#1B5E6B",
  line: "#D4C8B4",
  lineStrong: "#7A8980",
  navigation: "#F8F3EB",
  onAccent: "#1F0503",
  onAction: "#F7F3EC",
  onPrimary: "#F7F3EC",
  signalAmber: "#8C5006",
  signalCyan: "#1B5E6B",
  signalMoss: "#0F372B",
  signalViolet: "#5E4388",
  surface: "#F8F3EB",
  surfacePressed: "#E4D9C7",
  surfaceRaised: "#FFFDF9",
  text: "#0D261E",
  textMuted: "#2E4F44",
  textQuiet: "#446459",
  tint: "#0D261E",
  warning: "#854F00",
  white: "#FFFFFF",
};

const BOTTLE_BONE_DARK: AppPalette = {
  accent: "#E8392B",
  action: "#EFE7DA",
  black: "#000000",
  canvas: "#081C15",
  canvasRaised: "#0C251C",
  expense: "#FF847A",
  income: "#5ADCA7",
  info: "#7FD0DC",
  line: "#224B3C",
  lineStrong: "#5B8E7A",
  navigation: "#0D261D",
  onAccent: "#180302",
  onAction: "#081C15",
  onPrimary: "#081C15",
  signalAmber: "#F0B65E",
  signalCyan: "#7FD0DC",
  signalMoss: "#5ADCA7",
  signalViolet: "#C4B4F5",
  surface: "#0F2B21",
  surfacePressed: "#1B4637",
  surfaceRaised: "#163B2E",
  text: "#EFE7DA",
  textMuted: "#C2D4CA",
  textQuiet: "#9DB7AA",
  tint: "#EFE7DA",
  warning: "#F4B952",
  white: "#FFFFFF",
};

const SPRING_PLUM_LIGHT: AppPalette = {
  accent: "#22C55E",
  action: "#481E41",
  black: "#000000",
  canvas: "#F4EBCD",
  canvasRaised: "#F8F1DA",
  expense: "#AF2340",
  income: "#106E35",
  info: "#2C587A",
  line: "#DCD0A8",
  lineStrong: "#8B7184",
  navigation: "#FAF5E4",
  onAccent: "#052612",
  onAction: "#FAF5E4",
  onPrimary: "#FAF5E4",
  signalAmber: "#8A4F04",
  signalCyan: "#2C587A",
  signalMoss: "#106E35",
  signalViolet: "#481E41",
  surface: "#FAF5E4",
  surfacePressed: "#EBE0BC",
  surfaceRaised: "#FFFDF6",
  text: "#2C1128",
  textMuted: "#5B3254",
  textQuiet: "#6D4466",
  tint: "#2C1128",
  warning: "#854D00",
  white: "#FFFFFF",
};

const SPRING_PLUM_DARK: AppPalette = {
  accent: "#22C55E",
  action: "#22C55E",
  black: "#000000",
  canvas: "#1A0A18",
  canvasRaised: "#230F20",
  expense: "#FF859E",
  income: "#58E58B",
  info: "#85C7FA",
  line: "#4A2745",
  lineStrong: "#95678F",
  navigation: "#241021",
  onAccent: "#052612",
  onAction: "#052612",
  onPrimary: "#1A0A18",
  signalAmber: "#F5BC56",
  signalCyan: "#85C7FA",
  signalMoss: "#58E58B",
  signalViolet: "#E0AEEC",
  surface: "#291226",
  surfacePressed: "#401F3C",
  surfaceRaised: "#381B34",
  text: "#F4EBCD",
  textMuted: "#DDC9D8",
  textQuiet: "#BFA2BA",
  tint: "#F4EBCD",
  warning: "#F5BC56",
  white: "#FFFFFF",
};

const INK_MINT_LIGHT: AppPalette = {
  accent: "#FF3D8B",
  action: "#12182B",
  black: "#000000",
  canvas: "#EDF8F3",
  canvasRaised: "#F3FBF7",
  expense: "#B91B5B",
  income: "#096D46",
  info: "#1B5685",
  line: "#C5DFD3",
  lineStrong: "#6B8B80",
  navigation: "#F7FCF9",
  onAccent: "#1B030E",
  onAction: "#EDF8F3",
  onPrimary: "#EDF8F3",
  signalAmber: "#8A5000",
  signalCyan: "#1B5685",
  signalMoss: "#096D46",
  signalViolet: "#5A3F9E",
  surface: "#F7FCF9",
  surfacePressed: "#DBEFE5",
  surfaceRaised: "#FFFFFF",
  text: "#12182B",
  textMuted: "#364463",
  textQuiet: "#4E5D7C",
  tint: "#12182B",
  warning: "#884E00",
  white: "#FFFFFF",
};

const INK_MINT_DARK: AppPalette = {
  accent: "#FF3D8B",
  action: "#96ECC6",
  black: "#000000",
  canvas: "#12182B",
  canvasRaised: "#161F37",
  expense: "#FF85B6",
  income: "#96ECC6",
  info: "#85C8FF",
  line: "#2E3D64",
  lineStrong: "#6C83BA",
  navigation: "#172038",
  onAccent: "#1B030E",
  onAction: "#0A1E17",
  onPrimary: "#12182B",
  signalAmber: "#F7BD56",
  signalCyan: "#85C8FF",
  signalMoss: "#96ECC6",
  signalViolet: "#C6B6FF",
  surface: "#1A233D",
  surfacePressed: "#29375E",
  surfaceRaised: "#232F50",
  text: "#ECFBF4",
  textMuted: "#A8F0D0",
  textQuiet: "#9AB6CC",
  tint: "#ECFBF4",
  warning: "#F7BD56",
  white: "#FFFFFF",
};

const COASTAL_CORAL_LIGHT: AppPalette = {
  accent: "#FF6A4D",
  action: "#165C5D",
  black: "#000000",
  canvas: "#E8ECEF",
  canvasRaised: "#EFF3F5",
  expense: "#B52E14",
  income: "#0C6B5A",
  info: "#165C5D",
  line: "#C9D4DA",
  lineStrong: "#6F888B",
  navigation: "#F5F7F9",
  onAccent: "#220803",
  onAction: "#F5F9F9",
  onPrimary: "#F5F9F9",
  signalAmber: "#8A4F00",
  signalCyan: "#165C5D",
  signalMoss: "#0C6B5A",
  signalViolet: "#5A4798",
  surface: "#F5F7F9",
  surfacePressed: "#DCE3E7",
  surfaceRaised: "#FFFFFF",
  text: "#0E2D2E",
  textMuted: "#315556",
  textQuiet: "#466A6B",
  tint: "#0E2D2E",
  warning: "#874E00",
  white: "#FFFFFF",
};

const COASTAL_CORAL_DARK: AppPalette = {
  accent: "#FF6A4D",
  action: "#FF6A4D",
  black: "#000000",
  canvas: "#0A1D1E",
  canvasRaised: "#0E2526",
  expense: "#FF927D",
  income: "#5CE0C8",
  info: "#85D0DB",
  line: "#234E50",
  lineStrong: "#5B9294",
  navigation: "#0F2829",
  onAccent: "#220803",
  onAction: "#220803",
  onPrimary: "#0A1D1E",
  signalAmber: "#F4BA54",
  signalCyan: "#85D0DB",
  signalMoss: "#5CE0C8",
  signalViolet: "#C2B4FA",
  surface: "#112B2C",
  surfacePressed: "#1E4648",
  surfaceRaised: "#183B3D",
  text: "#E8ECEF",
  textMuted: "#B7D3D4",
  textQuiet: "#94B7B8",
  tint: "#E8ECEF",
  warning: "#F4BA54",
  white: "#FFFFFF",
};

const MANGO_VIOLET_LIGHT: AppPalette = {
  accent: "#FFA62B",
  action: "#492085",
  black: "#000000",
  canvas: "#DDF4E9",
  canvasRaised: "#E8F8F0",
  expense: "#B52548",
  income: "#096D46",
  info: "#27538C",
  line: "#BAE0CD",
  lineStrong: "#776798",
  navigation: "#EFFAF5",
  onAccent: "#211200",
  onAction: "#F7F3FD",
  onPrimary: "#F7F3FD",
  signalAmber: "#884E00",
  signalCyan: "#27538C",
  signalMoss: "#096D46",
  signalViolet: "#492085",
  surface: "#EFFAF5",
  surfacePressed: "#CDEBD9",
  surfaceRaised: "#FFFFFF",
  text: "#220D42",
  textMuted: "#4A2E75",
  textQuiet: "#5C4186",
  tint: "#220D42",
  warning: "#854C00",
  white: "#FFFFFF",
};

const MANGO_VIOLET_DARK: AppPalette = {
  accent: "#FFA62B",
  action: "#FFA62B",
  black: "#000000",
  canvas: "#140928",
  canvasRaised: "#1A0D33",
  expense: "#FF88A4",
  income: "#64E3AE",
  info: "#8BC5FF",
  line: "#3C2469",
  lineStrong: "#8261C4",
  navigation: "#1C0F36",
  onAccent: "#211200",
  onAction: "#211200",
  onPrimary: "#140928",
  signalAmber: "#FFA62B",
  signalCyan: "#8BC5FF",
  signalMoss: "#64E3AE",
  signalViolet: "#CDBBFA",
  surface: "#20103D",
  surfacePressed: "#341C61",
  surfaceRaised: "#2D1854",
  text: "#EBF9F2",
  textMuted: "#CFC0EC",
  textQuiet: "#B09AD8",
  tint: "#EBF9F2",
  warning: "#FFA62B",
  white: "#FFFFFF",
};

const CREAM_NAVY_LIGHT: AppPalette = {
  accent: "#FF7A1A",
  action: "#1E2957",
  black: "#000000",
  canvas: "#F4F0E6",
  canvasRaised: "#F8F5EE",
  expense: "#BA2E14",
  income: "#0D6B4B",
  info: "#1E2957",
  line: "#D8D0C1",
  lineStrong: "#79809B",
  navigation: "#FAF7F1",
  onAccent: "#1F0D00",
  onAction: "#F9F7F2",
  onPrimary: "#F9F7F2",
  signalAmber: "#8E4F00",
  signalCyan: "#1E5678",
  signalMoss: "#0D6B4B",
  signalViolet: "#4F4194",
  surface: "#FAF7F1",
  surfacePressed: "#EAE3D3",
  surfaceRaised: "#FFFFFF",
  text: "#141C3D",
  textMuted: "#374373",
  textQuiet: "#4D5988",
  tint: "#141C3D",
  warning: "#8B4D00",
  white: "#FFFFFF",
};

const CREAM_NAVY_DARK: AppPalette = {
  accent: "#FF7A1A",
  action: "#FF7A1A",
  black: "#000000",
  canvas: "#0E142D",
  canvasRaised: "#121A38",
  expense: "#FF8C75",
  income: "#58E0AC",
  info: "#8EC3FF",
  line: "#2D3B70",
  lineStrong: "#6B7DC2",
  navigation: "#131B3A",
  onAccent: "#1F0D00",
  onAction: "#1F0D00",
  onPrimary: "#0E142D",
  signalAmber: "#FFB347",
  signalCyan: "#8EC3FF",
  signalMoss: "#58E0AC",
  signalViolet: "#C2B8FA",
  surface: "#161F42",
  surfacePressed: "#25346B",
  surfaceRaised: "#202C59",
  text: "#F4F0E6",
  textMuted: "#C3CCE8",
  textQuiet: "#A0ACD1",
  tint: "#F4F0E6",
  warning: "#FFB347",
  white: "#FFFFFF",
};

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "aqua-ocean": {
    defaultMode: "light",
    description: "Ice blue canvas, deep ocean structure, and crisp aqua green.",
    forceEffectsOff: false,
    id: "aqua-ocean",
    isDark: false,
    label: "Aqua Ocean",
    modes: { dark: AQUA_OCEAN_DARK, light: AQUA_OCEAN_LIGHT },
    palette: AQUA_OCEAN_LIGHT,
  },
  "bottle-bone": {
    defaultMode: "light",
    description: "Warm bone paper, deep bottle green, and vermilion cues.",
    forceEffectsOff: false,
    id: "bottle-bone",
    isDark: false,
    label: "Bottle & Bone",
    modes: { dark: BOTTLE_BONE_DARK, light: BOTTLE_BONE_LIGHT },
    palette: BOTTLE_BONE_LIGHT,
  },
  "spring-plum": {
    defaultMode: "light",
    description: "Butter cream surfaces, rich plum structure, and spring green.",
    forceEffectsOff: false,
    id: "spring-plum",
    isDark: false,
    label: "Spring Plum",
    modes: { dark: SPRING_PLUM_DARK, light: SPRING_PLUM_LIGHT },
    palette: SPRING_PLUM_LIGHT,
  },
  "ink-mint": {
    defaultMode: "dark",
    description: "Dark-led ink navy with cool mint and vibrant rose accents.",
    forceEffectsOff: false,
    id: "ink-mint",
    isDark: true,
    label: "Ink Mint",
    modes: { dark: INK_MINT_DARK, light: INK_MINT_LIGHT },
    palette: INK_MINT_DARK,
  },
  "coastal-coral": {
    defaultMode: "light",
    description: "Calm fog grey, ocean teal structure, and warm coral.",
    forceEffectsOff: false,
    id: "coastal-coral",
    isDark: false,
    label: "Coastal Coral",
    modes: { dark: COASTAL_CORAL_DARK, light: COASTAL_CORAL_LIGHT },
    palette: COASTAL_CORAL_LIGHT,
  },
  "mango-violet": {
    defaultMode: "light",
    description: "Mint tint canvas, deep purple hierarchy, and mango highlights.",
    forceEffectsOff: false,
    id: "mango-violet",
    isDark: false,
    label: "Mango Violet",
    modes: { dark: MANGO_VIOLET_DARK, light: MANGO_VIOLET_LIGHT },
    palette: MANGO_VIOLET_LIGHT,
  },
  "cream-navy": {
    defaultMode: "light",
    description: "Editorial cream, disciplined navy, and bright tangerine.",
    forceEffectsOff: false,
    id: "cream-navy",
    isDark: false,
    label: "Cream & Navy",
    modes: { dark: CREAM_NAVY_DARK, light: CREAM_NAVY_LIGHT },
    palette: CREAM_NAVY_LIGHT,
  },
};

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && value in THEMES;
}

export function resolveThemeVariant(
  themeId: ThemeId,
  colorMode: "auto" | "light" | "dark" | "system",
  systemScheme: "light" | "dark" | null | undefined,
): ThemeVariant {
  if (colorMode === "light" || colorMode === "dark") return colorMode;
  if (colorMode === "system" && (systemScheme === "light" || systemScheme === "dark")) {
    return systemScheme;
  }
  return THEMES[themeId].defaultMode;
}

function channel(value: number) {
  const unit = value / 255;
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string) {
  const clean = hex.replace("#", "");
  const red = Number.parseInt(clean.slice(0, 2), 16);
  const green = Number.parseInt(clean.slice(2, 4), 16);
  const blue = Number.parseInt(clean.slice(4, 6), 16);
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
}

/** WCAG 2.x contrast ratio between two #RRGGBB colours (1 to 21). */
export function contrastRatio(foreground: string, background: string) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
