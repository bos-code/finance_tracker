import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import {
  buildCategoryLookup,
  mergeWorkspaceCategories,
  type Category,
} from "@/constants/categories";
import type {
  BackendErrorCode,
  FinancialAccountContract,
  FinancialAccountType,
  ProfileContract,
  TransactionType,
  WorkspaceCategoryContract,
  WorkspaceContract,
} from "@/contracts/backend";
import { createSessionEpochTracker } from "@/features/auth/session-guard";
import {
  PREVIEW_ACCOUNT,
  PREVIEW_PROFILE,
  PREVIEW_WORKSPACE,
} from "@/fixtures/preview-workspace";
import { useAuth } from "@/hooks/use-auth";
import { toBackendError } from "@/services/backend/errors";
import {
  getCachedWorkspace,
  setCachedWorkspace,
} from "@/services/offline/workspace-cache";
import { supabaseUpdateUserSettings } from "@/services/supabase/auth-service";
import {
  archiveFinancialAccount,
  createFinancialAccount,
  getFinanceWorkspace,
  setPersonalWorkspaceCurrency,
  updateFinancialAccount,
  upsertWorkspaceCategory,
  type FinanceWorkspaceBootstrap,
} from "@/services/supabase/workspace-service";
import { CURRENCY_OPTIONS, useAppStore } from "@/store/use-app-store";

export type CreateAccountInput = {
  accountType?: FinancialAccountType;
  currencyCode?: string;
  name: string;
  openingBalance?: number;
  setDefault?: boolean;
};

export type UpdateAccountInput = {
  accountId: string;
  accountType?: FinancialAccountType;
  name?: string;
  openingBalance?: number;
  setDefault?: boolean;
};

export type SaveWorkspaceCategoryInput = {
  categoryId: string;
  iconName: string;
  isArchived?: boolean;
  label: string;
  signalColor: string;
  type: TransactionType;
};

type WorkspaceContextValue = {
  accounts: FinancialAccountContract[];
  activeAccount: FinancialAccountContract | null;
  archiveAccount: (accountId: string) => Promise<void>;
  categoriesById: Record<string, Category>;
  categoriesForType: (
    type: TransactionType,
    options?: { includeArchived?: boolean },
  ) => Category[];
  createAccount: (input: CreateAccountInput) => Promise<FinancialAccountContract>;
  errorCode: BackendErrorCode | null;
  isLoading: boolean;
  profile: ProfileContract | null;
  refresh: () => Promise<void>;
  saveWorkspaceCategories: (
    type: TransactionType,
    categories: Category[],
  ) => Promise<void>;
  saveWorkspaceCategory: (
    input: SaveWorkspaceCategoryInput,
  ) => Promise<WorkspaceCategoryContract>;
  selectAccount: (accountId: string) => Promise<void>;
  selectedAccountId: string | null;
  setBaseCurrency: (currencyCode: string) => Promise<void>;
  updateAccount: (input: UpdateAccountInput) => Promise<FinancialAccountContract>;
  workspace: WorkspaceContract | null;
  workspaceCategories: WorkspaceCategoryContract[];
};

const previewBootstrap: FinanceWorkspaceBootstrap = {
  accounts: [PREVIEW_ACCOUNT],
  categories: [],
  profile: PREVIEW_PROFILE,
  workspace: PREVIEW_WORKSPACE,
};
const EMPTY_ACCOUNTS: FinancialAccountContract[] = [];
const EMPTY_CATEGORIES: WorkspaceCategoryContract[] = [];

function selectedAccountStorageKey(userId: string, workspaceId: string) {
  return `@finance-tracker/workspace/v1/selected-account/${userId}/${workspaceId}`;
}

async function readSelectedAccountId(userId: string, workspaceId: string) {
  try {
    return await AsyncStorage.getItem(
      selectedAccountStorageKey(userId, workspaceId),
    );
  } catch {
    return null;
  }
}

async function writeSelectedAccountId(
  userId: string,
  workspaceId: string,
  accountId: string,
) {
  try {
    await AsyncStorage.setItem(
      selectedAccountStorageKey(userId, workspaceId),
      accountId,
    );
  } catch {
    // Selection persistence failure should not block the active session.
  }
}

export const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(
  undefined,
);

export function WorkspaceProvider({ children }: PropsWithChildren) {
  const { user } = useAuth();
  const userId = user?.uid ?? null;
  const [bootstrap, setBootstrap] = useState<FinanceWorkspaceBootstrap | null>(
    UI_PREVIEW_ENABLED ? previewBootstrap : null,
  );
  const [selectedAccountIdState, setSelectedAccountIdState] = useState<
    string | null
  >(UI_PREVIEW_ENABLED ? PREVIEW_ACCOUNT.id : null);
  const [isLoading, setIsLoading] = useState(!UI_PREVIEW_ENABLED);
  const [errorCode, setErrorCode] = useState<BackendErrorCode | null>(null);
  const [epochTracker] = useState(() => createSessionEpochTracker(userId));

  const scopedBootstrap = useMemo(
    () =>
      bootstrap &&
      userId &&
      bootstrap.profile.id === userId &&
      bootstrap.workspace.owner_user_id === userId
        ? bootstrap
        : null,
    [bootstrap, userId],
  );

  const applyBootstrap = useCallback(
    async (
      next: FinanceWorkspaceBootstrap,
      epoch: number,
      targetUserId: string,
    ) => {
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      if (
        next.profile.id !== targetUserId ||
        next.workspace.owner_user_id !== targetUserId
      ) {
        return;
      }
      setBootstrap(next);

      const storedAccountId = await readSelectedAccountId(
        targetUserId,
        next.workspace.id,
      );
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      const activeAccounts = next.accounts.filter((a) => !a.is_archived);
      const validStored = activeAccounts.find((a) => a.id === storedAccountId);
      const fallback =
        validStored ??
        activeAccounts.find((a) => a.is_default) ??
        activeAccounts[0] ??
        null;
      setSelectedAccountIdState(fallback?.id ?? null);

      const currency = CURRENCY_OPTIONS.find(
        (option) => option.code === next.workspace.default_currency,
      );
      if (currency && epochTracker.isActive(epoch, targetUserId)) {
        await useAppStore.getState().setCurrency(currency);
      }
    },
    [epochTracker],
  );

  const refresh = useCallback(async () => {
    const targetUserId = userId;
    const epoch = epochTracker.advance(targetUserId);

    if (!targetUserId) {
      setBootstrap(null);
      setSelectedAccountIdState(null);
      setErrorCode(null);
      setIsLoading(false);
      return;
    }
    if (UI_PREVIEW_ENABLED) {
      await applyBootstrap(previewBootstrap, epoch, targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      setErrorCode(null);
      setIsLoading(false);
      return;
    }

    setErrorCode(null);
    setIsLoading(true);
    try {
      const next = await getFinanceWorkspace(targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      await applyBootstrap(next, epoch, targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      void setCachedWorkspace(targetUserId, next).catch(() => {
        console.warn("[workspace] Could not refresh the local workspace cache.");
      });
      setErrorCode(null);
    } catch (error) {
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      const backendError = toBackendError(error);
      const cached = await getCachedWorkspace(targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      if (cached) await applyBootstrap(cached, epoch, targetUserId);
      else setBootstrap(null);
      if (epochTracker.isActive(epoch, targetUserId)) {
        setErrorCode(backendError.code);
      }
    } finally {
      if (epochTracker.isActive(epoch, targetUserId)) {
        setIsLoading(false);
      }
    }
  }, [applyBootstrap, epochTracker, userId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void refresh();
    });
    return () => {
      active = false;
      epochTracker.advance(null);
    };
  }, [epochTracker, refresh]);

  const persistBootstrapUpdate = useCallback(
    async (
      next: FinanceWorkspaceBootstrap,
      targetUserId: string,
      epoch: number,
    ) => {
      await applyBootstrap(next, epoch, targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;
      if (!UI_PREVIEW_ENABLED) {
        void setCachedWorkspace(targetUserId, next).catch(() => {
          console.warn("[workspace] Could not refresh the local workspace cache.");
        });
      }
    },
    [applyBootstrap, epochTracker],
  );

  const selectAccount = useCallback(
    async (accountId: string) => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) return;
      const exists = currentBootstrap.accounts.some(
        (account) => !account.is_archived && account.id === accountId,
      );
      if (!exists) return;
      setSelectedAccountIdState(accountId);
      await writeSelectedAccountId(
        targetUserId,
        currentBootstrap.workspace.id,
        accountId,
      );
    },
    [scopedBootstrap, userId],
  );

  const createAccount = useCallback(
    async (input: CreateAccountInput): Promise<FinancialAccountContract> => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }

      const trimmedName = input.name.trim();
      if (!trimmedName) {
        throw new Error("Enter an account name.");
      }
      const nowIso = new Date().toISOString();
      const created: FinancialAccountContract = UI_PREVIEW_ENABLED
        ? {
            account_type: input.accountType ?? "custom",
            created_at: nowIso,
            currency_code:
              input.currencyCode ?? currentBootstrap.workspace.default_currency,
            id: `preview-account-${Date.now().toString(36)}`,
            is_archived: false,
            is_default: Boolean(input.setDefault),
            name: trimmedName,
            opening_balance: input.openingBalance ?? 0,
            owner_user_id: targetUserId,
            updated_at: nowIso,
            workspace_id: currentBootstrap.workspace.id,
          }
        : await createFinancialAccount({
            accountType: input.accountType,
            currencyCode: input.currencyCode,
            name: trimmedName,
            openingBalance: input.openingBalance,
            setDefault: input.setDefault,
            workspaceId: currentBootstrap.workspace.id,
          });

      const nextAccounts = [
        ...currentBootstrap.accounts.map((account) =>
          created.is_default ? { ...account, is_default: false } : account,
        ),
        created,
      ];
      await writeSelectedAccountId(
        targetUserId,
        currentBootstrap.workspace.id,
        created.id,
      );
      await persistBootstrapUpdate(
        { ...currentBootstrap, accounts: nextAccounts },
        targetUserId,
        epoch,
      );
      return created;
    },
    [epochTracker, persistBootstrapUpdate, scopedBootstrap, userId],
  );

  const updateAccount = useCallback(
    async (input: UpdateAccountInput): Promise<FinancialAccountContract> => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }

      const existing = currentBootstrap.accounts.find(
        (account) => account.id === input.accountId,
      );
      if (!existing) {
        throw new Error("Account not found.");
      }

      const updated: FinancialAccountContract = UI_PREVIEW_ENABLED
        ? {
            ...existing,
            account_type: input.accountType ?? existing.account_type,
            is_default: input.setDefault ? true : existing.is_default,
            name: input.name?.trim() || existing.name,
            opening_balance:
              input.openingBalance ?? existing.opening_balance,
            updated_at: new Date().toISOString(),
          }
        : await updateFinancialAccount({
            accountId: input.accountId,
            accountType: input.accountType,
            name: input.name,
            openingBalance: input.openingBalance,
            setDefault: input.setDefault,
          });

      const nextAccounts = currentBootstrap.accounts.map((account) => {
        if (account.id === updated.id) return updated;
        if (updated.is_default) return { ...account, is_default: false };
        return account;
      });
      await persistBootstrapUpdate(
        { ...currentBootstrap, accounts: nextAccounts },
        targetUserId,
        epoch,
      );
      return updated;
    },
    [epochTracker, persistBootstrapUpdate, scopedBootstrap, userId],
  );

  const archiveAccount = useCallback(
    async (accountId: string): Promise<void> => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }

      const activeAccounts = currentBootstrap.accounts.filter(
        (account) => !account.is_archived,
      );
      if (activeAccounts.length <= 1) {
        throw new Error("You must keep at least one active account.");
      }

      if (!UI_PREVIEW_ENABLED) {
        await archiveFinancialAccount(accountId);
      }

      const remaining = currentBootstrap.accounts.filter(
        (account) => account.id !== accountId && !account.is_archived,
      );
      const needsReplacementDefault = !remaining.some(
        (account) => account.is_default,
      );
      const nextAccounts = remaining.map((account, index) =>
        needsReplacementDefault && index === 0
          ? { ...account, is_default: true }
          : account,
      );
      const nextSelected =
        selectedAccountIdState === accountId
          ? (nextAccounts.find((a) => a.is_default)?.id ??
            nextAccounts[0]?.id ??
            "")
          : selectedAccountIdState;

      if (nextSelected) {
        await writeSelectedAccountId(
          targetUserId,
          currentBootstrap.workspace.id,
          nextSelected,
        );
      }

      await persistBootstrapUpdate(
        { ...currentBootstrap, accounts: nextAccounts },
        targetUserId,
        epoch,
      );
    },
    [
      epochTracker,
      persistBootstrapUpdate,
      scopedBootstrap,
      selectedAccountIdState,
      userId,
    ],
  );

  const saveWorkspaceCategory = useCallback(
    async (
      input: SaveWorkspaceCategoryInput,
    ): Promise<WorkspaceCategoryContract> => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }

      const nowIso = new Date().toISOString();
      const saved: WorkspaceCategoryContract = UI_PREVIEW_ENABLED
        ? {
            category_id: input.categoryId,
            created_at: nowIso,
            icon_name: input.iconName,
            id: `preview-cat-${input.categoryId}`,
            is_archived: Boolean(input.isArchived),
            label: input.label.trim(),
            signal_color: input.signalColor,
            type: input.type,
            updated_at: nowIso,
            workspace_id: currentBootstrap.workspace.id,
          }
        : await upsertWorkspaceCategory({
            ...input,
            workspaceId: currentBootstrap.workspace.id,
          });

      const nextCategories = [
        ...currentBootstrap.categories.filter(
          (cat) => cat.category_id !== saved.category_id,
        ),
        saved,
      ];
      await persistBootstrapUpdate(
        { ...currentBootstrap, categories: nextCategories },
        targetUserId,
        epoch,
      );
      return saved;
    },
    [epochTracker, persistBootstrapUpdate, scopedBootstrap, userId],
  );

  const saveWorkspaceCategories = useCallback(
    async (type: TransactionType, nextCategories: Category[]) => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }

      const currentMerged = mergeWorkspaceCategories(
        type,
        currentBootstrap.categories,
        { includeArchived: true },
      );
      const currentById = new Map(currentMerged.map((c) => [c.id, c]));

      const changed = nextCategories.filter((cat) => {
        const prev = currentById.get(cat.id);
        return (
          !prev ||
          prev.label !== cat.label ||
          prev.icon !== cat.icon ||
          prev.color !== cat.color ||
          Boolean(prev.isArchived) !== Boolean(cat.isArchived)
        );
      });

      if (changed.length === 0) return;

      const updatedRows: WorkspaceCategoryContract[] = [];
      for (const cat of changed) {
        const row = UI_PREVIEW_ENABLED
          ? {
              category_id: cat.id,
              created_at: new Date().toISOString(),
              icon_name: cat.icon,
              id: `preview-cat-${cat.id}`,
              is_archived: Boolean(cat.isArchived),
              label: cat.label.trim(),
              signal_color: cat.color,
              type,
              updated_at: new Date().toISOString(),
              workspace_id: currentBootstrap.workspace.id,
            }
          : await upsertWorkspaceCategory({
              categoryId: cat.id,
              iconName: cat.icon,
              isArchived: Boolean(cat.isArchived),
              label: cat.label,
              signalColor: cat.color,
              type,
              workspaceId: currentBootstrap.workspace.id,
            });
        updatedRows.push(row);
      }

      const replacedIds = new Set(updatedRows.map((row) => row.category_id));
      const mergedCategories = [
        ...currentBootstrap.categories.filter(
          (row) => !replacedIds.has(row.category_id),
        ),
        ...updatedRows,
      ];

      await persistBootstrapUpdate(
        { ...currentBootstrap, categories: mergedCategories },
        targetUserId,
        epoch,
      );
    },
    [epochTracker, persistBootstrapUpdate, scopedBootstrap, userId],
  );

  const setBaseCurrency = useCallback(
    async (currencyCode: string) => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTracker.current();
      if (!epochTracker.isActive(epoch, targetUserId)) {
        throw new Error("Your personal workspace session changed.");
      }
      const currency = CURRENCY_OPTIONS.find(
        (option) => option.code === currencyCode,
      );
      if (!currency) throw new Error("That currency is not supported.");

      const workspace = UI_PREVIEW_ENABLED
        ? {
            ...currentBootstrap.workspace,
            currency_detection_source: "manual" as const,
            default_currency: currencyCode,
            updated_at: new Date().toISOString(),
          }
        : await setPersonalWorkspaceCurrency(
            currentBootstrap.workspace.id,
            currencyCode,
          );
      if (!epochTracker.isActive(epoch, targetUserId)) return;

      const next: FinanceWorkspaceBootstrap = {
        ...currentBootstrap,
        accounts: currentBootstrap.accounts.map((account) =>
          account.is_default
            ? { ...account, currency_code: currencyCode }
            : account,
        ),
        workspace,
      };
      await applyBootstrap(next, epoch, targetUserId);
      if (!epochTracker.isActive(epoch, targetUserId)) return;

      if (!UI_PREVIEW_ENABLED) {
        void setCachedWorkspace(targetUserId, next).catch(() => {
          console.warn("[workspace] Could not refresh the local workspace cache.");
        });
        void supabaseUpdateUserSettings({ currency: currency.id }).catch(() => {
          console.warn("[workspace] Could not mirror the legacy currency setting.");
        });
      }
    },
    [applyBootstrap, epochTracker, scopedBootstrap, userId],
  );

  const accounts = useMemo(
    () =>
      (scopedBootstrap?.accounts ?? EMPTY_ACCOUNTS).filter(
        (account) => !account.is_archived,
      ),
    [scopedBootstrap?.accounts],
  );
  const activeAccount = useMemo(
    () =>
      accounts.find((account) => account.id === selectedAccountIdState) ??
      accounts.find((account) => account.is_default) ??
      accounts[0] ??
      null,
    [accounts, selectedAccountIdState],
  );
  const workspaceCategories =
    scopedBootstrap?.categories ?? EMPTY_CATEGORIES;
  const categoriesById = useMemo(
    () => buildCategoryLookup(workspaceCategories),
    [workspaceCategories],
  );
  const categoriesForType = useCallback(
    (type: TransactionType, options?: { includeArchived?: boolean }) =>
      mergeWorkspaceCategories(type, workspaceCategories, options),
    [workspaceCategories],
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      accounts,
      activeAccount,
      archiveAccount,
      categoriesById,
      categoriesForType,
      createAccount,
      errorCode: userId ? errorCode : null,
      isLoading: userId ? isLoading : false,
      profile: scopedBootstrap?.profile ?? null,
      refresh,
      saveWorkspaceCategories,
      saveWorkspaceCategory,
      selectAccount,
      selectedAccountId: activeAccount?.id ?? null,
      setBaseCurrency,
      updateAccount,
      workspace: scopedBootstrap?.workspace ?? null,
      workspaceCategories,
    }),
    [
      accounts,
      activeAccount,
      archiveAccount,
      categoriesById,
      categoriesForType,
      createAccount,
      errorCode,
      isLoading,
      refresh,
      saveWorkspaceCategories,
      saveWorkspaceCategory,
      scopedBootstrap?.profile,
      scopedBootstrap?.workspace,
      selectAccount,
      setBaseCurrency,
      updateAccount,
      userId,
      workspaceCategories,
    ],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider");
  }
  return context;
}
