"use client";
/**
 * 편집·내보내기: the picked takes in order as one film. Each clip can be trimmed and its volume set; the lines
 * become subtitles (timed from the shot list, corrected by hand); music goes under it; clips can dissolve or dip
 * to black into each other; a title opens it and credits close it. What the preview plays is
 * what the export records (reel.ts).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { NO_CUT, NO_SUB, TRANSITIONS, TRANSITION_LABEL, fmtSeconds, type Cut, type Transition, type EditData, type EpisodeData, type SeriesData, type Sub } from "@/lib/series/model";
import { MAX_CREDIT_LINES, inShotOrder, clipFileName, cutListOf, reelOf, srtOf, type ReelClip } from "@/lib/series/edit";
import { uploadAsset } from "@/lib/upload";
import type { Doc } from "../use-project-doc";
import { usePlan } from "./shared";
import { useMissingAssets } from "./visual";
import { Reel, recordingType, saveBlob } from "./reel";
import type { MasterKind } from "./master";

type EpDoc = Doc<EpisodeData, "scenes" | "script" | "shots" | "acting" | "video" | "edit" | "board">;
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${Math.floor((t % 1) * 10)}`;
const SIZES = { "16:9": { "720p": [1280, 720], "1080p": [1920, 1080] }, "9:16": { "720p": [720, 1280], "1080p": [1080, 1920] } } as const;
const extOf = (mime: string) => (mime.includes("webm") ? "webm" : mime.includes("quicktime") ? "mov" : "mp4");

export function EditStage({ doc, series, title }: { doc: EpDoc; series: SeriesData; title: string }) {
  const { canEdit, assets, workspaceId, projectId, addAsset } = usePlan();
  const d = doc.data;
  const e = d.edit;
  const reel = useMemo(() => reelOf(d, series.title), [d, series.title]);
  const aspect = series.format === "shorts" ? "9:16" : "16:9";
  useMissingAssets(useMemo(() => [...reel.clips.map((c) => c.assetId), ...(e.music.assetId ? [e.music.assetId] : [])], [reel, e.music.assetId]));
  const setEdit = (fn: (x: EditData) => EditData) => doc.edit("edit", (x) => ({ ...x, edit: fn(x.edit) }));
  const setCut = (id: string, patch: Partial<Cut>) => setEdit((x) => ({ ...x, cuts: { ...x.cuts, [id]: { ...(x.cuts[id] ?? NO_CUT), ...patch } } }));
  /** 클립 순서: the clip goes one place up or down in the film */
  const move = (n: number, by: -1 | 1) => {
    const ids = reel.clips.map((c) => c.seqId);
    const to = n + by;
    if (to < 0 || to >= ids.length) return;
    [ids[n], ids[to]] = [ids[to], ids[n]];
    setEdit((x) => ({ ...x, order: ids }));
  };
  const reordered = useMemo(() => !inShotOrder(reel, d), [reel, d]);
  const setSub = (id: string, patch: Partial<Sub>) => setEdit((x) => ({ ...x, subs: { ...x.subs, [id]: { ...(x.subs[id] ?? NO_SUB), ...patch } } }));

  // the player: rebuilt when the clips or the music change, updated in place for subtitles and the fade
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<Reel | null>(null);
  const [time, setTime] = useState(0);
  /** where the film was, kept across a rebuild of the player (a trim, another volume) */
  const lastTime = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const music = e.music.assetId ? assets.get(e.music.assetId) : undefined;
  const sources = useMemo(() => reel.clips.map((c) => ({ url: assets.get(c.assetId)?.url ?? "", in: c.in, out: c.out, start: c.start, seconds: c.seconds, volume: c.volume, tr: c.tr, trSec: c.trSec })), [reel, assets]);
  const loaded = sources.length > 0 && sources.every((s) => s.url);
  const key = JSON.stringify([sources, reel.head, reel.tail, music?.url ?? "", e.music.volume, e.music.duck]);
  const look = useMemo(() => ({ cues: reel.cues.map((c) => ({ start: c.start, dur: c.dur, text: c.text })), subsOn: e.subsOn, fadeOut: e.fadeOut, fadeIn: e.fadeIn, title: reel.title, credits: reel.credits }), [reel, e.subsOn, e.fadeOut, e.fadeIn]);
  const lookRef = useRef(look);
  lookRef.current = look;
  const [busy, setBusy] = useState<null | { phase: "load" | "record" | "sound" | "frames"; done: number; of: number }>(null);
  const busyRef = useRef(false);
  busyRef.current = Boolean(busy);
  useEffect(() => {
    if (!loaded || !canvas.current || busyRef.current) return;
    const at = lastTime.current;
    const r = new Reel({
      canvas: canvas.current,
      clips: sources,
      head: reel.head,
      tail: reel.tail,
      music: music?.url ? { url: music.url, volume: e.music.volume, duck: e.music.duck } : null,
      ...lookRef.current,
      onTime: (t) => {
        lastTime.current = t;
        setTime((old) => (Math.abs(old - t) > 0.08 || t === 0 ? t : old));
      },
      onState: setPlaying,
      onError: setError,
    });
    player.current = r;
    if (at > 0.1) void r.seek(Math.min(at, r.total - 0.1));
    return () => {
      r.destroy();
      if (player.current === r) player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loaded]);
  useEffect(() => {
    player.current?.setLook(look);
  }, [look]);

  // 내보내기
  const [res, setRes] = useState<"720p" | "1080p">("1080p");
  const [file, setFile] = useState<{ url: string; name: string; size: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const type = useMemo(() => (typeof window === "undefined" ? null : recordingType()), []);
  async function exportFilm() {
    const r = player.current;
    if (!r) return;
    setError(null);
    setFile((f) => (f && URL.revokeObjectURL(f.url), null));
    abort.current = new AbortController();
    setBusy({ phase: "load", done: 0, of: sources.length });
    try {
      const [w, h] = SIZES[aspect][res];
      const out = await r.record({
        width: w,
        height: h,
        signal: abort.current.signal,
        onLoad: (done, of) => setBusy(done >= of ? { phase: "record", done: 0, of: 0 } : { phase: "load", done, of }),
      });
      const name = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "episode"}_${res}.${out.ext}`;
      setFile({ url: URL.createObjectURL(out.blob), name, size: out.blob.size });
      saveBlob(out.blob, name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "내보내지 못했습니다.");
    }
    setBusy(null);
    void player.current?.seek(0);
  }

  // 고화질 내보내기: frame by frame (master.ts), where the browser can encode
  const [kind, setKind] = useState<MasterKind | null | undefined>(undefined);
  useEffect(() => {
    let dead = false;
    const [w, h] = SIZES[aspect][res];
    void import("./master").then((m) => m.masterKind(w, h)).then((k) => !dead && setKind(k), () => !dead && setKind(null));
    return () => {
      dead = true;
    };
  }, [aspect, res]);
  async function exportMaster() {
    if (!kind || !loaded) return;
    setError(null);
    setFile((f) => (f && URL.revokeObjectURL(f.url), null));
    const [w, h] = SIZES[aspect][res];
    const name = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "episode"}_${res}.${kind.ext}`;
    // a long film is written straight to a file the user picks (it would not fit in memory)
    type Picker = (o: object) => Promise<{ createWritable: () => Promise<WritableStream & { abort: () => Promise<void> }> }>;
    const pick = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
    let writable: (WritableStream & { abort: () => Promise<void> }) | null = null;
    if (pick) {
      try {
        const handle = await pick({ suggestedName: name, types: [{ description: "영상", accept: { [kind.ext === "mp4" ? "video/mp4" : "video/webm"]: [`.${kind.ext}`] } }] });
        writable = await handle.createWritable();
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        writable = null; // no file access here: keep the film in memory and download it
      }
    }
    player.current?.pause();
    abort.current = new AbortController();
    setBusy({ phase: "load", done: 0, of: sources.length });
    try {
      const { exportMaster: run } = await import("./master");
      const out = await run({
        clips: sources,
        look,
        head: reel.head,
        tail: reel.tail,
        music: music?.url ? { url: music.url, volume: e.music.volume, duck: e.music.duck } : null,
        width: w,
        height: h,
        kind,
        file: writable as never,
        signal: abort.current.signal,
        onProgress: setBusy,
      });
      if (out.blob) {
        setFile({ url: URL.createObjectURL(out.blob), name, size: out.blob.size });
        saveBlob(out.blob, name);
      } else setDone(`고른 파일에 저장했습니다 (${name} · 초당 ${out.fps}프레임${out.sound ? "" : " · 소리 없음"}).`);
    } catch (err) {
      await writable?.abort().catch(() => {});
      setError(err instanceof Error ? err.message : "내보내지 못했습니다.");
    }
    setBusy(null);
  }
  const [done, setDone] = useState<string | null>(null);

  // 음악
  const [uploading, setUploading] = useState(false);
  const musicId = useId();
  async function addMusic(f: File) {
    setError(null);
    if (!f.type.startsWith("audio/")) return setError("소리 파일(MP3·WAV·M4A)만 올릴 수 있습니다.");
    setUploading(true);
    try {
      const a = await uploadAsset({ file: f, kind: "dialogue_ref", workspaceId, projectId });
      addAsset(a);
      setEdit((x) => ({ ...x, music: { ...x.music, assetId: a.id, name: f.name.slice(0, 200) } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "올리지 못했습니다.");
    }
    setUploading(false);
  }

  const [saving, setSaving] = useState<string | null>(null);
  async function saveClip(c: ReelClip, n: number) {
    const a = assets.get(c.assetId);
    if (!a) return;
    setSaving(c.seqId);
    try {
      const blob = await (await fetch(a.url)).blob();
      saveBlob(blob, clipFileName(title, n + 1, c.code, extOf(a.mime)));
    } catch {
      setError("영상을 내려받지 못했습니다. 화면을 새로 고친 뒤 다시 시도하세요.");
    }
    setSaving(null);
  }

  if (!reel.clips.length) return <p className="card p-8 text-center text-muted">먼저 ‘영상 생성’에서 시퀀스마다 테이크를 만들고 채택하세요. 채택한 테이크가 순서대로 여기에 놓입니다.</p>;
  const cur = time < reel.head ? -2 : reel.clips.findIndex((c) => time < c.start + c.seconds - 0.001);
  const locked = !canEdit || Boolean(busy);
  return (
    <>
      <div className="card p-4 space-y-3">
        <div className={`mx-auto ${aspect === "9:16" ? "max-w-[320px]" : "max-w-[860px]"}`}>
          <canvas ref={canvas} width={SIZES[aspect]["720p"][0]} height={SIZES[aspect]["720p"][1]} className="w-full rounded-lg bg-black" aria-label="편집 미리 보기" />
        </div>
        {!loaded && <p className="text-center text-[13px] text-muted">영상을 불러오는 중…</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn btn-dark" disabled={!loaded || Boolean(busy)} onClick={() => (playing ? player.current?.pause() : void player.current?.play())}>
            {playing ? "❚❚ 멈춤" : "▶ 재생"}
          </button>
          <span className="tabular-nums text-sm">{clock(time)} / {clock(reel.seconds)}</span>
          <input type="range" className="flex-1 min-w-[200px]" min={0} max={reel.seconds} step={0.05} value={Math.min(time, reel.seconds)} disabled={!loaded || Boolean(busy)} aria-label="재생 위치" onChange={(ev) => void player.current?.seek(Number(ev.target.value))} />
        </div>
        <ol className="flex gap-0.5" aria-label="클립 순서">
          {reel.head > 0 && (
            <li style={{ flexGrow: reel.head, flexBasis: 0 }} className="min-w-0">
              <button className={`w-full truncate rounded px-1 py-1.5 text-[11px] font-semibold border ${time < reel.head ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-[#f1f4ec]"}`} title={`제목 · ${reel.head}초`} disabled={!loaded || Boolean(busy)} onClick={() => void player.current?.seek(0)}>제목</button>
            </li>
          )}
          {reel.clips.map((c, n) => (
            <li key={c.seqId} style={{ flexGrow: c.seconds, flexBasis: 0 }} className="min-w-0">
              <button
                className={`w-full truncate rounded px-1 py-1.5 text-[11px] font-semibold border ${n === cur ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-white"}`}
                title={`${c.code} · ${c.seconds}초`}
                disabled={!loaded || Boolean(busy)}
                onClick={() => void player.current?.seek(c.start + 0.01)}
              >
                {c.code.replace(/^S#/, "")}
              </button>
            </li>
          ))}
          {reel.tail > 0 && (
            <li style={{ flexGrow: reel.tail, flexBasis: 0 }} className="min-w-0">
              <button className={`w-full truncate rounded px-1 py-1.5 text-[11px] font-semibold border ${cur < 0 ? "border-accent bg-[#fff1e8] text-accent" : "border-line bg-[#f1f4ec]"}`} title={`크레딧 · ${reel.tail}초`} disabled={!loaded || Boolean(busy)} onClick={() => void player.current?.seek(reel.seconds - reel.tail + 0.01)}>크레딧</button>
            </li>
          )}
        </ol>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
      </div>

      <div className="card p-4 space-y-3">
        <h3 className="font-bold">자막 · 음악 · 시작과 끝</h3>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={e.subsOn} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, subsOn: ev.target.checked }))} />
            대사를 자막으로 영상에 넣기
          </label>
          <label className="flex items-center gap-2 text-sm">
            처음에 밝아지는 시간
            <select className="select w-auto !min-h-8 !py-1" value={e.fadeIn} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, fadeIn: Number(ev.target.value) }))}>
              {[0, 0.5, 1, 2, 3].map((v) => (
                <option key={v} value={v}>{v ? `${v}초` : "없음"}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            끝에서 어두워지는 시간
            <select className="select w-auto !min-h-8 !py-1" value={e.fadeOut} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, fadeOut: Number(ev.target.value) }))}>
              {[0, 0.5, 1, 2, 3].map((v) => (
                <option key={v} value={v}>{v ? `${v}초` : "없음"}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3">
          <strong className="text-sm">배경 음악</strong>
          {e.music.assetId ? (
            <>
              <span className="pill">♪ {e.music.name || "음악"}</span>
              <label className="flex items-center gap-2 text-sm">
                크기
                <input type="range" min={0} max={1} step={0.05} value={e.music.volume} disabled={locked} aria-label="음악 크기" onChange={(ev) => setEdit((x) => ({ ...x, music: { ...x.music, volume: Number(ev.target.value) } }))} />
                <span className="tabular-nums w-10">{Math.round(e.music.volume * 100)}%</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={e.music.duck} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, music: { ...x.music, duck: ev.target.checked } }))} />
                대사가 나올 때 줄이기
              </label>
              {canEdit && <button className="btn btn-sm btn-ghost" disabled={Boolean(busy)} onClick={() => setEdit((x) => ({ ...x, music: { ...x.music, assetId: "", name: "" } }))}>빼기</button>}
            </>
          ) : (
            <>
              <label htmlFor={musicId} className={`btn btn-sm ${uploading || locked ? "opacity-50 pointer-events-none" : ""}`}>
                {uploading ? "올리는 중…" : "+ 음악 파일 올리기"}
                <input id={musicId} type="file" accept="audio/*" className="sr-only" disabled={uploading || locked} onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) void addMusic(f); }} />
              </label>
              <span className="text-[13px] text-muted">영상보다 짧으면 처음부터 다시 이어집니다. 쓸 권리가 있는 음악만 올리세요.</span>
            </>
          )}
        </div>
      </div>

      <div className="card p-4 space-y-3">
        <h3 className="font-bold">제목 · 크레딧</h3>
        <div className="rounded-lg border border-line p-3 space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={e.title.on} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, title: { ...x.title, on: ev.target.checked } }))} />
            시작에 제목 넣기
          </label>
          {e.title.on && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  <span className="field-label">제목 <span className="font-normal text-muted">(비우면 작품 제목)</span></span>
                  <input className="input" value={e.title.text} maxLength={80} disabled={locked} placeholder={series.title || title} onChange={(ev) => setEdit((x) => ({ ...x, title: { ...x.title, text: ev.target.value } }))} />
                </label>
                <label>
                  <span className="field-label">작은 글 <span className="font-normal text-muted">(비우면 회차)</span></span>
                  <input className="input" value={e.title.sub} maxLength={80} disabled={locked} placeholder={[`${d.number}화`, d.title.trim()].filter(Boolean).join(" · ")} onChange={(ev) => setEdit((x) => ({ ...x, title: { ...x.title, sub: ev.target.value } }))} />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="title-place" checked={!e.title.over} disabled={locked} onChange={() => setEdit((x) => ({ ...x, title: { ...x.title, over: false } }))} />
                  검은 화면에 (영상 앞에 붙음)
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="title-place" checked={e.title.over} disabled={locked} onChange={() => setEdit((x) => ({ ...x, title: { ...x.title, over: true } }))} />
                  첫 장면 위에 (길이 그대로)
                </label>
                <label className="flex items-center gap-2">
                  보이는 시간
                  <select className="select w-auto !min-h-8 !py-1" value={e.title.seconds} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, title: { ...x.title, seconds: Number(ev.target.value) } }))}>
                    {[2, 3, 4, 5, 6].map((v) => (
                      <option key={v} value={v}>{v}초</option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
        </div>
        <div className="rounded-lg border border-line p-3 space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={e.credits.on} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, credits: { ...x.credits, on: ev.target.checked } }))} />
            끝에 크레딧 넣기
          </label>
          {e.credits.on && (
            <>
              <textarea className="textarea text-sm" rows={5} maxLength={1500} value={e.credits.text} disabled={locked} placeholder={"한 줄에 하나씩 적습니다. ‘역할: 이름’은 두 칸으로 나뉩니다.\n\n연출: 홍길동\n목소리 하나: 김하나\n음악: …\n© 2026 제작사"} aria-label="크레딧" onChange={(ev) => setEdit((x) => ({ ...x, credits: { ...x.credits, text: ev.target.value } }))} />
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  보이는 시간
                  <select className="select w-auto !min-h-8 !py-1" value={e.credits.seconds} disabled={locked} onChange={(ev) => setEdit((x) => ({ ...x, credits: { ...x.credits, seconds: Number(ev.target.value) } }))}>
                    {[3, 5, 8, 10, 15].map((v) => (
                      <option key={v} value={v}>{v}초</option>
                    ))}
                  </select>
                </label>
                <span className="text-[13px] text-muted">
                  검은 화면에 가운데로 놓입니다. {MAX_CREDIT_LINES}줄까지 들어갑니다(빈 줄 포함){e.credits.text.split("\n").length > MAX_CREDIT_LINES ? " — 지금은 줄이 넘쳐 뒤쪽이 잘립니다" : ""}. 음악은 크레딧 끝까지 이어집니다.
                </span>
              </div>
              {!e.credits.text.trim() && <p className="text-[13px] text-warn">⚠ 내용이 비어 있어 크레딧이 들어가지 않습니다.</p>}
            </>
          )}
        </div>
      </div>

      <div className="card p-4 space-y-3">
        <h3 className="font-bold">클립 <span className="font-normal text-muted">· {reel.clips.length}개 · {fmtSeconds(reel.seconds)}</span></h3>
        <p className="text-[13px] text-muted">순서는 쇼트 순서로 놓이고, ▲▼로 바꿀 수 있습니다(쇼트 목록과 대본은 바뀌지 않습니다). 앞뒤를 잘라 내 컷의 타이밍을 맞추고, 클립 사이는 바로 넘기거나 겹쳐 넘기거나(그만큼 전체 길이가 줄어듭니다) 어두워졌다 밝아지게 할 수 있습니다. 자막의 시작 시간은 클립 안의 초로 적습니다(자동 값은 쇼트 길이와 대사 길이로 어림한 것이라 실제 말과 어긋날 수 있습니다).</p>
        {reordered && (
          <p className="notice notice-info flex flex-wrap items-center gap-3">
            <span className="flex-1 min-w-[200px]">클립 순서가 쇼트 목록의 순서와 다릅니다.</span>
            {canEdit && <button className="btn btn-sm" disabled={Boolean(busy)} onClick={() => setEdit((x) => ({ ...x, order: [] }))}>쇼트 순서로 되돌리기</button>}
          </p>
        )}
        <ol className="space-y-2">
          {reel.clips.map((c, n) => (
            <li key={c.seqId} className={`rounded-lg border p-3 space-y-2 ${n === cur ? "border-accent" : "border-line"}`}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                {canEdit && reel.clips.length > 1 && (
                  <span className="flex gap-1">
                    <button className="btn btn-sm !px-2" disabled={locked || n === 0} aria-label={`${c.code} 앞으로 옮기기`} title="앞으로 옮기기" onClick={() => move(n, -1)}>▲</button>
                    <button className="btn btn-sm !px-2" disabled={locked || n === reel.clips.length - 1} aria-label={`${c.code} 뒤로 옮기기`} title="뒤로 옮기기" onClick={() => move(n, 1)}>▼</button>
                  </span>
                )}
                <button className="font-bold underline-offset-2 hover:underline" disabled={!loaded || Boolean(busy)} onClick={() => void player.current?.seek(c.start + 0.01).then(() => player.current?.play())} title="이 클립부터 재생">
                  ▶ {n + 1}. {c.code}
                </button>
                <span className="text-muted tabular-nums">{clock(c.start)} · {c.seconds}초</span>
                <Num label="앞 자르기" value={c.in} max={Math.max(0, c.length - 0.5)} disabled={locked} onChange={(v) => setCut(c.seqId, { in: v })} />
                <Num label="끝 (초)" value={c.out} max={c.length} disabled={locked} onChange={(v) => setCut(c.seqId, { out: v >= c.length ? 0 : v })} />
                <label className="flex items-center gap-2">
                  소리
                  <input type="range" min={0} max={1.5} step={0.05} value={c.volume} disabled={locked} aria-label={`${c.code} 소리 크기`} onChange={(ev) => setCut(c.seqId, { volume: Number(ev.target.value) })} />
                  <span className="tabular-nums w-10">{Math.round(c.volume * 100)}%</span>
                </label>
                {n > 0 && (
                  <label className="flex items-center gap-2">
                    들어올 때
                    <select className="select w-auto !min-h-8 !py-1" value={c.tr} disabled={locked} aria-label={`${c.code} 앞 전환`} onChange={(ev) => setCut(c.seqId, { tr: ev.target.value as Transition })}>
                      {TRANSITIONS.map((k) => (
                        <option key={k} value={k}>{TRANSITION_LABEL[k]}</option>
                      ))}
                    </select>
                  </label>
                )}
                {n > 0 && c.tr !== "cut" && <Num label="전환 (초)" value={c.trSec} min={0.2} max={3} disabled={locked} onChange={(v) => setCut(c.seqId, { trSec: v })} />}
                <span className="flex-1" />
                <button className="btn btn-sm" disabled={saving === c.seqId || !assets.has(c.assetId)} onClick={() => void saveClip(c, n)}>{saving === c.seqId ? "받는 중…" : "이 클립 내려받기"}</button>
              </div>
              {c.lines.length > 0 && (
                <ul className="space-y-1.5">
                  {c.lines.map((l) => {
                    const cutAway = l.at >= c.out - 0.2 || l.at + l.dur <= c.in + 0.2;
                    return (
                      <li key={l.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                        <label className="flex items-center gap-1" title="이 자막 보이기">
                          <input type="checkbox" checked={!l.hide} disabled={locked} aria-label={`${l.who} 자막 보이기`} onChange={(ev) => setSub(l.id, { hide: !ev.target.checked })} />
                          <b className="w-16 truncate">{l.who || "목소리"}</b>
                        </label>
                        <input className="input !min-h-8 flex-1 min-w-[200px] text-[13px]" value={l.text} maxLength={200} disabled={locked || l.hide} aria-label={`${l.who} 자막`} onChange={(ev) => setSub(l.id, { text: ev.target.value })} />
                        <Num label="시작" value={l.at} max={c.length} disabled={locked || l.hide} onChange={(v) => setSub(l.id, { at: v })} />
                        <Num label="길이" value={l.dur} max={30} min={0.3} disabled={locked || l.hide} onChange={(v) => setSub(l.id, { dur: v })} />
                        {!l.auto && canEdit && <button className="btn btn-sm btn-ghost" disabled={Boolean(busy)} title="시작 시간을 자동 값으로 되돌립니다" onClick={() => setSub(l.id, { at: -1, dur: 0 })}>자동</button>}
                        {cutAway && !l.hide && <span className="pill pill-warn">잘린 구간</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </div>

      <div className="card p-4 space-y-3">
        <h3 className="font-bold">내보내기</h3>
        <div className="flex flex-wrap items-center gap-3">
          <select className="select w-auto" value={res} disabled={Boolean(busy)} aria-label="내보낼 크기" onChange={(ev) => setRes(ev.target.value as "720p" | "1080p")}>
            {(["1080p", "720p"] as const).map((k) => (
              <option key={k} value={k}>{k} · {SIZES[aspect][k].join("×")}</option>
            ))}
          </select>
          {busy ? (
            <button className="btn" onClick={() => abort.current?.abort()}>멈추기</button>
          ) : (
            <>
              {kind && <button className="btn btn-primary" disabled={!loaded} onClick={() => (setDone(null), void exportMaster())}>고화질로 내보내기 ({fmtSeconds(reel.seconds)})</button>}
              <button className={`btn ${kind ? "" : "btn-primary"}`} disabled={!loaded || !type} onClick={() => (setDone(null), void exportFilm())}>{kind ? "화면 녹화로 내보내기" : `영상 한 파일로 내보내기 (${fmtSeconds(reel.seconds)})`}</button>
            </>
          )}
          <button className="btn btn-sm" disabled={!reel.cues.length} onClick={() => saveBlob(new Blob([srtOf(reel)], { type: "application/x-subrip" }), `${title}.srt`)}>자막 파일 (.srt)</button>
          <button className="btn btn-sm" onClick={() => saveBlob(new Blob(["\ufeff" + cutListOf(reel, (id) => { const n = reel.clips.findIndex((c) => c.assetId === id); return clipFileName(title, n + 1, reel.clips[n].code, extOf(assets.get(id)?.mime ?? "")); })], { type: "text/csv" }), `${title}_편집목록.csv`)}>편집 목록 (.csv)</button>
        </div>
        {busy && (
          <p className="notice notice-info" aria-live="polite">
            {busy.phase === "load"
              ? `영상을 내려받는 중… (${busy.done}/${busy.of})`
              : busy.phase === "sound"
                ? "소리를 섞는 중…"
                : busy.phase === "frames"
                  ? `한 프레임씩 만드는 중… ${Math.floor((busy.done / Math.max(1, busy.of)) * 100)}% (${clock((busy.done / Math.max(1, busy.of)) * reel.seconds)} / ${clock(reel.seconds)}) — 이 화면을 닫지 말고 기다리세요. 다른 탭을 봐도 됩니다(느려질 수는 있습니다).`
                  : `녹화하는 중… ${clock(time)} / ${clock(reel.seconds)} — 이 탭을 앞에 둔 채로 기다리세요. 다른 탭으로 가면 녹화가 멈췄다가 돌아오면 이어집니다.`}
          </p>
        )}
        {file && (
          <p className="notice notice-info">
            내보냈습니다: <a className="underline font-semibold" href={file.url} download={file.name}>{file.name}</a> ({(file.size / 1048576).toFixed(1)}MB). 내려받기가 시작되지 않았으면 파일 이름을 누르세요.
          </p>
        )}
        {done && <p className="notice notice-info">{done}</p>}
        <p className="text-[13px] text-muted">
          {kind
            ? `‘고화질로 내보내기’는 클립 파일에서 프레임을 하나씩 꺼내 다시 인코딩합니다(${kind.ext === "mp4" ? "MP4 · H.264" : "WebM · VP9 — 이 브라우저는 MP4 인코딩을 지원하지 않습니다"}). 컴퓨터가 느려도 끊김이 파일에 들어가지 않고, 긴 회차는 저장할 파일을 먼저 고르면 거기에 바로 씁니다. `
            : kind === null
              ? "이 브라우저는 프레임 단위 내보내기를 지원하지 않아 화면 녹화 방식만 쓸 수 있습니다(최신 Chrome·Edge에서는 고화질 내보내기가 나옵니다). "
              : ""}
          화면 녹화 방식은 이 브라우저에서 영상을 처음부터 끝까지 한 번 재생하며 녹화합니다(영상 길이만큼 걸립니다). 자막·음악·소리 크기·전환·제목·크레딧이 미리 보기 그대로 들어갑니다. 녹화 방식의 파일 형식은 {type ? (type.ext === "mp4" ? "MP4" : "WebM(이 브라우저는 MP4 녹화를 지원하지 않습니다. WebM은 일부 재생기에서 앞뒤로 넘기기가 안 될 수 있으니 최신 Chrome을 권합니다)") : "— 이 브라우저는 녹화를 지원하지 않습니다. 최신 Chrome이나 Edge를 쓰세요"}.
          방송·OTT 납품용 마스터는 클립과 자막 파일·편집 목록을 내려받아 편집 프로그램에서 다시 조립하는 것이 화질이 가장 좋습니다.
        </p>
      </div>
    </>
  );
}

/** A number of seconds, typed; applied when the field is left. */
function Num(p: { label: string; value: number; max: number; min?: number; disabled?: boolean; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className="flex items-center gap-1.5">
      {p.label}
      <input
        className="input !min-h-8 !w-[76px] !px-2 text-[13px] tabular-nums"
        type="number"
        inputMode="decimal"
        step={0.1}
        min={p.min ?? 0}
        max={p.max}
        value={text ?? p.value}
        disabled={p.disabled}
        onChange={(ev) => setText(ev.target.value)}
        onBlur={() => {
          if (text === null) return;
          const v = Number(text);
          setText(null);
          if (isFinite(v)) p.onChange(Math.round(Math.max(p.min ?? 0, Math.min(p.max, v)) * 10) / 10);
        }}
        onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
      />
    </label>
  );
}
