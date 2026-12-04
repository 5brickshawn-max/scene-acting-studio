import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { checkSession } from "./session-check";

// /review and /api/review are opened with a signed read-only review link instead of a login.
// /api/higgsfield/callback only shows the address bar to copy (local development; see that route).
const PUBLIC_PATHS = ["/login", "/auth/callback", "/review", "/api/review", "/api/higgsfield/callback"];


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

  // getClaims verifies the session JWT locally (signing keys are cached), so most requests skip a round trip to
  // the auth server; it also refreshes expired sessions. It is given a time limit (AUTH_WAIT_MS).
  const session = await checkSession(supabase);
  // the auth server is slow or unreachable: let the request go on — the page says so, and every page and API
  // route checks the session itself
  if (session.state === "down") return response;

  if (session.state === "none") {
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
