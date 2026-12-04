import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * How long a session check may wait on the auth server. getClaims usually answers locally, but an expired session
 * (refresh), a cold start (signing keys) or a legacy HS256 key (getUser) goes to Supabase. When Supabase is slow,
 * waiting longer ends the request in a 504 (MIDDLEWARE_INVOCATION_TIMEOUT, 2026-12-04).
 */
export const AUTH_WAIT_MS = 6000;

/** "user": signed in · "none": no (valid) session · "down": the auth server did not answer — not the same as signed out. */
export type SessionCheck = { state: "user"; id: string; email: string | null } | { state: "none" } | { state: "down" };

type AuthErrorLike = { name?: string; status?: number; message?: string } | null | undefined;

/** An auth error that means the server did not answer (network, timeout, 5xx), not a missing or bad session. */
export function serverTrouble(error: AuthErrorLike): boolean {
  if (!error) return false;
  if (error.name === "AuthRetryableFetchError") return true;
  if (typeof error.status === "number" && (error.status === 0 || error.status >= 500)) return true;
  return /fetch failed|failed to fetch|network|timed? ?out|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(error.message ?? "");
}

export async function checkSession(sb: Pick<SupabaseClient, "auth">, waitMs = AUTH_WAIT_MS): Promise<SessionCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), waitMs);
  });
  try {
    const result = await Promise.race([sb.auth.getClaims(), timeout]);
    if (result === "timeout") return { state: "down" };
    if (result.error) return serverTrouble(result.error) ? { state: "down" } : { state: "none" };
    const c = result.data?.claims;
    return c?.sub ? { state: "user", id: c.sub, email: (c.email as string | undefined) ?? null } : { state: "none" };
  } catch {
    // getClaims turns session problems into { error }; what it throws is the request itself failing
    return { state: "down" };
  } finally {
    clearTimeout(timer);
  }
}
