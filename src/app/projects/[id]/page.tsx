import { notFound } from "next/navigation";
import { getCtx, canEdit } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { loadAssets } from "@/lib/assets-server";
import { expireStaleClaudeJobs } from "@/lib/jobs-server";
import { mergeJobs } from "@/lib/jobs";
import { readProjectData } from "@/lib/domain/project";
import { NoAccess } from "@/components/no-access";
import type { JobView } from "@/lib/types";
import { docKind, readEpisode, readSeries } from "@/lib/series/model";
import { Editor } from "./editor";
import { SeriesEditor, type EpisodeRow } from "./series/series-editor";
import { EpisodeEditor } from "./series/episode-editor";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, email, down } = await getCtx();
  if (!ctx) return <NoAccess email={email} down={down} />;
  const sb = await supabaseServer();

  const { data: project } = await sb.from("projects").select("id, workspace_id, current_version").eq("id", id).maybeSingle();
  if (!project || project.workspace_id !== ctx.workspaceId) notFound();
  await expireStaleClaudeJobs(id);

  const JOB_COLS = "id, kind, step, status, input, output, error, based_on_version, applied_version, created_at, finished_at, created_by";
  const [{ data: ver }, assets, { data: recentJobs }, { data: openJobs }, { data: members }] = await Promise.all([
    sb.from("project_versions").select("data").eq("project_id", id).eq("version", project.current_version).single(),
    loadAssets({ workspaceId: ctx.workspaceId, projectId: id }),
    sb.from("ai_jobs").select(JOB_COLS).eq("project_id", id).order("created_at", { ascending: false }).limit(60),
    // proposals nobody has applied or closed yet stay on screen even when many newer jobs came after them
    sb.from("ai_jobs").select(JOB_COLS).eq("project_id", id).eq("status", "done").is("applied_version", null).order("created_at", { ascending: false }).limit(60),
    sb.from("workspace_members").select("user_id, email").eq("workspace_id", ctx.workspaceId),
  ]);

  const memberList = (members ?? []).filter((m) => m.user_id).map((m) => [m.user_id as string, m.email as string] as [string, string]);
  const jobList = mergeJobs((recentJobs ?? []) as JobView[], (openJobs ?? []) as JobView[]);
  const common = { projectId: id, workspaceId: ctx.workspaceId, userId: ctx.userId, canEdit: canEdit(ctx.role), initialVersion: project.current_version, initialJobs: jobList, members: memberList };
  const kind = docKind(ver?.data);
  // 시리즈 제작: the planning document of a series, or one of its episodes (lib/series/model.ts)
  if (kind === "source") notFound();
  if (kind === "series") {
    const read = readSeries(ver?.data);
    const ids = read.data.episodes.map((e) => e.projectId).filter(Boolean);
    const { data: eps } = ids.length
      ? await sb.from("projects").select("id, current_step, approved_through, updated_at").in("id", ids)
      : { data: [] as { id: string; current_step: number; approved_through: number; updated_at: string }[] };
    const episodeRows: EpisodeRow[] = (eps ?? []).map((e) => ({ projectId: e.id, currentStep: e.current_step, approvedThrough: e.approved_through, updatedAt: e.updated_at }));
    // pictures the series points at (anything not uploaded under this project is fetched by the editor)
    return <SeriesEditor {...common} initialData={read.data} recovered={read.recovered} episodeRows={episodeRows} initialAssets={assets} />;
  }
  if (kind === "episode") {
    const read = readEpisode(ver?.data);
    const { data: sp } = await sb.from("projects").select("id, workspace_id, current_version").eq("id", read.data.seriesId).maybeSingle();
    if (!sp || sp.workspace_id !== ctx.workspaceId) notFound();
    const { data: sv } = await sb.from("project_versions").select("data").eq("project_id", sp.id).eq("version", sp.current_version).single();
    const series = readSeries(sv?.data).data;
    return <EpisodeEditor {...common} initialData={read.data} recovered={read.recovered} seriesId={sp.id} series={series} number={series.episodes.findIndex((e) => e.projectId === id) + 1} initialAssets={assets} />;
  }

  const { data, recovered } = readProjectData(ver?.data);
  // Assets referenced by this project but uploaded elsewhere (reused from another project)
  const referenced = [
    data.baseAssetId,
    ...data.designRefAssetIds,
    ...data.cast.map((c) => c.refAssetId),
    data.expressionSetup.refAssetId,
    data.expressionSetup.sheetAssetId,
    ...data.expressions.flatMap((e) => [e.imageAssetId, e.sketchAssetId]),
    data.video.startFrameAssetId,
    data.video.endFrameAssetId,
    ...data.video.resultAssetIds,
  ].filter((x): x is string => Boolean(x) && !assets.some((a) => a.id === x));
  const extra = await loadAssets({ ids: referenced });

  return (
    <Editor
      projectId={id}
      workspaceId={ctx.workspaceId}
      userId={ctx.userId}
      canEdit={canEdit(ctx.role)}
      initialData={data}
      recovered={recovered}
      initialVersion={project.current_version}
      initialAssets={[...assets, ...extra]}
      initialJobs={mergeJobs((recentJobs ?? []) as JobView[], (openJobs ?? []) as JobView[])}
      members={(members ?? []).filter((m) => m.user_id).map((m) => [m.user_id as string, m.email as string])}
    />
  );
}
