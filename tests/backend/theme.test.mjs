import assert from "node:assert/strict";
import test from "node:test";

import {
  COLOR_MODES,
  DEFAULT_FONT_FAMILY_ID,
  EFFECT_LEVELS,
  FONT_FAMILY_IDS,
  FONT_SCALES,
  effectsOpacity,
  fontScaleValue,
  isColorModeId,
  isEffectsLevel,
  isFontFamilyId,
  isFontScaleId,
  readableSize,
  scaleLineHeight,
  scaleText,
} from "../../src/theme/appearance-options.ts";
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_IDS,
  contrastRatio,
  isThemeId,
  resolveThemeVariant,
} from "../../src/theme/themes.ts";

const SURFACES = [
  "canvas",
  "canvasRaised",
  "surface",
  "surfaceRaised",
  "navigation",
];
const SIGNALS = [
  "signalAmber",
  "signalViolet",
  "signalCyan",
  "signalMoss",
  "income",
  "expense",
  "warning",
  "info",
];

test("the contrast helper matches the WCAG reference values", () => {
  assert.equal(contrastRatio("#000000", "#FFFFFF").toFixed(1), "21.0");
  assert.equal(contrastRatio("#777777", "#FFFFFF").toFixed(2), "4.48");
  assert.equal(contrastRatio("#FFFFFF", "#FFFFFF").toFixed(1), "1.0");
});

for (const id of THEME_IDS) {
  for (const mode of ["light", "dark"]) {
    const palette = THEMES[id].modes[mode];

    test(`${id} (${mode}): body text is at least 7:1 on every surface`, () => {
      for (const surface of SURFACES) {
        const ratio = contrastRatio(palette.text, palette[surface]);
        assert.ok(ratio >= 7, `text on ${surface} is ${ratio.toFixed(2)}`);
      }
    });

    test(`${id} (${mode}): muted and quiet text meet WCAG AA (4.5:1) on every surface`, () => {
      for (const surface of SURFACES) {
        for (const token of ["textMuted", "textQuiet"]) {
          const ratio = contrastRatio(palette[token], palette[surface]);
          assert.ok(ratio >= 4.5, `${token} on ${surface} is ${ratio.toFixed(2)}`);
        }
      }
    });

    test(`${id} (${mode}): every signal colour meets WCAG AA on every surface`, () => {
      for (const surface of SURFACES) {
        for (const token of SIGNALS) {
          const ratio = contrastRatio(palette[token], palette[surface]);
          assert.ok(ratio >= 4.5, `${token} on ${surface} is ${ratio.toFixed(2)}`);
        }
      }
    });

    test(`${id} (${mode}): primary, action, and accent fills meet WCAG AA contrast`, () => {
      assert.ok(
        contrastRatio(palette.onPrimary, palette.text) >= 7,
        `onPrimary on text is ${contrastRatio(palette.onPrimary, palette.text).toFixed(2)}`,
      );
      assert.ok(
        contrastRatio(palette.onAction, palette.action) >= 4.5,
        `onAction on action is ${contrastRatio(palette.onAction, palette.action).toFixed(2)}`,
      );
      assert.ok(
        contrastRatio(palette.onAccent, palette.accent) >= 4.5,
        `onAccent on accent is ${contrastRatio(palette.onAccent, palette.accent).toFixed(2)}`,
      );
      assert.ok(
        contrastRatio(palette.lineStrong, palette.surface) >= 3,
        `lineStrong on surface is ${contrastRatio(palette.lineStrong, palette.surface).toFixed(2)}`,
      );
    });

    test(`${id} (${mode}): every colour is a plain #RRGGBB value`, () => {
      for (const [token, value] of Object.entries(palette)) {
        assert.match(value, /^#[0-9A-Fa-f]{6}$/, token);
      }
    });
  }
}

test("Aqua Ocean is the default theme and all seven themes define matching tokens", () => {
  assert.equal(DEFAULT_THEME_ID, "aqua-ocean");
  assert.equal(THEME_IDS.length, 7);
  const reference = Object.keys(THEMES["aqua-ocean"].palette).sort();
  for (const id of THEME_IDS) {
    assert.deepEqual(Object.keys(THEMES[id].palette).sort(), reference, id);
    assert.deepEqual(Object.keys(THEMES[id].modes.light).sort(), reference, `${id} light`);
    assert.deepEqual(Object.keys(THEMES[id].modes.dark).sort(), reference, `${id} dark`);
  }
});

test("Ink Mint defaults dark and other six themes default light; system/manual modes resolve cleanly", () => {
  assert.equal(THEMES["ink-mint"].defaultMode, "dark");
  assert.equal(resolveThemeVariant("ink-mint", "auto", "light"), "dark");
  assert.equal(resolveThemeVariant("aqua-ocean", "auto", "dark"), "light");
  assert.equal(resolveThemeVariant("aqua-ocean", "dark", "light"), "dark");
  assert.equal(resolveThemeVariant("aqua-ocean", "system", "dark"), "dark");
});

test("no text is ever drawn smaller than 11 px, even for the tiniest design sizes", () => {
  for (let size = 1; size <= 60; size += 1) {
    assert.ok(readableSize(size) >= 11, `size ${size} -> ${readableSize(size)}`);
    assert.ok(scaleText(size, 1) >= 11, `scaled size ${size}`);
  }
});

test("readable size never shrinks a size, never reorders sizes, and leaves display type alone", () => {
  let previous = 0;
  for (let size = 6; size <= 60; size += 1) {
    const next = readableSize(size);
    assert.ok(next >= previous, `non-decreasing at ${size}`);
    if (size >= 11) assert.ok(next >= size, `${size} stays >= itself`);
    previous = next;
  }
  for (const size of [18, 24, 40, 44]) assert.equal(readableSize(size), size);
});

test("a bigger text setting never makes text smaller", () => {
  for (const size of [7, 9, 12, 15, 20, 28, 40]) {
    let last = 0;
    for (const { value } of FONT_SCALES) {
      const px = scaleText(size, value);
      assert.ok(px >= last, `size ${size} at ${value}`);
      last = px;
    }
  }
});

test("large headings grow less than body text so they still fit a phone", () => {
  const body = scaleText(14, 1.5) / readableSize(14);
  const display = scaleText(40, 1.5) / 40;
  assert.ok(display < body, `display x${display.toFixed(2)} vs body x${body.toFixed(2)}`);
  assert.ok(scaleText(40, 1.5) <= 40 * 1.3, "a 40 px heading stays under 52 px at the largest setting");
});

test("line height keeps the design's ratio to the font size", () => {
  const ratio = (fontSize, lineHeight, scale) =>
    scaleLineHeight(fontSize, lineHeight, scale) / scaleText(fontSize, scale);
  for (const scale of [1, 1.15, 1.3, 1.5]) {
    assert.ok(Math.abs(ratio(15, 22, scale) - 22 / 15) < 0.06, `15/22 at ${scale}`);
    assert.ok(Math.abs(ratio(28, 34, scale) - 34 / 28) < 0.06, `28/34 at ${scale}`);
  }
  assert.equal(scaleLineHeight(undefined, 20, 1.5), 30);
});

test("option ids are validated so a bad saved value cannot break the UI", () => {
  assert.equal(isThemeId("aqua-ocean"), true);
  assert.equal(isThemeId("obsidian"), false);
  assert.equal(isThemeId("nope"), false);
  assert.equal(isThemeId(undefined), false);
  assert.equal(isColorModeId("auto"), true);
  assert.equal(isColorModeId("system"), true);
  assert.equal(isColorModeId("midnight"), false);
  assert.equal(COLOR_MODES.length, 4);
  assert.equal(isFontScaleId("large"), true);
  assert.equal(isFontScaleId("huge"), false);
  assert.equal(DEFAULT_FONT_FAMILY_ID, "signature-ocean");
  assert.equal(FONT_FAMILY_IDS.includes("signature-ocean"), true);
  assert.equal(isFontFamilyId("readable"), true);
  assert.equal(isFontFamilyId("comic"), false);
  assert.equal(isEffectsLevel("subtle"), true);
  assert.equal(isEffectsLevel("loud"), false);
  assert.equal(fontScaleValue("standard"), 1);
  assert.ok(fontScaleValue("largest") > fontScaleValue("larger"));
});

test("background effects: off is invisible and subtle is much quieter than full", () => {
  assert.equal(effectsOpacity("off"), 0);
  assert.ok(effectsOpacity("subtle") <= 0.25);
  assert.ok(effectsOpacity("full") > effectsOpacity("subtle"));
  assert.equal(EFFECT_LEVELS.length, 3);
});
