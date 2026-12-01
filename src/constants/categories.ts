import type {
  TransactionType,
  WorkspaceCategoryContract,
} from "../contracts/backend.ts";

export type Category = {
  id: string;
  label: string;
  icon: string;
  color: string;
  isCustom?: boolean;
  isArchived?: boolean;
  type?: TransactionType;
};

export const UNCATEGORIZED_CATEGORY_ID = "uncategorized";

export const UNCATEGORIZED_CATEGORY: Category = {
  id: UNCATEGORIZED_CATEGORY_ID,
  label: "Uncategorized",
  icon: "tag-outline",
  color: "#64748b",
};

export const EXPENDITURE_CATEGORIES: Category[] = [
  { id: "market", label: "Market", icon: "store", color: "#f43f5e" },
  {
    id: "eat",
    label: "Eat & drink",
    icon: "silverware-fork-knife",
    color: "#f59e0b",
  },
  {
    id: "transport",
    label: "Transport",
    icon: "bus",
    color: "#14b8a6",
  },
  {
    id: "shopping",
    label: "Shopping",
    icon: "cart-outline",
    color: "#3b82f6",
  },
  {
    id: "gasoline",
    label: "Gasoline",
    icon: "gas-station",
    color: "#0ea5e9",
  },
  { id: "house", label: "House", icon: "home-outline", color: "#a855f7" },
  {
    id: "electricity",
    label: "Electricity",
    icon: "lightning-bolt",
    color: "#eab308",
  },
  {
    id: "utilities",
    label: "Utilities",
    icon: "water-outline",
    color: "#06b6d4",
  },
  {
    id: "phone",
    label: "Phone & data",
    icon: "cellphone",
    color: "#22c55e",
  },
  {
    id: "health",
    label: "Health",
    icon: "medical-bag",
    color: "#ef4444",
  },
  {
    id: "school",
    label: "School",
    icon: "school-outline",
    color: "#6366f1",
  },
  {
    id: "entertainment",
    label: "Entertainment",
    icon: "movie-open-outline",
    color: "#ec4899",
  },
  {
    id: "credit",
    label: "Credit card",
    icon: "credit-card-outline",
    color: "#06b6d4",
  },
];

export const REVENUE_CATEGORIES: Category[] = [
  { id: "salary", label: "Salary", icon: "cash", color: "#22c55e" },
  {
    id: "business",
    label: "Business",
    icon: "briefcase-outline",
    color: "#3b82f6",
  },
  {
    id: "freelance",
    label: "Freelance",
    icon: "laptop",
    color: "#8b5cf6",
  },
  {
    id: "investment",
    label: "Investment",
    icon: "chart-line",
    color: "#f59e0b",
  },
  { id: "gift", label: "Gift", icon: "gift-outline", color: "#f43f5e" },
  {
    id: "rental",
    label: "Rental",
    icon: "home-city-outline",
    color: "#0ea5e9",
  },
  {
    id: "bonus",
    label: "Bonus",
    icon: "star-circle-outline",
    color: "#eab308",
  },
  {
    id: "other_rev",
    label: "Other",
    icon: "dots-horizontal-circle-outline",
    color: "#64748b",
  },
];

/** Lookup map combining built-in lists plus the uncategorized fallback. */
export const ALL_CATEGORIES: Record<string, Category> = Object.fromEntries(
  [
    ...EXPENDITURE_CATEGORIES,
    ...REVENUE_CATEGORIES,
    UNCATEGORIZED_CATEGORY,
  ].map((category) => [category.id, category]),
);

function fromWorkspaceRow(row: WorkspaceCategoryContract): Category {
  return {
    color: row.signal_color,
    icon: row.icon_name,
    id: row.category_id,
    isArchived: row.is_archived,
    isCustom: !ALL_CATEGORIES[row.category_id],
    label: row.label,
    type: row.type,
  };
}

/**
 * Merges built-in categories for `type` with persisted workspace categories,
 * preserving built-in IDs and always including the `uncategorized` fallback.
 */
export function mergeWorkspaceCategories(
  type: TransactionType,
  workspaceCategories: readonly WorkspaceCategoryContract[] = [],
  options: { includeArchived?: boolean; includeUncategorized?: boolean } = {},
): Category[] {
  const { includeArchived = false, includeUncategorized = true } = options;
  const builtins =
    type === "Revenue" ? REVENUE_CATEGORIES : EXPENDITURE_CATEGORIES;
  const overrides = new Map<string, WorkspaceCategoryContract>();

  for (const row of workspaceCategories) {
    overrides.set(row.category_id, row);
  }

  const merged: Category[] = [];
  const seen = new Set<string>();

  for (const base of builtins) {
    seen.add(base.id);
    const override = overrides.get(base.id);
    if (override) {
      if (override.is_archived && !includeArchived) continue;
      merged.push(fromWorkspaceRow({ ...override, type }));
    } else {
      merged.push({ ...base, type });
    }
  }

  for (const row of workspaceCategories) {
    if (seen.has(row.category_id)) continue;
    if (row.category_id === UNCATEGORIZED_CATEGORY_ID) continue;
    if (row.type !== type) continue;
    if (row.is_archived && !includeArchived) continue;
    seen.add(row.category_id);
    merged.push(fromWorkspaceRow(row));
  }

  if (includeUncategorized) {
    const uncategorizedOverride = overrides.get(UNCATEGORIZED_CATEGORY_ID);
    merged.push(
      uncategorizedOverride
        ? {
            ...fromWorkspaceRow(uncategorizedOverride),
            isArchived: false,
            type,
          }
        : { ...UNCATEGORIZED_CATEGORY, type },
    );
  }

  return merged;
}

/** Builds a lookup map of built-in + workspace categories by ID. */
export function buildCategoryLookup(
  workspaceCategories: readonly WorkspaceCategoryContract[] = [],
): Record<string, Category> {
  const lookup: Record<string, Category> = { ...ALL_CATEGORIES };
  for (const row of workspaceCategories) {
    lookup[row.category_id] = fromWorkspaceRow(row);
  }
  lookup[UNCATEGORIZED_CATEGORY_ID] ??= UNCATEGORIZED_CATEGORY;
  return lookup;
}

/** Resolves a category by ID from merged/workspace categories, defaulting to Uncategorized. */
export function resolveCategory(
  categoryId: string | null | undefined,
  categoriesOrLookup?: readonly Category[] | Record<string, Category>,
): Category {
  const normalizedId = categoryId?.trim();
  if (!normalizedId) return UNCATEGORIZED_CATEGORY;

  if (Array.isArray(categoriesOrLookup)) {
    const found = categoriesOrLookup.find(
      (category) => category.id === normalizedId,
    );
    if (found) return found;
  } else if (categoriesOrLookup && normalizedId in categoriesOrLookup) {
    return (categoriesOrLookup as Record<string, Category>)[normalizedId];
  }

  return ALL_CATEGORIES[normalizedId] ?? UNCATEGORIZED_CATEGORY;
}

/** Generates a safe lowercase category_id slug for new custom categories. */
export function createCustomCategoryId(label: string): string {
  const stem = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${stem || "custom"}_${suffix}`;
}
