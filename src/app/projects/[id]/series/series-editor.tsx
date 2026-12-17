"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { AssetView, JobView } from "@/lib/types";
import {
  FORMAT_ASPECT,
  FORMAT_LABEL,
  STAGES,
  STAGE_LABEL,
  MAX_EPISODES,
  addAssetPicture,
  addCharacterPicture,
  setVoiceSample,
  addStyleSample,
  seriesAssetIds,
  createEpisode,
  episodeSlots,
  editStage,
  episodeTitle,
  fmtSeconds,
  parseSeries,
  stageStatus,
  type SeriesData,
  type Stage,
} from "@/lib/series/model";
import { applySeriesJob, type PlanInputT, type PlanJob } from "@/lib/series/jobs";
import { useDoc } from "../use-project-doc";
import { useJobs } from "../use-jobs";
import { VersionHistoryView } from "../history";
import { DocHeader, DocNotices } from "./doc-frame";
import { PlanProvider, StatusPill, useAutoApply, usePlan, type PlanCtx } from "./shared";
import { CharactersStage, IdeaStage, LoglineStage, PlanStage, StyleStage, WorldStage, type SeriesDoc } from "./stages";
import { AssetsPanel } from "./assets-panel";
import { useMissingAssets, usePictureNudge } from "./visual";

export type EpisodeRow = { projectId: string; currentStep: number; approvedThrough: number; updatedAt: string };

const OPS = { parse: parseSeries, reopen: (d: SeriesData, stage: Stage | "settings") => (stage === "settings" ? d : editStage(d, stage, (x) => x)) };
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 300, 420, 600, 900, 1200, 1500, 1800];
type View = Stage | "episodes" | "assets";

/** A picture the picture model finished goes into the document: a style sample, or a character's picture. */
function applyPicture(d: SeriesData, job: JobView): SeriesData {
  const assetId = (job.output as { assetId?: string } | null)?.assetId;
  if (!assetId) return d;
  const input = (job.input ?? {}) as { characterId?: string; sheet?: boolean; itemId?: string; voiceId?: string };
  if (job.kind === "hf_sx_asset" && input.itemId) return addAssetPicture(d, input.itemId, assetId);
  if (job.kind === "hf_sx_voice" && input.characterId) return setVoiceSample(d, input.characterId, assetId, input.voiceId ?? "");
  if (job.kind === "hf_sx_style") return addStyleSample(d, assetId);
  if (job.kind === "hf_sx_char" && input.characterId) return addCharacterPicture(d, input.characterId, assetId, Boolean(input.sheet));
  return d;
}

/** Fetches the pictures the document points at that the page does not hold yet (inside the provider). */
function AssetLoader({ ids }: { ids: string[] }) {
  useMissingAssets(ids);
  return null;
}

export function SeriesEditor(props: {
  projectId: string;
  workspaceId: string;
  userId: string;
  canEdit: boolean;
  initialData: SeriesData;
  recovered: boolean;
  initialVersion: number;
  initialJobs: JobView[];
  initialAssets?: AssetView[];
  members: [string, string][];
  /** the episode documents that exist, by project id */
  episodeRows: EpisodeRow[];
}) {
  const doc = useDoc<SeriesData, Stage | "settings">(props.projectId, { data: props.initialData, version: props.initialVersion }, !props.canEdit, props.recovered, OPS);
  const jobs = useJobs(props.projectId, props.initialJobs);
  const [view, setView] = useState<View>(() => {
    const first = STAGES.find((s) => stageStatus(props.initialData, s) !== "approved");
    return first ?? "episodes";
  });
  const [showHistory, setShowHistory] = useState(false);
  const members = useMemo(() => new Map(props.members), [props.members]);

  const ask = useCallback<PlanCtx["ask"]>(
    async (kind: PlanJob, input: PlanInputT = {}) => {
      if (!(await doc.flush())) return null;
      return jobs.requestPlan({ kind, ...input });
    },
    [doc, jobs],
  );
  useAutoApply({ jobs, canEdit: props.canEdit, hold: doc.held, data: doc.data, commit: doc.commit, apply: applySeriesJob, pictures: applyPicture });
  usePictureNudge(props.projectId, jobs);
  const [assets, setAssets] = useState(() => new Map((props.initialAssets ?? []).map((a) => [a.id, a])));
  const addAsset = useCallback((a: AssetView) => setAssets((m) => (m.has(a.id) ? m : new Map(m).set(a.id, a))), []);
  const assetIds = useMemo(() => seriesAssetIds(doc.data), [doc.data]);

  const go = (v: View) => {
    setView(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const ctx = useMemo<PlanCtx>(() => ({ projectId: props.projectId, workspaceId: props.workspaceId, canEdit: props.canEdit && !doc.held, jobs, ask, assets, addAsset, flush: doc.flush }), [props.projectId, props.workspaceId, props.canEdit, doc.held, jobs, ask, assets, addAsset, doc.flush]);
  const d = doc.data;
  const running = jobs.jobs.filter((j) => j.status === "queued" || j.status === "running").length;

  return (
    <PlanProvider value={ctx}>
      <AssetLoader ids={assetIds} />
      <DocHeader
        back={{ href: "/projects", label: "← 작품 목록" }}
        title={d.title || "이름 없는 작품"}
        sub={`${FORMAT_LABEL[d.format]} · ${d.episodeCount}화 × ${fmtSeconds(d.episodeSeconds)}`}
        status={doc.status}
        version={doc.version}
        running={running}
        readOnly={!props.canEdit}
        onHistory={() => setShowHistory(true)}
      />
      <main className="mx-auto max-w-[1500px] px-4 sm:px-6 py-6 grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)] items-start">
        <nav aria-label="단계" className="lg:sticky lg:top-[84px] space-y-4">
          <div>
            <div className="eyebrow mb-2">기획</div>
            <ol className="space-y-1">
              {STAGES.map((s, i) => (
                <li key={s}>
                  <button
                    onClick={() => go(s)}
                    aria-current={view === s ? "step" : undefined}
                    className={`w-full text-left rounded-lg border px-3 py-2 flex items-center gap-2 text-[14px] font-semibold ${view === s ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-white"}`}
                  >
                    <span className="flex-1 truncate">
                      {i + 1}. {STAGE_LABEL[s]}
                    </span>
                    <StatusPill status={stageStatus(d, s)} />
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <div className="eyebrow mb-2">회차 작업</div>
            <button
              onClick={() => go("episodes")}
              aria-current={view === "episodes" ? "step" : undefined}
              className={`w-full text-left rounded-lg border px-3 py-2 text-[14px] font-semibold ${view === "episodes" ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-white"}`}
            >
              씬 구성·대본 ({d.episodeCount}화)
            </button>
            <button
              onClick={() => go("assets")}
              aria-current={view === "assets" ? "step" : undefined}
              className={`mt-1 w-full text-left rounded-lg border px-3 py-2 text-[14px] font-semibold ${view === "assets" ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-white"}`}
            >
              애셋 — 장소·소품·의상 ({d.assets.length})
            </button>
          </div>
          <p className="text-[13px] text-muted">
            시리즈 제작 전 구간을 쓸 수 있습니다 — 써 보고 의견을 주세요
          </p>
        </nav>
        <div className="min-w-0 space-y-4">
          <DocNotices doc={doc} what="작품" />
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <TitleField doc={doc} />
            <LengthFields doc={doc} />
          </div>
          {view === "idea" && <IdeaStage doc={doc} go={go} />}
          {view === "logline" && <LoglineStage doc={doc} go={go} />}
          {view === "world" && <WorldStage doc={doc} go={go} />}
          {view === "plan" && <PlanStage doc={doc} go={go} />}
          {view === "style" && <StyleStage doc={doc} go={go} />}
          {view === "characters" && <CharactersStage doc={doc} go={go} />}
          {view === "assets" && <AssetsPanel doc={doc} />}
          {view === "episodes" && <EpisodesPanel doc={doc} rows={props.episodeRows} go={go} />}
        </div>
      </main>
      {showHistory && <VersionHistoryView onClose={() => setShowHistory(false)} members={members} projectId={props.projectId} doc={doc} canEdit={props.canEdit} userId={props.userId} parse={parseSeries} />}
    </PlanProvider>
  );
}

function TitleField({ doc }: { doc: SeriesDoc }) {
  const { canEdit } = usePlan();
  const [v, setV] = useState(doc.data.title);
  useEffect(() => setV(doc.data.title), [doc.data.title]);
  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold text-muted">작품 제목</span>
      <input
        className="input max-w-md"
        value={v}
        disabled={!canEdit}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const t = v.trim();
          // the title is not part of any stage: changing it re-opens nothing
          if (t && t !== doc.data.title) void doc.commit({ ...doc.data, title: t }, "save", "제목 변경");
          else setV(doc.data.title);
        }}
      />
    </label>
  );
}

/** 분량: how many episodes and how long each is — only numbers, changed at any time, approvals untouched. */
function LengthFields({ doc }: { doc: SeriesDoc }) {
  const { canEdit } = usePlan();
  const d = doc.data;
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="분량">
      <span className="text-sm font-semibold text-muted">분량</span>
      <input
        className="input w-20"
        type="number"
        min={1}
        max={MAX_EPISODES}
        value={d.episodeCount}
        disabled={!canEdit}
        aria-label="회차 수"
        onChange={(e) => {
          const n = Math.max(1, Math.min(MAX_EPISODES, Math.round(Number(e.target.value) || 1)));
          doc.edit("settings", (x) => ({ ...x, episodeCount: n }));
        }}
      />
      <span className="text-sm">화 ×</span>
      <select className="select w-auto" value={d.episodeSeconds} disabled={!canEdit} aria-label="회차당 길이" onChange={(e) => doc.edit("settings", (x) => ({ ...x, episodeSeconds: Number(e.target.value) }))}>
        {[...new Set([...LENGTHS, d.episodeSeconds])].sort((a, b) => a - b).map((sec) => (
          <option key={sec} value={sec}>{fmtSeconds(sec)}</option>
        ))}
      </select>
      <span className="text-sm text-muted">= 약 {fmtSeconds(d.episodeCount * d.episodeSeconds)}</span>
    </div>
  );
}

const EP_STEP = ["씬 구성", "대본", "쇼트 분할", "연기·영상 프롬프트", "영상 생성", "편집·내보내기", "완성"];

function EpisodesPanel({ doc, rows, go }: { doc: SeriesDoc; rows: EpisodeRow[]; go: (v: View) => void }) {
  const { canEdit, workspaceId, projectId } = usePlan();
  const router = useRouter();
  const d = doc.data;
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(rows.map((r) => [r.projectId, r]));
  const open = STAGES.filter((s) => stageStatus(d, s) !== "approved");

  /** An episode's document is made the first time the episode is opened, and its slot remembers it. */
  async function openEpisode(index: number) {
    const slots = episodeSlots(doc.data, index + 1);
    const slot = slots[index];
    if (slot.projectId) return router.push(`/projects/${slot.projectId}`);
    setBusy(index);
    setError(null);
    const name = episodeTitle(d.title, index + 1);
    const { data: epId, error } = await supabaseBrowser().rpc("create_project", { p_workspace_id: workspaceId, p_name: name, p_data: createEpisode(projectId, index + 1, name) });
    if (error || !epId) {
      setBusy(null);
      return setError("회차 문서를 만들지 못했습니다: " + (error?.message ?? ""));
    }
    // linking the document is bookkeeping, not a change of the plan: approvals stay
    const v = await doc.commit({ ...doc.data, episodes: episodeSlots(doc.data, index + 1).map((x, i) => (i === index ? { ...x, projectId: epId as string } : x)) }, "save", `${index + 1}화 문서 만들기`);
    setBusy(null);
    if (v) router.push(`/projects/${epId}`);
  }

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">회차 작업 — 씬 구성·대본</h2>
      <p className="text-muted -mt-2">
        회차는 숫자로만 정합니다(위 ‘분량’). 회차마다 씬으로 나누고(씬 구성) 대본을 씁니다. 회차는 각자 저장되고 버전이 따로 쌓여, 여러 사람이 다른 회차를 동시에 작업할 수 있습니다. 화면비 {FORMAT_ASPECT[d.format]} · 회차당 {fmtSeconds(d.episodeSeconds)}.
      </p>
      {open.length > 0 && (
        <p className="notice notice-warn">
          아직 승인하지 않은 기획 단계가 있습니다: {open.map((s) => STAGE_LABEL[s]).join(", ")}. 회차를 먼저 써도 되지만, 기획이 바뀌면 회차에 ‘다시 확인 필요’가 표시됩니다.{" "}
          <button className="underline" onClick={() => go(open[0])}>
            {STAGE_LABEL[open[0]]} 단계로
          </button>
        </p>
      )}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <ol className="card divide-y divide-line">
        {Array.from({ length: d.episodeCount }, (_, i) => {
          const slot = d.episodes[i];
          const row = slot?.projectId ? byId.get(slot.projectId) : undefined;
          return (
            <li key={i} className="p-4 flex flex-wrap items-center gap-4">
              <span className="grid place-items-center size-10 rounded-full bg-[#26301f] text-white font-bold shrink-0">{i + 1}</span>
              <div className="flex-1 min-w-[160px] font-semibold">{i + 1}화</div>
              <span className={`pill ${row ? (row.approvedThrough >= 5 ? "pill-ok" : "pill-accent") : ""}`}>{row ? EP_STEP[Math.min(6, row.approvedThrough + 1)] + (row.approvedThrough >= 5 ? "" : " 작업 중") : "시작 전"}</span>
              {slot?.projectId ? (
                <Link className="btn btn-sm btn-primary" href={`/projects/${slot.projectId}`}>
                  열기
                </Link>
              ) : (
                <button className="btn btn-sm btn-primary" disabled={!canEdit || busy !== null} onClick={() => openEpisode(i)}>
                  {busy === i ? "만드는 중…" : "시작하기"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {d.episodes.slice(d.episodeCount).some((e) => e.projectId) && (
        <p className="field-help">회차 수를 줄여 보이지 않는 회차의 문서가 있습니다. 회차 수를 다시 늘리면 그대로 나타납니다.</p>
      )}
    </section>
  );
}
