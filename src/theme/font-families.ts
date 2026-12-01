import { Platform } from "react-native";

import type { FontFamilyId } from "@/theme/appearance-options";

export type FontSet = {
  /** Page & hero headings (600 semibold). */
  display: string;
  /** Section headings (500 medium). */
  displayMedium: string;
  /** Bold display emphasis (700 bold). */
  displayBold: string;
  /** Body copy and form inputs (400 regular). */
  body: string;
  /** Medium UI labels (500 medium). */
  bodyMedium: string;
  /** Important labels and buttons (600 semibold). */
  bodySemiBold: string;
  /** Strong bold body emphasis (700 bold). */
  bodyBold: string;
  /** Body italic. */
  bodyItalic: string;
  /** Selective editorial italic for greetings and milestones. */
  editorialItalic: string;
  /** Numerical figures and small caps metadata (tabular-friendly). */
  ledger: string;
  /** Emphasized figures and labels. */
  ledgerBold: string;
};

const serif = Platform.select({
  android: "serif",
  default: "serif",
  ios: "Georgia",
  web: "Georgia, 'Times New Roman', serif",
});

export const BUNDLED_BRICOLAGE_MEDIUM = "BricolageGrotesque-Medium";
export const BUNDLED_BRICOLAGE_SEMIBOLD = "BricolageGrotesque-SemiBold";
export const BUNDLED_BRICOLAGE_BOLD = "BricolageGrotesque-Bold";

export const BUNDLED_INSTRUMENT_REGULAR = "InstrumentSans-Regular";
export const BUNDLED_INSTRUMENT_MEDIUM = "InstrumentSans-Medium";
export const BUNDLED_INSTRUMENT_SEMIBOLD = "InstrumentSans-SemiBold";
export const BUNDLED_INSTRUMENT_BOLD = "InstrumentSans-Bold";
export const BUNDLED_INSTRUMENT_ITALIC = "InstrumentSans-Italic";

export const BUNDLED_NEWSREADER_ITALIC = "Newsreader-Italic";

export const BUNDLED_MONO = "SpaceMono";
export const BUNDLED_MONO_BOLD = "SpaceMono-Bold";

export const BUNDLED_READABLE = "AtkinsonHyperlegible";
export const BUNDLED_READABLE_BOLD = "AtkinsonHyperlegible-Bold";

export const FONT_FAMILIES: Record<
  FontFamilyId,
  { label: string; description: string; fonts: FontSet }
> = {
  "signature-ocean": {
    description:
      "Bricolage Grotesque headings, Instrument Sans tabular figures, and Newsreader editorial italic.",
    fonts: {
      body: BUNDLED_INSTRUMENT_REGULAR,
      bodyBold: BUNDLED_INSTRUMENT_BOLD,
      bodyItalic: BUNDLED_INSTRUMENT_ITALIC,
      bodyMedium: BUNDLED_INSTRUMENT_MEDIUM,
      bodySemiBold: BUNDLED_INSTRUMENT_SEMIBOLD,
      display: BUNDLED_BRICOLAGE_SEMIBOLD,
      displayBold: BUNDLED_BRICOLAGE_BOLD,
      displayMedium: BUNDLED_BRICOLAGE_MEDIUM,
      editorialItalic: BUNDLED_NEWSREADER_ITALIC,
      ledger: BUNDLED_INSTRUMENT_MEDIUM,
      ledgerBold: BUNDLED_INSTRUMENT_SEMIBOLD,
    },
    label: "Signature Ocean",
  },
  clean: {
    description: "Instrument Sans throughout for crisp, quiet legibility.",
    fonts: {
      body: BUNDLED_INSTRUMENT_REGULAR,
      bodyBold: BUNDLED_INSTRUMENT_BOLD,
      bodyItalic: BUNDLED_INSTRUMENT_ITALIC,
      bodyMedium: BUNDLED_INSTRUMENT_MEDIUM,
      bodySemiBold: BUNDLED_INSTRUMENT_SEMIBOLD,
      display: BUNDLED_INSTRUMENT_SEMIBOLD,
      displayBold: BUNDLED_INSTRUMENT_BOLD,
      displayMedium: BUNDLED_INSTRUMENT_MEDIUM,
      editorialItalic: BUNDLED_INSTRUMENT_ITALIC,
      ledger: BUNDLED_INSTRUMENT_MEDIUM,
      ledgerBold: BUNDLED_INSTRUMENT_SEMIBOLD,
    },
    label: "Instrument Clean",
  },
  classic: {
    description: "Editorial serif headings paired with Instrument Sans body.",
    fonts: {
      body: BUNDLED_INSTRUMENT_REGULAR,
      bodyBold: BUNDLED_INSTRUMENT_BOLD,
      bodyItalic: BUNDLED_INSTRUMENT_ITALIC,
      bodyMedium: BUNDLED_INSTRUMENT_MEDIUM,
      bodySemiBold: BUNDLED_INSTRUMENT_SEMIBOLD,
      display: serif,
      displayBold: serif,
      displayMedium: serif,
      editorialItalic: BUNDLED_NEWSREADER_ITALIC,
      ledger: BUNDLED_MONO,
      ledgerBold: BUNDLED_MONO_BOLD,
    },
    label: "Editorial Classic",
  },
  readable: {
    description:
      "Atkinson Hyperlegible, designed so similar characters stay unmistakable.",
    fonts: {
      body: BUNDLED_READABLE,
      bodyBold: BUNDLED_READABLE_BOLD,
      bodyItalic: BUNDLED_READABLE,
      bodyMedium: BUNDLED_READABLE,
      bodySemiBold: BUNDLED_READABLE_BOLD,
      display: BUNDLED_READABLE_BOLD,
      displayBold: BUNDLED_READABLE_BOLD,
      displayMedium: BUNDLED_READABLE_BOLD,
      editorialItalic: BUNDLED_NEWSREADER_ITALIC,
      ledger: BUNDLED_READABLE,
      ledgerBold: BUNDLED_READABLE_BOLD,
    },
    label: "Readable",
  },
  mono: {
    description: "Bricolage headings with Space Mono tabular ledger figures.",
    fonts: {
      body: BUNDLED_INSTRUMENT_REGULAR,
      bodyBold: BUNDLED_INSTRUMENT_BOLD,
      bodyItalic: BUNDLED_INSTRUMENT_ITALIC,
      bodyMedium: BUNDLED_INSTRUMENT_MEDIUM,
      bodySemiBold: BUNDLED_INSTRUMENT_SEMIBOLD,
      display: BUNDLED_BRICOLAGE_SEMIBOLD,
      displayBold: BUNDLED_BRICOLAGE_BOLD,
      displayMedium: BUNDLED_BRICOLAGE_MEDIUM,
      editorialItalic: BUNDLED_NEWSREADER_ITALIC,
      ledger: BUNDLED_MONO,
      ledgerBold: BUNDLED_MONO_BOLD,
    },
    label: "Ledger Mono",
  },
};
