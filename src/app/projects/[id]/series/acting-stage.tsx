"use client";
/**
 * 연기·영상 프롬프트: the scene's shots grouped into sequences (one video clip each), every shot's acting designed
 * by the acting studio's principles, and the prompt each sequence is generated from — with the reference pictures
 * it goes with (character sheets, the place, props; no pose pictures).
 */
import { useMemo, useState } from "react";
import { fmtSeconds, hasActing, sceneHeading, shotCode, type EpisodeData, type Scene, type SeriesData, type Shot, type ShotActing } from "@/lib/series/model";
import { ANGLE_LABEL, MOVE_LABEL, SIZE_LABEL } from "@/lib/series/board";
import { SEQ_MAX_SECONDS, SEQ_MAX_SHOTS, sequencePrompt, sequencesOf, shotLines, shotSpeechSeconds, type Sequence } from "@/lib/series/acting";
import { openSequences } from "@/lib/series/acting-parts";
import type { PlanInputT } from "@/lib/series/jobs";
import type { JobView } from "@/lib/types";
import type { Doc } from "../use-project-doc";
import { AiButton, usePlan } from "./shared";

type EpDoc = Doc<EpisodeData, "scenes" | "script" | "shots" | "acting" | "video" | "edit" | "board">;
const active = (j: JobView) => j.status === "queued" || j.status === "running";
const REF_KIND = { key: "첫 프레임", character: "캐릭터", location: "장소", prop: "소품", costume: "의상", size: "크기 비교" } as const;
const CHANGE_LABEL = { "": "변화 없음", slow: "아주 천천히", snap: "스냅" } as const;

export function ActingStage({ doc, series }: { doc: EpDoc; series: SeriesData }) {
  const { canEdit, jobs } = usePlan();
  const d = doc.data;
  const inputOf = (j: JobView) => (j.input ?? {}) as PlanInputT;
  const ofScene = (j: JobView, id: string) => j.kind === "ep_acting" && (inputOf(j).sceneIds ?? []).includes(id);
  const todo = d.scenes.filter((sc) => sc.shots.length && sc.shots.some((sh) => !hasActing(sh))).length;
  const last = jobs.jobs.find((j) => j.kind === "ep_acting");
  const note = ((last?.status === "done" ? (last.output as { summary?: string } | null)?.summary : "") ?? "").trim();
  const setScene = (id: string, fn: (sc: Scene) => Scene) => doc.edit("acting", (x) => ({ ...x, scenes: x.scenes.map((sc) => (sc.id === id ? fn(sc) : sc)) }));

  if (!d.scenes.some((sc) => sc.shots.length)) return <p className="card p-8 text-center text-muted">먼저 ‘쇼트 분할’에서 쇼트를 나누세요.</p>;
  return (
    <>
      <p className="font-semibold">{todo ? `연기 설계가 남은 씬 ${todo}개 — 씬마다 ‘이 씬 연기 설계’를 누르세요.` : "모든 쇼트에 연기 설계가 있습니다."}</p>
      <p className="text-[13px] text-muted">
        시퀀스는 한 번에 생성하는 영상 하나입니다(이어지는 쇼트 최대 {SEQ_MAX_SHOTS}개 · {SEQ_MAX_SECONDS}초, 그 안은 컷으로 이어짐). 연기는 캐릭터 액팅 스튜디오의 원칙으로 설계합니다: 감정 상태와 의도, 계기 → 눈 → 고개 → 몸의 순서, 대사의 단어에 묶인 동작, 표정이 바뀌는 두 속도, 무빙 홀드. 영상에는 포즈 그림 없이 캐릭터 시트·장소·소품 그림과 이 프롬프트만 보냅니다.
      </p>
      <p className="text-[13px] text-muted">
        AI는 씬의 시퀀스를 따로따로, 여러 개를 동시에 설계합니다. 다 쓰지 못한 시퀀스가 있어도 쓴 것은 채워지고, 남은 시퀀스만 다시 쓸 수 있습니다. 여러 씬을 이어서 눌러도 됩니다.
      </p>
      {note && <p className="notice notice-info">AI의 메모: {note}</p>}
      <ol className="space-y-4">
        {d.scenes.map((sc, i) =>
          sc.shots.length ? (
            <li key={sc.id} className="card p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold flex-1 min-w-[200px]">{sceneHeading(sc, i)}</h3>
                {openSequences(sc).length > 0 && sc.shots.some(hasActing) && (
                  <AiButton
                    kind="ep_acting"
                    small
                    label={`남은 시퀀스 ${openSequences(sc).length}개 설계`}
                    input={{ sceneIds: [sc.id], open: true }}
                    disabled={jobs.jobs.some((j) => ofScene(j, sc.id) && active(j))}
                    match={(j) => ofScene(j, sc.id) && Boolean(inputOf(j).open)}
                  />
                )}
                <AiButton
                  kind="ep_acting"
                  small
                  withNote
                  label={sc.shots.some(hasActing) ? "이 씬 연기 다시 설계" : "이 씬 연기 설계"}
                  input={{ sceneIds: [sc.id] }}
                  disabled={jobs.jobs.some((j) => ofScene(j, sc.id) && active(j))}
                  match={(j) => ofScene(j, sc.id) && !inputOf(j).seqId && !inputOf(j).open}
                  confirm={sc.shots.some(hasActing) ? "이 씬의 연기 설계를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
                />
              </div>
              <ol className="space-y-3">
                {sequencesOf(sc).map((q, n) => (
                  <SequenceCard key={q.id} series={series} ep={d} sc={sc} sceneIndex={i} seq={q} no={n + 1} canEdit={canEdit} busy={jobs.jobs.some((j) => ofScene(j, sc.id) && active(j))} setScene={(fn) => setScene(sc.id, fn)} />
                ))}
              </ol>
            </li>
          ) : null,
        )}
      </ol>
    </>
  );
}

function SequenceCard(p: { series: SeriesData; ep: EpisodeData; sc: Scene; sceneIndex: number; seq: Sequence; no: number; canEdit: boolean; /** the AI is writing in this scene */ busy: boolean; setScene: (fn: (sc: Scene) => Scene) => void }) {
  const { series, sc, seq, canEdit } = p;
  const built = useMemo(() => sequencePrompt(series, p.ep, sc, seq), [series, p.ep, sc, seq]);
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  const meta = sc.seqs[seq.id] ?? { setting: "", scene: "", start: "" };
  const patchShot = (id: string, fn: (sh: Shot) => Shot) => p.setScene((x) => ({ ...x, shots: x.shots.map((sh) => (sh.id === id ? fn(sh) : sh)) }));
  const patchMeta = (m: Partial<typeof meta>) => p.setScene((x) => ({ ...x, seqs: { ...x.seqs, [seq.id]: { ...meta, ...m } } }));
  const names = new Map(series.characters.map((c) => [c.id, c.name.trim()]));
  const last = seq.first + seq.shots.length - 1;
  const next = sc.shots[last + 1];
  return (
    <li className="rounded-xl border border-line bg-white p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-bold">
          시퀀스 {p.no} <span className="font-normal text-muted">· {shotCode(p.sceneIndex, seq.first)}{seq.shots.length > 1 ? `–C${String(last + 1).padStart(2, "0")}` : ""} · {fmtSeconds(seq.seconds)}</span>
        </h4>
        <span className={`pill ${built.designed ? "pill-ok" : ""}`}>{built.designed ? "연기 설계됨" : "연기 설계 전"}</span>
        <span className="flex-1" />
        <AiButton
          kind="ep_acting"
          small
          label={built.designed ? "이 시퀀스 다시 설계" : "이 시퀀스 설계"}
          input={{ sceneIds: [sc.id], seqId: seq.id }}
          disabled={p.busy}
          match={(j) => (j.input as PlanInputT | null)?.seqId === seq.id}
          confirm={seq.shots.some(hasActing) ? "이 시퀀스의 연기 설계를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
        />
        {canEdit && seq.first > 0 && sc.shots[seq.first].seqBreak && (
          <button className="btn btn-sm" title="이 시퀀스를 앞 시퀀스에 붙입니다(길이가 넘으면 자동으로 다시 나뉩니다)" onClick={() => patchShot(seq.id, (sh) => ({ ...sh, seqBreak: false }))}>앞 시퀀스에 붙이기</button>
        )}
      </div>
      <details className="rounded-lg border border-line p-2" open={Boolean(meta.scene || meta.setting)}>
        <summary className="cursor-pointer font-semibold text-sm">시퀀스 전체에 한 번 말하는 것 (영어 — 프롬프트에 그대로)</summary>
        <div className="grid gap-2 mt-2 sm:grid-cols-3">
          <En label="SETTING · 장소·시간·빛" value={meta.setting} max={400} disabled={!canEdit} onChange={(v) => patchMeta({ setting: v })} />
          <En label="THE SCENE · 상황과 감정" value={meta.scene} max={500} disabled={!canEdit} onChange={(v) => patchMeta({ scene: v })} />
          <En label="FIRST FRAME · 첫 프레임의 자세" value={meta.start} max={300} disabled={!canEdit} onChange={(v) => patchMeta({ start: v })} />
        </div>
      </details>
      <ol className="space-y-2">
        {seq.shots.map((sh, k) => {
          const no = seq.first + k;
          const said = shotLines(sc, sh);
          const need = shotSpeechSeconds(sc, sh);
          const a = sh.acting;
          const setActing = (fn: (a: ShotActing) => ShotActing) => patchShot(sh.id, (x) => ({ ...x, acting: fn(x.acting) }));
          return (
            <li key={sh.id} className="rounded-lg border border-line bg-[#fbfaf5] p-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <strong>{shotCode(p.sceneIndex, no)}</strong>
                <span className="pill">{SIZE_LABEL[sh.size]} · {ANGLE_LABEL[sh.angle]} · {MOVE_LABEL[sh.move]} · {sh.seconds}초</span>
                {need > sh.seconds + 0.3 && <span className="pill pill-warn">대사 약 {need}초 필요</span>}
                <span className="flex-1" />
                {canEdit && k > 0 && (
                  <button className="btn btn-sm" title="이 쇼트부터 새 시퀀스(다른 영상)로 나눕니다" onClick={() => patchShot(sh.id, (x) => ({ ...x, seqBreak: true }))}>✂ 여기서 나누기</button>
                )}
              </div>
              <p className="text-sm">{sh.description}</p>
              {said.map((b) => (
                <p key={b.id} className="text-[13px] text-muted"><strong>{b.character}</strong>: {b.text}</p>
              ))}
              {hasActing(sh) ? (
                <>
                  {a.ko && <p className="text-sm rounded-md bg-white border border-line p-2">🎭 {a.ko}</p>}
                  <details>
                    <summary className="cursor-pointer text-[13px] font-semibold">프롬프트에 들어가는 연기 글 고치기 (영어)</summary>
                    <div className="space-y-2 mt-2">
                      <En label="화면에 보이는 것" value={a.en} max={500} disabled={!canEdit} onChange={(v) => setActing((x) => ({ ...x, en: v }))} />
                      {a.cast.map((c, n) => {
                        const set = (patch: Partial<(typeof a.cast)[number]>) => setActing((x) => ({ ...x, cast: x.cast.map((y, m) => (m === n ? { ...y, ...patch } : y)) }));
                        return (
                          <fieldset key={c.characterId} className="rounded-md border border-line bg-white p-2 space-y-2">
                            <legend className="px-1 font-semibold text-sm">{names.get(c.characterId) || "(지워진 캐릭터)"}</legend>
                            <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                              <En label="감정 상태" value={c.state} max={60} rows={1} disabled={!canEdit} onChange={(v) => set({ state: v })} />
                              <En label="몸의 표시" value={c.signs} max={240} rows={1} disabled={!canEdit} onChange={(v) => set({ signs: v })} />
                              <label>
                                <span className="field-label">표정이 바뀌는 속도</span>
                                <select className="select" value={c.change} disabled={!canEdit} onChange={(e) => set({ change: e.target.value as typeof c.change })}>
                                  {(["", "slow", "snap"] as const).map((v) => (
                                    <option key={v} value={v}>{CHANGE_LABEL[v]}</option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <En label="연기 (시작 자세 → 계기 → 눈·고개·몸, 대사의 단어에 묶은 동작)" value={c.action} max={600} rows={3} disabled={!canEdit} onChange={(v) => set({ action: v })} />
                            <div className="grid gap-2 sm:grid-cols-2">
                              <En label="얼굴 (가까운 쇼트: brows; lids; eyes; cheeks)" value={c.face} max={320} disabled={!canEdit} onChange={(v) => set({ face: v })} />
                              <En label="대사 말투" value={c.delivery} max={160} disabled={!canEdit} onChange={(v) => set({ delivery: v })} />
                            </div>
                          </fieldset>
                        );
                      })}
                      <En label="무빙 홀드 (감정이 가장 높은 쇼트에만)" value={a.hold} max={240} disabled={!canEdit} onChange={(v) => setActing((x) => ({ ...x, hold: v }))} />
                    </div>
                  </details>
                </>
              ) : (
                <p className="text-[13px] text-muted">연기 설계 전 — 지금은 쇼트 설명만 프롬프트에 들어갑니다.</p>
              )}
            </li>
          );
        })}
      </ol>
      {canEdit && next && !next.seqBreak && seq.shots.length < SEQ_MAX_SHOTS && seq.seconds + next.seconds > SEQ_MAX_SECONDS && (
        <p className="text-[13px] text-muted">다음 쇼트({fmtSeconds(next.seconds)})까지 넣으면 {SEQ_MAX_SECONDS}초를 넘어 여기서 자동으로 나뉘었습니다.</p>
      )}
      <div className="rounded-lg border border-line p-2 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-sm">참고 그림 {built.refs.length}장</strong>
          {built.refs.map((r) => (
            <span key={r.n} className="pill">
              {r.n}. {REF_KIND[r.kind]} {r.name}
            </span>
          ))}
          <span className="flex-1" />
          <span className={`text-[13px] ${built.prompt.length > built.target ? "text-warn font-semibold" : "text-muted"}`}>
            {built.prompt.length.toLocaleString()}자 / 권장 {built.target.toLocaleString()}자
          </span>
          <button className="btn btn-sm" onClick={() => setShow((v) => !v)}>{show ? "프롬프트 접기" : "영상 프롬프트 보기"}</button>
          <button
            className="btn btn-sm btn-dark"
            onClick={() => {
              void navigator.clipboard?.writeText(built.prompt).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? "복사됨" : "복사"}
          </button>
        </div>
        {built.warnings.map((w) => (
          <p key={w} className="text-[13px] text-warn">⚠ {w}</p>
        ))}
        {show && <pre className="whitespace-pre-wrap text-[13px] leading-relaxed bg-[#f6f7f3] rounded-md p-3 max-h-[60vh] overflow-auto">{built.prompt}</pre>}
      </div>
    </li>
  );
}

function En(props: { label: string; value: string; max: number; rows?: number; disabled?: boolean; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="field-label">{props.label}</span>
      <textarea className="textarea !min-h-[40px] text-[13px]" lang="en" rows={props.rows ?? Math.min(5, Math.max(2, Math.ceil(props.value.length / 70)))} value={props.value} maxLength={props.max} disabled={props.disabled} onChange={(e) => props.onChange(e.target.value)} />
    </label>
  );
}
