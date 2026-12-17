import { NextResponse, type NextRequest } from "next/server";
import { getCtx } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getConnection } from "@/lib/higgsfield/client";
import { listVoices } from "@/lib/higgsfield/voices";

export const maxDuration = 60;

/** The voices a character can be given: those of the workspace's Higgsfield account. Spends nothing. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, down } = await getCtx();
  if (!ctx) return down ? NextResponse.json({ error: "로그인·데이터 서버(Supabase)가 응답하지 않습니다. 잠시 후 다시 시도하세요." }, { status: 503 }) : NextResponse.json({ error: "작업함 권한이 없습니다." }, { status: 403 });
  const { data: p } = await supabaseAdmin().from("projects").select("workspace_id").eq("id", id).maybeSingle();
  if (!p || p.workspace_id !== ctx.workspaceId) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  try {
    const conn = await getConnection(ctx.workspaceId);
    if (!conn?.access_token) throw new Error("Higgsfield 계정이 연결되지 않았습니다. 관리자가 ‘팀·사용량’에서 연결해 주세요.");
    return NextResponse.json({ voices: await listVoices(ctx.workspaceId) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "목소리 목록을 불러오지 못했습니다." }, { status: 400 });
  }
}
