import { useQueryClient } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { User } from "@supabase/supabase-js";
import {
  createSessionEpochTracker,
  isAuthExpiredError,
  shouldClearSessionCache,
} from "@/features/auth/session-guard";
import {
  supabaseClearLegacyAppLockSettings,
  supabaseSignIn,
  supabaseSignOut,
  supabaseSignUp,
  supabaseUpdateName,
  supabaseUpdatePassword,
} from "@/services/supabase/auth-service";
import { supabaseClient } from "@/services/supabase/supabase-client";
import { useAppStore } from "@/store/use-app-store";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import { PREVIEW_USER } from "@/fixtures/preview-data";
import { detectRegionalDefaults } from "@/features/profile/region-defaults";

type UserSession = {
  uid: string;
  email: string;
  fullName?: string;
};

type AuthContextValue = {
  user: UserSession | null;
  isBootstrapping: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    fullName: string,
    email: string,
    password: string,
    currencyCode?: string,
  ) => Promise<{ requiresEmailConfirmation: boolean }>;
  signOut: () => Promise<void>;
  updateName: (fullName: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserSession | null>(() =>
    UI_PREVIEW_ENABLED ? PREVIEW_USER : null,
  );
  const [isBootstrapping, setIsBootstrapping] = useState(
    !UI_PREVIEW_ENABLED,
  );
  const epochTrackerRef = useRef(
    createSessionEpochTracker(UI_PREVIEW_ENABLED ? PREVIEW_USER.uid : null),
  );
  const activeUserIdRef = useRef<string | null>(
    UI_PREVIEW_ENABLED ? PREVIEW_USER.uid : null,
  );

  const commitUserSession = useCallback(
    (nextUser: UserSession | null) => {
      const previousUserId = activeUserIdRef.current;
      const nextUserId = nextUser?.uid ?? null;
      if (shouldClearSessionCache(previousUserId, nextUserId)) {
        queryClient.clear();
        useAppStore.getState().setSelectedAccountId(null);
      }
      activeUserIdRef.current = nextUserId;
      setUser(nextUser);
    },
    [queryClient],
  );

  const clearAuthenticatedSession = useCallback(() => {
    epochTrackerRef.current.advance(null);
    queryClient.clear();
    useAppStore.getState().setSelectedAccountId(null);
    activeUserIdRef.current = null;
    setUser(null);
    setIsBootstrapping(false);
  }, [queryClient]);

  useEffect(() => {
    if (UI_PREVIEW_ENABLED) return;
    let mounted = true;

    const applyUser = (currentUser: User) => {
      commitUserSession({
        uid: currentUser.id,
        email: currentUser.email || "",
        fullName: currentUser.user_metadata?.full_name,
      });
      useAppStore.getState().hydrateFromMetadata(currentUser.user_metadata);

      if (
        currentUser.user_metadata?.app_lock_pin != null ||
        currentUser.user_metadata?.app_lock_enabled != null
      ) {
        void supabaseClearLegacyAppLockSettings().catch(() => {
          console.warn("[auth] Could not clear legacy app lock metadata.");
        });
      }
    };

    const syncUserFromSupabase = async (
      fallbackUser?: User | null,
      expectedEpoch?: number,
    ) => {
      let epoch =
        expectedEpoch ??
        epochTrackerRef.current.advance(
          fallbackUser?.id ?? activeUserIdRef.current,
        );
      let localUser = fallbackUser ?? null;

      try {
        if (!localUser) {
          const { data } = await supabaseClient.auth.getSession();
          if (!mounted || !epochTrackerRef.current.isCurrentEpoch(epoch)) return;
          localUser = data.session?.user ?? null;
          if (
            localUser &&
            epochTrackerRef.current.currentUserId() !== localUser.id
          ) {
            epoch = epochTrackerRef.current.advance(localUser.id);
          }
        }

        if (!mounted || !epochTrackerRef.current.isCurrentEpoch(epoch)) return;

        // A locally persisted session is enough to unlock this user's isolated
        // cache and queue while offline. Remote reads still remain protected by
        // JWT validation and RLS when connectivity returns.
        if (localUser) {
          applyUser(localUser);
          setIsBootstrapping(false);
        }

        // getUser verifies the JWT and refreshes metadata when the network is
        // available. Failure does not erase a locally restored offline session.
        const { data, error } = await supabaseClient.auth.getUser();
        if (!mounted || !epochTrackerRef.current.isCurrentEpoch(epoch)) return;
        if (error) throw error;
        if (data.user) {
          if (epochTrackerRef.current.currentUserId() !== data.user.id) {
            epoch = epochTrackerRef.current.advance(data.user.id);
          }
          if (!mounted || !epochTrackerRef.current.isCurrentEpoch(epoch)) return;
          applyUser(data.user);
        } else if (!localUser) {
          commitUserSession(null);
        }
      } catch (error) {
        if (!mounted || !epochTrackerRef.current.isCurrentEpoch(epoch)) return;
        if (isAuthExpiredError(error)) {
          clearAuthenticatedSession();
          void supabaseClient.auth
            .signOut({ scope: "local" })
            .catch(() => undefined);
        } else if (!localUser) {
          commitUserSession(null);
        } else {
          console.warn("[auth] Using the last locally restored session.");
        }
      } finally {
        if (mounted && epochTrackerRef.current.isCurrentEpoch(epoch)) {
          setIsBootstrapping(false);
        }
      }
    };

    void syncUserFromSupabase();

    const { data: authListener } = supabaseClient.auth.onAuthStateChange(
      (event, session) => {
        if (!mounted) return;
        if (event === "SIGNED_OUT") {
          clearAuthenticatedSession();
          return;
        }
        const nextUserId = session?.user?.id ?? null;
        if (shouldClearSessionCache(activeUserIdRef.current, nextUserId)) {
          queryClient.clear();
          useAppStore.getState().setSelectedAccountId(null);
        }
        const eventEpoch = epochTrackerRef.current.advance(nextUserId);
        setTimeout(() => {
          if (!mounted || !epochTrackerRef.current.isCurrentEpoch(eventEpoch)) {
            return;
          }
          void syncUserFromSupabase(session?.user, eventEpoch);
        }, 0);
      },
    );

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [clearAuthenticatedSession, commitUserSession, queryClient]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (UI_PREVIEW_ENABLED) {
        commitUserSession({ ...PREVIEW_USER, email });
        return;
      }
      const startEpoch = epochTrackerRef.current.current();
      const result = await supabaseSignIn(email, password);
      if (result.user) {
        if (epochTrackerRef.current.isCurrentEpoch(startEpoch)) {
          epochTrackerRef.current.advance(result.user.id);
          commitUserSession({
            uid: result.user.id,
            email: result.user.email || email,
            fullName: result.user.user_metadata?.full_name,
          });
        } else if (epochTrackerRef.current.currentUserId() === result.user.id) {
          commitUserSession({
            uid: result.user.id,
            email: result.user.email || email,
            fullName: result.user.user_metadata?.full_name,
          });
        }
      }
    },
    [commitUserSession],
  );

  const signUp = useCallback(
    async (
      fullName: string,
      email: string,
      password: string,
      currencyCode?: string,
    ) => {
      if (UI_PREVIEW_ENABLED) {
        commitUserSession({ uid: PREVIEW_USER.uid, email, fullName });
        return { requiresEmailConfirmation: false };
      }
      const startEpoch = epochTrackerRef.current.current();
      // Pass full_name inside signUp options so it's atomic — avoids a separate
      // updateUser call that can fail if email-confirmation hasn't established a
      // session yet.
      const regionalDefaults = detectRegionalDefaults();
      const selectedCurrency = currencyCode ?? regionalDefaults.currencyCode;
      const result = await supabaseSignUp(email, password, {
        country_code: regionalDefaults.countryCode ?? undefined,
        currency_code: selectedCurrency,
        currency_detection_source:
          selectedCurrency !== regionalDefaults.currencyCode
            ? "manual"
            : regionalDefaults.currencyDetectionSource === "device_region"
              ? "device_region"
              : "system_default",
        full_name: fullName,
        locale: regionalDefaults.locale ?? undefined,
        timezone: regionalDefaults.timezone ?? undefined,
      });
      if (result.session && result.user) {
        if (epochTrackerRef.current.isCurrentEpoch(startEpoch)) {
          epochTrackerRef.current.advance(result.user.id);
          commitUserSession({
            uid: result.user.id,
            email: result.user.email || email,
            fullName,
          });
        } else if (epochTrackerRef.current.currentUserId() === result.user.id) {
          commitUserSession({
            uid: result.user.id,
            email: result.user.email || email,
            fullName,
          });
        }
      }
      return { requiresEmailConfirmation: result.session == null };
    },
    [commitUserSession],
  );

  const signOut = useCallback(async () => {
    clearAuthenticatedSession();
    if (UI_PREVIEW_ENABLED) return;
    try {
      await supabaseSignOut();
    } catch {
      await supabaseClient.auth
        .signOut({ scope: "local" })
        .catch(() => undefined);
    }
  }, [clearAuthenticatedSession]);

  const updateName = useCallback(async (fullName: string) => {
    if (UI_PREVIEW_ENABLED) {
      setUser((previous) =>
        previous ? { ...previous, fullName } : previous,
      );
      return;
    }
    const startUserId = activeUserIdRef.current;
    const startEpoch = epochTrackerRef.current.current();
    await supabaseUpdateName(fullName);
    if (!epochTrackerRef.current.isActive(startEpoch, startUserId)) return;
    setUser((prev) =>
      prev && prev.uid === startUserId ? { ...prev, fullName } : prev,
    );
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (UI_PREVIEW_ENABLED) return;
    await supabaseUpdatePassword(password);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isBootstrapping,
      signIn,
      signUp,
      signOut,
      updateName,
      updatePassword,
    }),
    [isBootstrapping, signIn, signOut, signUp, updateName, updatePassword, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
