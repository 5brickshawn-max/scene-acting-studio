"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { AssetView, JobView } from "@/lib/types";
import {
  EP_STAGE_LABEL,
  EP_STAGES,
  INT_EXT,
  STAGES,
  STAGE_LABEL,
  addKey,
  addTake,
  TIMES,
  approveEpStage,
  blockSeconds,
  editEpStage,
  epStageIssues,
  epStageNotes,
  speakersOf,
  epStageStatus,
  episodePlannedSeconds,
  episodeShotCount,
  episodeScriptSeconds,
  fmtSeconds,
  newId,
  parseEpisode,
  sceneHeading,
  sceneScriptSeconds,
  seriesBasis,
  stageStatus,
  type Block,
  type EpStage,
  type Stage,
  type EpisodeData,
  type Scene,
  type SeriesData,
} from "@/lib/series/model";
import { applyEpisodeJob, nextActingBatch, nextScriptBatch, nextShotBatch, type PlanInputT, type PlanJob } from "@/lib/series/jobs";
import { sceneHeadings } from "@/lib/series/verbatim";
import { useDoc, type Doc } from "../use-project-doc";
import { useJobs } from "../use-jobs";
import { VersionHistoryView } from "../history";
import { DocHeader, DocNotices } from "./doc-frame";
import { useRouter } from "next/navigation";
import { EpisodeTabs, FlowNav, assetProgress, type WorkRow } from "./flow-nav";
import { ShotsStage } from "./shots-stage";
import { ActingStage } from "./acting-stage";
import { VideoStage } from "./video-stage";
import { EditStage } from "./edit-stage";
import { usePictureNudge } from "./visual";
import { AiButton, PlanProvider, StageShell, StatusPill, TextField, useAutoApply, usePlan, type PlanCtx } from "./shared";

type EpEdit = EpStage | "board";
type EpDoc = Doc<EpisodeData, EpEdit>;
const OPS = { parse: parseEpisode, reopen: (d: EpisodeData, stage: EpEdit) => editEpStage(d, stage, (x) => x) };
/** A clip the video model finished becomes a take of its sequence. */
function applyClip(d: EpisodeData, job: JobView): EpisodeData {
  const assetId = (job.output as { assetId?: string } | null)?.assetId;
  const input = (job.input ?? {}) as { sceneId?: string; seqId?: string; model?: string; resolution?: string; duration?: number; mark?: string };
  if (job.kind === "hf_sx_key" && assetId && input.sceneId && input.seqId) return addKey(d, input.sceneId, input.seqId, assetId);
  if (job.kind !== "hf_sx_video" || !assetId || !input.sceneId || !input.seqId) return d;
  return addTake(d, input.sceneId, input.seqId, { assetId, model: input.model ?? "", resolution: input.resolution ?? "", seconds: input.duration ?? 0, mark: input.mark ?? "", at: job.finished_at ?? new Date().toISOString(), note: "" });
}
const active = (j: JobView) => j.status === "queued" || j.status === "running";

export function EpisodeEditor(props: {
  projectId: string;
  workspaceId: string;
  userId: string;
  canEdit: boolean;
  initialData: EpisodeData;
  recovered: boolean;
  initialVersion: number;
  initialJobs: JobView[];
  members: [string, string][];
  seriesId: string;
  series: SeriesData;
  /** where this episode stands in the series plan now (0 = no longer in the plan) */
  number: number;
  initialAssets?: AssetView[];
  work?: WorkRow[];
  initialView?: string;
}) {
  const doc = useDoc<EpisodeData, EpEdit>(props.projectId, { data: props.initialData, version: props.initialVersion }, !props.canEdit, props.recovered, OPS);
  const jobs = useJobs(props.projectId, props.initialJobs);
  const [view, setView] = useState<EpStage>(() => ((EP_STAGES as readonly string[]).includes(props.initialView ?? "") ? (props.initialView as EpStage) : props.initialData.approved.video ? "edit" : props.initialData.approved.acting ? "video" : props.initialData.approved.shots ? "acting" : props.initialData.approved.script ? "shots" : props.initialData.approved.scenes ? "script" : "scenes"));
  const [showHistory, setShowHistory] = useState(false);
  const members = useMemo(() => new Map(props.members), [props.members]);
  const { series, number } = props;
  const mark = useMemo(() => seriesBasis(series), [series]);
  const cast = useMemo(() => series.characters.map((c) => c.name.trim()).filter(Boolean), [series]);

  const ask = useCallback<PlanCtx["ask"]>(
    async (kind: PlanJob, input: PlanInputT = {}) => {
      if (!(await doc.flush())) return null;
      return jobs.requestPlan({ kind, ...input });
    },
    [doc, jobs],
  );
  const apply = useCallback((x: EpisodeData, kind: PlanJob, output: unknown, input: PlanInputT) => applyEpisodeJob(x, kind, output, input, series), [series]);
  useAutoApply({ jobs, canEdit: props.canEdit, hold: doc.held, data: doc.data, commit: doc.commit, apply, pictures: applyClip });
  usePictureNudge(props.projectId, jobs);
  const [assets, setAssets] = useState(() => new Map((props.initialAssets ?? []).map((a) => [a.id, a])));
  const addAsset = useCallback((a: AssetView) => setAssets((m) => (m.has(a.id) ? m : new Map(m).set(a.id, a))), []);

  // "빈 씬 모두 쓰기 / 나누기": one request does a few minutes of screen time; the next goes out when its answer is in
  const [chain, setChainState] = useState<"" | "ep_script" | "ep_shots" | "ep_acting">("");
  const sending = useRef(false);
  /** 대본: write anew (true), or move the given script in as it is */
  const scriptFresh = useRef(false);
  /** the jobs that were already there when the run started: an older failure does not stop a new run */
  const before = useRef(new Set<string>());
  const setChain = useCallback(
    (on: "" | "ep_script" | "ep_shots" | "ep_acting") => {
      if (on) before.current = new Set(jobs.jobs.map((j) => j.id));
      setChainState(on);
    },
    [jobs.jobs],
  );
  useEffect(() => {
    if (!chain || sending.current) return;
    const mine = jobs.jobs.filter((j) => j.kind === chain);
    if (mine.some((j) => active(j) || (j.status === "done" && j.applied_version === null))) return;
    if (mine[0]?.status === "failed" && !before.current.has(mine[0].id)) return setChainState("");
    const batch = chain === "ep_script" ? nextScriptBatch(doc.data) : chain === "ep_shots" ? nextShotBatch(doc.data) : nextActingBatch(doc.data);
    if (!batch.length) return setChainState("");
    sending.current = true;
    void ask(chain, { sceneIds: batch, ...(chain === "ep_script" && scriptFresh.current ? { fresh: true } : {}) }).then((id) => {
      sending.current = false;
      if (!id) setChainState("");
    });
  }, [chain, jobs.jobs, doc.data, ask]);

  const ctx = useMemo<PlanCtx>(() => ({ projectId: props.projectId, workspaceId: props.workspaceId, canEdit: props.canEdit && !doc.held, jobs, ask, assets, addAsset, flush: doc.flush }), [props.projectId, props.workspaceId, props.canEdit, doc.held, jobs, ask, assets, addAsset, doc.flush]);
  const d = doc.data;
  const running = jobs.jobs.filter(active).length;
  const openStages = STAGES.filter((s) => stageStatus(series, s) !== "approved");
  const go = (v: EpStage) => {
    setView(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const router = useRouter();
  /** 애셋 is kept with the planning document: the approval just given is saved before leaving this one. */
  const approving = useRef<Promise<unknown> | null>(null);
  const goAssets = async () => {
    const saved = approving.current ? await approving.current : true;
    if (saved && (await doc.flush())) router.push(`/projects/${props.seriesId}?view=assets`);
  };
  const shell = (stage: EpStage) => ({
    title: EP_STAGE_LABEL[stage],
    status: epStageStatus(d, stage, mark),
    issues: epStageIssues(d, stage, mark, cast),
    notes: epStageNotes(d, stage, series.episodeSeconds),
    onApprove: () => {
      approving.current = doc.commit(approveEpStage(doc.data, stage, mark), "approve", `${EP_STAGE_LABEL[stage]} 승인`);
    },
    onReopen: () => void doc.commit(editEpStage(doc.data, stage, (x) => x), "unapprove", `${EP_STAGE_LABEL[stage]} 승인 취소`),
  });

  return (
    <PlanProvider value={ctx}>
      <DocHeader
        back={{ href: "/projects", label: "← 작품 목록" }}
        title={`${series.title || "작품"} · ${number || d.number}화`}
        sub={`회차 길이 ${fmtSeconds(series.episodeSeconds)} · 씬 ${d.scenes.length}개 · 대본 예상 ${fmtSeconds(episodeScriptSeconds(d))} · 쇼트 ${episodeShotCount(d)}개`}
        status={doc.status}
        version={doc.version}
        running={running}
        readOnly={!props.canEdit}
        onHistory={() => setShowHistory(true)}
      >
        {series.episodeCount === 1 && <EpisodeTabs work={props.work ?? []} currentId={props.seriesId} series={series} workspaceId={props.workspaceId} canEdit={props.canEdit} />}
      </DocHeader>
      <main className="mx-auto max-w-[1500px] px-4 sm:px-6 py-6 grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)] items-start">
        <FlowNav
          current={view}
          assets={assetProgress(series)}
          local={(k) => (EP_STAGES as readonly string[]).includes(k)}
          go={(k) => go(k as EpStage)}
          status={(k) => (k === "assets" ? null : (EP_STAGES as readonly string[]).includes(k) ? epStageStatus(d, k as EpStage, mark) : stageStatus(series, k as Stage))}
          href={(k) => `/projects/${props.seriesId}?view=${k}`}
        />
        <div className="min-w-0 space-y-4">
        <DocNotices doc={doc} what="회차" />
        {number === 0 && series.episodeCount > 1 && <p className="notice notice-warn">이 회차는 지금 작품의 회차 구성에 들어 있지 않습니다(구성에서 빠졌습니다). 내용은 그대로 남아 있습니다.</p>}
        {openStages.length > 0 && (
          <p className="notice notice-info">기획 단계 중 아직 승인하지 않은 것이 있습니다: {openStages.map((s) => STAGE_LABEL[s]).join(", ")}. 기획이 바뀌면 여기 단계에 ‘다시 확인 필요’가 표시됩니다.</p>
        )}
        {view === "scenes" && (
          <StageShell {...shell("scenes")} next={{ label: "대본", go: () => go("script") }} help="회차를 씬으로 나눕니다. 씬은 장소나 시간이 바뀌는 곳에서 나뉘고, 씬 카드에는 누가 무엇을 하고 씬이 끝나면 무엇이 달라지는지를 적습니다.">
            <ScenesStage doc={doc} target={series.episodeSeconds} count={series.episodeCount} hasSource={Boolean(series.source.projectId)} sourceId={series.source.projectId} />
          </StageShell>
        )}
        {view === "shots" && (
          <StageShell {...shell("shots")} next={{ label: "연기·영상 프롬프트", go: () => go("acting") }} help="대본을 쇼트로 나눕니다. 쇼트는 영상 모델에 보낼 한 컷이고, 먼저 글과 설정(사이즈·앵글·움직임·렌즈·길이·나오는 인물)으로 정합니다. 콘티는 선택입니다.">
            <ShotsStage doc={doc} series={series} chain={chain === "ep_shots"} setChain={(v) => setChain(v ? "ep_shots" : "")} />
          </StageShell>
        )}
        {view === "acting" && (
          <StageShell {...shell("acting")} next={{ label: "영상 생성", go: () => go("video") }} help="쇼트를 시퀀스(한 번에 만드는 영상)로 묶고, 쇼트마다 인물의 연기를 설계해 영상 프롬프트를 만듭니다.">
            <ActingStage doc={doc} series={series} chain={chain === "ep_acting"} setChain={(v) => setChain(v ? "ep_acting" : "")} />
          </StageShell>
        )}
        {view === "video" && (
          <StageShell {...shell("video")} next={{ label: "편집·내보내기", go: () => go("edit") }} help="시퀀스마다 영상을 만듭니다. 한 번 만든 영상이 테이크이고, 마음에 드는 테이크를 채택합니다. 영상 모델에는 앞 단계의 프롬프트와 참고 그림(캐릭터 시트·장소·소품)만 보냅니다.">
            <VideoStage doc={doc} series={series} />
          </StageShell>
        )}
        {view === "edit" && (
          <StageShell {...shell("edit")} help="채택한 테이크를 순서대로 이어 한 편으로 만듭니다. 클립의 앞뒤를 자르고, 대사 자막과 음악을 넣어, 한 파일로 내보냅니다.">
            <EditStage doc={doc} series={series} title={`${series.title || "작품"} ${number || d.number}화`} />
          </StageShell>
        )}
        {view === "script" && (
          <StageShell {...shell("script")} next={{ label: "애셋", go: () => void goAssets() }} help="씬마다 지문과 대사를 씁니다. 지문 한 블록이 대략 한 컷이 됩니다. 예상 길이는 대사 1초에 다섯 글자쯤으로 어림한 값입니다.">
            <ScriptStage doc={doc} cast={cast} chain={chain === "ep_script"} setChain={(v, fresh) => { scriptFresh.current = Boolean(fresh); setChain(v ? "ep_script" : ""); }} title={`${series.title} ${number || d.number}화`.trim()} source={series.source} />
          </StageShell>
        )}
        </div>
      </main>
      {showHistory && <VersionHistoryView onClose={() => setShowHistory(false)} members={members} projectId={props.projectId} doc={doc} canEdit={props.canEdit} userId={props.userId} parse={parseEpisode} />}
    </PlanProvider>
  );
}

function move<T>(arr: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= arr.length) return arr;
  const out = [...arr];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// ───────────────────────── 씬 구성 ─────────────────────────

function ScenesStage({ doc, target, count, hasSource, sourceId }: { doc: EpDoc; target: number; count: number; hasSource: boolean; sourceId: string }) {
  // 원고의 씬: the scene headings of the script the team gave, to hold the scenes made here against
  const [manuscript, setManuscript] = useState("");
  useEffect(() => {
    let live = true;
    if (sourceId && count === 1) void manuscriptText(sourceId).then((t) => live && setManuscript(t), () => {});
    return () => {
      live = false;
    };
  }, [sourceId, count]);
  const { canEdit } = usePlan();
  const d = doc.data;
  const set = (fn: (x: EpisodeData) => EpisodeData) => doc.edit("scenes", fn);
  const patch = (id: string, p: Partial<Scene>) => set((x) => ({ ...x, scenes: x.scenes.map((sc) => (sc.id === id ? { ...sc, ...p } : sc)) }));
  const planned = episodePlannedSeconds(d);
  const written = d.scenes.some((sc) => sc.blocks.length);
  const heads = useMemo(() => sceneHeadings(sourceId ? manuscript : d.brief.trim().length > 400 ? d.brief : ""), [sourceId, manuscript, d.brief]);
  return (
    <>
      <div className="card p-4">
        <TextField
          label="이 회차의 내용 (선택)"
          rows={3}
          value={d.brief}
          onChange={(v) => set((x) => ({ ...x, brief: v }))}
          placeholder="예: 캠핑장에 도착해 텐트를 치다 하나와 몰리가 토끼를 따라 숲으로 들어간다"
          help={`비워 두면 AI가 시놉시스${hasSource ? "와 원고" : ""}를 ${count}화로 나눴을 때 이 회차가 맡을 부분을 씁니다.`}
        />
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <AiButton
          kind="ep_scenes"
          label={d.scenes.length ? "씬 구성 다시 만들기" : "씬 구성 만들기"}
          withNote
          confirm={d.scenes.length ? `지금 씬 구성${written ? "과 이미 쓴 대본" : ""}을 새 구성으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?` : undefined}
        />
      </div>
      {d.scenes.length > 0 && (
        <p className={`notice ${Math.abs(planned - target) > target * 0.25 ? "notice-warn" : "notice-info"}`}>
          씬 길이의 합 <strong>{fmtSeconds(planned)}</strong> / 회차 길이 {fmtSeconds(target)}
        </p>
      )}
      {d.scenes.length > 0 && heads.length > 0 &&
        (heads.length === d.scenes.length ? (
          <p className="notice notice-info">
            {sourceId ? "원고" : "‘이 회차의 내용’"}의 씬 <strong>{heads.length}개</strong>와 씬 수가 같습니다.
          </p>
        ) : (
          <details className="notice notice-warn">
            <summary>
              {sourceId ? "원고" : "‘이 회차의 내용’"}에는 씬이 <strong>{heads.length}개</strong>인데 지금 씬 구성은 <strong>{d.scenes.length}개</strong>입니다. 합쳐졌거나 빠진 씬이 없는지 확인하세요. (원고의 씬 목록 보기)
            </summary>
            <ol className="mt-2 list-decimal pl-5 text-sm">
              {heads.map((h, i) => (
                <li key={i}>{h.text}</li>
              ))}
            </ol>
          </details>
        ))}
      <ol className="space-y-3">
        {d.scenes.map((sc, i) => (
          <li key={sc.id} className="card p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">S#{String(i + 1).padStart(2, "0")}</span>
              <div className="seg" role="group" aria-label="실내·실외">
                {INT_EXT.map((v) => (
                  <button key={v} type="button" aria-pressed={sc.intExt === v} disabled={!canEdit} onClick={() => patch(sc.id, { intExt: v })}>
                    {v === "INT" ? "실내" : "실외"}
                  </button>
                ))}
              </div>
              <input className="input flex-1 min-w-[160px]" value={sc.place} disabled={!canEdit} placeholder="장소" aria-label={`S#${i + 1} 장소`} onChange={(e) => patch(sc.id, { place: e.target.value })} />
              <select className="select w-auto" value={sc.time} disabled={!canEdit} aria-label={`S#${i + 1} 시간대`} onChange={(e) => patch(sc.id, { time: e.target.value })}>
                {[...new Set(["", ...TIMES, sc.time])].map((t) => (
                  <option key={t} value={t}>{t || "시간대"}</option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input
                  className="input w-20"
                  type="number"
                  min={0}
                  value={sc.seconds}
                  disabled={!canEdit}
                  aria-label={`S#${i + 1} 길이(초)`}
                  onChange={(e) => patch(sc.id, { seconds: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                />
                초
              </label>
              {canEdit && (
                <span className="flex gap-1">
                  <button className="btn btn-sm" disabled={i === 0} aria-label="위로" onClick={() => set((x) => ({ ...x, scenes: move(x.scenes, i, -1) }))}>↑</button>
                  <button className="btn btn-sm" disabled={i === d.scenes.length - 1} aria-label="아래로" onClick={() => set((x) => ({ ...x, scenes: move(x.scenes, i, 1) }))}>↓</button>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() => {
                      if (sc.blocks.length && !window.confirm("이 씬의 대본도 함께 지워집니다(버전 기록에는 남습니다). 지울까요?")) return;
                      set((x) => ({ ...x, scenes: x.scenes.filter((k) => k.id !== sc.id) }));
                    }}
                  >
                    지우기
                  </button>
                </span>
              )}
            </div>
            <TextField label="씬 카드" rows={3} value={sc.summary} onChange={(v) => patch(sc.id, { summary: v })} placeholder="누가 무엇을 하고, 이 씬이 끝나면 무엇이 달라지는가" />
          </li>
        ))}
      </ol>
      {canEdit && d.scenes.length < 80 && (
        <button className="btn" onClick={() => set((x) => ({ ...x, scenes: [...x.scenes, { id: newId(), intExt: "INT", place: "", time: "", summary: "", seconds: 0, blocks: [], shots: [], set: [], seqs: {}, clips: {} }] }))}>
          + 씬 더하기
        </button>
      )}
    </>
  );
}

// ───────────────────────── 대본 ─────────────────────────

/** The script as a plain text file, in the usual Korean screenplay layout. */
function scriptText(title: string, d: EpisodeData) {
  const body = d.scenes
    .map((sc, i) => `${sceneHeading(sc, i)}\n\n${sc.blocks.map((b) => (b.kind === "dialogue" ? `${b.character}${b.paren ? ` (${b.paren})` : ""}\n    ${b.text}` : b.text)).join("\n\n")}`)
    .join("\n\n\n");
  return `${title}\n\n\n${body}\n`;
}

/** The manuscript the team attached, as text (it is kept as a document of its own). */
async function manuscriptText(sourceId: string): Promise<string> {
  const sb = supabaseBrowser();
  const { data: p } = await sb.from("projects").select("current_version").eq("id", sourceId).maybeSingle();
  if (!p) return "";
  const { data: v } = await sb.from("project_versions").select("text:data->>text").eq("project_id", sourceId).eq("version", p.current_version).maybeSingle();
  return ((v as { text?: string | null } | null)?.text ?? "").trim();
}
function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]/g, " ")}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

function ScriptStage({ doc, cast, chain, setChain, title, source }: { doc: EpDoc; cast: string[]; chain: boolean; setChain: (v: boolean, fresh?: boolean) => void; title: string; source: { projectId: string; fileName: string } }) {
  const { canEdit, jobs } = usePlan();
  const d = doc.data;
  const set = (fn: (x: EpisodeData) => EpisodeData) => doc.edit("script", fn);
  const setBlocks = (sceneId: string, fn: (b: Block[]) => Block[]) => set((x) => ({ ...x, scenes: x.scenes.map((sc) => (sc.id === sceneId ? { ...sc, blocks: fn(sc.blocks) } : sc)) }));
  const empty = d.scenes.filter((sc) => !sc.blocks.length).length;
  const writing = jobs.jobs.some((j) => j.kind === "ep_script" && active(j));
  const lastFailed = jobs.jobs.find((j) => j.kind === "ep_script");
  const listId = "cast-names";
  // a script the team gave: the attached manuscript, or an episode brief long enough to be one
  const attached = Boolean(source.projectId);
  const given = attached || d.brief.trim().length > 400;
  const none = empty === d.scenes.length;
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [mode, setMode] = useState<"move" | "write">("move");

  if (!d.scenes.length) return <p className="card p-8 text-center text-muted">먼저 ‘씬 구성’에서 씬을 나누세요.</p>;
  return (
    <>
      <datalist id={listId}>
        {cast.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="btn btn-dark"
          disabled={!canEdit || !empty || chain || writing || !given}
          title={given ? undefined : "옮길 원고가 없습니다. 기획에서 원고를 첨부하거나 ‘이 회차의 내용’에 대본을 붙여 넣으세요."}
          onClick={() => {
            setMode("move");
            setChain(true, false);
          }}
        >
          {(chain || writing) && mode === "move" ? "원고를 씬마다 옮기는 중…" : empty ? `대본 옮기기 · 빈 씬 ${empty}개` : "대본 옮기기"}
        </button>
        <button
          className={`btn ${given ? "" : "btn-dark"}`}
          disabled={!canEdit || !empty || chain || writing}
          onClick={() => {
            setMode("write");
            setChain(true, true);
          }}
        >
          {(chain || writing) && mode === "write" ? "AI가 대본을 쓰는 중…" : empty ? `대본 쓰기 · 빈 씬 ${empty}개` : "대본 쓰기"}
        </button>
        {!empty && <span className="pill pill-ok">모든 씬에 대본이 있습니다</span>}
        {chain && <button className="btn btn-sm" onClick={() => setChain(false)}>이번 묶음까지만 하고 멈추기</button>}
        <button className="btn" disabled={none} title={none ? "아직 씬에 들어간 대본이 없습니다." : undefined} onClick={() => saveText(title, scriptText(title, d))}>
          대본 내려받기 (TXT)
        </button>
        {attached && (
          <button
            className="btn"
            disabled={fetching}
            onClick={() => {
              setFetching(true);
              setFetchError(null);
              void manuscriptText(source.projectId)
                .then((text) => (text ? saveText(`${(source.fileName || title).replace(/\.[a-z0-9]+$/i, "")} 원고`, text) : setFetchError("첨부한 원고를 읽지 못했습니다.")))
                .catch(() => setFetchError("첨부한 원고를 읽지 못했습니다."))
                .finally(() => setFetching(false));
            }}
          >
            {fetching ? "원고 읽는 중…" : "첨부한 원고 내려받기 (TXT)"}
          </button>
        )}
        <span className="text-sm text-muted">
          예상 길이 {fmtSeconds(episodeScriptSeconds(d))} · 씬 길이 합 {fmtSeconds(episodePlannedSeconds(d))}
        </span>
        {fetchError && <span className="notice notice-error basis-full" role="alert">{fetchError}</span>}
        <span className="text-sm text-muted basis-full">
          <b>대본 옮기기</b>: {given ? `${attached ? `첨부한 원고(${source.fileName || "원고"})` : "‘이 회차의 내용’에 적은 대본"}의 지문과 대사를 고치지 않고 씬마다 그대로 옮깁니다.` : "첨부한 원고가 있을 때 쓸 수 있습니다."} <b>대본 쓰기</b>: AI가 씬 카드에 맞춰 새로 씁니다{given ? "(원고는 참고만 합니다)" : ""}. 씬마다 따로 고를 수도 있습니다.
        </span>
      </div>
      {(chain || writing) && (
        <p className="notice notice-info" aria-live="polite">
          씬을 화면 시간 3분쯤씩 묶어 차례로 씁니다(묶음마다 1~3분). 쓰는 대로 아래에 채워지고, 이 창을 열어 둔 동안 다음 묶음으로 이어집니다.
        </p>
      )}
      {!writing && lastFailed?.status === "failed" && <p className="notice notice-error">{lastFailed.error ?? "대본 쓰기에 실패했습니다."}</p>}
      <ol className="space-y-4">
        {d.scenes.map((sc, i) => {
          const sec = sceneScriptSeconds(sc);
          const off = sc.seconds > 0 && sc.blocks.length > 0 && Math.abs(sec - sc.seconds) > Math.max(5, sc.seconds * 0.35);
          return (
            <li key={sc.id} className="card p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold flex-1 min-w-[200px]">{sceneHeading(sc, i)}</h3>
                <span className={`pill ${off ? "pill-warn" : ""}`}>
                  예상 {fmtSeconds(sec)} / 계획 {fmtSeconds(sc.seconds)}
                </span>
                {given && (
                  <AiButton
                    kind="ep_script"
                    small
                    label={sc.blocks.length ? "이 씬 다시 옮기기" : "이 씬 옮기기"}
                    input={{ sceneIds: [sc.id] }}
                    match={(j) => ((j.input as { sceneIds?: string[] } | null)?.sceneIds ?? []).includes(sc.id) && Boolean((j.input as { fresh?: boolean } | null)?.fresh) === false}
                    disabled={chain}
                    confirm={sc.blocks.length ? "이 씬의 대본을 원고에서 다시 옮긴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
                  />
                )}
                <AiButton
                  kind="ep_script"
                  small
                  label={sc.blocks.length ? "이 씬 다시 쓰기" : "이 씬 쓰기"}
                  input={{ sceneIds: [sc.id], fresh: true }}
                  match={(j) => ((j.input as { sceneIds?: string[] } | null)?.sceneIds ?? []).includes(sc.id) && Boolean((j.input as { fresh?: boolean } | null)?.fresh) === true}
                  disabled={chain}
                  confirm={sc.blocks.length ? "이 씬의 대본을 AI가 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
                />
              </div>
              <p className="text-sm text-muted">{sc.summary}</p>
              <ul className="space-y-2">
                {sc.blocks.map((b, k) => (
                  <li key={b.id} className={`rounded-lg border border-line p-2 flex flex-wrap items-start gap-2 ${b.kind === "dialogue" ? "bg-[#fbfaf5] sm:ml-10" : "bg-white"}`}>
                    <select
                      className="select w-auto"
                      value={b.kind}
                      disabled={!canEdit}
                      aria-label="블록 종류"
                      onChange={(e) => setBlocks(sc.id, (bs) => bs.map((x) => (x.id === b.id ? { ...x, kind: e.target.value as Block["kind"], character: e.target.value === "action" ? "" : x.character, paren: e.target.value === "action" ? "" : x.paren } : x)))}
                    >
                      <option value="action">지문</option>
                      <option value="dialogue">대사</option>
                    </select>
                    {b.kind === "dialogue" && (
                      <>
                        <input
                          className={`input w-32 ${speakersOf(b.character, cast).some((n) => !cast.includes(n)) ? "border-[#e0b04a]" : ""}`}
                          list={listId}
                          value={b.character}
                          disabled={!canEdit}
                          placeholder="인물"
                          aria-label="말하는 인물"
                          onChange={(e) => setBlocks(sc.id, (bs) => bs.map((x) => (x.id === b.id ? { ...x, character: e.target.value } : x)))}
                        />
                        <input
                          className="input w-36"
                          value={b.paren}
                          disabled={!canEdit}
                          placeholder="(말하는 방식)"
                          aria-label="말하는 방식"
                          onChange={(e) => setBlocks(sc.id, (bs) => bs.map((x) => (x.id === b.id ? { ...x, paren: e.target.value } : x)))}
                        />
                      </>
                    )}
                    <textarea
                      className="textarea flex-1 min-w-[240px] !min-h-[44px]"
                      rows={Math.min(6, Math.max(1, Math.ceil(b.text.length / 46)))}
                      value={b.text}
                      disabled={!canEdit}
                      aria-label={b.kind === "dialogue" ? "대사" : "지문"}
                      onChange={(e) => setBlocks(sc.id, (bs) => bs.map((x) => (x.id === b.id ? { ...x, text: e.target.value } : x)))}
                    />
                    <span className="text-[12px] text-muted w-10 text-right pt-2">{blockSeconds(b).toFixed(1)}s</span>
                    {canEdit && (
                      <span className="flex gap-1">
                        <button className="btn btn-sm" disabled={k === 0} aria-label="위로" onClick={() => setBlocks(sc.id, (bs) => move(bs, k, -1))}>↑</button>
                        <button className="btn btn-sm" disabled={k === sc.blocks.length - 1} aria-label="아래로" onClick={() => setBlocks(sc.id, (bs) => move(bs, k, 1))}>↓</button>
                        <button className="btn btn-sm btn-danger" aria-label="블록 지우기" onClick={() => setBlocks(sc.id, (bs) => bs.filter((x) => x.id !== b.id))}>×</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {canEdit && sc.blocks.length < 200 && (
                <div className="flex gap-2">
                  <button className="btn btn-sm" onClick={() => setBlocks(sc.id, (bs) => [...bs, { id: newId(), kind: "action", character: "", paren: "", text: "" }])}>+ 지문</button>
                  <button className="btn btn-sm" onClick={() => setBlocks(sc.id, (bs) => [...bs, { id: newId(), kind: "dialogue", character: bs.findLast((x) => x.kind === "dialogue" && x.character)?.character ?? "", paren: "", text: "" }])}>+ 대사</button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
