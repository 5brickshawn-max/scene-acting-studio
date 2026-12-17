"use client";
/**
 * 비주얼 단계의 부품: 참고 그림 올리기, 그림 모델로 생성(크레딧 확인 → 생성 → 결과가 문서에 들어옴), 후보 고르기.
 * Uploads are stored as `design_ref` assets; generated pictures arrive as assets of their job (lib/higgsfield/gen.ts).
 */
import { useEffect, useId, useRef, useState } from "react";
import { fetchAsset, uploadAsset } from "@/lib/upload";
import type { JobView } from "@/lib/types";
import { IMAGE_MODELS, type ImageModelKey } from "@/lib/higgsfield/models";
import { DEFAULT_SERIES_MODEL, type SeriesSpec } from "@/lib/higgsfield/series-plan";
import type { Jobs } from "../use-jobs";
import { usePlan } from "./shared";

const active = (j: JobView) => j.status === "queued" || j.status === "running";
const fmtCredits = (n: number | null) => (n === null ? "?" : Math.floor(n).toLocaleString("ko-KR"));
export const seriesModel = (key: string): ImageModelKey => (key in IMAGE_MODELS ? (key as ImageModelKey) : DEFAULT_SERIES_MODEL);

/** Pictures the document points at but the page has not loaded yet (generated just now, or restored from history). */
export function useMissingAssets(ids: string[]) {
  const { assets, addAsset } = usePlan();
  const asked = useRef(new Set<string>());
  const key = ids.filter((id) => !assets.has(id)).join(",");
  useEffect(() => {
    for (const id of key ? key.split(",") : []) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void fetchAsset(id).then((a) => a && addAsset(a));
    }
  }, [key, addAsset]);
}

/**
 * The server checks a generation for about five minutes after it starts. One still running after that is checked
 * from here once a minute (keyed by a string, so the job polling does not restart the timer).
 */
export function usePictureNudge(projectId: string, jobs: Jobs) {
  const key = jobs.jobs.filter((j) => j.kind.startsWith("hf_sx_") && active(j)).map((j) => `${j.id}@${j.created_at}`).join(",");
  const refresh = jobs.refresh;
  useEffect(() => {
    if (!key) return;
    const list = key.split(",").map((x) => ({ id: x.split("@")[0], at: Date.parse(x.split("@")[1]) }));
    const t = setInterval(async () => {
      const stale = list.filter((r) => Date.now() - r.at > 5 * 60_000);
      if (!stale.length) return;
      await Promise.all(stale.map((r) => fetch(`/api/projects/${projectId}/higgsfield?job=${r.id}`).catch(() => null)));
      await refresh();
    }, 60_000);
    return () => clearInterval(t);
  }, [key, projectId, refresh]);
}

/** One picture: opens full size in a new tab; `children` are its buttons. */
export function Thumb(props: { id: string; alt: string; badge?: string; wide?: boolean; children?: React.ReactNode }) {
  const { assets } = usePlan();
  const a = assets.get(props.id);
  return (
    <figure className={`rounded-lg border bg-white overflow-hidden ${props.badge ? "border-accent" : "border-line"}`}>
      <div className={`relative bg-[#f1f4ec] ${props.wide ? "aspect-video" : "aspect-[3/4]"}`}>
        {a ? (
          <a href={a.url} target="_blank" rel="noreferrer" title="새 탭에서 크게 보기">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.previewUrl} alt={props.alt} className="absolute inset-0 size-full object-contain" loading="lazy" />
          </a>
        ) : (
          <span className="absolute inset-0 grid place-items-center text-[13px] text-muted">불러오는 중…</span>
        )}
        {props.badge && <span className="pill pill-accent absolute left-1.5 top-1.5">{props.badge}</span>}
      </div>
      {props.children && <figcaption className="p-1.5 flex flex-wrap gap-1">{props.children}</figcaption>}
    </figure>
  );
}

/** 참고 그림: the team's own pictures — upload several, remove one. `actions` adds buttons under each picture. */
export function RefImages(props: {
  label: string;
  help?: string;
  ids: string[];
  max: number;
  onChange: (ids: string[]) => void;
  actions?: (id: string) => React.ReactNode;
  wide?: boolean;
}) {
  const { canEdit, workspaceId, projectId, addAsset } = usePlan();
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const room = props.max - props.ids.length;

  async function add(files: File[]) {
    setError(null);
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length < files.length) setError("그림 파일(JPG·PNG·WebP)만 올릴 수 있습니다.");
    const take = images.slice(0, room);
    if (images.length > room) setError(`${props.max}장까지 올릴 수 있습니다. 앞의 ${room}장만 올렸습니다.`);
    if (!take.length) return;
    setBusy(take.length);
    const added: string[] = [];
    for (const file of take) {
      try {
        const a = await uploadAsset({ file, kind: "design_ref", workspaceId, projectId });
        addAsset(a);
        added.push(a.id);
      } catch (e) {
        setError(`${file.name}: ${e instanceof Error ? e.message : "올리지 못했습니다."}`);
      }
      setBusy((n) => n - 1);
    }
    setBusy(0);
    if (added.length) props.onChange([...props.ids, ...added]);
  }

  return (
    <div>
      <div className="field-label">
        {props.label} <span className="ml-1 font-normal text-muted">{props.ids.length}/{props.max}장</span>
      </div>
      {props.ids.length > 0 && (
        <ul className={`grid gap-2 mb-2 ${props.wide ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" : "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6"}`}>
          {props.ids.map((id, i) => (
            <li key={id}>
              <Thumb id={id} alt={`${props.label} ${i + 1}`} wide={props.wide}>
                {props.actions?.(id)}
                {canEdit && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => props.onChange(props.ids.filter((x) => x !== id))}>
                    빼기
                  </button>
                )}
              </Thumb>
            </li>
          ))}
        </ul>
      )}
      {canEdit && room > 0 && (
        <label htmlFor={inputId} className={`btn btn-sm ${busy ? "opacity-50 pointer-events-none" : ""}`}>
          {busy ? `올리는 중… (${busy}장 남음)` : "+ 그림 올리기"}
          <input
            id={inputId}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={busy > 0}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              void add(files);
            }}
          />
        </label>
      )}
      {error && <p className="notice notice-error mt-2" role="alert">{error}</p>}
      {props.help && <p className="field-help">{props.help}</p>}
    </div>
  );
}

type Quote = { credits: number | null; balance: number | null; workspace: string | null; model: string; references: number; count?: number };

/**
 * 그림 생성: asks the price first (크레딧 확인), draws on confirm. The result is put into the document by the editor
 * when it arrives (shared.tsx useAutoApply).
 */
export function GenBox(props: {
  label: string;
  /** what to draw — `count` is added from the picker here */
  spec: SeriesSpec;
  /** this box's jobs among the picture jobs */
  match: (j: JobView) => boolean;
  disabled?: boolean;
  reason?: string;
  primary?: boolean;
  /** offer 1·2·4 pictures at once (candidates to pick from) */
  counts?: boolean;
}) {
  const { projectId, jobs, canEdit, flush } = usePlan();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const mine = jobs.jobs.filter((j) => j.kind.startsWith("hf_sx_") && props.match(j));
  const running = mine.filter(active).length;
  const failed = mine[0]?.status === "failed" ? mine[0] : null;
  const spec = { ...props.spec, count };

  async function call(action: "quote" | "generate") {
    setBusy(true);
    setError(null);
    // the server draws from the saved document
    if (!(await flush())) {
      setBusy(false);
      setError("저장하지 못한 변경이 있습니다. 저장 상태를 확인한 뒤 다시 시도하세요.");
      return null;
    }
    const res = await fetch(`/api/projects/${projectId}/higgsfield`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, spec }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "실패했습니다.");
      return null;
    }
    return body;
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`btn btn-sm ${props.primary ? "btn-primary" : "btn-dark"}`}
          disabled={!canEdit || props.disabled || busy || running > 0 || Boolean(quote)}
          onClick={async () => {
            const q = await call("quote");
            if (q) setQuote(q as Quote);
          }}
        >
          {running ? `그리는 중… (${running}장)` : busy && !quote ? "크레딧 확인 중…" : props.label}
        </button>
        {props.counts && (
          <select className="select w-auto !min-h-8 !py-1 text-[13px]" aria-label="한 번에 그릴 장수" value={count} disabled={!canEdit || busy || running > 0 || Boolean(quote)} onChange={(e) => setCount(Number(e.target.value))}>
            {[1, 2, 4].map((n) => (
              <option key={n} value={n}>{n}장</option>
            ))}
          </select>
        )}
      </div>
      {props.disabled && props.reason && <p className="field-help">{props.reason}</p>}
      {quote && (
        <div className="notice notice-info space-y-2" role="group" aria-label="크레딧 확인">
          <p>
            <b>{fmtCredits(quote.credits)} 크레딧</b>을 씁니다 · {quote.model}
            {quote.references ? ` · 참고 그림 ${quote.references}장` : ""} · 남은 크레딧 {fmtCredits(quote.balance)}
            {quote.workspace ? ` (${quote.workspace})` : ""}
          </p>
          {quote.credits !== null && quote.balance !== null && quote.credits > quote.balance && <p className="text-err">크레딧이 모자랍니다. Higgsfield에서 충전한 뒤 다시 시도하세요.</p>}
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={async () => {
                const r = await call("generate");
                setQuote(null);
                if (r) await jobs.refresh();
              }}
            >
              {busy ? "보내는 중…" : "생성"}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setQuote(null)}>
              취소
            </button>
          </div>
        </div>
      )}
      {running > 0 && (
        <p className="notice notice-info" aria-live="polite">
          그림을 그리는 중입니다(보통 1~3분). 창을 닫아도 계속되고, 끝나면 여기에 후보로 나타납니다.
        </p>
      )}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {!error && !running && failed && <p className="notice notice-error">{failed.error ?? "생성에 실패했습니다."}</p>}
    </div>
  );
}
