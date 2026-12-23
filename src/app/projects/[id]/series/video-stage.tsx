"use client";
/**
 * 영상 생성: every sequence of the episode is made into a clip by the video model, from the prompt of the acting
 * stage and the reference pictures it names (character sheets, the place, props). Each clip made is a take; the
 * team picks one per sequence. The picked takes play in order as the episode.
 */
import { useMemo, useState } from "react";
import { FORMAT_ASPECT, MAX_KEYS, MAX_TAKES, NO_CLIP, REVIEW_LABEL, fmtSeconds, pickedClips, sceneHeading, sceneSeqIds, shotCode, textMark, type EpisodeData, type Scene, type SeriesData, type Take } from "@/lib/series/model";
import { reviewTimes, sequencesOf, type Sequence } from "@/lib/series/acting";
import { actorsOf, aspectOf, sceneBoards } from "@/lib/series/board";
import { uploadAsset } from "@/lib/upload";
import { drawable, heightOf, sizeItems } from "@/lib/series/sizes";
import { captureFrames } from "./reel";
import { uploadLineup } from "./lineup";
import { IMAGE_MODELS, VIDEO_MODELS } from "@/lib/higgsfield/models";
import { MAX_VIDEO_BATCH, MAX_VIDEO_REFS, keyMode, SERIES_VIDEO_MODELS, clipSeconds, seriesResolution, seriesResolutions, seriesVideoModel, keyRequest, videoRequest, type SeriesVideoModel } from "@/lib/higgsfield/episode-plan";
import type { JobView } from "@/lib/types";
import type { Doc } from "../use-project-doc";
import { usePlan } from "./shared";
import { GenBox, seriesModel, useMissingAssets } from "./visual";

type EpDoc = Doc<EpisodeData, "scenes" | "script" | "shots" | "acting" | "video" | "edit" | "board">;
const active = (j: JobView) => j.status === "queued" || j.status === "running";
const REF_KIND = { key: "첫 프레임", character: "캐릭터", location: "장소", prop: "소품", costume: "의상", size: "크기 비교" } as const;
const inputOf = (j: JobView) => (j.input ?? {}) as { sceneId?: string; seqId?: string };

export function VideoStage({ doc, series }: { doc: EpDoc; series: SeriesData }) {
  const { canEdit, jobs } = usePlan();
  const d = doc.data;
  const model = seriesVideoModel(d.videoModel);
  const vm = VIDEO_MODELS[model];
  const resolution = seriesResolution(vm, d.videoRes);
  const sizes = useMemo(() => sizeItems(series), [series]);
  const lineups = useLineups(series, d, model);
  const picked = useMemo(() => pickedClips(d), [d]);
  const total = d.scenes.reduce((t, sc) => t + sceneSeqIds(sc).length, 0);
  const running = jobs.jobs.filter((j) => j.kind === "hf_sx_video" && active(j)).length;
  // every clip the document points at, and the pictures the prompts go with
  const ids = useMemo(() => {
    const clips = d.scenes.flatMap((sc) => Object.values(sc.clips).flatMap((c) => [...c.takes.map((t) => t.assetId), ...c.keys]));
    const pics = [...series.characters.flatMap((c) => [c.sheetAssetId || c.imageAssetId, ...c.looks.map((l) => l.sheetAssetId)]), ...series.assets.map((a) => a.imageAssetId), ...sizeItems(series).filter(drawable).map((i) => i.assetId)].filter(Boolean);
    return [...new Set([...clips, ...pics])];
  }, [d, series]);
  useMissingAssets(ids);
  const setScene = (id: string, fn: (sc: Scene) => Scene) => doc.edit("video", (x) => ({ ...x, scenes: x.scenes.map((sc) => (sc.id === id ? fn(sc) : sc)) }));

  if (!total) return <p className="card p-8 text-center text-muted">먼저 ‘쇼트 분할’에서 쇼트를 나누고 ‘연기·영상 프롬프트’를 만드세요.</p>;
  return (
    <>
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="field-label">영상 모델</span>
            <select className="select" value={model} disabled={!canEdit} onChange={(e) => doc.edit("board", (x) => ({ ...x, videoModel: e.target.value, videoRes: "" }))}>
              {SERIES_VIDEO_MODELS.map((k) => (
                <option key={k} value={k}>{VIDEO_MODELS[k].label}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">해상도</span>
            <select className="select" value={resolution} disabled={!canEdit} onChange={(e) => doc.edit("board", (x) => ({ ...x, videoModel: model, videoRes: e.target.value }))}>
              {seriesResolutions(vm).map((r) => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="field-label">첫 프레임 이미지 모델 <span className="font-normal text-muted">(선택 기능)</span></span>
            <select className="select" value={seriesModel(d.keyModel || series.style.model)} disabled={!canEdit} onChange={(e) => doc.edit("board", (x) => ({ ...x, keyModel: e.target.value }))}>
              {Object.entries(IMAGE_MODELS).map(([k, m]) => (
                <option key={k} value={k}>{m.label}</option>
              ))}
            </select>
          </label>
          <p className="flex-1 min-w-[220px] text-[13px] text-muted">
            시퀀스 {total}개 중 <b className="text-ink">{picked.length}개</b> 채택{running ? ` · 만드는 중 ${running}개` : ""}. 참고 그림은 {vm.label}에 {MAX_VIDEO_REFS[model]}장까지 보냅니다. 대사와 효과음은 영상과 함께 만들어집니다(배경 음악 없음).
          </p>
        </div>
        {model === "seedance_2_5" && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={d.videoVoices} disabled={!canEdit} onChange={(e) => doc.edit("board", (x) => ({ ...x, videoVoices: e.target.checked }))} />
            <span>
              <b>캐릭터 목소리 샘플 함께 보내기 (시험 기능)</b>
              <span className="block text-[13px] text-muted">말하는 캐릭터마다 작품의 캐릭터 단계에서 만든 목소리 샘플을 함께 보내, 영상마다 목소리가 달라지지 않게 합니다. 꺼 두면 영상 모델이 영상마다 목소리를 새로 만듭니다. 아직 실제 생성으로 확인하지 못한 기능이니, 생성이 실패하면 끄고 다시 만드세요.</span>
            </span>
          </label>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={d.sendSizes} disabled={!canEdit} onChange={(e) => doc.edit("board", (x) => ({ ...x, sendSizes: e.target.checked }))} />
          <span>
            <b>크기 비교표 함께 보내기</b>
            <span className="block text-[13px] text-muted">
              {sizes.filter((i) => i.cm > 0).length < 2
                ? "작품의 캐릭터 단계 맨 아래 ‘크기 비교표’에서 두 명 이상의 키를 적으면 보낼 수 있습니다."
                : `둘 이상 나오는 시퀀스에 그 인물들의 키 비율을 글로 보내고, 전신을 고른 인물이 둘 이상이면 비교표 그림도 붙입니다(전신을 고른 대상 ${sizes.filter(drawable).length}개). 참고 그림 자리가 없으면 글만 보냅니다.`}
            </span>
          </span>
        </label>
        <p className="text-[13px] text-muted">
          만들기 전에 크레딧을 먼저 보여 주고, ‘생성’을 눌러야 씁니다. 낮은 해상도로 연기와 컷을 확인한 뒤 높은 해상도로 다시 만드는 것이 크레딧을 아낍니다(같은 프롬프트라도 테이크마다 연기가 달라집니다).
        </p>
      </div>
      {picked.length > 0 && <EpisodeReel d={d} picked={picked} total={total} />}
      <ol className="space-y-4">
        {d.scenes.map((sc, i) => {
          const seqs = sequencesOf(sc);
          if (!seqs.length) return null;
          const empty = seqs.filter((q) => !(sc.clips[q.id]?.takes.length) && !jobs.jobs.some((j) => j.kind === "hf_sx_video" && active(j) && inputOf(j).seqId === q.id)).slice(0, MAX_VIDEO_BATCH);
          const known = new Set(seqs.map((q) => q.id));
          const old = Object.entries(sc.clips).filter(([id, c]) => !known.has(id) && c.takes.length);
          return (
            <li key={sc.id} className="card p-4 space-y-3">
              <div className="flex flex-wrap items-start gap-3">
                <h3 className="font-bold flex-1 min-w-[200px]">{sceneHeading(sc, i)}</h3>
                {empty.length > 1 && (
                  <GenBox
                    what="영상"
                    label={`테이크 없는 시퀀스 ${empty.length}개 한꺼번에 만들기`}
                    spec={{ target: "sx_video", model, resolution, sceneId: sc.id, seqIds: empty.map((q) => q.id) }}
                    prepare={() => lineups(sc, empty)}
                    match={(j) => j.kind === "hf_sx_video" && inputOf(j).sceneId === sc.id}
                  />
                )}
              </div>
              <ol className="space-y-3">
                {seqs.map((q, n) => (
                  <SequenceClip key={q.id} series={series} ep={d} sc={sc} sceneIndex={i} seq={q} no={n + 1} model={model} resolution={resolution} canEdit={canEdit} setScene={(fn) => setScene(sc.id, fn)} />
                ))}
              </ol>
              {old.length > 0 && (
                <details className="rounded-lg border border-line p-2">
                  <summary className="cursor-pointer text-[13px] font-semibold">쇼트를 다시 나누기 전에 만든 테이크 {old.reduce((t, [, c]) => t + c.takes.length, 0)}개</summary>
                  <p className="text-[13px] text-muted mt-1">지금의 시퀀스와 맞지 않아 채택할 수 없습니다. 참고용으로 볼 수 있습니다.</p>
                  <ul className={`grid gap-2 mt-2 ${series.format === "shorts" ? "grid-cols-2 sm:grid-cols-4" : "sm:grid-cols-2"}`}>
                    {old.flatMap(([id, c]) =>
                      c.takes.map((t) => (
                        <li key={t.assetId}>
                          <Clip id={t.assetId} label="이전 테이크" />
                          {canEdit && (
                            <button className="btn btn-sm btn-ghost mt-1" onClick={() => setScene(sc.id, (x) => ({ ...x, clips: Object.fromEntries(Object.entries(x.clips).flatMap(([k, v]) => (k !== id ? [[k, v]] : v.takes.length > 1 ? [[k, { ...v, takes: v.takes.filter((y) => y.assetId !== t.assetId) }]] : []))) }))}>
                              목록에서 빼기
                            </button>
                          )}
                        </li>
                      )),
                    )}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Before clips are generated: the size chart of each sequence that takes one, drawn and stored. */
function useLineups(series: SeriesData, ep: EpisodeData, model: SeriesVideoModel) {
  const { assets, workspaceId, projectId } = usePlan();
  return async (sc: Scene, seqs: Sequence[]): Promise<Record<string, unknown>> => {
    const lineups: Record<string, string> = {};
    for (const q of seqs) {
      const { chart } = videoRequest(series, ep, sc, q, model);
      if (chart.length) lineups[q.id] = await uploadLineup(chart, assets, { workspaceId, projectId });
    }
    return Object.keys(lineups).length ? { lineups } : {};
  };
}

/** What the AI review said about a take. */
function TakeReview({ t, canEdit, used, onUse }: { t: Take; canEdit: boolean; used: boolean; onUse: () => void }) {
  const r = t.review;
  if (!r.verdict) return null;
  return (
    <div className={`rounded-md border p-2 space-y-1.5 text-[13px] ${r.verdict === "ok" ? "border-line bg-[#f3f8ee]" : r.verdict === "redo" ? "border-[#e6b8a8] bg-[#fdf1ec]" : "border-line bg-[#fdf8e7]"}`}>
      <p>
        <b>{REVIEW_LABEL[r.verdict]}</b> — {r.summary}
      </p>
      {r.shots.some((x) => !x.ok) && (
        <ul className="space-y-0.5">
          {r.shots.filter((x) => !x.ok).map((x) => (
            <li key={x.shot}>
              <b>C{String(x.shot).padStart(2, "0")}</b>
              {" "}{x.note}
            </li>
          ))}
        </ul>
      )}
      {r.fix && (
        <div className="flex flex-wrap items-start gap-2">
          <p lang="en" className="flex-1 min-w-[180px] text-muted">→ {r.fix}</p>
          {canEdit && <button className="btn btn-sm" disabled={used} onClick={onUse}>{used ? "지시에 넣음" : "다음 테이크 지시에 넣기"}</button>}
        </div>
      )}
      <p className="text-muted">정지 화면만 본 결과입니다. 소리·대사·입 모양·움직임은 직접 확인하세요.</p>
    </div>
  );
}

/** One stored clip, playable. */
function Clip({ id, label, autoPlay, onEnded }: { id: string; label: string; autoPlay?: boolean; onEnded?: () => void }) {
  const { assets } = usePlan();
  const a = assets.get(id);
  if (!a) return <div className="aspect-video grid place-items-center rounded-lg bg-[#f1f4ec] text-[13px] text-muted">불러오는 중…</div>;
  return <video className="w-full max-h-[70vh] rounded-lg bg-black" controls playsInline preload="metadata" autoPlay={autoPlay} onEnded={onEnded} src={a.url} aria-label={label} />;
}

/** 이어 보기: the picked takes, one after another. */
function EpisodeReel({ d, picked, total }: { d: EpisodeData; picked: ReturnType<typeof pickedClips>; total: number }) {
  const { assets } = usePlan();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const cur = picked[Math.min(at, picked.length - 1)];
  const seconds = picked.reduce((t, p) => t + (d.scenes[p.sceneIndex].clips[p.seqId]?.takes.find((x) => x.assetId === p.assetId)?.seconds ?? 0), 0);
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-bold flex-1 min-w-[200px]">
          이어 보기 <span className="font-normal text-muted">· 채택한 테이크 {picked.length}개 · {fmtSeconds(seconds)}{picked.length < total ? ` · 아직 ${total - picked.length}개 시퀀스가 비어 있습니다` : ""}</span>
        </h3>
        <button className="btn btn-sm btn-dark" onClick={() => { setAt(0); setOpen((v) => !v); }}>{open ? "닫기" : "▶ 처음부터 이어 보기"}</button>
      </div>
      {open && cur && (
        <>
          <div className="mx-auto max-w-[900px]">
            <Clip key={`${cur.assetId}:${at}`} id={cur.assetId} label={`이어 보기 ${at + 1}번째`} autoPlay onEnded={() => setAt((n) => (n + 1 < picked.length ? n + 1 : n))} />
          </div>
          <ol className="flex flex-wrap gap-1.5">
            {picked.map((p, n) => {
              const sc = d.scenes[p.sceneIndex];
              const first = sc.shots.findIndex((sh) => sh.id === p.seqId);
              return (
                <li key={p.seqId}>
                  <button className={`pill ${n === at ? "pill-accent" : ""}`} aria-current={n === at ? "true" : undefined} onClick={() => setAt(n)} disabled={!assets.has(p.assetId)}>
                    {shotCode(p.sceneIndex, Math.max(0, first))}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="text-[13px] text-muted">미리 보기입니다: 영상 사이에 잠깐 끊김이 있을 수 있습니다. 한 파일로 이어 붙여 내보내기는 다음 구간(편집)에서 만듭니다.</p>
        </>
      )}
    </div>
  );
}

function SequenceClip(p: { series: SeriesData; ep: EpisodeData; sc: Scene; sceneIndex: number; seq: Sequence; no: number; model: SeriesVideoModel; resolution: string; canEdit: boolean; setScene: (fn: (sc: Scene) => Scene) => void }) {
  const { series, sc, seq, canEdit, model } = p;
  const { assets, jobs, ask, workspaceId, projectId } = usePlan();
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  /** AI 검수: stills of the take go to the AI with the shot list and the reference pictures */
  async function review(t: Take) {
    const a = assets.get(t.assetId);
    if (!a || reviewing) return;
    setReviewing(t.assetId);
    setReviewError(null);
    try {
      const times = reviewTimes(seq, t.seconds);
      const stills = await captureFrames(a.url, times.map((x) => x.at));
      const frames = [];
      for (let i = 0; i < stills.length; i++) {
        const up = await uploadAsset({ file: new File([stills[i]], `검수 장면 쇼트${times[i].shot} ${times[i].at}초.jpg`, { type: "image/jpeg" }), kind: "acting_ref", workspaceId, projectId });
        frames.push({ assetId: up.id, shot: times[i].shot, at: times[i].at });
      }
      if (!(await ask("ep_review", { sceneIds: [sc.id], seqId: seq.id, takeId: t.assetId, frames }))) setReviewError("AI 요청을 보내지 못했습니다. 저장 상태와 오늘의 AI 한도를 확인하세요.");
    } catch (e) {
      setReviewError(e instanceof Error ? e.message : "검수를 시작하지 못했습니다.");
    }
    setReviewing(null);
  }
  const clip = sc.clips[seq.id] ?? NO_CLIP;
  const { built, chart } = useMemo(() => videoRequest(series, p.ep, sc, seq, model), [series, p.ep, sc, seq, model]);
  const lineups = useLineups(series, p.ep, model);
  const mark = useMemo(() => textMark(built.prompt), [built.prompt]);
  const [show, setShow] = useState(false);
  const vm = VIDEO_MODELS[model];
  const length = clipSeconds(vm, seq.seconds);
  const last = seq.first + seq.shots.length - 1;
  const tooMany = built.refs.length > MAX_VIDEO_REFS[model];
  const setClip = (fn: (c: typeof clip) => typeof clip) => p.setScene((x) => ({ ...x, clips: { ...x.clips, [seq.id]: fn(x.clips[seq.id] ?? NO_CLIP) } }));
  const patchTake = (id: string, patch: Partial<Take>) => setClip((c) => ({ ...c, takes: c.takes.map((t) => (t.assetId === id ? { ...t, ...patch } : t)) }));
  const full = clip.takes.length >= MAX_TAKES;
  return (
    <li className="rounded-xl border border-line bg-white p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-bold">
          시퀀스 {p.no} <span className="font-normal text-muted">· {shotCode(p.sceneIndex, seq.first)}{seq.shots.length > 1 ? `–C${String(last + 1).padStart(2, "0")}` : ""} · 쇼트 {seq.shots.length}개 · {fmtSeconds(seq.seconds)}</span>
        </h4>
        <span className={`pill ${clip.pick ? "pill-ok" : clip.takes.length ? "pill-accent" : ""}`}>{clip.pick ? "채택됨" : clip.takes.length ? "채택 전" : "테이크 없음"}</span>
        {!built.designed && <span className="pill pill-warn">연기 설계 전</span>}
      </div>
      <ol className="text-sm space-y-0.5">
        {seq.shots.map((sh, k) => (
          <li key={sh.id} className="text-muted">
            <b className="text-ink">{shotCode(p.sceneIndex, seq.first + k)}</b> {sh.seconds}초 · {sh.acting.ko || sh.description}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">참고 그림 {built.refs.length}장</strong>
        {built.refs.map((r) => {
          const a = assets.get(r.assetId);
          return (
            <span key={r.n} className="pill !pl-1 gap-1.5" title={r.kind === "size" ? `크기 비교표: ${chart.map((i) => `${i.name} ${i.cm}cm`).join(", ")} — 생성할 때 그려서 붙입니다` : `${REF_KIND[r.kind]} ${r.name}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {a ? <img src={a.previewUrl} alt="" className="size-7 rounded object-cover bg-[#f1f4ec]" loading="lazy" /> : <span className="size-7 rounded bg-[#f1f4ec] grid place-items-center">{r.kind === "size" ? "📏" : ""}</span>}
              {r.n}. {r.name}
            </span>
          );
        })}
        {built.voices.map((v) => (
          <span key={v.n} className="pill">🔊 {v.name} 목소리</span>
        ))}
        <span className="flex-1" />
        <button className="btn btn-sm" onClick={() => setShow((v) => !v)}>{show ? "프롬프트 접기" : "보낼 프롬프트 보기"}</button>
      </div>
      {built.warnings.map((w) => (
        <p key={w} className="text-[13px] text-warn">⚠ {w}</p>
      ))}
      {Math.abs(length - seq.seconds) > 0.6 && <p className="text-[13px] text-warn">⚠ {vm.label}은(는) {vm.minDuration}~{vm.maxDuration}초 길이만 만듭니다. 이 시퀀스({fmtSeconds(seq.seconds)})는 {length}초로 만들어집니다.</p>}
      {show && <pre className="whitespace-pre-wrap text-[13px] leading-relaxed bg-[#f6f7f3] rounded-md p-3 max-h-[50vh] overflow-auto">{built.prompt}</pre>}
      <KeyFrames series={series} ep={p.ep} sc={sc} seq={seq} model={model} canEdit={canEdit} setClip={setClip} />
      {(clip.takes.length > 0 || clip.fix) && (
        <label className="block">
          <span className="field-label">다음 테이크에 덧붙일 지시 <span className="font-normal text-muted">(영어 — 프롬프트의 CORRECTIONS에 들어갑니다. 검수 결과에서 넣거나 직접 씁니다)</span></span>
          <textarea className="textarea !min-h-[40px] text-[13px]" lang="en" rows={clip.fix ? 3 : 1} maxLength={800} value={clip.fix} disabled={!canEdit} placeholder="예: In shot 2, Dad's jacket stays the green one of image 2." onChange={(e) => setClip((c) => ({ ...c, fix: e.target.value }))} />
        </label>
      )}
      {reviewError && <p className="notice notice-error" role="alert">{reviewError}</p>}
      <GenBox
        what="영상"
        counts
        primary={!clip.takes.length}
        label={clip.takes.length ? "테이크 더 만들기" : "이 시퀀스 영상 만들기"}
        spec={{ target: "sx_video", model, resolution: p.resolution, sceneId: sc.id, seqIds: [seq.id] }}
        prepare={() => lineups(sc, [seq])}
        extraRefs={chart.length ? 1 : 0}
        match={(j) => j.kind === "hf_sx_video" && inputOf(j).seqId === seq.id}
        disabled={tooMany || full}
        reason={full ? `테이크는 시퀀스마다 ${MAX_TAKES}개까지 둡니다. 쓰지 않는 테이크를 목록에서 뺀 뒤 만드세요.` : `참고 그림이 ${vm.label}이(가) 받는 ${MAX_VIDEO_REFS[model]}장을 넘습니다. 시퀀스를 나누거나 쇼트의 소품을 줄이세요.`}
      />
      {clip.takes.length > 0 && (
        <ul className={`grid gap-3 ${series.format === "shorts" ? "grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2"}`}>
          {clip.takes.map((t, n) => {
            const a = assets.get(t.assetId);
            const on = clip.pick === t.assetId;
            return (
              <li key={t.assetId} className={`rounded-lg border p-2 space-y-2 ${on ? "border-accent bg-[#fff7f1]" : "border-line"}`}>
                <Clip id={t.assetId} label={`테이크 ${n + 1}`} />
                <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                  <b>테이크 {n + 1}</b>
                  {on && <span className="pill pill-accent">채택</span>}
                  <span className="text-muted">{VIDEO_MODELS[t.model as SeriesVideoModel]?.label ?? t.model} · {t.resolution} · {t.seconds}초</span>
                  {t.mark && t.mark !== mark && <span className="pill pill-warn" title="이 테이크를 만든 뒤 쇼트·연기·참고 그림이 바뀌었습니다">프롬프트가 바뀌기 전</span>}
                </div>
                <input className="input !min-h-8 text-[13px]" value={t.note} maxLength={300} disabled={!canEdit} placeholder="검수 메모 (예: 2번 쇼트 손 모양 이상)" aria-label={`테이크 ${n + 1} 검수 메모`} onChange={(e) => patchTake(t.assetId, { note: e.target.value })} />
                <TakeReview t={t} canEdit={canEdit} used={clip.fix.includes(t.review.fix.trim()) && Boolean(t.review.fix.trim())} onUse={() => setClip((c) => ({ ...c, fix: [c.fix.trim(), t.review.fix.trim()].filter(Boolean).join(" ").slice(0, 800) }))} />
                <div className="flex flex-wrap gap-1.5">
                  {(() => {
                    const job = jobs.jobs.find((j) => j.kind === "ep_review" && (j.input as { takeId?: string } | null)?.takeId === t.assetId);
                    const busy = reviewing === t.assetId || Boolean(job && (active(job) || (job.status === "done" && job.applied_version === null)));
                    return (
                      <>
                        {canEdit && (
                          <button className="btn btn-sm btn-dark" disabled={busy || Boolean(reviewing) || !a} title="영상에서 쇼트마다 장면을 뽑아 AI가 쇼트 목록·참고 그림과 비교합니다(소리와 움직임은 보지 못합니다)" onClick={() => void review(t)}>
                            {reviewing === t.assetId ? "장면 뽑는 중…" : busy ? "AI가 검수하는 중…" : t.review.verdict ? "다시 검수" : "AI 검수"}
                          </button>
                        )}
                        {!busy && job?.status === "failed" && <span className="text-[13px] text-err w-full">{job.error ?? "검수에 실패했습니다."}</span>}
                      </>
                    );
                  })()}
                  {canEdit && !on && <button className="btn btn-sm btn-primary" onClick={() => setClip((c) => ({ ...c, pick: t.assetId }))}>채택</button>}
                  {canEdit && on && <button className="btn btn-sm" onClick={() => setClip((c) => ({ ...c, pick: "" }))}>채택 취소</button>}
                  {a && <a className="btn btn-sm" href={a.url} download={a.name} target="_blank" rel="noreferrer">내려받기</a>}
                  {canEdit && (
                    <button
                      className="btn btn-sm btn-ghost"
                      title="테이크를 이 목록에서 뺍니다(파일은 지워지지 않고, 버전 기록으로 되돌릴 수 있습니다)"
                      onClick={() => setClip((c) => ({ ...c, takes: c.takes.filter((x) => x.assetId !== t.assetId), pick: c.pick === t.assetId ? "" : c.pick }))}
                    >
                      빼기
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * 첫 프레임 그림 (선택): the picture model draws the first frame of the sequence from the same references; the one
 * in use goes to the video model, so the look of the clip is settled before the video credits are spent.
 */
function KeyFrames(p: { series: SeriesData; ep: EpisodeData; sc: Scene; seq: Sequence; model: SeriesVideoModel; canEdit: boolean; setClip: (fn: (c: Scene["clips"][string]) => Scene["clips"][string]) => void }) {
  const { series, ep, sc, seq, canEdit } = p;
  const { assets, workspaceId, projectId } = usePlan();
  const clip = sc.clips[seq.id] ?? NO_CLIP;
  const [open, setOpen] = useState(clip.keys.length > 0);
  const [layout, setLayout] = useState(true);
  const [show, setShow] = useState(false);
  const imageModel = seriesModel(ep.keyModel || series.style.model);
  const hasBoard = Boolean(seq.shots[0].characterIds.length);
  const withLayout = layout && hasBoard;
  const { built, chart } = useMemo(() => keyRequest(series, ep, sc, seq, imageModel, withLayout), [series, ep, sc, seq, imageModel, withLayout]);
  async function prepare(): Promise<Record<string, unknown>> {
    const layout = await drawLayout();
    return chart.length ? { ...layout, lineupAssetId: await uploadLineup(chart, assets, { workspaceId, projectId }) } : layout;
  }
  /** the 콘티 of the first shot, drawn here and uploaded, for the composition */
  async function drawLayout(): Promise<Record<string, unknown>> {
    if (!withLayout) return {};
    const aspect = aspectOf(FORMAT_ASPECT[series.format]);
    const cast = series.characters.map((c) => ({ id: c.id, name: c.name.trim(), text: `${c.intro} ${c.appearance}`, wears: c.costume, cm: heightOf(series, c.id) }));
    const at = sc.shots.findIndex((sh) => sh.id === seq.shots[0].id);
    const b = sceneBoards(sc.shots, cast, ep.dummies, aspect)[at]?.board;
    if (!b) return {};
    const { thumbnail } = await import("./board/draw");
    const blob = await (await fetch(thumbnail(actorsOf(b.figs, cast, ep.dummies), sc.set, b.cam, aspect, 360))).blob();
    const up = await uploadAsset({ file: new File([blob], `콘티 ${ep.number}화 ${seq.id}.jpg`, { type: "image/jpeg" }), kind: "acting_ref", workspaceId, projectId });
    return { layoutAssetId: up.id };
  }
  const full = clip.keys.length >= MAX_KEYS;
  const how = keyMode(p.model) === "start" ? `${VIDEO_MODELS[p.model].label}에는 이 그림만 시작 프레임으로 보냅니다(다른 참고 그림은 보내지 않습니다).` : `${VIDEO_MODELS[p.model].label}에는 이 그림을 1번 참고 그림(영상의 첫 프레임)으로, 다른 참고 그림과 함께 보냅니다.`;
  return (
    <div className="rounded-lg border border-line p-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button className="text-sm font-semibold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "▾" : "▸"} 첫 프레임 그림 (선택)
        </button>
        <span className={`pill ${clip.key ? "pill-ok" : ""}`}>{clip.key ? "영상에 사용" : clip.keys.length ? `후보 ${clip.keys.length}장 · 사용 안 함` : "없음"}</span>
        {!open && <span className="text-[13px] text-muted">영상을 만들기 전에 첫 장면을 그림으로 먼저 정해 둘 수 있습니다.</span>}
      </div>
      {open && (
        <>
          <p className="text-[13px] text-muted">
            이미지 모델이 이 시퀀스의 첫 장면을 같은 참고 그림으로 그립니다. 마음에 드는 그림을 ‘영상에 쓰기’로 고르면 영상이 그 그림에서 시작합니다. {clip.key ? how : "고르지 않으면 지금처럼 참고 그림과 프롬프트만으로 영상을 만듭니다."}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={withLayout} disabled={!canEdit || !hasBoard} onChange={(e) => setLayout(e.target.checked)} />
              <span>콘티(더미) 구도 함께 보내기{!hasBoard && <span className="text-muted"> — 이 쇼트에는 인물이 없어 콘티가 없습니다</span>}</span>
            </label>
            <span className="flex-1" />
            <button className="btn btn-sm" onClick={() => setShow((v) => !v)}>{show ? "프롬프트 접기" : "그림 프롬프트 보기"}</button>
          </div>
          {show && <pre className="whitespace-pre-wrap text-[13px] leading-relaxed bg-[#f6f7f3] rounded-md p-3 max-h-[40vh] overflow-auto">{built.prompt}</pre>}
          <GenBox
            what="그림"
            counts
            label={clip.keys.length ? "첫 프레임 후보 더 그리기" : "첫 프레임 그리기"}
            spec={{ target: "sx_key", model: imageModel, sceneId: sc.id, seqId: seq.id }}
            match={(j) => j.kind === "hf_sx_key" && inputOf(j).seqId === seq.id}
            prepare={prepare}
            extraRefs={(withLayout ? 1 : 0) + (chart.length ? 1 : 0)}
            disabled={full}
            reason={`첫 프레임 후보는 시퀀스마다 ${MAX_KEYS}장까지 둡니다. 쓰지 않는 그림을 뺀 뒤 그리세요.`}
          />
          {clip.keys.length > 0 && (
            <ul className={`grid gap-2 ${series.format === "shorts" ? "grid-cols-3 sm:grid-cols-5" : "grid-cols-2 sm:grid-cols-4"}`}>
              {clip.keys.map((id, n) => {
                const a = assets.get(id);
                const on = clip.key === id;
                return (
                  <li key={id} className={`rounded-lg border p-1.5 space-y-1.5 ${on ? "border-accent bg-[#fff7f1]" : "border-line"}`}>
                    {a ? (
                      <a href={a.url} target="_blank" rel="noreferrer" title="크게 보기">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={a.previewUrl} alt={`첫 프레임 후보 ${n + 1}`} className="w-full rounded bg-[#f1f4ec]" loading="lazy" />
                      </a>
                    ) : (
                      <div className="aspect-video grid place-items-center rounded bg-[#f1f4ec] text-[13px] text-muted">불러오는 중…</div>
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      {on && <span className="pill pill-accent">영상에 사용</span>}
                      {canEdit && !on && <button className="btn btn-sm btn-primary" onClick={() => p.setClip((c) => ({ ...c, key: id }))}>영상에 쓰기</button>}
                      {canEdit && on && <button className="btn btn-sm" onClick={() => p.setClip((c) => ({ ...c, key: "" }))}>쓰지 않기</button>}
                      {canEdit && (
                        <button className="btn btn-sm btn-ghost" title="후보에서 뺍니다(파일은 지워지지 않습니다)" onClick={() => p.setClip((c) => ({ ...c, keys: c.keys.filter((x) => x !== id), key: c.key === id ? "" : c.key }))}>
                          빼기
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
