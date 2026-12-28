// 服务端数据：全部经 react-query；写操作统一 Toast 反馈（失败带错误码）并标记相关查询失效。
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback } from "react";
import { notify } from "../components/ui/toast";
import { api, ApiError } from "../lib/api";
import type {
  ArchivableConfigKind,
  AssetsView,
  BmcCreateInput,
  BmcCreateResponse,
  BmcItem,
  BmcUpdateInput,
  BmcUpdateResponse,
  BootMenuStatus,
  BootnetLeasesView,
  BootnetStatus,
  ConfigHead,
  ConfigObject,
  EventDetail,
  HistoryRow,
  InitModules,
  IsoList,
  IsoTree,
  Me,
  NodeRow,
  Observation,
  Overview,
  Presets,
  SessionInfo,
  Snippets,
  SystemInfo,
  TokenInfo,
  UserRole,
  UserSummary,
} from "../lib/types";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<Me | null>("/me"), retry: false });

export interface RoleInfo {
  role: UserRole | null;
  canOperate: boolean;
  isAdmin: boolean;
}

export function useRole(): RoleInfo {
  const me = useMe();
  const raw = me.data?.role ?? me.data?.user.role ?? null;
  const role: UserRole | null = raw === "admin" || raw === "operator" || raw === "viewer" ? raw : null;
  return {
    role,
    canOperate: role === "admin" || role === "operator",
    isAdmin: role === "admin",
  };
}
export const useSystemInfo = (enabled = true) =>
  useQuery({ queryKey: ["system"], queryFn: () => api<SystemInfo | null>("/system/info"), enabled, retry: false });
export const useOverview = () => useQuery({ queryKey: ["overview"], queryFn: () => api<Overview | null>("/overview") });
export const useNodes = () => useQuery({ queryKey: ["nodes"], queryFn: () => api<NodeRow[]>("/nodes") });
export const useTimeline = (id: number | null) =>
  useQuery({ queryKey: ["nodes", id, "timeline"], queryFn: () => api<EventDetail[]>(`/nodes/${String(id)}/timeline`), enabled: id !== null });
export const useConfigs = (kind: string) => useQuery({ queryKey: ["configs", kind], queryFn: () => api<ConfigObject[]>(`/configs/${kind}`) });
export function useConfigHead<T>(kind: string, id: number | null) {
  return useQuery({ queryKey: ["configs", kind, id], queryFn: () => api<ConfigHead<T>>(`/configs/${kind}/${String(id)}`), enabled: id !== null });
}
export const usePresets = () => useQuery({ queryKey: ["presets"], queryFn: () => api<Presets>("/presets"), staleTime: Infinity });
export const useInitModules = () => useQuery({ queryKey: ["init-modules"], queryFn: () => api<InitModules>("/init-modules"), staleTime: Infinity });
export const useAssets = () => useQuery({ queryKey: ["assets"], queryFn: () => api<AssetsView | null>("/assets") });
export const useIsos = () => useQuery({ queryKey: ["isos"], queryFn: () => api<IsoList | null>("/isos") });
export const useIsoTree = (sha: string | null) => useQuery({ queryKey: ["isos", sha, "tree"], queryFn: () => api<IsoTree>(`/isos/${sha ?? ""}/tree`), enabled: sha !== null && sha !== "", staleTime: Infinity });
export const useBootMenuStatus = () => useQuery({ queryKey: ["boot-menu", "status"], queryFn: () => api<BootMenuStatus | null>("/boot-menu/status") });
export const useBootnetStatus = (enabled = true) =>
  useQuery({ queryKey: ["bootnet", "status"], queryFn: () => api<BootnetStatus | null>("/bootnet/status"), enabled, retry: false });
export const useBmcs = (enabled = true) => useQuery({ queryKey: ["bmcs"], queryFn: () => api<BmcItem[]>("/bmcs"), enabled });
export const useBootnetLeases = () => useQuery({ queryKey: ["bootnet", "leases"], queryFn: () => api<BootnetLeasesView | null>("/bootnet/leases") });
export const useObservations = () => useQuery({ queryKey: ["bootnet", "observations"], queryFn: () => api<Observation[]>("/bootnet/observations") });
export const useSnippets = (enabled: boolean) => useQuery({ queryKey: ["bootnet", "snippets"], queryFn: () => api<Snippets | null>("/bootnet/snippets"), enabled });
export const useHistory = () => useQuery({ queryKey: ["history"], queryFn: () => api<HistoryRow[]>("/history") });
export const useUsers = (enabled: boolean) => useQuery({ queryKey: ["users"], queryFn: () => api<UserSummary[]>("/users"), enabled });
export const useSessions = () => useQuery({ queryKey: ["me", "sessions"], queryFn: () => api<SessionInfo[]>("/me/sessions") });
export const useTokens = () => useQuery({ queryKey: ["me", "tokens"], queryFn: () => api<TokenInfo[]>("/me/tokens") });

export async function deleteNode(id: number): Promise<void> {
  await api(`/nodes/${String(id)}`, { method: "DELETE" });
}

export function deleteConfig(kind: ArchivableConfigKind, id: number): Promise<ConfigObject> {
  return api<ConfigObject>(`/configs/${kind}/${String(id)}`, { method: "DELETE" });
}

export function createBmc(input: BmcCreateInput): Promise<BmcCreateResponse> {
  return api<BmcCreateResponse>("/bmcs", { method: "POST", body: input });
}

export function updateBmc(id: number, input: BmcUpdateInput): Promise<BmcUpdateResponse> {
  return api<BmcUpdateResponse>(`/bmcs/${String(id)}`, { method: "PUT", body: input });
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (Array.isArray(error.fields)) {
      const details: string[] = [];
      for (const item of error.fields) {
        if (typeof item === "object" && item !== null && "message" in item) {
          const message = (item as { message?: unknown }).message;
          if (typeof message === "string") {
            const trimmed = message.trim();
            if (trimmed !== "" && !details.includes(trimmed)) details.push(trimmed);
          }
        }
      }
      if (details.length > 0) return `${error.message}：${details.join("；")}`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export interface ActionSpec<T> {
  /** 成功提示。 */
  success: string;
  /** 失败提示标题。 */
  failure?: string;
  /** 完成后标记失效的查询。 */
  invalidate?: readonly QueryKey[];
  run: () => Promise<T>;
}

/** 写操作：成功/失败 Toast + 失效相关查询；返回结果（失败时为 undefined）。 */
export function useAction() {
  const client = useQueryClient();
  const mutation = useMutation({ mutationFn: (run: () => Promise<unknown>) => run() });
  const { mutateAsync } = mutation;
  const perform = useCallback(
    async <T,>(spec: ActionSpec<T>): Promise<T | undefined> => {
      try {
        const result = (await mutateAsync(spec.run)) as T;
        notify(spec.success, "success");
        for (const key of spec.invalidate ?? []) void client.invalidateQueries({ queryKey: key });
        return result;
      } catch (error) {
        notify(spec.failure ?? "操作失败", "danger", errorText(error));
        return undefined;
      }
    },
    [client, mutateAsync],
  );
  return { perform, busy: mutation.isPending };
}
