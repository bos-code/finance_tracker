# Design & Motion Research — Finance Tracker

**Scope:** Architecture, interaction, typography, and motion research informing the **Signature Ocean (Aqua Ocean + 7-theme)** redesign of `finance_tracker`.  
**Verification Policy:** Only sources directly inspected in this session (official docs, engineering write-ups, local skill standards, and indexed product references) are cited as verified. Login-gated or unindexed items are disclosed explicitly.

---

## 1. Verified References Studied

### Engineering & Platform Motion Documentation
1. **Software Mansion — Reanimated 4 Documentation** (`https://docs.swmansion.com/react-native-reanimated/`)
   - Requires React Native New Architecture (Fabric) and `react-native-worklets`.
   - Separates **declarative CSS Transitions & CSS Animations** (for state-driven button presses, toggles, and simple transitions) from **UI-thread Worklets** (`useSharedValue` + `useAnimatedStyle` + `Gesture` for continuous drag, scroll, and interruptible gestures).
   - Replaces legacy `runOnJS` with `scheduleOnRN` from `react-native-worklets`.
2. **Expo SDK — Haptics Documentation** (`https://docs.expo.dev/versions/latest/sdk/haptics/`)
   - `Haptics.selectionAsync()` for incremental steps (tab switches, pickers, segmented controls, appearance swatches).
   - `Haptics.impactAsync(Light | Medium | Heavy | Soft | Rigid)` for physical snaps, sheet detents, and heavy/destructive commits.
   - `Haptics.notificationAsync(Success | Warning | Error)` for async completion outcomes (saved transaction, validation/sync error).
   - Must fire inside direct user event handlers (never `useEffect` mount logic), pair with visual feedback (iOS Simulator lacks Taptic Engine; Low Power Mode and some Android devices suppress haptics).
3. **Apple Human Interface Guidelines — Motion (*Designing Fluid Interfaces*)**
   - **Zero-latency response:** feedback begins on press-in (`scale: 0.97`), not on release.
   - **1:1 direct manipulation & interruptibility:** gesture-driven views read live presentation values and carry release velocity into spring physics so users can grab and reverse mid-flight.
   - **Designer spring parameters:** critically damped (`dampingRatio: 1.0`) for default UI settles without distraction; mild overshoot (`dampingRatio: ~0.8`) reserved for momentum-driven throws/flicks.
4. **Material Design 3 — Motion Guidelines** (`https://m3.material.io/styles/motion/`)
   - Distinguishes **Standard** (utilitarian, crisp, minimal overshoot—appropriate for financial ledgers) from **Emphasized / Expressive** motion (reserved for focal hero moments).
   - Uses asymmetric enter/exit timing (fast take-off, soft deceleration; shorter exits than enters) and structured duration tiers (`200ms`, `300ms`, `500ms`).
5. **Emil Kowalski — Design Engineering, *7 Practical Animation Tips* / *Great Animations*, Vaul & Sonner** (`https://animations.dev`, `https://vaul.emilkowal.ski/`, `https://sonner.emilkowal.ski/`)
   - **Frequency gate:** actions triggered 100+ times/day (typing, scrolling, fast navigation) receive zero or near-imperceptible motion; occasional flows (sheets, confirmations) receive standard motion; rare milestones earn delight.
   - **Easing & timing:** strong custom `ease-out` curves for entering/exiting UI; **never `ease-in`** on UI triggers; keep routine UI transitions under `300ms`.
   - **Physical entrances:** start from `scale(0.90–0.97)` + `opacity: 0`—never `scale(0)`.
   - **Vaul drawer mechanics:** velocity-based dismissal (a quick flick dismisses regardless of drag distance) and boundary damping instead of hard walls.
   - **Sonner toast/feedback mechanics:** interruptible transitions rather than restarting keyframes; cohesive personality matched to the product.

### Product & Visual References
6. **Copilot Money**
   - Clean visual hierarchy anchored by top-level net worth / safe-to-spend metrics, smooth dynamic visualizations without clutter, rapid inline transaction categorization overrides, and full light/dark design-system parity.
7. **Monzo (Trends & Pots)**
   - Physical-envelope mental model (**Pots**) for savings goals, top-level "Spent Today / Left to Spend" clarity, instant transaction feed leading to contextual bottom sheets, and progressive disclosure of secondary controls.
8. **Wise**
   - Radical transparency in money movement: linear step progression, itemized upfront breakdowns before confirmation, and unambiguous currency/amount legibility (`tabular` figures).
9. **Dribbble Shot `25009671`** (*"Savings Interaction"* by Patryk Smolik for Riotters, indexed at `dribbble.com`)
   - Studied for goal/savings micro-interaction pacing and visual confirmation clarity.
10. **Unverified Dribbble Shot IDs (`27065297`, `27022310`, `25905410`)**
    - Referenced in initial project planning notes, but public web search indexing returned no accessible metadata or previews for these three IDs during this session. No unverified visual claims are drawn from them.

### Login-Gated Sources (Honest Disclosure)
- **Pinterest (`pinterest.com`):** Search results and board exploration require sign-in behind an immediate login wall. Unauthenticated Pinterest browsing was not performed; visual research relied on open documentation and verified product patterns above.

---

## 2. Insights Grouped by Design Decision

| Design Decision | Research Grounding | Application in `finance_tracker` |
|---|---|---|
| **Calm, Dual-Mode Coastal Palette System** | Copilot Money (dual-mode parity), Wise (trust through clarity), `mobile-taste` (anti-indigo-pipeline) | Replaced single-mode dark `#070707` Obsidian Thread with **Aqua Ocean** light-first default (`#E5F0F8` ice canvas, `#194B78` deep ocean action, `#2FD3A0` aqua accent) plus 6 curated dual-mode themes (7 total, each WCAG AA/AAA tested across Light & Dark). |
| **Role Separation: `action` vs. `accent` vs. Semantic** | Wise (clear CTA vs. status), `ui-ux-pro-max` (color-not-only), `impeccable` (`craft-floor.md`) | `action`/`onAction` carries primary branded CTAs; `accent`/`onAccent` is capped at ~10% brief highlight moments; `income`, `expense`, `warning`, `info` stay strictly semantic and always pair with sign (`+`/`−`), icon, or status text (`QUEUED`, `SYNCING`, `FAILED`, `CONFLICT`). |
| **Editorial + Tabular Typography** | Copilot Money & Wise (numeric precision), `mobile-taste` (fintech numeric clarity + Android `includeFontPadding`/explicit `lineHeight`) | Default **Signature Ocean** font set pairs **Bricolage Grotesque** (500/600/700 headings) with **Instrument Sans** (400/500/600/700 body & tabular figures) and selective **Newsreader Italic** (greetings/milestones). Bundled statically in `src/assets/fonts/` with 4 user-selectable scale steps and an 11px readability floor. |
| **Single Work Surface Over Card-Stack Clutter** | `anti-ui-slop`, `mobile-taste` (anti-card-stack), Monzo feed density | Ledger rows use hairline rules (`line`), 1px leading semantic edge marks, and right-aligned tabular figures rather than nested rounded cards or 40x40 pastel icon tiles. |
| **Bottom Sheets for Contextual Entry & Edits** | Monzo transaction sheets, Vaul drawer physics, `mobile-nav-plan` | Creation, category editing, receipt inspection, and appearance customization stay in sheets/modals with explicit close buttons (`X`/Cancel), safe-area bottom padding, and keyboard handling. |
| **48dp Touch Targets & 8dp Spacing Floor** | Material Design 3 / `ui-ux-pro-max` touch ergonomics, `mobile-taste` thumb zone | `touchTarget.min = 48` and `touchTarget.gap = 8` in `src/theme/tokens.ts`, backed by a `4/8` spacing scale (`4, 8, 12, 16, 20, 24, 32, 40, 48`). |

---

## 3. Motion Blueprint

All motion tokens live in `src/theme/tokens.ts` (`motion`) and run on the UI thread via Reanimated 4 + `react-native-worklets`, wrapped at root by `<ReducedMotionConfig mode={ReduceMotion.System} />` (`src/app/_layout.tsx`).

| Interaction / Surface | Frequency Tier | Purpose | Tool & Properties | Token / Curve / Spring | Haptic Cue (`expo-haptics`) | Reduced Motion Fallback |
|---|---|---|---|---|---|---|
| **Tab Switch (`FloatingTabBar` orbit)** | High (100+/day screen switches; occasional orbit glide) | Spatial consistency (peer indicator) | `useSharedValue` + `useAnimatedStyle` on `translateX` + `opacity` | `motion.spring` (`dampingRatio: 1, duration: 280`) — zero overshoot; tab scenes stay `animation: 'none'` | `Haptics.selectionAsync()` on tab change | Snap orbit immediately (`duration: 0` / instant `withTiming`) |
| **Pressable / `ActionButton` / `SegmentedControl`** | Tens of times/day | Immediate tactile feedback | Reanimated CSS transition or `Pressable` press-in `transform: [{ scale }]` + `opacity` | `motion.press` (`90ms`), `motion.pressScale` (`0.97`), strong `ease-out` | None on plain nav; `selectionAsync()` on segment/option pick | Keep subtle opacity/color shift; drop scale |
| **Toggle / Filter / Inline State Swap** | Tens of times/day | State indication | Reanimated CSS transition on `opacity` / `transform` / `backgroundColor` | `motion.quick` (`160ms`), `Easing.bezier(0.23, 1, 0.32, 1)` | `Haptics.selectionAsync()` | Instant or `120ms` opacity crossfade |
| **Bottom Sheet (`FinanceSheet`, `ReceiptSheet`)** | Occasional | Spatial continuity & context preservation | `Gesture.Pan()` + `useSharedValue` on `translateY` + scrim `opacity` (velocity **or** distance threshold) | `motion.sheet` (`320ms`) / `motion.springGentle` (`dampingRatio: 0.92, duration: 320`), `overshootClamping: true` | `Haptics.impactAsync(Light)` on snap/commit | Fade-only (`motion.quick`), no vertical slide |
| **Save / Error Confirmation (`SaveFeedback`)** | Rare / task completion | Outcome confirmation & delight | Reanimated `opacity` + `transform` (`scale` from `0.94`, never `0`) | `motion.standard` (`240ms`) + `motion.spring` (`dampingRatio: 1, duration: 280`) | `Haptics.notificationAsync(Success / Error)` | Opacity crossfade + immediate alert visibility |
| **Ambient `SignalThreads` Layer** | Passive background | Quiet atmosphere | Single `Animated.View` layer (`translateX`, `translateY`, `rotate`), opacity driven by user `effects` (`off` / `subtle` / `full`) | Slow drift (`14000ms` loop), `effects: 180ms` opacity transition | None | Stop loop (`phase = 0`), static hairline placement |
| **Virtualized List Rows (`LedgerEntryRow`)** | Scrolling (100+/day) | Scroll throughput | No unconditional `entering` animations on recycled rows | Instant render on UI scroll | None | Instant render |
