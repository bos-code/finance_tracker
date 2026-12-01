# UI/UX Skills Used & React Native Adaptation Notes

**Project:** `finance_tracker` (Expo SDK 54 / React Native 0.81.5 / Expo Router 6 / Reanimated 4)  
**Design System:** Signature Ocean (Aqua Ocean default + 7 dual-mode WCAG AA themes)

## 1. Installed Skills Inspected (Exact Local Paths)

| Skill | Local Path | Role in This Redesign |
|---|---|---|
| `ui-ux-pro-max` | `C:\Users\chide\.gemini\config\skills\ui-ux-pro-max\SKILL.md` | Foundation architecture, WCAG 2.2 AA contrast & target rules, semantic token taxonomy, form/feedback/navigation standards |
| `impeccable` | `C:\Users\chide\.gemini\config\skills\impeccable\SKILL.md` | `Operate` surface discipline, quality floor (`reference\craft-floor.md`), technical audit & polish criteria |
| `design-taste-frontend` | `C:\Users\chide\.gemini\config\skills\design-taste-frontend\SKILL.md` | Anti-template visual direction & surface separation (marketing vs. product UI) |
| `anti-ui-slop` | `C:\Users\chide\.gemini\config\skills\anti-ui-slop\SKILL.md` | Anti-slop filter, required state coverage (loading/empty/error/offline/syncing), native iOS conventions (`reference\ios.md`) |
| `animate-expo` | `C:\Users\chide\.gemini\config\skills\animate-expo\SKILL.md` (`RECIPES.md`) | React Native / Reanimated 4 / Gesture Handler / `expo-haptics` build sequence, UI-thread rules, spring parameters |
| `react-native-best-practices` | `C:\Users\chide\.agents\skills\react-native-best-practices\SKILL.md` | FPS & re-render discipline, bundle hygiene, virtualization, React Compiler / Hermes guidance |
| `vercel-react-native-skills` | `C:\Users\chide\.agents\skills\vercel-react-native-skills\SKILL.md` | List performance, GPU-only animated properties (`transform`, `opacity`), `Pressable`, safe areas, React Compiler shared-value rules |
| `apple-design` | `C:\Users\chide\.gemini\config\skills\apple-design\SKILL.md` | Fluid Interfaces: zero-latency press-in feedback, interruptible springs, velocity handoff, critically damped (`dampingRatio: 1`) defaults |
| `emil-design-eng` | `C:\Users\chide\.gemini\config\skills\emil-design-eng\SKILL.md` | Animation frequency gating, sub-300ms UI timings, strong custom `ease-out` curves, `scale(0.95–0.97)` entrances (never `scale(0)`), velocity-driven sheet dismissal |
| `review-animations` | `C:\Users\chide\.gemini\config\skills\review-animations\SKILL.md` (`STANDARDS.md`) | Ten non-negotiable motion standards, escalation triggers, asymmetric enter/exit review checks |
| `mobile-taste` | `C:\Users\chide\.agents\skills\mobile-taste\SKILL.md` | RN/Expo anti-default discipline (anti-indigo-gradient, anti-icon-chip-row, anti-card-stack, safe-area & keyboard hygiene) |
| `mobile-design-system` | `C:\Users\chide\.agents\skills\mobile-design-system\SKILL.md` | Dual-mode semantic token design, Dynamic Type bounds, cross-platform elevation discipline |
| `mobile-design-review` | `C:\Users\chide\.agents\skills\mobile-design-review\SKILL.md` | Static + live audit rubric, Trunk Test, regression checks, honest device verification disclosure |
| `mobile-nav-plan` | `C:\Users\chide\.agents\skills\mobile-nav-plan\SKILL.md` | Route architecture, tab vs. push vs. sheet vs. modal decision boundaries |
| `mobile-redesign-screen` | `C:\Users\chide\.agents\skills\mobile-redesign-screen\SKILL.md` | Safe incremental screen modernization without breaking routes, token contracts, or learned gestures |
| `creating-reanimated-animations` | `C:\Users\chide\.agents\skills\creating-reanimated-animations\SKILL.md` | Reanimated v4 setup (`react-native-worklets`), CSS transitions/animations API, `Extrapolation.CLAMP`, `useReducedMotion` |
| `frontend-design` (repo-local) | `C:\Users\chide\.gemini\antigravity\scratch\finance_tracker\.agent\skills\frontend-design.md` | Workspace-local aesthetic direction & anti-slop guardrails |

## 2. Coordination Rules Followed

Governed by `C:\Users\chide\.gemini\config\rules\ui-ux-skills-coordination.md`:

1. **User Brief & Existing Product Identity Win:** The Aqua Ocean default + 7 selectable light/dark themes, bundled typography (`Bricolage Grotesque`, `Instrument Sans`, `Newsreader Italic`, `Atkinson Hyperlegible`, `Space Mono`), and 5-tab ledger IA take precedence over generic skill defaults.
2. **Surface Scope Separation (`Operate` vs. `Persuade`):** `finance_tracker` is an `Operate` / `Read` native mobile app. Architecture, tokens, and accessibility follow `ui-ux-pro-max`, `mobile-taste`, and `impeccable`; `design-taste-frontend`'s one-section-per-screen marketing cadence and `starter.html` kit are intentionally excluded.
3. **Anti-Slop + Audit De-duplication:** `anti-ui-slop` acts as the drafting filter (no card-stack mosaics, no icon-chip rows, full loading/empty/error/offline/syncing state coverage); `impeccable` (`craft-floor.md`) governs contrast, spacing rhythm, and final polish.
4. **Single Icon Family & No Emoji Icons:** Standardized on `@expo/vector-icons` (`MaterialCommunityIcons`). Emojis are forbidden as product UI icons.
5. **Palette & Theme Discipline:** Avoids generic `#6366F1`/`#8B5CF6` indigo-gradient fintech templates; each of the 7 themes is verified across Light and Dark modes (`tests/backend/theme.test.mjs`, 80/80 passing).
6. **Reduced Motion:** `ReducedMotionConfig mode={ReduceMotion.System}` wraps the root in `src/app/_layout.tsx` and animated components check `useReducedMotion()`.
7. **Windows Invocation Notes:** Local Python/Node/launcher paths follow the rule's Windows guidance (`python`, `impeccable.cmd`, `node`).

## 3. Web-to-React-Native Adaptations

Web-centric guidelines in `emil-design-eng`, `apple-design`, `review-animations`, `impeccable`, and `ui-ux-pro-max` were translated to Expo / React Native 0.81.5 as follows:

| Web Concept | React Native / Expo Adaptation in `finance_tracker` |
|---|---|
| CSS `:hover` / `@media (hover: hover)` | Removed as primary affordance; replaced by immediate press-in feedback (`motion.press: 90`, `motion.pressScale: 0.97`) via `src/components/ui/pressable.tsx` (which resolves function-form `style` props to work around NativeWind v4 issue #847). |
| CSS transitions, `@starting-style`, WAAPI | Implemented with `react-native-reanimated` `~4.1.1` + `react-native-worklets` `0.5.1` on the UI thread (`useSharedValue` + `useAnimatedStyle` + `withSpring`/`withTiming`, or Reanimated 4 CSS transitions for state toggles). Never core `Animated` or `setState` per frame. |
| `@media (prefers-reduced-motion: reduce)` | Global `<ReducedMotionConfig mode={ReduceMotion.System} />` in `src/app/_layout.tsx` plus `useReducedMotion()` in `FloatingTabBar` and `SignalThreads` (snaps navigation orbit, stops ambient loops, preserves opacity/color state cues). |
| CSS `clamp()` & `rem` Dynamic Type | Implemented in `src/theme/appearance-options.ts` via `readableSize()` (11px minimum floor), `scaleText()` (full scaling under 18px, 75% slope at 18–23px, 50% slope at 24px+ so headings fit narrow phones), and `scaleLineHeight()`. |
| Web `box-shadow` & `backdrop-filter: blur()` | Borders (`line`, `lineStrong`) and tonal surface hierarchy (`canvas` → `surface` → `surfaceRaised`) replace heavy shadows. Where shadows appear (`SaveFeedback`), `shadow*` and Android `elevation` are paired and static—never animated per frame. |
| `100vh`, `position: fixed`, CSS Grid | Replaced with `SafeAreaView` / `useSafeAreaInsets()`, `KeyboardAvoidingView`, `useWindowDimensions()` pixel caps (`FinanceSheet` `maxHeight: Math.round(windowHeight * 0.92)`), Flexbox + `gap`, and virtualized lists for histories. |
| Web 24px pointer targets | Upgraded to mobile touch targets: `touchTarget.min = 48` (`48dp`), `touchTarget.gap = 8` (`8dp`), with `hitSlop` on compact chrome controls. |
| Web `cursor: pointer` / browser focus rings | Replaced with `accessibilityRole`, `accessibilityLabel`, `accessibilityState`, and visible pressed/selected borders (`borderWidth: 2`, `palette.text` / `palette.action`). |

## 4. Broken `_shared` References & Codebase Gaps Discovered

### Missing `_shared` Skill Directory
All five `mobile-*` skills under `C:\Users\chide\.agents\skills\` (`mobile-taste`, `mobile-design-system`, `mobile-design-review`, `mobile-nav-plan`, `mobile-redesign-screen`) reference sibling relative paths that **do not exist on disk**:
- `../_shared/references/navigation.md`
- `../_shared/references/skeletons.md`
- `../_shared/references/tells.md`
- `../_shared/references/versions.md`
- `../_shared/references/review-rubric.md`
- `../_shared/references/redesign-protocol.md`
- `../_shared/blocks/<category>/<name>.md`

Verification via `Test-Path` confirmed both `C:\Users\chide\.agents\skills\_shared` and `C:\Users\chide\.gemini\config\skills\_shared` are `False`.  
**Resolution:** Consulted the inline sections of `mobile-taste\SKILL.md`, `mobile-design-system\SKILL.md`, `animate-expo\SKILL.md` + `RECIPES.md`, `review-animations\STANDARDS.md`, `react-native-best-practices\SKILL.md`, and `vercel-react-native-skills\SKILL.md` directly instead of assuming missing `_shared` files.

### Codebase Gaps Observed During Inspection
1. **Unwired New Tokens (`action`, `accent`, `tokens.ts`):** `src/theme/themes.ts` defines `action`/`onAction` and `accent`/`onAccent` on all 7 palettes, and `src/theme/tokens.ts` exports `spacing`, `radii`, `touchTarget`, and `motion`. However, a repo scan across `src/` shows `palette.action`, `palette.accent`, and `@/theme/tokens` are not yet consumed by screen/UI components (`ActionButton` still sets `primary` to `palette.text` / `palette.onPrimary`, and `AppButton` in `src/components/common/app-button.tsx` still uses hardcoded Tailwind classes `bg-blue-700` / `bg-slate-400`).
2. **Legacy `tailwind.config.js` Palette:** `tailwind.config.js` still carries legacy `brand` / `surface: "#0b1220"` hex values while active theming runs via `ThemeProvider` and `useStyles`.
3. **Component Motion & Touch-Target Parity:**
   - `FinanceSheet` (`src/components/finance/finance-sheet.tsx`) uses RN `Modal` with `animationType="slide"` and a `38x38` close button (`hitSlop={8}` gives `54x54` effective hit area) rather than a gesture-driven Reanimated sheet with velocity dismissal.
   - `SaveFeedback` (`src/components/ui/save-feedback.tsx`) still animates `iconScale` from `0` (violating the `scale(0.9–0.97)` anti-from-nowhere rule) and uses `fs(7)`/`fs(6)` design inputs (lifted to `11px` by `readableSize()`, which masks intent in code).
   - `FloatingTabBar` (`src/components/navigation/floating-tab-bar.tsx`) hardcodes `palette.signalViolet` on `activeOrbit` border rather than `palette.action` or theme-coherent orbit styling, and uses `withSpring` with `mass/damping/stiffness` instead of the `motion.spring` tokens in `src/theme/tokens.ts`.
4. **Font Path Location:** Bundled `.ttf` files live in `src/assets/fonts/` (loaded via `../assets/fonts/...` in `src/app/_layout.tsx` and `./src/assets/fonts/...` in `app.json`), not a root `assets/fonts/` directory.
