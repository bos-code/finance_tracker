# Finance Tracker Design System — Signature Ocean

**Status:** Binding frontend direction  
**Updated:** 2026-11-28  
**Default Theme:** `aqua-ocean` (Aqua Ocean, light-first) · **Default Font Set:** `signature-ocean`  
**Token & Research Companion Docs:**
- [`docs/ui/DESIGN_TOKENS.md`](../../docs/ui/DESIGN_TOKENS.md)
- [`docs/ui/DESIGN_RESEARCH.md`](../../docs/ui/DESIGN_RESEARCH.md)
- [`docs/ui/SKILLS_USED.md`](../../docs/ui/SKILLS_USED.md)

## Product character

Finance Tracker is a calm, editorial personal ledger: high-clarity, architectural, and quietly tactile. It replaces cold dark-only monochrome (`Obsidian Thread`) with **Aqua Ocean** as the signature default—ice-blue canvas, deep ocean structure, crisp aqua highlights, and seven user-selectable light/dark themes—without slipping into generic fintech gradients, bento card stacks, or toy gamification.

## Color rule

Each theme separates **structural surfaces**, **primary action (`action`/`onAction`)**, **brief highlight accent (`accent`/`onAccent`, ≤10% of the viewport)**, **semantic financial cues (`income`, `expense`, `warning`, `info`)**, and **thin signal traces (`signalAmber`, `signalViolet`, `signalCyan`, `signalMoss`)**.

Default (`aqua-ocean` light) anchor tokens:

| Role | Token | Light Value | Dark Value |
|---|---|---|---|
| Canvas | `canvas` | `#E5F0F8` | `#091826` |
| Raised canvas | `canvasRaised` | `#EDF5FB` | `#0D2033` |
| Surface | `surface` | `#F4F9FD` | `#102438` |
| Raised surface | `surfaceRaised` | `#FFFFFF` | `#16314B` |
| Pressed surface | `surfacePressed` | `#D7E6F3` | `#1B3B59` |
| Navigation shell | `navigation` | `#F4F9FD` | `#0E2134` |
| Primary text | `text` | `#0D2338` | `#EBF4FB` |
| Muted / Quiet text | `textMuted` / `textQuiet` | `#315270` / `#446582` | `#B6D2EA` / `#96B9D6` |
| Line / Strong line | `line` / `lineStrong` | `#C2D7E8` / `#6B8FAD` | `#234768` / `#5B8DB8` |
| Primary CTA (`action` / `onAction`) | `action` / `onAction` | `#194B78` / `#F5FAFF` | `#2FD3A0` / `#06291F` |
| Brief highlight (`accent` / `onAccent`) | `accent` / `onAccent` | `#2FD3A0` / `#06291F` | `#2FD3A0` / `#06291F` |
| Income / Expense | `income` / `expense` | `#096D4D` / `#B52D24` | `#5CE6B9` / `#FF857D` |
| Warning / Info | `warning` / `info` | `#8C5004` / `#194B78` | `#F5BD56` / `#7DC7FA` |

All 7 selectable themes (`aqua-ocean`, `bottle-bone`, `spring-plum`, `ink-mint` dark-led, `coastal-coral`, `mango-violet`, `cream-navy`) ship complete Light and Dark palettes verified by `tests/backend/theme.test.mjs`:
- `text` meets **7.0:1** on every surface (`canvas`, `canvasRaised`, `surface`, `surfaceRaised`, `navigation`).
- `textMuted`, `textQuiet`, and all 8 semantic/signal tokens meet **4.5:1** on every surface.
- `onAction`/`action` and `onAccent`/`accent` meet **4.5:1**; `onPrimary`/`text` meets **7.0:1**; `lineStrong`/`surface` meets **3.0:1**.

### Signal & accent restraint

- Signal colors (`signalAmber`, `signalViolet`, `signalCyan`, `signalMoss`) and `accent` appear only as 1–2px thread lines, edge rails, active orbit borders, status marks, and brief ~10% highlights.
- Never flood whole dashboards, transaction feeds, or navigation chrome with saturated accent fills.
- Components must read colors from `useTheme()` / `useStyles()`, never hardcoded hex strings or legacy `tailwind.config.js` literals.

## Composition & Spacing

- Prefer vertical rails, ledger rows, hairline section dividers (`line`), and calm whitespace over card mosaics.
- Use the `4/8` spacing scale from `src/theme/tokens.ts`: `4, 8, 12, 16, 20, 24, 32, 40, 48`.
- Use one continuous radius family (`tokens.ts` `radii`): `small: 10`, `medium: 14`, `large: 20`, `sheet: 26`, `round: 999`.
- Use tonal elevation (`canvas` → `surface` → `surfaceRaised`) and `1px` borders before shadows. When shadows are necessary, pair iOS `shadow*` with static Android `elevation`.

## Typography

Default preset: **Signature Ocean** (`signature-ocean`, bundled statically in `src/assets/fonts/`):
- **Display:** `BricolageGrotesque-Medium` (500), `BricolageGrotesque-SemiBold` (600, `display`), `BricolageGrotesque-Bold` (700)
- **Body & Tabular Ledger:** `InstrumentSans-Regular` (400), `InstrumentSans-Medium` (500, `ledger`), `InstrumentSans-SemiBold` (600, `ledgerBold`), `InstrumentSans-Bold` (700), `InstrumentSans-Italic`
- **Selective Editorial Italic:** `Newsreader-Italic` (greetings and key milestones only)
- **User-Selectable Alternatives:** `clean` (Instrument Clean), `classic` (Editorial Classic), `readable` (`AtkinsonHyperlegible`), `mono` (`SpaceMono` ledger).
- **Readability & Dynamic Type:** `readableSize()` enforces an `11px` floor; display text (`>= 18px` / `>= 24px`) scales more gently than body text via `scaleText()` and `scaleLineHeight()`.

## Navigation

- Five tab destinations: **Home**, **Ledger**, **Goals**, **Insights**, **Profile** (`src/navigation/bottom-tabs-navigator.tsx`).
- Floating bar (`FloatingTabBar`) sits on `palette.navigation` with safe-area bottom padding, visible one-word labels, `48dp` minimum touch targets, and a moving orbit indicator (`transform` + `opacity` only, snapping immediately under reduced motion).
- Tab transitions remain peer switches (no horizontal sliding between tabs).

## Motion & Haptics

Defined in `src/theme/tokens.ts` (`motion`) and governed by `<ReducedMotionConfig mode={ReduceMotion.System} />` (`src/app/_layout.tsx`):
- **Press feedback:** `motion.press` (`90ms`), `motion.pressScale` (`0.97`), paired with opacity feedback on press-in (`src/components/ui/pressable.tsx`).
- **Quick / Standard transitions:** `motion.quick` (`160ms`), `motion.standard` (`240ms`), strong `ease-out` (never `ease-in` on UI).
- **Springs:** `motion.spring` (`{ dampingRatio: 1, duration: 280 }`) for crisp critically damped settles; `motion.springGentle` (`{ dampingRatio: 0.92, duration: 320 }`) and `motion.sheet` (`320ms`) for sheets/drawers.
- **Physical entrances:** start from `scale(0.92–0.97)` + `opacity: 0`—never `scale(0)`.
- **UI-thread only:** Reanimated 4 worklets / CSS transitions on `transform` and `opacity` only. Never `setState` on scroll/gesture frames, never `runOnJS` (use `scheduleOnRN`), never animate `BlurView` intensity or Android `elevation`.
- **Haptics (`expo-haptics`):** `selectionAsync` for pickers/segments/tabs, `impactAsync` (`Light`/`Medium`) for snaps/commits, `notificationAsync` (`Success`/`Error`) for outcomes; always paired with visual state and never fired on passive mount/scroll.
- **Reduced motion:** stops `SignalThreads` ambient loops, snaps navigation orbit, drops translation/scale motion while retaining clarifying opacity/color state transitions.

## Component rules

- **Touch targets:** minimum `48x48dp` (`touchTarget.min: 48`) with minimum `8dp` separation (`touchTarget.gap: 8`), using `hitSlop` on compact glyphs.
- **Buttons:** primary CTA uses `palette.action` / `palette.onAction` (`minHeight: 52`); secondary uses `surface` / transparent with `lineStrong` border; destructive uses quiet surface + `palette.expense` text/signal.
- **Ledger rows:** horizontal structure, leading 1px semantic signal, right-aligned tabular amounts, and explicit text labels for `CONFLICT`, `FAILED`, `LOCAL`, `QUEUED`, and `SYNCING`.
- **Sheets & modals:** `FinanceSheet` / `ReceiptSheet` respect `useSafeAreaInsets()`, pixel-capped max height, explicit close affordance (`X` / Cancel), and keyboard avoidance.
- **Icons:** `@expo/vector-icons` (`MaterialCommunityIcons`) only.

## Forbidden patterns

- Generic indigo/violet (`#6366F1` / `#8B5CF6`) gradient templates
- Card-stack mosaics or 40x40 pastel icon-chip rows
- `scale(0)` entrances or `ease-in` UI triggers
- Hardcoded hex colors in screens/components outside `src/theme/themes.ts`
- Unconditional `entering` animations inside virtualized list items
- Icon-only bottom navigation or emoji product icons
- Silent OCR/AI edits to confirmed financial records or hidden offline/failed sync states

## Delivery checklist

- [ ] All 7 themes (Light & Dark) pass `tests/backend/theme.test.mjs` WCAG AA/AAA checks
- [ ] Primary CTAs use `action`/`onAction` and brief highlights stay ≤10% using `accent`/`onAccent`
- [ ] Typography loads bundled static `.ttf` weights pre-splash and honors `FONT_SCALES`
- [ ] All interactive controls meet `48dp` min touch target and `8dp` gap
- [ ] Motion uses `tokens.ts` constants on the UI thread with `ReduceMotion.System` support
- [ ] Loading, empty, error, offline, syncing, and review states are explicit and accessible
- [ ] Long lists are virtualized and no content sits obscured behind the bottom tab bar
- [ ] TypeScript, lint (`pnpm lint`), and backend theme tests pass
