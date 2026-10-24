export async function dispatchRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.message || "Dispatch operation failed") as Error & { status: number };
    error.status = response.status;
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
  value == null ? "—" : `$${Number(value).toLocaleString()} ${currency}`;