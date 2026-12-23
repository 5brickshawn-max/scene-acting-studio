"use client";
/**
 * 쇼트 분할: every scene's script cut into shots — text and settings first (size, angle, movement, lens, seconds,
 * who is in it). The 콘티 is an option on top: each shot drawn with block dummies from those settings, and
 * adjustable by hand in the board editor. No image model is involved.
 */
import { useEffect, useMemo, useState } from "react";
import {
  FORMAT_ASPECT,
  ShotSchema,
  LOOK_KIND_LABEL,
  setShotLook,
  type Look,
  MAX_SHOTS,
  episodeShotCount,
  episodeShotSeconds,
  fmtSeconds,
  newId,
  sceneHeading,
  sceneShotSeconds,
  shotCode,
  type EpisodeData,
  type Scene,
  type SeriesData,
  type Shot,
} from "@/lib/series/model";
import {
  ANGLE_LABEL,
  LENSES,
  MOVE_LABEL,
  SHOT_ANGLES,
  SHOT_MOVES,
  SHOT_SIZES,
  SIZE_LABEL,
  actorsOf,
  analyze,
  aspectOf,
  checkCut,
  reframe,
  sceneBoards,
  type Board,
  type CastEntry,
  type Dummies,
  type Prop,
  type ShotMove,
} from "@/lib/series/board";
import { heightOf } from "@/lib/series/sizes";
import { nextShotBatch } from "@/lib/series/jobs";
import type { JobView } from "@/lib/types";
import type { Doc } from "../use-project-doc";
import { AiButton, usePlan } from "./shared";
import { BoardEditor, type BoardResult } from "./board/editor";

type EpDoc = Doc<EpisodeData, "scenes" | "script" | "shots" | "acting" | "video" | "edit" | "board">;
const active = (j: JobView) => j.status === "queued" || j.status === "running";

function move<T>(arr: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= arr.length) return arr;
  const out = [...arr];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const cache = new Map<string, string>();
/** The picture of each board, drawn in the browser once and kept. */
function useThumbs(on: boolean, boards: Board[], set: Prop[], cast: CastEntry[], dummies: Dummies, aspect: number) {
  const keys = useMemo(() => boards.map((b) => JSON.stringify([b, set, b.figs.map((f) => dummies[f.id] ?? null), cast.map((c) => [c.id, c.name, c.text, c.wears, c.cm]), aspect])), [boards, set, cast, dummies, aspect]);
  const [, bump] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on || failed || keys.every((k) => cache.has(k))) return;
    let dead = false;
    void import("./board/draw")
      .then(({ thumbnail }) => {
        if (dead) return;
        boards.forEach((b, i) => {
          if (!cache.has(keys[i])) cache.set(keys[i], thumbnail(actorsOf(b.figs, cast, dummies), set, b.cam, aspect));
        });
        if (cache.size > 600) [...cache.keys()].slice(0, 200).forEach((k) => cache.delete(k));
        bump((n) => n + 1);
      })
      .catch(() => setFailed(true));
    return () => {
      dead = true;
    };
  }, [on, failed, keys, boards, set, cast, dummies, aspect]);
  return { urls: keys.map((k) => cache.get(k)), failed };
}

/** How the camera moves, drawn over the frame. */
function MoveGlyph({ move: m }: { move: ShotMove }) {
  if (m === "static") return null;
  const arrow = (d: string) => <path d={d} fill="none" stroke="#f97316" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#mv)" />;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full pointer-events-none" aria-hidden>
      <defs>
        <marker id="mv" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#f97316" />
        </marker>
      </defs>
      {(m === "push_in" || m === "pull_out") && (
        <>
          <rect x={27} y={27} width={46} height={46} fill="none" stroke="#f97316" strokeWidth={1.6} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
          {[[6, 6, 24, 24], [94, 6, 76, 24], [6, 94, 24, 76], [94, 94, 76, 76]].map(([a, b, c, d]) => (
            <g key={`${a}-${b}`}>{m === "push_in" ? arrow(`M${a} ${b}L${c} ${d}`) : arrow(`M${c} ${d}L${a} ${b}`)}</g>
          ))}
        </>
      )}
      {(m === "pan" || m === "tracking") && arrow("M18 88L82 88")}
      {(m === "tilt" || m === "crane") && arrow("M92 82L92 18")}
      {m === "orbit" && arrow("M20 84Q50 100 80 84")}
      {m === "handheld" && <path d="M14 90q6 -8 12 0t12 0t12 0t12 0t12 0t12 0" fill="none" stroke="#f97316" strokeWidth={2.2} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

export function ShotsStage({ doc, series, chain, setChain }: { doc: EpDoc; series: SeriesData; chain: boolean; setChain: (v: boolean) => void }) {
  const { canEdit, jobs } = usePlan();
  const d = doc.data;
  const [conti, setConti] = useState(true);
  const [open, setOpen] = useState<{ sceneId: string; shotId: string } | null>(null);
  const looks = useMemo(() => new Map(series.characters.filter((c) => c.looks.length).map((c) => [c.id, c.looks])), [series.characters]);
  const cast = useMemo<CastEntry[]>(() => series.characters.filter((c) => c.name.trim()).map((c) => ({ id: c.id, name: c.name.trim(), text: `${c.intro} ${c.appearance}`, wears: c.costume, cm: heightOf(series, c.id) })), [series]);
  const props = useMemo(() => series.assets.filter((a) => a.kind !== "location"), [series.assets]);
  const aspect = aspectOf(FORMAT_ASPECT[series.format]);
  const todo = nextShotBatch(d).length ? d.scenes.filter((sc) => sc.blocks.length && !sc.shots.length).length : 0;
  const working = jobs.jobs.some((j) => j.kind === "ep_shots" && active(j));
  const last = jobs.jobs.find((j) => j.kind === "ep_shots");

  const setScene = (id: string, fn: (sc: Scene) => Scene, stage: "shots" | "board" = "shots") => doc.edit(stage, (x) => ({ ...x, scenes: x.scenes.map((sc) => (sc.id === id ? fn(sc) : sc)) }));
  /** a change of size, angle or lens moves the saved board's camera with it (the people stay) */
  const patchShot = (sceneId: string, shotId: string, p: Partial<Shot>) =>
    setScene(sceneId, (sc) => ({
      ...sc,
      shots: sc.shots.map((sh) => {
        if (sh.id !== shotId) return sh;
        const next = { ...sh, ...p };
        if (next.board && (p.size || p.angle || p.lens)) next.board = reframe(next.board, next, cast, d.dummies, aspect);
        return next;
      }),
    }));

  if (!d.scenes.some((sc) => sc.blocks.length)) return <p className="card p-8 text-center text-muted">먼저 ‘대본’을 쓰세요. 쇼트는 대본의 지문과 대사를 나눠 만듭니다.</p>;
  const target = open ? d.scenes.find((sc) => sc.id === open.sceneId) : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-dark" disabled={!canEdit || !todo || chain || working} onClick={() => setChain(true)}>
          {chain || working ? "AI가 쇼트를 나누는 중…" : todo ? `쇼트가 없는 씬 ${todo}개 나누기` : "모든 씬에 쇼트가 있습니다"}
        </button>
        {chain && <button className="btn btn-sm" onClick={() => setChain(false)}>이번 묶음까지만 하고 멈추기</button>}
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={conti} onChange={(e) => setConti(e.target.checked)} /> 콘티 보기 (선택)
        </label>
        <span className="text-sm text-muted">
          쇼트 {episodeShotCount(d)}개 · 합 {fmtSeconds(episodeShotSeconds(d))} / 회차 길이 {fmtSeconds(series.episodeSeconds)}
        </span>
      </div>
      {(chain || working) && (
        <p className="notice notice-info" aria-live="polite">
          씬을 화면 시간 2분쯤씩 묶어 차례로 나눕니다(묶음마다 1~3분). 나누는 대로 아래에 채워지고, 이 창을 열어 둔 동안 다음 묶음으로 이어집니다.
        </p>
      )}
      {!working && last?.status === "failed" && <p className="notice notice-error">{last.error ?? "쇼트 분할에 실패했습니다."}</p>}
      {conti && (
        <p className="text-[13px] text-muted">
          콘티는 그림 모델 없이, 쇼트의 설정(사이즈·앵글·렌즈·인물)으로 더미를 세워 그립니다. 그림을 누르면 인물의 자리와 카메라를 직접 고칠 수 있고, 고친 결과는 쇼트 설정에 되돌아옵니다. 콘티 없이 글과 설정만으로 다음 단계로 가도 됩니다.
        </p>
      )}
      <ol className="space-y-4">
        {d.scenes.map((sc, i) => (
          <SceneShots
            key={sc.id}
            sc={sc}
            index={i}
            conti={conti}
            cast={cast}
            looks={looks}
            assets={props.map((a) => ({ id: a.id, name: a.name }))}
            dummies={d.dummies}
            aspect={aspect}
            chain={chain}
            patchShot={(shotId, p) => patchShot(sc.id, shotId, p)}
            setShots={(fn) => setScene(sc.id, (x) => ({ ...x, shots: fn(x.shots) }))}
            onOpen={(shotId) => setOpen({ sceneId: sc.id, shotId })}
          />
        ))}
      </ol>
      {open && target && (
        <OpenBoard
          sc={target}
          sceneIndex={d.scenes.indexOf(target)}
          shotId={open.shotId}
          cast={cast}
          dummies={d.dummies}
          aspect={aspect}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onSave={(r) => {
            doc.edit("board", (x) => ({
              ...x,
              dummies: r.dummies,
              scenes: x.scenes.map((s) => (s.id === open.sceneId ? { ...s, set: r.set, shots: s.shots.map((sh) => (sh.id === open.shotId ? { ...sh, board: r.board, size: r.size, angle: r.angle, lens: r.lens, characterIds: r.characterIds } : sh)) } : s)),
            }));
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function OpenBoard(p: { sc: Scene; sceneIndex: number; shotId: string; cast: CastEntry[]; dummies: Dummies; aspect: number; canEdit: boolean; onClose: () => void; onSave: (r: BoardResult) => void }) {
  const k = p.sc.shots.findIndex((sh) => sh.id === p.shotId);
  const boards = useMemo(() => sceneBoards(p.sc.shots, p.cast, p.dummies, p.aspect), [p.sc.shots, p.cast, p.dummies, p.aspect]);
  if (k < 0) return null;
  const sh = p.sc.shots[k];
  const before = k > 0 ? analyze(boards[k - 1].board.cam, actorsOf(boards[k - 1].board.figs, p.cast, p.dummies), p.aspect) : null;
  return <BoardEditor title={shotCode(p.sceneIndex, k)} description={sh.description} initial={boards[k].board} set={p.sc.set} cast={p.cast} dummies={p.dummies} aspect={p.aspect} shot={sh} before={before} canEdit={p.canEdit} onSave={p.onSave} onClose={p.onClose} />;
}

function SceneShots(p: {
  sc: Scene;
  index: number;
  conti: boolean;
  cast: CastEntry[];
  /** 모습: the outfits and forms of the characters that have any (character id → looks) */
  looks: Map<string, Look[]>;
  assets: { id: string; name: string }[];
  dummies: Dummies;
  aspect: number;
  chain: boolean;
  patchShot: (shotId: string, p: Partial<Shot>) => void;
  setShots: (fn: (s: Shot[]) => Shot[]) => void;
  onOpen: (shotId: string) => void;
}) {
  const { canEdit } = usePlan();
  const { sc, index: i, cast } = p;
  const boards = useMemo(() => sceneBoards(sc.shots, cast, p.dummies, p.aspect), [sc.shots, cast, p.dummies, p.aspect]);
  const seen = useMemo(() => boards.map((b) => analyze(b.board.cam, actorsOf(b.board.figs, cast, p.dummies), p.aspect)), [boards, cast, p.dummies, p.aspect]);
  const thumbs = useThumbs(p.conti && sc.shots.length > 0, useMemo(() => boards.map((b) => b.board), [boards]), sc.set, cast, p.dummies, p.aspect);
  const sec = sceneShotSeconds(sc);
  const off = sc.seconds > 0 && sc.shots.length > 0 && Math.abs(sec - sc.seconds) > Math.max(5, sc.seconds * 0.35);
  const blockOf = new Map(sc.blocks.map((b) => [b.id, b]));
  const used = new Set(sc.shots.flatMap((sh) => sh.blockIds));
  const loose = sc.shots.length ? sc.blocks.filter((b) => b.text.trim() && !used.has(b.id)).length : 0;
  return (
    <li className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold flex-1 min-w-[200px]">{sceneHeading(sc, i)}</h3>
        {sc.shots.length > 0 && (
          <span className={`pill ${off ? "pill-warn" : ""}`}>
            쇼트 {sc.shots.length}개 · {fmtSeconds(sec)} / 계획 {fmtSeconds(sc.seconds)}
          </span>
        )}
        <AiButton
          kind="ep_shots"
          small
          label={sc.shots.length ? "이 씬 다시 나누기" : "이 씬 나누기"}
          input={{ sceneIds: [sc.id] }}
          disabled={p.chain || !sc.blocks.length}
          reason={sc.blocks.length ? undefined : "대본이 없는 씬입니다."}
          match={(j) => ((j.input as { sceneIds?: string[] } | null)?.sceneIds ?? []).includes(sc.id)}
          confirm={sc.shots.length ? "이 씬의 쇼트와 콘티를 새로 나눈 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
        />
      </div>
      {loose > 0 && <p className="notice notice-warn">어느 쇼트에도 들어가지 않은 대본 블록이 {loose}개 있습니다.</p>}
      <ol className="space-y-2">
        {sc.shots.map((sh, k) => {
          const warn = p.conti && k > 0 ? checkCut(seen[k - 1], seen[k]) : [];
          const lines = sh.blockIds.map((id) => blockOf.get(id)).filter((b) => b?.kind === "dialogue");
          return (
            <li key={sh.id} className="rounded-lg border border-line bg-white p-2 flex flex-wrap gap-3">
              {p.conti && (
                <button type="button" className="relative shrink-0 rounded-md overflow-hidden border border-line bg-[#e7e9ed] self-start" style={{ width: p.aspect >= 1 ? 208 : 96, aspectRatio: String(p.aspect) }} onClick={() => p.onOpen(sh.id)} title="콘티 열기: 인물의 자리와 카메라 고치기">
                  {thumbs.urls[k] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={thumbs.urls[k]} alt={`${shotCode(i, k)} 콘티`} className="absolute inset-0 size-full object-cover" />
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-[12px] text-muted p-1">{thumbs.failed ? "3D를 열 수 없음" : "그리는 중…"}</span>
                  )}
                  <MoveGlyph move={sh.move} />
                  {boards[k].auto && <span className="absolute left-1 bottom-1 rounded bg-white/85 px-1 text-[11px]">자동</span>}
                </button>
              )}
              <div className="flex-1 min-w-[260px] space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-sm w-[74px]">{shotCode(i, k)}</span>
                  <select className="select w-auto" value={sh.size} disabled={!canEdit} aria-label="사이즈" onChange={(e) => p.patchShot(sh.id, { size: e.target.value as Shot["size"] })}>
                    {SHOT_SIZES.map((v) => (
                      <option key={v} value={v}>{v} {SIZE_LABEL[v]}</option>
                    ))}
                  </select>
                  <select className="select w-auto" value={sh.angle} disabled={!canEdit} aria-label="앵글" onChange={(e) => p.patchShot(sh.id, { angle: e.target.value as Shot["angle"] })}>
                    {SHOT_ANGLES.map((v) => (
                      <option key={v} value={v}>{ANGLE_LABEL[v]}</option>
                    ))}
                  </select>
                  <select className="select w-auto" value={sh.move} disabled={!canEdit} aria-label="카메라 움직임" onChange={(e) => p.patchShot(sh.id, { move: e.target.value as Shot["move"] })}>
                    {SHOT_MOVES.map((v) => (
                      <option key={v} value={v}>{MOVE_LABEL[v]}</option>
                    ))}
                  </select>
                  <select className="select w-auto" value={sh.lens} disabled={!canEdit} aria-label="렌즈" onChange={(e) => p.patchShot(sh.id, { lens: Number(e.target.value) })}>
                    {[...new Set([...LENSES, sh.lens])].sort((a, b) => a - b).map((v) => (
                      <option key={v} value={v}>{v}mm</option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-sm">
                    <input className="input w-[68px]" type="number" min={0.5} max={60} step={0.5} value={sh.seconds} disabled={!canEdit} aria-label="길이(초)" onChange={(e) => p.patchShot(sh.id, { seconds: Math.max(0.5, Math.min(60, Number(e.target.value) || 0.5)) })} />초
                  </label>
                  {canEdit && (
                    <span className="flex gap-1 ml-auto">
                      <button className="btn btn-sm" disabled={k === 0} aria-label="위로" onClick={() => p.setShots((s) => move(s, k, -1))}>↑</button>
                      <button className="btn btn-sm" disabled={k === sc.shots.length - 1} aria-label="아래로" onClick={() => p.setShots((s) => move(s, k, 1))}>↓</button>
                      <button className="btn btn-sm" disabled={sc.shots.length >= MAX_SHOTS} onClick={() => p.setShots((s) => [...s.slice(0, k + 1), { ...sh, id: newId(), blockIds: [] }, ...s.slice(k + 1)])}>복제</button>
                      <button className="btn btn-sm btn-danger" aria-label="쇼트 지우기" onClick={() => p.setShots((s) => s.filter((x) => x.id !== sh.id))}>×</button>
                    </span>
                  )}
                </div>
                <textarea className="textarea !min-h-[44px]" rows={Math.min(4, Math.max(1, Math.ceil(sh.description.length / 52)))} value={sh.description} disabled={!canEdit} aria-label="쇼트 설명" placeholder="이 쇼트에서 화면에 보이는 것과 일어나는 일" onChange={(e) => p.patchShot(sh.id, { description: e.target.value })} />
                <div className="flex flex-wrap items-center gap-1">
                  {cast.map((c) => {
                    const on = sh.characterIds.includes(c.id);
                    return (
                      <button key={c.id} type="button" className={`pill ${on ? "pill-accent" : "opacity-60"}`} aria-pressed={on} disabled={!canEdit} onClick={() => p.patchShot(sh.id, { characterIds: on ? sh.characterIds.filter((x) => x !== c.id) : [...sh.characterIds, c.id].slice(0, 12) })}>
                        {c.name}
                      </button>
                    );
                  })}
                  {p.assets.filter((a) => sh.assetIds.includes(a.id)).map((a) => (
                    <button key={a.id} type="button" className="pill" disabled={!canEdit} title="누르면 이 쇼트에서 뺍니다" onClick={() => p.patchShot(sh.id, { assetIds: sh.assetIds.filter((x) => x !== a.id) })}>
                      소품·의상: {a.name} ×
                    </button>
                  ))}
                  {canEdit && p.assets.some((a) => !sh.assetIds.includes(a.id)) && (
                    <select className="select w-auto !min-h-[28px] !py-0 text-[13px]" value="" aria-label="소품·의상 더하기" onChange={(e) => e.target.value && p.patchShot(sh.id, { assetIds: [...sh.assetIds, e.target.value].slice(0, 12) })}>
                      <option value="">+ 소품·의상</option>
                      {p.assets.filter((a) => !sh.assetIds.includes(a.id)).map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  )}
                </div>
                {cast
                  .filter((c) => sh.characterIds.includes(c.id) && p.looks.has(c.id))
                  .map((c) => {
                    const all = p.looks.get(c.id)!;
                    const now = all.some((l) => l.id === sh.looks[c.id]) ? sh.looks[c.id] : "";
                    const from = sh.lookFrom[c.id] === "base" || all.some((l) => l.id === sh.lookFrom[c.id]) ? sh.lookFrom[c.id] : "";
                    const word = (l: Look) => `${l.name.trim() || "(이름 없음)"} · ${LOOK_KIND_LABEL[l.kind]}`;
                    return (
                      <div key={c.id} className="flex flex-wrap items-center gap-1.5 text-[13px]">
                        <span className="font-semibold">{c.name} 모습</span>
                        <select className="select w-auto !min-h-[28px] !py-0 text-[13px]" value={now} disabled={!canEdit} aria-label={`${c.name}의 모습`} title="바꾸면 이 씬의 뒤 쇼트도 다음에 바뀌는 곳 앞까지 따라 바뀝니다" onChange={(e) => p.setShots((s) => setShotLook(s, sh.id, c.id, e.target.value))}>
                          <option value="">기본</option>
                          {all.map((l) => (
                            <option key={l.id} value={l.id}>{word(l)}</option>
                          ))}
                        </select>
                        <select
                          className="select w-auto !min-h-[28px] !py-0 text-[13px]"
                          value={from}
                          disabled={!canEdit}
                          aria-label={`${c.name}: 이 쇼트 화면에서 모습이 바뀜`}
                          onChange={(e) => {
                            const lookFrom = { ...sh.lookFrom };
                            if (e.target.value) lookFrom[c.id] = e.target.value;
                            else delete lookFrom[c.id];
                            p.patchShot(sh.id, { lookFrom });
                          }}
                        >
                          <option value="">화면에서 바뀌지 않음</option>
                          {now !== "" && <option value="base">기본에서 → 화면에서 바뀜</option>}
                          {all.filter((l) => l.id !== now).map((l) => (
                            <option key={l.id} value={l.id}>{word(l)}에서 → 화면에서 바뀜</option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                {lines.length > 0 && (
                  <p className="text-[13px] text-muted">
                    {lines.map((b) => (
                      <span key={b!.id} className="block">
                        <strong>{b!.character}</strong>: {b!.text}
                      </span>
                    ))}
                  </p>
                )}
                {warn.map((w) => (
                  <p key={w} className="text-[13px] text-warn">⚠ {w}</p>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      {canEdit && sc.blocks.length > 0 && sc.shots.length < MAX_SHOTS && (
        <button className="btn btn-sm" onClick={() => p.setShots((s) => [...s, ShotSchema.parse({ id: newId(), characterIds: s.at(-1)?.characterIds ?? [], looks: s.at(-1)?.looks ?? {} })])}>
          + 쇼트 더하기
        </button>
      )}
    </li>
  );
}
