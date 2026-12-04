import { ADMIN_WORKSPACE_DEFINITIONS, SERVICE_WORKSPACES } from "@shared/adminWorkspaces";
import { SERVICE_LIFECYCLE, serviceVisibleFilter, retiredServiceFilter } from "@shared/serviceLifecycle";

const allowedWorkspace = (value: string | null | undefined) =>
  SERVICE_WORKSPACES.some(key => key === value);

/** Retain supported list state, never an arbitrary redirect or nested return URL. */
export function buildServiceReturnUrl(search: string) {
  const source = new URLSearchParams(search), safe = new URLSearchParams();
  const workspace = source.get("workspace"), quoteWorkspace = source.get("quoteWorkspace");
  if (allowedWorkspace(workspace)) safe.set("workspace", workspace!);
  if (ADMIN_WORKSPACE_DEFINITIONS.some(item => item.key === quoteWorkspace)) safe.set("quoteWorkspace", quoteWorkspace!);
  const term = source.get("search")?.slice(0, 200);
  if (term) safe.set("search", term);
  const stage = source.has("stage") ? serviceVisibleFilter(source.get("stage")) : null;
  if (stage && (SERVICE_LIFECYCLE.some(item => item.key === stage) || ["all", "upcoming", "today"].includes(stage)))
    safe.set("stage", stage);
  if (source.get("view") === "board" && !retiredServiceFilter(source.get("stage"))) safe.set("view", "board");
  if (source.get("assignment") === "unassigned") safe.set("assignment", "unassigned");
  if (source.get("alerts") === "true") safe.set("alerts", "true");
  if (["rated", "unrated", "unavailable"].includes(source.get("survey") || "")) safe.set("survey", source.get("survey")!);
  return `/admin/dashboard/services${safe.size ? `?${safe}` : ""}`;
}

export function safeServiceReturnUrl(value: string | null, workspace?: string | null) {
  const fallback = `/admin/dashboard/services${allowedWorkspace(workspace) ? `?workspace=${workspace}` : ""}`;
  if (!value) return fallback;
  try {
    const parsed = new URL(value, "https://service-workspace.invalid");
    if (parsed.origin !== "https://service-workspace.invalid" || parsed.pathname !== "/admin/dashboard/services") return fallback;
    return buildServiceReturnUrl(parsed.search);
  } catch { return fallback; }
}
