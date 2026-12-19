import { getCtx } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { loadAssets } from "@/lib/assets-server";
import { TopBar } from "@/components/top-bar";
import { NoAccess } from "@/components/no-access";
import { ProjectList, type ProjectRow } from "./project-list";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const { ctx, email, down } = await getCtx();
  if (!ctx) return <NoAccess email={email} down={down} />;
  const sb = await supabaseServer();
  const { data } = await sb
    .from("projects")
    .select("id, name, status, current_version, current_step, approved_through, thumbnail_asset_id, updated_at")
    .eq("workspace_id", ctx.workspaceId)
    .order("updated_at", { ascending: false })
    .limit(500);
  // what each row is (a series, one of its episodes, its scenario, or a scene of the earlier tool) never changes,
  // so it is read from the first version; rows this cannot tell are shown as the earlier kind
  const withWork = await sb.from("project_versions").select("project_id, schema:data->>schema, workId:data->work->>id, workNumber:data->work->>number").eq("version", 1).order("created_at", { ascending: false }).limit(5000);
  // should the nested read fail, the list still tells the kinds apart (every document is then its own work)
  const firsts = withWork.error ? (await sb.from("project_versions").select("project_id, schema:data->>schema").eq("version", 1).order("created_at", { ascending: false }).limit(5000)).data : withWork.data;
  if (withWork.error) console.error("[projects] work lookup failed:", withWork.error.message);
  const first = (firsts ?? []) as unknown as { project_id: string; schema: string | null; workId: string | null; workNumber: string | null }[];
  const schemaOf = new Map(first.map((f) => [f.project_id, f.schema]));
  // 회차: the documents of one work name its first episode
  const workOf = new Map(first.map((f) => [f.project_id, { id: f.workId || f.project_id, number: Number(f.workNumber) || 1 }]));
  const rows = ((data ?? []) as Omit<ProjectRow, "thumbUrl" | "docKind" | "workId" | "number">[]).map((r) => {
    const k = schemaOf.get(r.id);
    return { ...r, workId: workOf.get(r.id)?.id ?? r.id, number: workOf.get(r.id)?.number ?? 1, docKind: (k === "series" || k === "episode" || k === "source" ? k : "scene") as ProjectRow["docKind"] };
  });
  const thumbs = await loadAssets({ ids: rows.filter((r) => r.docKind === "series").map((r) => r.thumbnail_asset_id).filter(Boolean) as string[] });
  const thumbOf = new Map(thumbs.map((a) => [a.id, a.previewUrl]));
  const projects: ProjectRow[] = rows.map((r) => ({ ...r, thumbUrl: r.thumbnail_asset_id ? thumbOf.get(r.thumbnail_asset_id) ?? null : null }));

  return (
    <>
      <TopBar ctx={ctx} />
      <main className="mx-auto max-w-[1100px] px-4 sm:px-6 py-8">
        <ProjectList projects={projects} workspaceId={ctx.workspaceId} canEdit={ctx.role !== "reviewer"} />
      </main>
    </>
  );
}
