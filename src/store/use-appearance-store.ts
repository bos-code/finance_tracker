import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  DEFAULT_COLOR_MODE_ID,
  DEFAULT_EFFECTS_LEVEL,
  DEFAULT_FONT_FAMILY_ID,
  DEFAULT_FONT_SCALE_ID,
  isColorModeId,
  isEffectsLevel,
  isFontFamilyId,
  isFontScaleId,
  type ColorModeId,
  type EffectsLevel,
  type FontFamilyId,
  type FontScaleId,
} from "@/theme/appearance-options";
import { DEFAULT_THEME_ID, isThemeId, type ThemeId } from "@/theme/themes";

type AppearanceState = {
  themeId: ThemeId;
  colorMode: ColorModeId;
  fontFamilyId: FontFamilyId;
  fontScaleId: FontScaleId;
  effects: EffectsLevel;
  setThemeId: (themeId: ThemeId) => void;
  setColorMode: (colorMode: ColorModeId) => void;
  setFontFamilyId: (fontFamilyId: FontFamilyId) => void;
  setFontScaleId: (fontScaleId: FontScaleId) => void;
  setEffects: (effects: EffectsLevel) => void;
  reset: () => void;
};

const DEFAULTS = {
  colorMode: DEFAULT_COLOR_MODE_ID,
  effects: DEFAULT_EFFECTS_LEVEL,
  fontFamilyId: DEFAULT_FONT_FAMILY_ID,
  fontScaleId: DEFAULT_FONT_SCALE_ID,
  themeId: DEFAULT_THEME_ID,
} as const;

export function migrateLegacyAppearance(saved: Record<string, unknown>) {
  const next = { ...saved };

  if (!isThemeId(next.themeId)) {
    const legacyTheme = typeof next.themeId === "string" ? next.themeId : "";
    if (legacyTheme === "obsidian") {
      next.themeId = "aqua-ocean";
      if (!isColorModeId(next.colorMode)) next.colorMode = "dark";
    } else if (legacyTheme === "daylight") {
      next.themeId = "aqua-ocean";
      if (!isColorModeId(next.colorMode)) next.colorMode = "light";
    } else if (legacyTheme === "midnight") {
      next.themeId = "ink-mint";
      if (!isColorModeId(next.colorMode)) next.colorMode = "dark";
    } else if (legacyTheme === "contrast") {
      next.themeId = "ink-mint";
      if (!isColorModeId(next.colorMode)) next.colorMode = "dark";
      next.effects = "off";
    } else {
      next.themeId = DEFAULT_THEME_ID;
    }
  }

  if (!isFontFamilyId(next.fontFamilyId)) {
    const legacyFont = typeof next.fontFamilyId === "string" ? next.fontFamilyId : "";
    next.fontFamilyId =
      legacyFont === "obsidian" ? "classic" : DEFAULT_FONT_FAMILY_ID;
  }

  return next;
}

// Static web rendering has no storage; hydrate straight to the defaults.
const noStorage = {
  getItem: async () => null,
  removeItem: async () => undefined,
  setItem: async () => undefined,
};

const storage =
  Platform.OS === "web" && typeof window === "undefined"
    ? noStorage
    : AsyncStorage;

export const useAppearanceStore = create<AppearanceState>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      reset: () => set({ ...DEFAULTS }),
      setColorMode: (colorMode) => set({ colorMode }),
      setEffects: (effects) => set({ effects }),
      setFontFamilyId: (fontFamilyId) => set({ fontFamilyId }),
      setFontScaleId: (fontScaleId) => set({ fontScaleId }),
      setThemeId: (themeId) => set({ themeId }),
    }),
    {
      merge: (persisted, current) => {
        const raw = (persisted ?? {}) as Record<string, unknown>;
        const migrated = migrateLegacyAppearance(raw);
        return {
          ...current,
          colorMode: isColorModeId(migrated.colorMode)
            ? migrated.colorMode
            : current.colorMode,
          effects: isEffectsLevel(migrated.effects)
            ? migrated.effects
            : current.effects,
          fontFamilyId: isFontFamilyId(migrated.fontFamilyId)
            ? migrated.fontFamilyId
            : current.fontFamilyId,
          fontScaleId: isFontScaleId(migrated.fontScaleId)
            ? migrated.fontScaleId
            : current.fontScaleId,
          themeId: isThemeId(migrated.themeId)
            ? migrated.themeId
            : current.themeId,
        };
      },
      migrate: (persisted) =>
        migrateLegacyAppearance((persisted ?? {}) as Record<string, unknown>),
      name: "finance-tracker-appearance",
      partialize: (state) => ({
        colorMode: state.colorMode,
        effects: state.effects,
        fontFamilyId: state.fontFamilyId,
        fontScaleId: state.fontScaleId,
        themeId: state.themeId,
      }),
      storage: createJSONStorage(() => storage),
      version: 2,
    },
  ),
);

/** True once saved appearance settings have been read, so the first paint is right. */
export function useAppearanceHydrated() {
  const [hydrated, setHydrated] = useState(() =>
    useAppearanceStore.persist.hasHydrated(),
  );

  useEffect(() => {
    if (useAppearanceStore.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    return useAppearanceStore.persist.onFinishHydration(() => setHydrated(true));
  }, []);

  return hydrated;
}
