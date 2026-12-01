import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type {
  BackendErrorCode,
  FinancialAccountContract,
  ProfileContract,
  WorkspaceContract,
} from "@/contracts/backend";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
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
  getFinanceWorkspace,
  setPersonalWorkspaceCurrency,
  type FinanceWorkspaceBootstrap,
} from "@/services/supabase/workspace-service";
import {
  CURRENCY_OPTIONS,
  useAppStore,
} from "@/store/use-app-store";

type WorkspaceContextValue = {
  accounts: FinancialAccountContract[];
  activeAccount: FinancialAccountContract | null;
  errorCode: BackendErrorCode | null;
  isLoading: boolean;
  profile: ProfileContract | null;
  refresh: () => Promise<void>;
  setBaseCurrency: (currencyCode: string) => Promise<void>;
  workspace: WorkspaceContract | null;
};

const previewBootstrap: FinanceWorkspaceBootstrap = {
  accounts: [PREVIEW_ACCOUNT],
  profile: PREVIEW_PROFILE,
  workspace: PREVIEW_WORKSPACE,
};
const EMPTY_ACCOUNTS: FinancialAccountContract[] = [];

export const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(
  undefined,
);

export function WorkspaceProvider({ children }: PropsWithChildren) {
  const { user } = useAuth();
  const userId = user?.uid ?? null;
  const [bootstrap, setBootstrap] = useState<FinanceWorkspaceBootstrap | null>(
    UI_PREVIEW_ENABLED ? previewBootstrap : null,
  );
  const [isLoading, setIsLoading] = useState(!UI_PREVIEW_ENABLED);
  const [errorCode, setErrorCode] = useState<BackendErrorCode | null>(null);
  const epochTrackerRef = useRef(createSessionEpochTracker(userId));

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
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      if (
        next.profile.id !== targetUserId ||
        next.workspace.owner_user_id !== targetUserId
      ) {
        return;
      }
      setBootstrap(next);
      const currency = CURRENCY_OPTIONS.find(
        (option) => option.code === next.workspace.default_currency,
      );
      if (currency && epochTrackerRef.current.isActive(epoch, targetUserId)) {
        await useAppStore.getState().setCurrency(currency);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    const targetUserId = userId;
    const epoch = epochTrackerRef.current.advance(targetUserId);

    if (!targetUserId) {
      setBootstrap(null);
      setErrorCode(null);
      setIsLoading(false);
      return;
    }
    if (UI_PREVIEW_ENABLED) {
      await applyBootstrap(previewBootstrap, epoch, targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      setErrorCode(null);
      setIsLoading(false);
      return;
    }

    setErrorCode(null);
    setIsLoading(true);
    try {
      const next = await getFinanceWorkspace(targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      await applyBootstrap(next, epoch, targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      void setCachedWorkspace(targetUserId, next).catch(() => {
        console.warn("[workspace] Could not refresh the local workspace cache.");
      });
      setErrorCode(null);
    } catch (error) {
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      const backendError = toBackendError(error);
      const cached = await getCachedWorkspace(targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;
      if (cached) await applyBootstrap(cached, epoch, targetUserId);
      else setBootstrap(null);
      if (epochTrackerRef.current.isActive(epoch, targetUserId)) {
        setErrorCode(backendError.code);
      }
    } finally {
      if (epochTrackerRef.current.isActive(epoch, targetUserId)) {
        setIsLoading(false);
      }
    }
  }, [applyBootstrap, userId]);

  useEffect(() => {
    let active = true;
    const tracker = epochTrackerRef.current;
    void Promise.resolve().then(() => {
      if (active) void refresh();
    });
    return () => {
      active = false;
      tracker.advance(null);
    };
  }, [refresh]);

  const setBaseCurrency = useCallback(
    async (currencyCode: string) => {
      const targetUserId = userId;
      const currentBootstrap = scopedBootstrap;
      if (!targetUserId || !currentBootstrap) {
        throw new Error("Your personal workspace is not ready yet.");
      }
      const epoch = epochTrackerRef.current.current();
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) {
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
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;

      const next = {
        ...currentBootstrap,
        accounts: currentBootstrap.accounts.map((account) =>
          account.is_default
            ? { ...account, currency_code: currencyCode }
            : account,
        ),
        workspace,
      };
      await applyBootstrap(next, epoch, targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetUserId)) return;

      if (!UI_PREVIEW_ENABLED) {
        void setCachedWorkspace(targetUserId, next).catch(() => {
          console.warn("[workspace] Could not refresh the local workspace cache.");
        });
        void supabaseUpdateUserSettings({ currency: currency.id }).catch(() => {
          console.warn("[workspace] Could not mirror the legacy currency setting.");
        });
      }
    },
    [applyBootstrap, scopedBootstrap, userId],
  );

  const accounts = scopedBootstrap?.accounts ?? EMPTY_ACCOUNTS;
  const activeAccount =
    accounts.find((account) => account.is_default) ?? accounts[0] ?? null;
  const value = useMemo<WorkspaceContextValue>(
    () => ({
      accounts,
      activeAccount,
      errorCode: userId ? errorCode : null,
      isLoading: userId ? isLoading : false,
      profile: scopedBootstrap?.profile ?? null,
      refresh,
      setBaseCurrency,
      workspace: scopedBootstrap?.workspace ?? null,
    }),
    [
      accounts,
      activeAccount,
      errorCode,
      isLoading,
      refresh,
      scopedBootstrap?.profile,
      scopedBootstrap?.workspace,
      setBaseCurrency,
      userId,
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
