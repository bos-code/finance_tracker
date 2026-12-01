import type {
  FinancialAccountContract,
  FinancialAccountType,
  ProfileContract,
  TransactionType,
  WorkspaceCategoryContract,
  WorkspaceContract,
} from "@/contracts/backend";
import { BackendError, toBackendError } from "@/services/backend/errors";

import { supabaseClient } from "./supabase-client";

export type FinanceWorkspaceBootstrap = {
  accounts: FinancialAccountContract[];
  categories: WorkspaceCategoryContract[];
  profile: ProfileContract;
  workspace: WorkspaceContract;
};

export async function getFinanceWorkspace(
  userId: string,
): Promise<FinanceWorkspaceBootstrap> {
  const [profileResult, workspaceResult] = await Promise.all([
    supabaseClient.from("profiles").select("*").eq("id", userId).maybeSingle(),
    supabaseClient
      .from("workspaces")
      .select("*")
      .eq("owner_user_id", userId)
      .eq("workspace_type", "personal")
      .maybeSingle(),
  ]);

  if (profileResult.error) {
    throw toBackendError(profileResult.error, "INTERNAL_ERROR");
  }
  if (workspaceResult.error) {
    throw toBackendError(workspaceResult.error, "INTERNAL_ERROR");
  }
  if (!profileResult.data || !workspaceResult.data) {
    throw new BackendError({ code: "BACKEND_NOT_READY" });
  }

  const [accountsResult, categoriesResult] = await Promise.all([
    supabaseClient
      .from("financial_accounts")
      .select("*")
      .eq("workspace_id", workspaceResult.data.id)
      .eq("is_archived", false)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true }),
    supabaseClient
      .from("workspace_categories")
      .select("*")
      .eq("workspace_id", workspaceResult.data.id)
      .order("label", { ascending: true }),
  ]);

  if (accountsResult.error) {
    throw toBackendError(accountsResult.error, "INTERNAL_ERROR");
  }
  if (!accountsResult.data?.length) {
    throw new BackendError({
      code: "BACKEND_NOT_READY",
      message: "Your personal account is still being prepared.",
    });
  }

  let categories: WorkspaceCategoryContract[] = [];
  if (categoriesResult.error) {
    const categoryError = toBackendError(
      categoriesResult.error,
      "INTERNAL_ERROR",
    );
    if (categoryError.code !== "BACKEND_NOT_READY") {
      throw categoryError;
    }
  } else {
    categories = categoriesResult.data ?? [];
  }

  return {
    accounts: accountsResult.data,
    categories,
    profile: profileResult.data,
    workspace: workspaceResult.data,
  };
}

export async function setPersonalWorkspaceCurrency(
  workspaceId: string,
  currencyCode: string,
) {
  const { data, error } = await supabaseClient
    .rpc("set_personal_workspace_currency", {
      p_currency_code: currencyCode,
      p_workspace_id: workspaceId,
    })
    .single();
  if (error) throw toBackendError(error, "INTERNAL_ERROR");
  return data;
}

export async function createFinancialAccount(input: {
  accountType?: FinancialAccountType;
  currencyCode?: string | null;
  name: string;
  openingBalance?: number;
  setDefault?: boolean;
  workspaceId: string;
}): Promise<FinancialAccountContract> {
  const { data, error } = await supabaseClient
    .rpc("create_financial_account", {
      p_account_type: input.accountType ?? "custom",
      p_currency_code: input.currencyCode ?? null,
      p_name: input.name,
      p_opening_balance: input.openingBalance ?? 0,
      p_set_default: input.setDefault ?? false,
      p_workspace_id: input.workspaceId,
    })
    .single();
  if (error) throw toBackendError(error, "INTERNAL_ERROR");
  return data;
}

export async function updateFinancialAccount(input: {
  accountId: string;
  accountType?: FinancialAccountType | null;
  name?: string | null;
  openingBalance?: number | null;
  setDefault?: boolean | null;
}): Promise<FinancialAccountContract> {
  const { data, error } = await supabaseClient
    .rpc("update_financial_account", {
      p_account_id: input.accountId,
      p_account_type: input.accountType ?? null,
      p_name: input.name ?? null,
      p_opening_balance: input.openingBalance ?? null,
      p_set_default: input.setDefault ?? null,
    })
    .single();
  if (error) throw toBackendError(error, "INTERNAL_ERROR");
  return data;
}

export async function archiveFinancialAccount(
  accountId: string,
): Promise<FinancialAccountContract> {
  const { data, error } = await supabaseClient
    .rpc("archive_financial_account", {
      p_account_id: accountId,
    })
    .single();
  if (error) throw toBackendError(error, "INTERNAL_ERROR");
  return data;
}

export async function upsertWorkspaceCategory(input: {
  categoryId: string;
  iconName: string;
  isArchived?: boolean;
  label: string;
  signalColor: string;
  type: TransactionType;
  workspaceId: string;
}): Promise<WorkspaceCategoryContract> {
  const { data, error } = await supabaseClient
    .rpc("upsert_workspace_category", {
      p_category_id: input.categoryId,
      p_icon_name: input.iconName,
      p_is_archived: input.isArchived ?? false,
      p_label: input.label,
      p_signal_color: input.signalColor,
      p_type: input.type,
      p_workspace_id: input.workspaceId,
    })
    .single();
  if (error) throw toBackendError(error, "INTERNAL_ERROR");
  return data;
}
