import {
  createContext,
  useContext,
  useMemo,
  type PropsWithChildren,
} from "react";
import { useColorScheme } from "react-native";

import { useAppearanceStore } from "@/store/use-appearance-store";
import {
  DEFAULT_COLOR_MODE_ID,
  DEFAULT_EFFECTS_LEVEL,
  DEFAULT_FONT_FAMILY_ID,
  DEFAULT_FONT_SCALE_ID,
  effectsOpacity,
  fontScaleValue,
  scaleLineHeight,
  scaleText,
  type ColorModeId,
  type EffectsLevel,
  type FontFamilyId,
  type FontScaleId,
} from "@/theme/appearance-options";
import { FONT_FAMILIES, type FontSet } from "@/theme/font-families";
import {
  DEFAULT_THEME_ID,
  THEMES,
  isThemeId,
  resolveThemeVariant,
  type AppPalette,
  type ThemeId,
  type ThemeVariant,
} from "@/theme/themes";

export type AppTheme = {
  id: ThemeId;
  colorMode: ColorModeId;
  resolvedMode: ThemeVariant;
  isDark: boolean;
  palette: AppPalette;
  fonts: FontSet;
  fontFamilyId: FontFamilyId;
  fontScaleId: FontScaleId;
  fontScale: number;
  /** The effects level actually in force (a theme may force it off). */
  effects: EffectsLevel;
  effectsOpacity: number;
  /** Font size for a design size: lifts tiny text, then applies the user's scale. */
  fs: (size: number) => number;
  /** Line height that follows `fs`. Pass the design font size when known. */
  lh: (fontSize: number | undefined, lineHeight: number) => number;
};

export function buildTheme({
  colorMode = DEFAULT_COLOR_MODE_ID,
  effects,
  fontFamilyId,
  fontScaleId,
  systemScheme,
  themeId,
}: {
  colorMode?: ColorModeId;
  effects: EffectsLevel;
  fontFamilyId: FontFamilyId;
  fontScaleId: FontScaleId;
  systemScheme?: "light" | "dark" | null;
  themeId: ThemeId;
}): AppTheme {
  const safeThemeId = isThemeId(themeId) ? themeId : DEFAULT_THEME_ID;
  const definition = THEMES[safeThemeId];
  const resolvedMode = resolveThemeVariant(safeThemeId, colorMode, systemScheme);
  const palette = definition.modes[resolvedMode];
  const fontScale = fontScaleValue(fontScaleId);
  const effectiveEffects: EffectsLevel = definition.forceEffectsOff
    ? "off"
    : effects;
  const safeFontFamilyId =
    fontFamilyId in FONT_FAMILIES ? fontFamilyId : DEFAULT_FONT_FAMILY_ID;

  return {
    colorMode,
    effects: effectiveEffects,
    effectsOpacity: effectsOpacity(effectiveEffects),
    fontFamilyId: safeFontFamilyId,
    fontScale,
    fontScaleId,
    fonts: FONT_FAMILIES[safeFontFamilyId].fonts,
    fs: (size) => scaleText(size, fontScale),
    id: safeThemeId,
    isDark: resolvedMode === "dark",
    lh: (fontSize, lineHeight) => scaleLineHeight(fontSize, lineHeight, fontScale),
    palette,
    resolvedMode,
  };
}

const DEFAULT_THEME: AppTheme = buildTheme({
  colorMode: DEFAULT_COLOR_MODE_ID,
  effects: DEFAULT_EFFECTS_LEVEL,
  fontFamilyId: DEFAULT_FONT_FAMILY_ID,
  fontScaleId: DEFAULT_FONT_SCALE_ID,
  themeId: DEFAULT_THEME_ID,
});

const ThemeContext = createContext<AppTheme>(DEFAULT_THEME);

export function ThemeProvider({ children }: PropsWithChildren) {
  const systemScheme = useColorScheme();
  const themeId = useAppearanceStore((state) => state.themeId);
  const colorMode = useAppearanceStore((state) => state.colorMode);
  const fontFamilyId = useAppearanceStore((state) => state.fontFamilyId);
  const fontScaleId = useAppearanceStore((state) => state.fontScaleId);
  const effects = useAppearanceStore((state) => state.effects);

  const theme = useMemo(
    () =>
      buildTheme({
        colorMode,
        effects,
        fontFamilyId,
        fontScaleId,
        systemScheme,
        themeId,
      }),
    [colorMode, effects, fontFamilyId, fontScaleId, systemScheme, themeId],
  );

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

/**
 * Builds a component's StyleSheet from the current theme. Pass a module-level
 * factory (`const createStyles = (theme: AppTheme) => StyleSheet.create({...})`)
 * so the styles are rebuilt only when the theme changes.
 */
export function useStyles<T>(factory: (theme: AppTheme) => T): T {
  const theme = useTheme();
  return useMemo(() => factory(theme), [factory, theme]);
}
