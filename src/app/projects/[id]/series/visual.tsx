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
import type { EpisodeSpec } from "@/lib/higgsfield/episode-plan";
import type { Jobs } from "../use-jobs";
import { defaultVoiceLine, type Character } from "@/lib/series/model";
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
  spec: SeriesSpec | EpisodeSpec;
  /** this box's jobs among the picture jobs */
  match: (j: JobView) => boolean;
  disabled?: boolean;
  reason?: string;
  primary?: boolean;
  /** offer 1·2·4 pictures at once (candidates to pick from) */
  counts?: boolean;
  /** what is made (the waiting texts name it) */
  what?: "그림" | "목소리" | "영상";
  /** run right before generating (not for the price): what it returns is added to the request */
  prepare?: () => Promise<Record<string, unknown>>;
  /** pictures `prepare` will add (the price is asked before they exist) */
  extraRefs?: number;
}) {
  const { projectId, jobs, canEdit, flush } = usePlan();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const mine = jobs.jobs.filter((j) => j.kind.startsWith("hf_sx_") && props.match(j));
  const running = mine.filter(active).length;
  const failed = mine[0]?.status === "failed" ? mine[0] : null;
  const spec = props.counts ? { ...props.spec, count } : props.spec;
  const voice = props.what === "목소리";
  const video = props.what === "영상";

  async function call(action: "quote" | "generate") {
    setBusy(true);
    setError(null);
    // the server draws from the saved document
    if (!(await flush())) {
      setBusy(false);
      setError("저장하지 못한 변경이 있습니다. 저장 상태를 확인한 뒤 다시 시도하세요.");
      return null;
    }
    let extra: Record<string, unknown> = {};
    if (action === "generate" && props.prepare) {
      try {
        extra = await props.prepare();
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : "준비하지 못했습니다.");
        return null;
      }
    }
    const res = await fetch(`/api/projects/${projectId}/higgsfield`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, spec: { ...spec, ...extra } }) });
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
          {running ? (voice ? "만드는 중…" : video ? `영상 만드는 중… (${running}개)` : `그리는 중… (${running}장)`) : busy && !quote ? "크레딧 확인 중…" : props.label}
        </button>
        {props.counts && (
          <select className="select w-auto !min-h-8 !py-1 text-[13px]" aria-label={video ? "한 번에 만들 테이크 수" : "한 번에 그릴 장수"} value={count} disabled={!canEdit || busy || running > 0 || Boolean(quote)} onChange={(e) => setCount(Number(e.target.value))}>
            {(video ? [1, 2] : [1, 2, 4]).map((n) => (
              <option key={n} value={n}>{video ? `테이크 ${n}개` : `${n}장`}</option>
            ))}
          </select>
        )}
      </div>
      {props.disabled && props.reason && <p className="field-help">{props.reason}</p>}
      {quote && (
        <div className="notice notice-info space-y-2" role="group" aria-label="크레딧 확인">
          <p>
            <b>{fmtCredits(quote.credits)} 크레딧</b>을 씁니다 · {quote.model}
            {quote.references + (props.extraRefs ?? 0) ? ` · 참고 그림 ${quote.references + (props.extraRefs ?? 0)}장` : ""} · 남은 크레딧 {fmtCredits(quote.balance)}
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
          {voice ? "목소리 샘플을 만드는 중입니다(보통 1분 안쪽). 끝나면 여기서 바로 들을 수 있습니다." : video ? "영상을 만드는 중입니다(보통 3~10분). 창을 닫아도 계속되고, 이 화면을 열어 두면 끝나는 대로 테이크로 나타납니다." : "그림을 그리는 중입니다(보통 1~3분). 창을 닫아도 계속되고, 끝나면 여기에 후보로 나타납니다."}
        </p>
      )}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {!error && !running && failed && <p className="notice notice-error">{failed.error ?? "생성에 실패했습니다."}</p>}
    </div>
  );
}

// ───────────────────────── 목소리 ─────────────────────────

type Voice = { id: string; type: "preset" | "element"; name: string; previewUrl: string };
/** one list per work, loaded when a character's voice picker is first opened */
const voiceLists = new Map<string, Voice[]>();

/**
 * 목소리: pick one of the team's Higgsfield voices for a character, and hear it say a line. The pick and the sample
 * are kept with the character; they change no approval.
 */
export function VoicePicker(props: {
  c: Character;
  onPick: (p: { voiceId: string; voiceType: string; voiceName: string }) => void;
  onLine: (line: string) => void;
}) {
  const { projectId, canEdit, assets } = usePlan();
  const { c } = props;
  const [voices, setVoices] = useState<Voice[] | null>(() => voiceLists.get(projectId) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();
  const lineId = useId();

  async function load() {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/projects/${projectId}/voices`).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) ?? {};
    setLoading(false);
    if (!res?.ok) return setError(body.error ?? "목소리 목록을 불러오지 못했습니다.");
    voiceLists.set(projectId, body.voices as Voice[]);
    setVoices(body.voices as Voice[]);
  }

  const picked = voices?.find((v) => v.id === c.voiceId);
  const sample = c.voiceSampleAssetId ? assets.get(c.voiceSampleAssetId) : undefined;
  const name = c.name.trim() || "이 인물";
  return (
    <div className="rounded-lg border border-line p-3 space-y-3 bg-[#fafbf7]">
      <div className="eyebrow">목소리</div>
      <div className="flex flex-wrap items-end gap-3">
        {voices ? (
          <div className="min-w-[200px] flex-1">
            <label className="field-label" htmlFor={selectId}>{name}의 목소리</label>
            <select
              id={selectId}
              className="select"
              value={c.voiceId}
              disabled={!canEdit}
              onChange={(e) => {
                const v = voices.find((x) => x.id === e.target.value);
                props.onPick(v ? { voiceId: v.id, voiceType: v.type, voiceName: v.name } : { voiceId: "", voiceType: "", voiceName: "" });
              }}
            >
              <option value="">고르지 않음</option>
              {/* a voice picked earlier that the account no longer lists stays visible */}
              {c.voiceId && !picked && <option value={c.voiceId}>{c.voiceName || "고른 목소리"} (목록에 없음)</option>}
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}{v.type === "element" ? " (우리 팀 목소리)" : ""}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px]">{c.voiceId ? <>고른 목소리: <b>{c.voiceName || "이름 없음"}</b></> : "아직 고르지 않았습니다."}</span>
            {canEdit && (
              <button type="button" className="btn btn-sm" disabled={loading} onClick={load}>
                {loading ? "불러오는 중…" : c.voiceId ? "목소리 바꾸기" : "목소리 고르기"}
              </button>
            )}
          </div>
        )}
        {picked?.previewUrl && (
           
          <audio controls preload="none" src={picked.previewUrl} className="h-9 max-w-[260px]" aria-label={`${picked.name} 미리 듣기`} />
        )}
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div>
        <label className="field-label" htmlFor={lineId}>들어 볼 대사</label>
        <input id={lineId} className="input" value={c.voiceLine} disabled={!canEdit} maxLength={300} placeholder={defaultVoiceLine(c)} onChange={(e) => props.onLine(e.target.value)} />
      </div>
      <GenBox
        label={c.voiceSampleAssetId ? "목소리 샘플 다시 만들기" : "이 목소리로 대사 들어 보기"}
        what="목소리"
        spec={{ target: "sx_voice", characterId: c.id }}
        match={(j) => j.kind === "hf_sx_voice" && (j.input as { characterId?: string } | null)?.characterId === c.id}
        disabled={!c.voiceId}
        reason="먼저 목소리를 고르세요."
      />
      {c.voiceSampleAssetId && (
        <div>
          <div className="field-label">
            목소리 샘플{c.voiceSampleOf && c.voiceSampleOf !== c.voiceId ? <span className="ml-2 pill pill-warn">이전에 고른 목소리의 샘플</span> : null}
          </div>
          {sample ? (
             
            <audio controls preload="none" src={sample.url} className="w-full max-w-md" aria-label={`${name}의 목소리 샘플`} />
          ) : (
            <p className="field-help">불러오는 중…</p>
          )}
        </div>
      )}
      <p className="field-help">목소리는 팀의 Higgsfield 계정에 있는 것에서 고릅니다. 직접 녹음한 목소리를 쓰려면 Higgsfield에서 목소리를 만든 뒤 여기서 고르세요. 영상 단계에서 이 목소리로 대사를 입힙니다.</p>
    </div>
  );
}
