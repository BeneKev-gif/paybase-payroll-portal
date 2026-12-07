export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(path: string, opts: RequestInit & { json?: unknown } = {}): Promise<T> {
  const init: RequestInit = { ...opts, credentials: "same-origin" };
  if (opts.json !== undefined) { init.body = JSON.stringify(opts.json); init.headers = { "Content-Type": "application/json", ...(opts.headers ?? {}) }; init.method = opts.method ?? "POST"; }
  const res = await fetch(`/api${path}`, init);
  if (res.status === 401 && path !== "/me" && path !== "/login") { location.href = "/login"; throw new ApiError(401, "Signed out"); }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string })?.error ?? "Request failed");
  return data as T;
}

export const gbp = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === "" ? "–" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(n));
export const date = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–");
export const dateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–");
