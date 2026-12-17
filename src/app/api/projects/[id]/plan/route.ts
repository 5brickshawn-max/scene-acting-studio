import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { canEdit, getCtx } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { expireStaleClaudeJobs } from "@/lib/jobs-server";
import { PLAN_JOBS, PlanInput } from "@/lib/series/jobs";
import { runPlanJob } from "@/lib/series/run";

// AI jobs of the series pipeline (idea → script). Same rules as the scene tool's AI route: the job runs after the
// response, inside Vercel Hobby's 300 s, and counts toward the workspace's daily limit.
export const maxDuration = 300;

const Body = PlanInput.extend({ kind: z.enum(PLAN_JOBS) });

function startOfTodayKST() {
  const kst = new Date(Date.now() + 9 * 3600_000);
  kst.setUTCHours(0, 0, 0, 0);
  return new Date(kst.getTime() - 9 * 3600_000).toISOString();
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, down } = await getCtx();
  if (!ctx) return down ? NextResponse.json({ error: "로그인·데이터 서버(Supabase)가 응답하지 않습니다. 잠시 후 다시 시도하세요." }, { status: 503 }) : NextResponse.json({ error: "작업함 권한이 없습니다." }, { status: 403 });
  if (!canEdit(ctx.role)) return NextResponse.json({ error: "검토자는 AI 요청을 보낼 수 없습니다." }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  const { kind, ...input } = parsed.data;

  const sb = supabaseAdmin();
  const { data: project } = await sb.from("projects").select("id, workspace_id, current_version").eq("id", id).maybeSingle();
  if (!project || project.workspace_id !== ctx.workspaceId) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  await expireStaleClaudeJobs(id);
  const { data: ws } = await sb.from("workspaces").select("daily_ai_limit").eq("id", ctx.workspaceId).single();
  const { count } = await sb
    .from("ai_jobs")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", ctx.workspaceId)
    .not("kind", "like", "hf_%")
    .gte("created_at", startOfTodayKST());
  if ((count ?? 0) >= (ws?.daily_ai_limit ?? 60))
    return NextResponse.json({ error: "오늘의 AI 요청 한도를 모두 사용했습니다. 내일 오전 0시(KST)에 초기화됩니다." }, { status: 429 });

  const { data: job, error } = await sb
    .from("ai_jobs")
    .insert({ workspace_id: ctx.workspaceId, project_id: id, kind, step: 0, input, based_on_version: project.current_version, created_by: ctx.userId })
    .select("id")
    .single();
  if (error || !job) return NextResponse.json({ error: "작업을 등록하지 못했습니다." }, { status: 500 });
  after(() => runPlanJob(job.id));
  return NextResponse.json({ jobId: job.id, basedOnVersion: project.current_version });
}
