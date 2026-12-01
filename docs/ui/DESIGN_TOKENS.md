# Design Tokens — Signature Ocean (7-Theme System)

**Source of Truth:**
- Palettes & contrast logic: [`src/theme/themes.ts`](../../src/theme/themes.ts)
- Font families: [`src/theme/font-families.ts`](../../src/theme/font-families.ts)
- Text scaling, color modes & background effects: [`src/theme/appearance-options.ts`](../../src/theme/appearance-options.ts)
- Spacing, radii, touch targets & motion: [`src/theme/tokens.ts`](../../src/theme/tokens.ts)
- Verification suite: [`tests/backend/theme.test.mjs`](../../tests/backend/theme.test.mjs) (80/80 tests passing)

---

## 1. Selectable Themes (7 Dual-Mode Palettes)

`DEFAULT_THEME_ID = "aqua-ocean"`. Six themes default to Light mode; `ink-mint` defaults to Dark mode (`defaultMode: "dark"`, `isDark: true`). Users can override mode via `COLOR_MODES`: `"auto"` (`Theme`), `"light"` (`Light`), `"dark"` (`Dark`), `"system"` (`System`).

| ID | Label | Default Mode | `forceEffectsOff` | Description |
|---|---|---|---|---|
| `aqua-ocean` | **Aqua Ocean** *(default)* | `light` | `false` | Ice blue canvas, deep ocean structure, and crisp aqua green. |
| `bottle-bone` | **Bottle & Bone** | `light` | `false` | Warm bone paper, deep bottle green, and vermilion cues. |
| `spring-plum` | **Spring Plum** | `light` | `false` | Butter cream surfaces, rich plum structure, and spring green. |
| `ink-mint` | **Ink Mint** | `dark` | `false` | Dark-led ink navy with cool mint and vibrant rose accents. |
| `coastal-coral` | **Coastal Coral** | `light` | `false` | Calm fog grey, ocean teal structure, and warm coral. |
| `mango-violet` | **Mango Violet** | `light` | `false` | Mint tint canvas, deep purple hierarchy, and mango highlights. |
| `cream-navy` | **Cream & Navy** | `light` | `false` | Editorial cream, disciplined navy, and bright tangerine. |

---

## 2. Token Role Definitions (`AppPalette`)

Every theme defines identical 27 `#RRGGBB` keys in both `modes.light` and `modes.dark`:

| Category | Tokens | Usage Contract |
|---|---|---|
| **Surfaces** | `canvas`, `canvasRaised`, `surface`, `surfaceRaised`, `surfacePressed`, `navigation` | Tonal elevation hierarchy without heavy shadows. `navigation` backs the bottom tab bar shell; `surfacePressed` gives tactile press fill. |
| **Typography Ink** | `text`, `textMuted`, `textQuiet`, `onPrimary` | `text` is primary ink (`>= 7:1` on all 5 surfaces). `textMuted` and `textQuiet` carry secondary copy and metadata (`>= 4.5:1` on all 5 surfaces). `onPrimary` sits on `text`-colored surfaces (`>= 7:1`). |
| **Borders & Tint** | `line`, `lineStrong`, `tint` | `line` for hairlines and row dividers; `lineStrong` for interactive borders (`>= 3.0:1` on `surface`); `tint` for subtle surface overlays. |
| **Action & Accent** | `action`, `onAction`, `accent`, `onAccent` | `action` is the primary branded CTA fill with `onAction` foreground (`>= 4.5:1`). `accent` is the 10% brief highlight fill with `onAccent` foreground (`>= 4.5:1`). |
| **Financial Semantics** | `income`, `expense`, `warning`, `info` | Strictly semantic (`>= 4.5:1` on all 5 surfaces). Always paired with `+`/`−`, icon, or text label—never color alone. |
| **Signal Traces** | `signalAmber`, `signalViolet`, `signalCyan`, `signalMoss` | 1px threads, edge marks, chart series, and swatch indicators (`>= 4.5:1` on all 5 surfaces). Never used as large card fills. |
| **Extremes** | `white`, `black` | `#FFFFFF` and `#000000` constants for scrims (`withAlpha(palette.black, ...)`) and pure highlights. |

---

## 3. Complete Light & Dark Palettes (All 7 Themes)

### 3.1 Aqua Ocean (`aqua-ocean` — Default)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#E5F0F8` / `#EDF5FB` | `#091826` / `#0D2033` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#F4F9FD` / `#FFFFFF` / `#D7E6F3` | `#102438` / `#16314B` / `#1B3B59` |
| `navigation` | `#F4F9FD` | `#0E2134` |
| `text` / `textMuted` / `textQuiet` | `#0D2338` / `#315270` / `#446582` | `#EBF4FB` / `#B6D2EA` / `#96B9D6` |
| `onPrimary` / `tint` | `#F5FAFF` / `#0D2338` | `#091826` / `#EBF4FB` |
| `line` / `lineStrong` | `#C2D7E8` / `#6B8FAD` | `#234768` / `#5B8DB8` |
| `action` / `onAction` | `#194B78` / `#F5FAFF` | `#2FD3A0` / `#06291F` |
| `accent` / `onAccent` | `#2FD3A0` / `#06291F` | `#2FD3A0` / `#06291F` |
| `income` / `expense` / `warning` / `info` | `#096D4D` / `#B52D24` / `#8C5004` / `#194B78` | `#5CE6B9` / `#FF857D` / `#F5BD56` / `#7DC7FA` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#8E5108` / `#4F3F9E` / `#194B78` / `#096D4D` | `#F0B663` / `#B8AEFA` / `#7DC7FA` / `#5CE6B9` |

### 3.2 Bottle & Bone (`bottle-bone`)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#EFE7DA` / `#F5EFE5` | `#081C15` / `#0C251C` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#F8F3EB` / `#FFFDF9` / `#E4D9C7` | `#0F2B21` / `#163B2E` / `#1B4637` |
| `navigation` | `#F8F3EB` | `#0D261D` |
| `text` / `textMuted` / `textQuiet` | `#0D261E` / `#2E4F44` / `#446459` | `#EFE7DA` / `#C2D4CA` / `#9DB7AA` |
| `onPrimary` / `tint` | `#F7F3EC` / `#0D261E` | `#081C15` / `#EFE7DA` |
| `line` / `lineStrong` | `#D4C8B4` / `#7A8980` | `#224B3C` / `#5B8E7A` |
| `action` / `onAction` | `#0F372B` / `#F7F3EC` | `#EFE7DA` / `#081C15` |
| `accent` / `onAccent` | `#E8392B` / `#1F0503` | `#E8392B` / `#180302` |
| `income` / `expense` / `warning` / `info` | `#0F6646` / `#B32419` / `#854F00` / `#1B5E6B` | `#5ADCA7` / `#FF847A` / `#F4B952` / `#7FD0DC` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#8C5006` / `#5E4388` / `#1B5E6B` / `#0F372B` | `#F0B65E` / `#C4B4F5` / `#7FD0DC` / `#5ADCA7` |

### 3.3 Spring Plum (`spring-plum`)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#F4EBCD` / `#F8F1DA` | `#1A0A18` / `#230F20` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#FAF5E4` / `#FFFDF6` / `#EBE0BC` | `#291226` / `#381B34` / `#401F3C` |
| `navigation` | `#FAF5E4` | `#241021` |
| `text` / `textMuted` / `textQuiet` | `#2C1128` / `#5B3254` / `#6D4466` | `#F4EBCD` / `#DDC9D8` / `#BFA2BA` |
| `onPrimary` / `tint` | `#FAF5E4` / `#2C1128` | `#1A0A18` / `#F4EBCD` |
| `line` / `lineStrong` | `#DCD0A8` / `#8B7184` | `#4A2745` / `#95678F` |
| `action` / `onAction` | `#481E41` / `#FAF5E4` | `#22C55E` / `#052612` |
| `accent` / `onAccent` | `#22C55E` / `#052612` | `#22C55E` / `#052612` |
| `income` / `expense` / `warning` / `info` | `#106E35` / `#AF2340` / `#854D00` / `#2C587A` | `#58E58B` / `#FF859E` / `#F5BC56` / `#85C7FA` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#8A4F04` / `#481E41` / `#2C587A` / `#106E35` | `#F5BC56` / `#E0AEEC` / `#85C7FA` / `#58E58B` |

### 3.4 Ink Mint (`ink-mint` — Dark-Led)
| Token | Dark (`defaultMode`) | Light |
|---|---|---|
| `canvas` / `canvasRaised` | `#12182B` / `#161F37` | `#EDF8F3` / `#F3FBF7` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#1A233D` / `#232F50` / `#29375E` | `#F7FCF9` / `#FFFFFF` / `#DBEFE5` |
| `navigation` | `#172038` | `#F7FCF9` |
| `text` / `textMuted` / `textQuiet` | `#ECFBF4` / `#A8F0D0` / `#9AB6CC` | `#12182B` / `#364463` / `#4E5D7C` |
| `onPrimary` / `tint` | `#12182B` / `#ECFBF4` | `#EDF8F3` / `#12182B` |
| `line` / `lineStrong` | `#2E3D64` / `#6C83BA` | `#C5DFD3` / `#6B8B80` |
| `action` / `onAction` | `#96ECC6` / `#0A1E17` | `#12182B` / `#EDF8F3` |
| `accent` / `onAccent` | `#FF3D8B` / `#1B030E` | `#FF3D8B` / `#1B030E` |
| `income` / `expense` / `warning` / `info` | `#96ECC6` / `#FF85B6` / `#F7BD56` / `#85C8FF` | `#096D46` / `#B91B5B` / `#884E00` / `#1B5685` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#F7BD56` / `#C6B6FF` / `#85C8FF` / `#96ECC6` | `#8A5000` / `#5A3F9E` / `#1B5685` / `#096D46` |

### 3.5 Coastal Coral (`coastal-coral`)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#E8ECEF` / `#EFF3F5` | `#0A1D1E` / `#0E2526` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#F5F7F9` / `#FFFFFF` / `#DCE3E7` | `#112B2C` / `#183B3D` / `#1E4648` |
| `navigation` | `#F5F7F9` | `#0F2829` |
| `text` / `textMuted` / `textQuiet` | `#0E2D2E` / `#315556` / `#466A6B` | `#E8ECEF` / `#B7D3D4` / `#94B7B8` |
| `onPrimary` / `tint` | `#F5F9F9` / `#0E2D2E` | `#0A1D1E` / `#E8ECEF` |
| `line` / `lineStrong` | `#C9D4DA` / `#6F888B` | `#234E50` / `#5B9294` |
| `action` / `onAction` | `#165C5D` / `#F5F9F9` | `#FF6A4D` / `#220803` |
| `accent` / `onAccent` | `#FF6A4D` / `#220803` | `#FF6A4D` / `#220803` |
| `income` / `expense` / `warning` / `info` | `#0C6B5A` / `#B52E14` / `#874E00` / `#165C5D` | `#5CE0C8` / `#FF927D` / `#F4BA54` / `#85D0DB` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#8A4F00` / `#5A4798` / `#165C5D` / `#0C6B5A` | `#F4BA54` / `#C2B4FA` / `#85D0DB` / `#5CE0C8` |

### 3.6 Mango Violet (`mango-violet`)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#DDF4E9` / `#E8F8F0` | `#140928` / `#1A0D33` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#EFFAF5` / `#FFFFFF` / `#CDEBD9` | `#20103D` / `#2D1854` / `#341C61` |
| `navigation` | `#EFFAF5` | `#1C0F36` |
| `text` / `textMuted` / `textQuiet` | `#220D42` / `#4A2E75` / `#5C4186` | `#EBF9F2` / `#CFC0EC` / `#B09AD8` |
| `onPrimary` / `tint` | `#F7F3FD` / `#220D42` | `#140928` / `#EBF9F2` |
| `line` / `lineStrong` | `#BAE0CD` / `#776798` | `#3C2469` / `#8261C4` |
| `action` / `onAction` | `#492085` / `#F7F3FD` | `#FFA62B` / `#211200` |
| `accent` / `onAccent` | `#FFA62B` / `#211200` | `#FFA62B` / `#211200` |
| `income` / `expense` / `warning` / `info` | `#096D46` / `#B52548` / `#854C00` / `#27538C` | `#64E3AE` / `#FF88A4` / `#FFA62B` / `#8BC5FF` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#884E00` / `#492085` / `#27538C` / `#096D46` | `#FFA62B` / `#CDBBFA` / `#8BC5FF` / `#64E3AE` |

### 3.7 Cream & Navy (`cream-navy`)
| Token | Light (`defaultMode`) | Dark |
|---|---|---|
| `canvas` / `canvasRaised` | `#F4F0E6` / `#F8F5EE` | `#0E142D` / `#121A38` |
| `surface` / `surfaceRaised` / `surfacePressed` | `#FAF7F1` / `#FFFFFF` / `#EAE3D3` | `#161F42` / `#202C59` / `#25346B` |
| `navigation` | `#FAF7F1` | `#131B3A` |
| `text` / `textMuted` / `textQuiet` | `#141C3D` / `#374373` / `#4D5988` | `#F4F0E6` / `#C3CCE8` / `#A0ACD1` |
| `onPrimary` / `tint` | `#F9F7F2` / `#141C3D` | `#0E142D` / `#F4F0E6` |
| `line` / `lineStrong` | `#D8D0C1` / `#79809B` | `#2D3B70` / `#6B7DC2` |
| `action` / `onAction` | `#1E2957` / `#F9F7F2` | `#FF7A1A` / `#1F0D00` |
| `accent` / `onAccent` | `#FF7A1A` / `#1F0D00` | `#FF7A1A` / `#1F0D00` |
| `income` / `expense` / `warning` / `info` | `#0D6B4B` / `#BA2E14` / `#8B4D00` / `#1E2957` | `#58E0AC` / `#FF8C75` / `#FFB347` / `#8EC3FF` |
| `signalAmber` / `signalViolet` / `signalCyan` / `signalMoss` | `#8E4F00` / `#4F4194` / `#1E5678` / `#0D6B4B` | `#FFB347` / `#C2B8FA` / `#8EC3FF` / `#58E0AC` |

*(Common endpoints across all 14 mode palettes: `white: "#FFFFFF"`, `black: "#000000"`.)*

### Verified WCAG Contrast Floors (`tests/backend/theme.test.mjs`)
- `text` on `canvas`, `canvasRaised`, `surface`, `surfaceRaised`, `navigation`: **>= 7.0:1**
- `textMuted` & `textQuiet` on all 5 surfaces: **>= 4.5:1**
- All 8 semantic/signal tokens (`signalAmber`, `signalViolet`, `signalCyan`, `signalMoss`, `income`, `expense`, `warning`, `info`) on all 5 surfaces: **>= 4.5:1**
- `onPrimary` on `text`: **>= 7.0:1**
- `onAction` on `action` & `onAccent` on `accent`: **>= 4.5:1**
- `lineStrong` on `surface`: **>= 3.0:1**

---

## 4. Typography Tokens

### Bundled Static Font Assets (`src/assets/fonts/`, loaded in `src/app/_layout.tsx` & `app.json`)
- **Bricolage Grotesque:** `BricolageGrotesque-Medium`, `BricolageGrotesque-SemiBold`, `BricolageGrotesque-Bold`
- **Instrument Sans:** `InstrumentSans-Regular`, `InstrumentSans-Medium`, `InstrumentSans-SemiBold`, `InstrumentSans-Bold`, `InstrumentSans-Italic`
- **Newsreader:** `Newsreader-Italic`
- **Atkinson Hyperlegible:** `AtkinsonHyperlegible` (`AtkinsonHyperlegible-Regular.ttf`), `AtkinsonHyperlegible-Bold`
- **Space Mono:** `SpaceMono` (`SpaceMono-Regular.ttf`), `SpaceMono-Bold`

### Selectable Font Presets (`DEFAULT_FONT_FAMILY_ID = "signature-ocean"`)
| ID | Label | `display` / `displayMedium` / `displayBold` | `body` / `bodyMedium` / `bodySemiBold` / `bodyBold` / `bodyItalic` | `editorialItalic` | `ledger` / `ledgerBold` |
|---|---|---|---|---|---|
| `signature-ocean` *(default)* | Signature Ocean | `BricolageGrotesque-SemiBold` / `Medium` / `Bold` | `InstrumentSans-Regular` / `Medium` / `SemiBold` / `Bold` / `Italic` | `Newsreader-Italic` | `InstrumentSans-Medium` / `SemiBold` |
| `clean` | Instrument Clean | `InstrumentSans-SemiBold` / `Medium` / `Bold` | `InstrumentSans-*` | `InstrumentSans-Italic` | `InstrumentSans-Medium` / `SemiBold` |
| `classic` | Editorial Classic | Platform serif (`Georgia` iOS/web, `serif` Android) | `InstrumentSans-*` | `Newsreader-Italic` | `SpaceMono` / `SpaceMono-Bold` |
| `readable` | Readable | `AtkinsonHyperlegible-Bold` | `AtkinsonHyperlegible` (`Bold` for `bodySemiBold`/`bodyBold`) | `Newsreader-Italic` | `AtkinsonHyperlegible` / `Bold` |
| `mono` | Ledger Mono | `BricolageGrotesque-SemiBold` / `Medium` / `Bold` | `InstrumentSans-*` | `Newsreader-Italic` | `SpaceMono` / `SpaceMono-Bold` |

### Readability Floor & Scaling (`src/theme/appearance-options.ts`)
- **Scales (`FONT_SCALES`):** `standard: 1`, `large: 1.15`, `larger: 1.3`, `largest: 1.5`.
- **`readableSize(size)` floor:** Sizes `< 18` are lifted by `READABLE_FLOOR` (`6–8 -> 11`, `9–10 -> 12`, `11 -> 13`, `12–13 -> 14`, `14 -> 15`, `15 -> 16`, `16 -> 17`, `17 -> 18`). No rendered text is ever `< 11px`.
- **Display Damping (`effectiveScale`):** `size >= 24` scales at `1 + (scale - 1) * 0.5`; `size >= 18` scales at `1 + (scale - 1) * 0.75`; `< 18` scales at full `scale`.
- **`scaleLineHeight(fontSize, lineHeight, scale)`:** Preserves proportional `lineHeight / fontSize` ratio.

---

## 5. Layout, Radii, Touch Targets & Motion Constants (`src/theme/tokens.ts`)

### Spacing (4/8 Scale)
| Key | `1` | `2` | `3` | `4` | `5` | `6` | `8` | `10` | `12` |
|---|---|---|---|---|---|---|---|---|---|
| **px/dp** | `4` | `8` | `12` | `16` | `20` | `24` | `32` | `40` | `48` |

### Radii (`borderCurve: "continuous"` on iOS)
| Role | `small` | `medium` | `large` | `sheet` | `round` |
|---|---|---|---|---|---|
| **px** | `10` | `14` | `20` | `26` | `999` |

### Touch Targets
- `touchTarget.min`: **`48`** (48dp minimum interactive height/width; extend smaller icons with `hitSlop`)
- `touchTarget.gap`: **`8`** (8dp minimum separation between interactive targets)

### Background Effects (`EFFECT_LEVELS`)
- `off`: `0` opacity
- `subtle` *(default)*: `0.18` opacity
- `full`: `0.35` opacity

### Motion Constants
| Token | Value | Purpose |
|---|---|---|
| `motion.press` | `90` ms | Immediate press-in / press-out transition |
| `motion.quick` | `160` ms | Toggles, chips, compact state changes |
| `motion.standard` | `240` ms | Confirmations, state panels, fades |
| `motion.sheet` | `320` ms | Modal/sheet perceived transition ceiling |
| `motion.effects` | `180` ms | Effects opacity changes |
| `motion.pressScale` | `0.97` | Tactile press-in scale |
| `motion.spring` | `{ dampingRatio: 1, duration: 280 }` | Critically damped default settle (no overshoot) |
| `motion.springGentle` | `{ dampingRatio: 0.92, duration: 320 }` | Gentle momentum settle for sheets/drawers |
