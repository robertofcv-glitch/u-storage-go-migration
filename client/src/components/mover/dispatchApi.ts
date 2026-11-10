import { formatQuantity } from "@shared/numberPresentation";

export async function dispatchRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if ((response.status === 401 || response.status === 403) && path.startsWith("/api/partner/") && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("partner:access-denied", { detail: { path, status: response.status } }));
    }
    const commitments = Array.isArray(body.commitments) ? body.commitments : [];
    const details = commitments.slice(0, 5).map((c: any) =>
      `${String(c.assignmentId || "").slice(0, 8)} · ${c.startsAt || ""} — ${c.endsAt || ""}`).join("; ");
    const error = new Error(`${body.message || "Dispatch operation failed"}${details ? `: ${details}` : ""}`) as Error & { status: number; commitments: unknown[]; code?: string; supportReference?: string; problemKey?: string };
    error.status = response.status;
    error.commitments = commitments;
    error.code = body.code;
    error.supportReference = body.supportReference;
    error.problemKey = body.problemKey;
    throw error;
  }
  return response.json();
}

export const localDateTime = (value: string | Date) => {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const money = (value: unknown, currency = "MXN") =>
  value == null ? "—" : `$${formatQuantity(value)} ${currency}`;
