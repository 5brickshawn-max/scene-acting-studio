import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// /review and /api/review are opened with a signed read-only review link instead of a login.
// /api/higgsfield/callback only shows the address bar to copy (local development; see that route).
const PUBLIC_PATHS = ["/login", "/auth/callback", "/review", "/api/review", "/api/higgsfield/callback"];

/**
 * How long the session check may wait on the auth server. getClaims usually answers locally, but an expired
 * session (refresh) or a cold start (signing keys) goes to Supabase; when Supabase is slow, waiting longer would
 * end the whole request in a 504 (MIDDLEWARE_INVOCATION_TIMEOUT, Dec 2026). After this the request goes on:
 * every page and API route checks the session itself.
 */
const AUTH_WAIT_MS = 6000;

export async function updateSession(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + "/"));
  let response = NextResponse.next({ request });
  // a public page needs no session check here (its own handler signs in or reads a review link)
  if (isPublic) return response;
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getClaims verifies the session JWT locally (signing keys are cached), so most
  // requests skip a round trip to the auth server; it also refreshes expired sessions.
  const timeout = new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), AUTH_WAIT_MS));
  const result = await Promise.race([supabase.auth.getClaims().catch(() => "timeout" as const), timeout]);
  // the auth server is slow or unreachable: let the request go on, the page or route checks the session itself
  if (result === "timeout") return response;
  const user = result.data?.claims?.sub ? result.data.claims : null;

  if (!user) {
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  return response;
}
