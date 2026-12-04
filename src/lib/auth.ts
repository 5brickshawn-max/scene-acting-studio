import { cache } from "react";
import { supabaseServer } from "@/lib/supabase/server";
import { AUTH_WAIT_MS, checkSession } from "@/lib/supabase/session-check";

export type Role = "admin" | "editor" | "reviewer";

export type Ctx = {
  userId: string;
  email: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
};

/**
 * Signed-in user + their workspace membership, or null if either is missing.
 * Cached per request; the JWT is verified locally (getClaims) instead of asking
 * the auth server every time.
 */
export const getCtx = cache(async (): Promise<{ ctx: Ctx | null; email: string | null; down: boolean }> => {
  const sb = await supabaseServer();
  // `down`: Supabase did not answer — not the same as being signed out or not in the team
  const session = await checkSession(sb);
  if (session.state === "down") return { ctx: null, email: null, down: true };
  if (session.state === "none") return { ctx: null, email: null, down: false };
  const user = { id: session.id, email: session.email ?? undefined };
  const { data, error } = await sb
    .from("workspace_members")
    .select("workspace_id, role, workspaces(name)")
    .eq("user_id", user.id)
    .order("created_at")
    .limit(1)
    .abortSignal(AbortSignal.timeout(AUTH_WAIT_MS * 2))
    .maybeSingle();
  if (error) return { ctx: null, email: user.email ?? null, down: true };
  if (!data) return { ctx: null, email: user.email ?? null, down: false };
  const ws = data.workspaces as unknown as { name: string } | null;
  return {
    email: user.email ?? null,
    down: false,
    ctx: {
      userId: user.id,
      email: user.email ?? "",
      workspaceId: data.workspace_id as string,
      workspaceName: ws?.name ?? "작업함",
      role: data.role as Role,
    },
  };
});

export const canEdit = (role: Role) => role === "admin" || role === "editor";
