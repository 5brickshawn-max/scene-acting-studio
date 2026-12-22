"use client";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { AssetView, JobView } from "@/lib/types";
import { PLAN_JOB_LABEL, isPlanJob, type PlanInputT, type PlanJob } from "@/lib/series/jobs";
import { STATUS_LABEL, type StageStatus } from "@/lib/series/model";
import type { Jobs } from "../use-jobs";

/** What every panel of the series and episode editors shares: who is editing, the AI jobs, and how to ask for one. */
export type PlanCtx = {
  projectId: string;
  workspaceId: string;
  canEdit: boolean;
  jobs: Jobs;
  /** saves pending edits, then sends the request (the AI reads exactly what is on screen) */
  ask: (kind: PlanJob, input?: PlanInputT) => Promise<string | null>;
  /** the pictures this document shows (uploads and generated ones), by id */
  assets: Map<string, AssetView>;
  addAsset: (a: AssetView) => void;
  /** saves pending edits; false when they could not be saved */
  flush: () => Promise<number | boolean>;
};
export const NO_ASSETS: Pick<PlanCtx, "assets" | "addAsset"> = { assets: new Map(), addAsset: () => {} };
const Ctx = createContext<PlanCtx | null>(null);
export const PlanProvider = Ctx.Provider;
export function usePlan() {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePlan outside PlanProvider");
  return v;
}

/** A picture of the visual stage drawn by the picture model, finished and stored. */
export const isPictureJob = (j: JobView) => j.kind.startsWith("hf_sx_") && Boolean((j.output as { assetId?: string } | null)?.assetId);

const active = (j: JobView) => j.status === "queued" || j.status === "running";

/**
 * Answers of finished AI jobs go into the document as they arrive (one at a time, each its own version). `apply`
 * returns the next document, or null when the answer cannot be used.
 */
export function useAutoApply<T>(opts: {
  jobs: Jobs;
  canEdit: boolean;
  hold: boolean;
  data: T;
  commit: (next: T, kind: "ai_apply", note: string | null) => Promise<number | false>;
  apply: (data: T, kind: PlanJob, output: unknown, input: PlanInputT) => T;
  onApplied?: (job: JobView) => void;
  /** pictures drawn by the picture model (hf_sx_* jobs): how a finished one goes into the document */
  pictures?: (data: T, job: JobView) => T;
}) {
  const busy = useRef(false);
  const failed = useRef(new Set<string>());
  const { jobs, canEdit, hold, data, commit, apply, onApplied, pictures } = opts;
  useEffect(() => {
    if (!canEdit || hold || busy.current) return;
    // oldest first, so answers land in the order they were asked for
    const job = [...jobs.jobs].reverse().find((j) => (isPlanJob(j.kind) || (pictures && isPictureJob(j))) && j.status === "done" && j.applied_version === null && j.output && !failed.current.has(j.id));
    if (!job) return;
    busy.current = true;
    void (async () => {
      try {
        const picture = !isPlanJob(job.kind);
        const next = picture ? pictures!(data, job) : apply(data, job.kind as PlanJob, job.output, (job.input ?? {}) as PlanInputT);
        const label = picture ? String((job.input as { label?: string } | null)?.label ?? "그림").split(" · ")[0] : PLAN_JOB_LABEL[job.kind as PlanJob];
        const v = await commit(next, "ai_apply", `${label} 결과 적용`);
        if (v) {
          await jobs.markApplied(job.id, v);
          onApplied?.(job);
        } else failed.current.add(job.id);
      } catch {
        failed.current.add(job.id);
      } finally {
        busy.current = false;
      }
    })();
  }, [jobs, canEdit, hold, data, commit, apply, onApplied, pictures]);
}

/** A button that asks the AI for a stage's draft, with its running and failed states. */
export function AiButton(props: {
  kind: PlanJob;
  label: string;
  input?: PlanInputT;
  /** asked before sending (the request replaces content that is already there) */
  confirm?: string;
  disabled?: boolean;
  reason?: string;
  primary?: boolean;
  small?: boolean;
  /** a note box under the button: what the team wants from this draft */
  withNote?: boolean;
  /** which jobs of this kind are this button's (one button per character) */
  match?: (j: JobView) => boolean;
}) {
  const { jobs, ask, canEdit } = usePlan();
  const latest = jobs.jobs.find((j) => j.kind === props.kind && (props.match?.(j) ?? true));
  const running = Boolean(latest && active(latest));
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(false);
  const [note, setNote] = useState("");
  const id = useId();
  return (
    <div className="space-y-2">
      {props.withNote && (
        <div>
          <label className="field-label" htmlFor={id}>AI에게 전할 말 (선택)</label>
          <input id={id} className="input" value={note} disabled={!canEdit} onChange={(e) => setNote(e.target.value)} placeholder="예: 더 밝고 코믹하게 · 주인공을 아이로 · 원고의 결말은 그대로" />
        </div>
      )}
      <button
        type="button"
        className={`btn ${props.primary ? "btn-primary" : "btn-dark"} ${props.small ? "btn-sm" : ""}`}
        disabled={!canEdit || props.disabled || running || sending}
        onClick={async () => {
          if (props.confirm && !window.confirm(props.confirm)) return;
          setSending(true);
          setRefused(false);
          const jobId = await ask(props.kind, { ...props.input, ...(note.trim() ? { instruction: note.trim() } : {}) });
          setRefused(!jobId);
          setSending(false);
        }}
      >
        {running ? "AI가 쓰는 중…" : props.label}
      </button>
      {props.disabled && props.reason && <p className="field-help">{props.reason}</p>}
      {running && (
        <p className="notice notice-info" aria-live="polite">
          {PLAN_JOB_LABEL[props.kind]} 중입니다(보통 1~3분). 창을 닫아도 서버에서 계속되고, 끝나면 이 화면에 바로 채워집니다. 이전 내용은 ‘버전 기록’에 남습니다.
        </p>
      )}
      {refused && <p className="notice notice-error">{jobs.requestError ?? "AI 요청을 보내지 못했습니다. 저장 상태를 확인하고 다시 시도하세요."}</p>}
      {!refused && !running && latest?.status === "failed" && <p className="notice notice-error">{latest.error ?? "실패했습니다."}</p>}
    </div>
  );
}

const PILL: Record<StageStatus, string> = { empty: "", draft: "pill-accent", approved: "pill-ok", recheck: "pill-warn" };
export function StatusPill({ status }: { status: StageStatus }) {
  return <span className={`pill ${PILL[status]}`}>{STATUS_LABEL[status]}</span>;
}

/** One stage: its title and status, the content, and the approval bar under it. */
export function StageShell(props: {
  title: string;
  help: string;
  status: StageStatus;
  issues: string[];
  /** said before approving; they do not hold it */
  notes?: string[];
  onApprove: () => void;
  onReopen: () => void;
  next?: { label: string; go: () => void };
  children: React.ReactNode;
}) {
  const { canEdit } = usePlan();
  const ok = props.issues.length === 0;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold">{props.title}</h2>
        <StatusPill status={props.status} />
      </div>
      <p className="text-muted -mt-2">{props.help}</p>
      {props.status === "recheck" && (
        <p className="notice notice-warn" role="status">
          이 단계를 승인한 뒤에 앞 단계의 내용이 바뀌었습니다. 아래 내용이 바뀐 앞 단계와 맞는지 확인하고, 필요하면 고친 뒤 다시 승인하세요.
        </p>
      )}
      {props.children}
      <div className="card p-4 space-y-3">
        {props.status !== "approved" && !ok && (
          <ul className="text-[14px] list-disc pl-5 space-y-1">
            {props.issues.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {props.status !== "approved" && props.notes?.map((m) => <p key={m} className="text-[14px] text-muted">참고: {m}</p>)}
        <div className="flex flex-wrap items-center gap-3">
          {props.status === "approved" ? (
            <>
              <span className="pill pill-ok">승인됨</span>
              {canEdit && <button className="btn btn-sm" onClick={props.onReopen}>승인 취소</button>}
              {props.next && <button className="btn btn-primary" onClick={props.next.go}>다음: {props.next.label} →</button>}
            </>
          ) : (
            <>
              <button
                className="btn btn-primary"
                disabled={!canEdit || !ok}
                onClick={() => {
                  props.onApprove();
                  props.next?.go();
                }}
              >
                {props.status === "recheck" ? "확인했어요 — 다시 승인" : "승인"}
                {props.next ? `하고 다음: ${props.next.label} →` : ""}
              </button>
              {!ok && <span className="text-sm text-muted">위 항목을 채우면 승인할 수 있습니다.</span>}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function TextField(props: { label: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; help?: string; max?: number }) {
  const { canEdit } = usePlan();
  const id = useId();
  return (
    <div>
      <label className="field-label" htmlFor={id}>
        {props.label}
        {props.max ? <span className={`ml-2 font-normal ${props.value.length > props.max ? "text-err" : "text-muted"}`}>{props.value.length}/{props.max}자</span> : null}
      </label>
      {props.rows ? (
        <textarea id={id} className="textarea" rows={props.rows} value={props.value} placeholder={props.placeholder} disabled={!canEdit} onChange={(e) => props.onChange(e.target.value)} />
      ) : (
        <input id={id} className="input" value={props.value} placeholder={props.placeholder} disabled={!canEdit} onChange={(e) => props.onChange(e.target.value)} />
      )}
      {props.help && <p className="field-help">{props.help}</p>}
    </div>
  );
}

/** A short list of one-line items (world rules, things that must not appear). */
export function LineList(props: { label: string; items: string[]; onChange: (v: string[]) => void; placeholder?: string; max: number; help?: string }) {
  const { canEdit } = usePlan();
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v || props.items.length >= props.max) return;
    props.onChange([...props.items, v]);
    setDraft("");
  };
  return (
    <div>
      <div className="field-label">{props.label}</div>
      <ul className="flex flex-wrap gap-2 mb-2">
        {props.items.map((it, i) => (
          <li key={`${i}-${it}`} className="pill">
            {it}
            {canEdit && (
              <button type="button" className="ml-1 opacity-60 hover:opacity-100" aria-label={`지우기: ${it}`} onClick={() => props.onChange(props.items.filter((_, k) => k !== i))}>
                ×
              </button>
            )}
          </li>
        ))}
        {!props.items.length && <li className="text-sm text-muted">아직 없습니다.</li>}
      </ul>
      {canEdit && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input className="input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={props.placeholder} aria-label={`${props.label} 추가`} />
          <button className="btn btn-sm" type="submit" disabled={!draft.trim()}>추가</button>
        </form>
      )}
      {props.help && <p className="field-help">{props.help}</p>}
    </div>
  );
}
