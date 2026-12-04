import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { checkSession, serverTrouble } from "@/lib/supabase/session-check";
import { NoAccess } from "@/components/no-access";

const auth = (getClaims: () => Promise<unknown>) => ({ auth: { getClaims } }) as unknown as Parameters<typeof checkSession>[0];

describe("session check: a slow or failing Supabase is not the same as being signed out (2026-12-04)", () => {
  it("tells a signed-in user, no session, and a server that did not answer apart", async () => {
    expect(await checkSession(auth(async () => ({ data: { claims: { sub: "u1", email: "a@b.c" } }, error: null })))).toEqual({ state: "user", id: "u1", email: "a@b.c" });
    expect(await checkSession(auth(async () => ({ data: null, error: null })))).toEqual({ state: "none" });
    // a bad or expired session is a sign-out, not an outage
    expect(await checkSession(auth(async () => ({ data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "Invalid JWT signature" } })))).toEqual({ state: "none" });
    // the server did not answer: retryable fetch error, 5xx, a thrown request, a timeout
    expect(await checkSession(auth(async () => ({ data: null, error: { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" } })))).toEqual({ state: "down" });
    expect(await checkSession(auth(async () => ({ data: null, error: { name: "AuthApiError", status: 503, message: "Service Unavailable" } })))).toEqual({ state: "down" });
    expect(await checkSession(auth(async () => { throw new TypeError("fetch failed"); }))).toEqual({ state: "down" });
    expect(await checkSession(auth(() => new Promise(() => {})), 30)).toEqual({ state: "down" });
    expect(serverTrouble({ message: "getaddrinfo ENOTFOUND x.supabase.co" })).toBe(true);
    expect(serverTrouble({ name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" })).toBe(false);
  });

  it("says which: server not answering, sign-in needed, or not in a team", () => {
    const html = (p: { email: string | null; down?: boolean }) => renderToStaticMarkup(createElement(NoAccess, p));
    expect(html({ email: null, down: true })).toContain("서버에 연결하지 못했습니다");
    expect(html({ email: null, down: true })).not.toContain("팀에 등록되지 않았습니다");
    expect(html({ email: null })).toContain("로그인이 필요합니다");
    expect(html({ email: "a@b.c" })).toContain("팀에 등록되지 않았습니다");
  });
});
