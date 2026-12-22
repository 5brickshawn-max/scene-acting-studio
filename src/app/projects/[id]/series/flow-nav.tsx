"use client";
/**
 * 회차 하나의 모든 단계 (2026-12-19): an episode is planned and produced in one line of stages — idea to export.
 * The planning stages and the production stages are kept in two documents (each with its own versions), so a stage
 * of the other document is a link; the menu is the same on both.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { EP_STAGES, EP_STAGE_LABEL, STAGES, STAGE_LABEL, nextEpisode, type EpStage, type SeriesData, type Stage, type StageStatus } from "@/lib/series/model";
import { StatusPill } from "./shared";

/** One episode of the work: its planning document, its number, its name. */
export type WorkRow = { seriesId: string; number: number; name: string };
export type FlowKey = Stage | EpStage | "assets";
/** The stages in working order: planning, then the script, the assets drawn from it, and the production. */
export const FLOW: { title: string; keys: FlowKey[] }[] = [
  { title: "기획", keys: [...STAGES] },
  { title: "대본", keys: ["scenes", "script", "assets"] },
  { title: "제작", keys: EP_STAGES.filter((s) => s !== "scenes" && s !== "script") },
];
export const flowLabel = (k: FlowKey) => (k === "assets" ? "애셋" : (STAGE_LABEL as Record<string, string>)[k] ?? EP_STAGE_LABEL[k as EpStage]);
/** 애셋 is a library without an approval: how many of its items have their picture is its state. */
export const assetProgress = (d: SeriesData) => ({ total: d.assets.length, done: d.assets.filter((a) => a.imageAssetId).length });
export const isFlowKey = (k: string | undefined): k is FlowKey => Boolean(k) && FLOW.some((g) => g.keys.includes(k as FlowKey));

export function FlowNav(props: {
  current: FlowKey | null;
  status: (k: FlowKey) => StageStatus | null;
  assets: { total: number; done: number };
  /** a stage of this document */
  local: (k: FlowKey) => boolean;
  go: (k: FlowKey) => void;
  /** a stage of the other document: where it is, or how to get there (the production document is made on first use) */
  href: (k: FlowKey) => string | null;
  open?: (k: FlowKey) => void;
  busy?: boolean;
}) {
  let n = 0;
  const cls = (on: boolean) => `w-full text-left rounded-lg border px-3 py-2 flex items-center gap-2 text-[14px] font-semibold ${on ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-white"}`;
  return (
    <nav aria-label="단계" className="lg:sticky lg:top-[84px] space-y-4 lg:max-h-[calc(100vh-100px)] lg:overflow-auto">
      {FLOW.map((g) => (
        <div key={g.title}>
          <div className="eyebrow mb-2">{g.title}</div>
          <ol className="space-y-1">
            {g.keys.map((k) => {
              n += 1;
              const st = props.status(k);
              const body = (
                <>
                  <span className="flex-1 truncate">
                    {n}. {flowLabel(k)}
                  </span>
                  {k !== "assets" ? (
                    st && <StatusPill status={st} />
                  ) : props.assets.total ? (
                    <span className={`pill ${props.assets.done === props.assets.total ? "pill-ok" : "pill-accent"}`}>{`그림 ${props.assets.done}/${props.assets.total}`}</span>
                  ) : (
                    <StatusPill status="empty" />
                  )}
                </>
              );
              const href = props.local(k) ? null : props.href(k);
              return (
                <li key={k}>
                  {props.local(k) ? (
                    <button onClick={() => props.go(k)} aria-current={props.current === k ? "step" : undefined} className={cls(props.current === k)}>
                      {body}
                    </button>
                  ) : href ? (
                    <Link href={href} className={cls(false)}>
                      {body}
                    </Link>
                  ) : (
                    <button onClick={() => props.open?.(k)} disabled={props.busy || !props.open} className={cls(false)}>
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </nav>
  );
}

/** 회차: the work's episodes side by side, and a new one. */
export function EpisodeTabs(props: { work: WorkRow[]; currentId: string; series: SeriesData; workspaceId: string; canEdit: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = [...props.work].sort((a, b) => a.number - b.number);
  async function add(copy: boolean) {
    setBusy(true);
    setError(null);
    const number = Math.max(0, ...rows.map((r) => r.number)) + 1;
    const rootId = props.series.work.id || props.currentId;
    const title = props.series.title.trim() || "작품";
    const { data, error } = await supabaseBrowser().rpc("create_project", { p_workspace_id: props.workspaceId, p_name: `${title} ${number}화`, p_data: nextEpisode(props.series, rootId, number, copy) });
    setBusy(false);
    if (error || !data) return setError("회차를 만들지 못했습니다: " + (error?.message ?? ""));
    router.push(`/projects/${data}`);
  }
  return (
    <div className="relative flex flex-wrap items-center gap-1.5" role="group" aria-label="회차">
      {rows.map((r) =>
        r.seriesId === props.currentId ? (
          <span key={r.seriesId} className="pill pill-accent" aria-current="page">{r.number}화</span>
        ) : (
          <Link key={r.seriesId} href={`/projects/${r.seriesId}`} className="pill hover:border-accent" title={r.name}>{r.number}화</Link>
        ),
      )}
      {props.canEdit && (
        <button className="btn btn-sm" aria-expanded={adding} onClick={() => setAdding((v) => !v)} disabled={busy}>
          + 회차
        </button>
      )}
      {adding && (
        <div className="absolute right-0 top-full z-30 mt-2 w-[320px] card p-3 space-y-2 shadow-lg" role="dialog" aria-label="회차 추가">
          <p className="text-sm">
            <b>{Math.max(0, ...rows.map((r) => r.number)) + 1}화</b>를 만듭니다. 회차는 기획부터 편집까지 모두 따로 갖습니다.
          </p>
          <button className="btn btn-primary w-full" disabled={busy} onClick={() => void add(true)}>
            이 회차의 세계관·스타일·캐릭터·애셋을 복사해서 시작
          </button>
          <button className="btn w-full" disabled={busy} onClick={() => void add(false)}>
            빈 회차로 시작
          </button>
          <p className="text-[13px] text-muted">복사한 뒤에는 서로 이어지지 않습니다: 한 회차에서 고쳐도 다른 회차는 그대로입니다.</p>
          {error && <p className="notice notice-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
