import type { CategoryRuleMatchType, TransactionType } from "@/contracts/backend";

export type StatementCategoryRuleInput = {
  category_id: string;
  is_active: boolean;
  match_type: CategoryRuleMatchType;
  pattern: string;
  priority: number;
  transaction_type: TransactionType | null;
};

export type LearnedCategoryFrequencies = Record<string, Record<string, number>>;

export type CategorizationSource =
  | "user_rule"
  | "learned"
  | "keyword"
  | "fallback";

export type CategorizationResult = {
  categoryId: string;
  matchedPattern: string | null;
  source: CategorizationSource;
};

const BUILTIN_STATEMENT_KEYWORDS: readonly {
  categoryId: string;
  keywords: readonly string[];
  type: TransactionType;
}[] = [
  {
    categoryId: "eat",
    keywords: [
      "chicken republic",
      "kfc",
      "dominos",
      "restaurant",
      "cafe",
      "bakery",
      "eatery",
      "lunch",
      "dinner",
      "breakfast",
    ],
    type: "Expenditure",
  },
  {
    categoryId: "market",
    keywords: ["shoprite", "spar", "supermarket", "grocery", "groceries", "market"],
    type: "Expenditure",
  },
  {
    categoryId: "transport",
    keywords: ["uber", "bolt", "indrive", "fare", "taxi", "transit", "bus"],
    type: "Expenditure",
  },
  {
    categoryId: "gasoline",
    keywords: ["fuel", "petrol", "diesel", "totalenergies", "mobil", "oando", "nnpc"],
    type: "Expenditure",
  },
  {
    categoryId: "electricity",
    keywords: ["ikeja electric", "eko electric", "ibedc", "phed", "aedc", "electricity", "prepaid meter"],
    type: "Expenditure",
  },
  {
    categoryId: "phone",
    keywords: ["mtn", "airtel", "glo", "9mobile", "airtime", "data bundle"],
    type: "Expenditure",
  },
  {
    categoryId: "utilities",
    keywords: ["water", "waste", "lawma", "dstv", "gotv", "internet", "spectranet", "starlink"],
    type: "Expenditure",
  },
  {
    categoryId: "health",
    keywords: ["pharmacy", "hospital", "clinic", "medical", "medplus", "health"],
    type: "Expenditure",
  },
  {
    categoryId: "school",
    keywords: ["tuition", "school", "university", "college", "academy"],
    type: "Expenditure",
  },
  {
    categoryId: "entertainment",
    keywords: ["netflix", "spotify", "cinema", "filmhouse", "imax"],
    type: "Expenditure",
  },
  {
    categoryId: "salary",
    keywords: ["salary", "payroll", "wages", "stipend", "paycheck"],
    type: "Revenue",
  },
  {
    categoryId: "investment",
    keywords: ["dividend", "interest", "treasury", "coupon", "yield"],
    type: "Revenue",
  },
  {
    categoryId: "rental",
    keywords: ["rent received", "lease income", "tenant"],
    type: "Revenue",
  },
];

function matchesRule(
  rule: StatementCategoryRuleInput,
  normalizedText: string,
  normalizedMerchant: string,
): boolean {
  const pattern = rule.pattern.trim().toLowerCase();
  if (!pattern) return false;

  if (rule.match_type === "exact") {
    return normalizedText === pattern || normalizedMerchant === pattern;
  }
  if (rule.match_type === "starts_with") {
    return (
      normalizedText.startsWith(pattern) ||
      normalizedMerchant.startsWith(pattern)
    );
  }
  return (
    normalizedText.includes(pattern) || normalizedMerchant.includes(pattern)
  );
}

/**
 * Builds merchant/narration -> category frequency counts from previously
 * confirmed user transactions so recurring merchants learn deterministically.
 */
export function buildLearnedCategoryMappings(
  transactions: readonly {
    category_id: string;
    deleted_at?: string | null;
    lifecycle?: string | null;
    note: string;
  }[],
): LearnedCategoryFrequencies {
  const counts: LearnedCategoryFrequencies = {};

  for (const tx of transactions) {
    if ((tx.deleted_at ?? null) !== null || tx.lifecycle === "deleted") continue;
    if (!tx.category_id || tx.category_id === "uncategorized") continue;
    const key = tx.note.toLowerCase().replace(/\s+/g, " ").trim();
    if (!key) continue;
    if (!counts[key]) counts[key] = {};
    counts[key][tx.category_id] = (counts[key][tx.category_id] ?? 0) + 1;
  }

  return counts;
}

export function categorizeStatementRow(params: {
  learnedMappings?: LearnedCategoryFrequencies;
  narration: string;
  normalizedMerchant: string;
  type: TransactionType;
  userRules?: readonly StatementCategoryRuleInput[];
}): CategorizationResult {
  const normalizedText = params.narration.toLowerCase().replace(/\s+/g, " ").trim();
  const normalizedMerchant = params.normalizedMerchant.toLowerCase().trim();

  // 1. User keyword rules always take priority over learned mappings.
  const activeRules = [...(params.userRules ?? [])]
    .filter(
      (rule) =>
        rule.is_active &&
        (rule.transaction_type === null || rule.transaction_type === params.type),
    )
    .sort((a, b) => a.priority - b.priority);

  for (const rule of activeRules) {
    if (matchesRule(rule, normalizedText, normalizedMerchant)) {
      return {
        categoryId: rule.category_id,
        matchedPattern: rule.pattern,
        source: "user_rule",
      };
    }
  }

  // 2. Learned confirmed category frequency mappings.
  if (params.learnedMappings) {
    const candidateKeys = [normalizedMerchant, normalizedText].filter(Boolean);
    for (const key of candidateKeys) {
      const freqMap = params.learnedMappings[key];
      if (!freqMap) continue;
      let bestCat: string | null = null;
      let bestCount = 0;
      for (const [catId, count] of Object.entries(freqMap).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        if (count > bestCount) {
          bestCount = count;
          bestCat = catId;
        }
      }
      if (bestCat) {
        return {
          categoryId: bestCat,
          matchedPattern: key,
          source: "learned",
        };
      }
    }
  }

  // 3. Deterministic built-in keyword rules.
  for (const entry of BUILTIN_STATEMENT_KEYWORDS) {
    if (entry.type !== params.type) continue;
    for (const kw of entry.keywords) {
      if (normalizedText.includes(kw) || normalizedMerchant.includes(kw)) {
        return {
          categoryId: entry.categoryId,
          matchedPattern: kw,
          source: "keyword",
        };
      }
    }
  }

  // 4. Explicit uncategorized fallback.
  return {
    categoryId: "uncategorized",
    matchedPattern: null,
    source: "fallback",
  };
}
