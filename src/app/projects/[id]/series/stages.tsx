"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import {
  FORMATS,
  FORMAT_DEFAULTS,
  FORMAT_HELP,
  FORMAT_LABEL,
  MAX_EPISODES,
  ROLES,
  ROLE_LABEL,
  STAGES,
  STAGE_LABEL,
  adoptedIdea,
  adoptedLogline,
  approveStage,
  editStage,
  fitEpisodes,
  fmtSeconds,
  newId,
  stageIssues,
  stageStatus,
  type Character,
  type SeriesData,
  type Stage,
} from "@/lib/series/model";
import type { Doc } from "../use-project-doc";
import { AiButton, LineList, StageShell, TextField, usePlan } from "./shared";

export type SeriesDoc = Doc<SeriesData, Stage>;
type P = { doc: SeriesDoc; go: (s: Stage | "episodes") => void };

const LENGTHS = [30, 60, 90, 120, 180, 300, 420, 600, 900, 1200, 1800];

function shell(doc: SeriesDoc, stage: Stage, go: P["go"]) {
  const i = STAGES.indexOf(stage);
  const nextStage = STAGES[i + 1];
  return {
    title: `${i + 1}. ${STAGE_LABEL[stage]}`,
    status: stageStatus(doc.data, stage),
    issues: stageIssues(doc.data, stage),
    onApprove: () => void doc.commit(approveStage(doc.data, stage), "approve", `${STAGE_LABEL[stage]} 승인`),
    onReopen: () => void doc.commit(editStage(doc.data, stage, (d) => d), "unapprove", `${STAGE_LABEL[stage]} 승인 취소`),
    next: nextStage ? { label: STAGE_LABEL[nextStage], go: () => go(nextStage) } : { label: "회차 작업", go: () => go("episodes") },
  };
}

// ───────────────────────── 1. 아이디어 ─────────────────────────

function SourceCard({ doc }: { doc: SeriesDoc }) {
  const { canEdit, workspaceId, projectId } = usePlan();
  const d = doc.data;
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paste, setPaste] = useState<string | null>(null);

  /** The scenario text is its own document (written once), so saving the series does not copy it every time. */
  async function store(text: string, fileName: string) {
    const { data: id, error } = await supabaseBrowser().rpc("create_project", {
      p_workspace_id: workspaceId,
      p_name: `${d.title || "작품"} · 원고`,
      p_data: { schema: "source", title: `${d.title || "작품"} · 원고`, seriesId: projectId, fileName, text },
    });
    if (error || !id) throw new Error("원고를 저장하지 못했습니다: " + (error?.message ?? ""));
    doc.edit("idea", (x) => ({ ...x, source: { projectId: id as string, fileName, chars: text.length } }));
  }

  async function upload(f: File) {
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", f);
      const res = await fetch("/api/import-text", { method: "POST", body: form });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error ?? "파일을 읽지 못했습니다.");
      await store(out.text as string, out.fileName as string);
      if (out.truncated) setError("원고가 길어 앞부분 30만 자까지만 담았습니다.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "파일을 읽지 못했습니다.");
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  return (
    <div className="card p-4 space-y-3">
      <div>
        <h3 className="section-title">시나리오 원고로 시작 (선택)</h3>
        <p className="field-help">이미 쓴 시나리오가 있으면 올리세요. AI가 원고를 읽어 아이디어·로그라인·세계관·시놉시스·캐릭터를 채우고, 뒤의 회차 구성과 대본도 원고를 기준으로 씁니다.</p>
      </div>
      {d.source.projectId ? (
        <div className="space-y-3">
          <p className="notice notice-ok">
            원고: <strong>{d.source.fileName || "붙여 넣은 글"}</strong> · {d.source.chars.toLocaleString("ko-KR")}자
          </p>
          <div className="flex flex-wrap items-start gap-3">
            <AiButton
              kind="sx_scenario"
              label="원고를 읽어 기획 채우기"
              primary
              confirm={adoptedIdea(d) || d.characters.length ? "원고에서 읽은 내용으로 아이디어·로그라인을 더하고, 세계관·시놉시스·캐릭터를 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
            />
            {canEdit && (
              <button className="btn" onClick={() => doc.edit("idea", (x) => ({ ...x, source: { projectId: "", fileName: "", chars: 0 } }))}>
                원고 빼기
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input ref={file} type="file" accept=".pdf,.docx,.txt,.md" className="hidden" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            <button className="btn btn-dark" disabled={!canEdit || busy} onClick={() => file.current?.click()}>
              {busy ? "읽는 중…" : "파일 올리기 (PDF · DOCX · TXT)"}
            </button>
            <button className="btn" disabled={!canEdit || busy} onClick={() => setPaste(paste === null ? "" : null)}>
              글 붙여 넣기
            </button>
          </div>
          {paste !== null && (
            <div className="space-y-2">
              <textarea className="textarea" rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="시나리오 전체를 여기에 붙여 넣으세요." aria-label="시나리오 글" />
              <button
                className="btn btn-primary btn-sm"
                disabled={busy || paste.trim().length < 50}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await store(paste.trim().slice(0, 300_000), "");
                    setPaste(null);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "저장하지 못했습니다.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                이 글을 원고로 쓰기
              </button>
            </div>
          )}
          <p className="field-help">파일은 4MB까지. 한글(.hwp)은 PDF나 DOCX로 저장해 올려 주세요.</p>
        </div>
      )}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
    </div>
  );
}

export function IdeaStage({ doc, go }: P) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("idea", fn);
  const patchIdea = (id: string, patch: Partial<SeriesData["ideas"][number]>) => set((x) => ({ ...x, ideas: x.ideas.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  return (
    <StageShell {...shell(doc, "idea", go)} help="작품의 형식과 분량을 정하고, 아이디어 카드 가운데 하나를 채택합니다. 원고가 있으면 원고에서 시작할 수 있습니다.">
      <div className="card p-4 space-y-4">
        <h3 className="section-title">작품 설정</h3>
        <div role="group" aria-label="형식">
          <div className="field-label">형식</div>
          <div className="seg">
            {FORMATS.map((f) => (
              <button key={f} type="button" aria-pressed={d.format === f} disabled={!canEdit} onClick={() => set((x) => (x.format === f ? x : { ...x, format: f, ...FORMAT_DEFAULTS[f] }))}>
                {FORMAT_LABEL[f]}
              </button>
            ))}
          </div>
          <p className="field-help">{FORMAT_HELP[d.format]}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className="field-label">회차 수</span>
            <input
              className="input"
              type="number"
              min={1}
              max={MAX_EPISODES}
              value={d.episodeCount}
              disabled={!canEdit}
              onChange={(e) => {
                const n = Math.max(1, Math.min(MAX_EPISODES, Math.round(Number(e.target.value) || 1)));
                set((x) => ({ ...x, episodeCount: n }));
              }}
            />
          </label>
          <label>
            <span className="field-label">회차당 길이</span>
            <select className="select" value={d.episodeSeconds} disabled={!canEdit} onChange={(e) => set((x) => ({ ...x, episodeSeconds: Number(e.target.value) }))}>
              {[...new Set([...LENGTHS, d.episodeSeconds])].sort((a, b) => a - b).map((sec) => (
                <option key={sec} value={sec}>{fmtSeconds(sec)}</option>
              ))}
            </select>
          </label>
          <TextField label="장르" value={d.genre} onChange={(v) => set((x) => ({ ...x, genre: v }))} placeholder="예: 유아 어드벤처 · 로맨틱 코미디" />
          <TextField label="시청층" value={d.audience} onChange={(v) => set((x) => ({ ...x, audience: v }))} placeholder="예: 4~7세와 부모 · 20대 여성" />
        </div>
        <p className="field-help">전체 분량 약 {fmtSeconds(d.episodeCount * d.episodeSeconds)}.</p>
      </div>

      <SourceCard doc={doc} />

      <div className="card p-4 space-y-3">
        <h3 className="section-title">아이디어 카드</h3>
        <TextField
          label="소재·조건"
          rows={3}
          value={d.brief}
          onChange={(v) => set((x) => ({ ...x, brief: v }))}
          placeholder="예: 겁 많은 아빠와 씩씩한 딸의 캠핑 · 마법 양말 친구 · 회차마다 감정 하나를 배운다"
          help="떠오른 한 줄, 키워드, 꼭 넣고 싶은 것을 적으세요. 비워 두면 형식과 시청층만으로 제안합니다."
        />
        <div className="flex flex-wrap items-start gap-3">
          <AiButton kind="sx_ideas" label="아이디어 3개 만들기" input={{ count: 3 }} />
          {canEdit && (
            <button className="btn" onClick={() => set((x) => ({ ...x, ideas: [{ id: newId(), title: "", pitch: "", hook: "", target: "", tags: [] }, ...x.ideas] }))}>
              직접 쓰기
            </button>
          )}
        </div>
        {d.ideas.length === 0 ? (
          <p className="text-muted text-sm">아직 카드가 없습니다. AI로 만들거나 직접 쓰세요.</p>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {d.ideas.map((i) => {
              const on = i.id === d.ideaId;
              return (
                <li key={i.id} className={`rounded-xl border p-4 space-y-3 ${on ? "border-accent bg-[#fff8f3]" : "border-line"}`}>
                  <div className="flex items-center gap-2">
                    {on && <span className="pill pill-accent">채택됨</span>}
                    {i.tags.map((t) => (
                      <span key={t} className="pill">{t}</span>
                    ))}
                  </div>
                  <TextField label="제목" value={i.title} onChange={(v) => patchIdea(i.id, { title: v })} />
                  <TextField label="피치" rows={3} value={i.pitch} onChange={(v) => patchIdea(i.id, { pitch: v })} />
                  <TextField label="훅" rows={2} value={i.hook} onChange={(v) => patchIdea(i.id, { hook: v })} />
                  <TextField label="타깃" value={i.target} onChange={(v) => patchIdea(i.id, { target: v })} />
                  {canEdit && (
                    <div className="flex gap-2">
                      {!on && (
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={!i.title.trim() && !i.pitch.trim()}
                          onClick={() => set((x) => ({ ...x, ideaId: i.id, title: x.title.trim() ? x.title : i.title }))}
                        >
                          이 아이디어 채택
                        </button>
                      )}
                      <button className="btn btn-sm btn-danger" onClick={() => set((x) => ({ ...x, ideas: x.ideas.filter((k) => k.id !== i.id), ideaId: x.ideaId === i.id ? "" : x.ideaId }))}>
                        지우기
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </StageShell>
  );
}

// ───────────────────────── 2. 로그라인 ─────────────────────────

export function LoglineStage({ doc, go }: P) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("logline", fn);
  const patch = (id: string, p: Partial<SeriesData["loglines"][number]>) => set((x) => ({ ...x, loglines: x.loglines.map((l) => (l.id === id ? { ...l, ...p } : l)) }));
  const idea = adoptedIdea(d);
  return (
    <StageShell {...shell(doc, "logline", go)} help="작품을 한 문장으로 말합니다: 주인공이 무엇을 위해 무엇에 맞서고, 실패하면 무엇을 잃는가. 뒤의 모든 단계가 이 문장을 따릅니다.">
      {idea && (
        <div className="notice notice-info">
          <strong>채택한 아이디어 · {idea.title}</strong>
          <div>{idea.pitch}</div>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <AiButton kind="sx_loglines" label="로그라인 3개 만들기" input={{ count: 3 }} disabled={!idea} reason="먼저 아이디어를 채택하세요." />
        {canEdit && (
          <button className="btn" onClick={() => set((x) => ({ ...x, loglines: [{ id: newId(), text: "", protagonist: "", goal: "", obstacle: "", stakes: "" }, ...x.loglines] }))}>
            직접 쓰기
          </button>
        )}
      </div>
      {d.loglines.length === 0 && <p className="text-muted text-sm">아직 후보가 없습니다.</p>}
      <ul className="space-y-3">
        {d.loglines.map((l, n) => {
          const on = l.id === d.loglineId;
          return (
            <li key={l.id} className={`rounded-xl border p-4 space-y-3 ${on ? "border-accent bg-[#fff8f3]" : "border-line bg-white"}`}>
              <div className="flex items-center gap-2">
                <span className="eyebrow">후보 {d.loglines.length - n}</span>
                {on && <span className="pill pill-accent">채택됨</span>}
              </div>
              <TextField label="로그라인 문장" rows={2} max={120} value={l.text} onChange={(v) => patch(l.id, { text: v })} />
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField label="주인공" value={l.protagonist} onChange={(v) => patch(l.id, { protagonist: v })} />
                <TextField label="목표" value={l.goal} onChange={(v) => patch(l.id, { goal: v })} />
                <TextField label="장애물" value={l.obstacle} onChange={(v) => patch(l.id, { obstacle: v })} />
                <TextField label="대가" value={l.stakes} onChange={(v) => patch(l.id, { stakes: v })} />
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  {!on && (
                    <button className="btn btn-primary btn-sm" disabled={!l.text.trim()} onClick={() => set((x) => ({ ...x, loglineId: l.id }))}>
                      이 로그라인 채택
                    </button>
                  )}
                  <button className="btn btn-sm btn-danger" onClick={() => set((x) => ({ ...x, loglines: x.loglines.filter((k) => k.id !== l.id), loglineId: x.loglineId === l.id ? "" : x.loglineId }))}>
                    지우기
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </StageShell>
  );
}

// ───────────────────────── 3. 세계관·배경 ─────────────────────────

export function WorldStage({ doc, go }: P) {
  const d = doc.data;
  const w = d.world;
  const set = (p: Partial<SeriesData["world"]>) => doc.edit("world", (x) => ({ ...x, world: { ...x.world, ...p } }));
  const filled = Boolean(w.summary.trim() || w.era.trim() || w.place.trim());
  return (
    <StageShell {...shell(doc, "world", go)} help="시대·장소·말·모습을 정합니다. 여기서 정한 것이 대본의 말투부터 인물의 의상, 장소·소품 그림, 영상까지 모든 단계에 들어갑니다.">
      <AiButton
        kind="sx_world"
        label={filled ? "세계관·배경 다시 만들기" : "세계관·배경 만들기"}
        withNote
        disabled={!adoptedLogline(d)}
        reason="먼저 로그라인을 채택하세요."
        confirm={filled ? "지금 세계관·배경을 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
      />
      <div className="card p-4 space-y-4">
        <TextField label="세계관 요약" rows={4} value={w.summary} onChange={(v) => set({ summary: v })} placeholder="이 세계가 어떤 곳이고, 이야기에 어떤 압력을 주는가" />
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="시대" value={w.era} onChange={(v) => set({ era: v })} placeholder="예: 현대" />
          <TextField label="장소" value={w.place} onChange={(v) => set({ place: v })} placeholder="예: 이탈리아 무라노 섬" />
          <TextField label="대사 언어" value={w.language} onChange={(v) => set({ language: v })} placeholder="한국어" />
        </div>
        <TextField label="사회·생활, 기술 수준" rows={3} value={w.life} onChange={(v) => set({ life: v })} />
        <TextField label="모습 (의상·건축·거리·소품)" rows={3} value={w.look} onChange={(v) => set({ look: v })} help="그림에 그대로 들어갑니다. 색·재질·모양까지 구체적으로." />
        <TextField label="톤·분위기" rows={2} value={w.tone} onChange={(v) => set({ tone: v })} />
        <LineList label="이 세계의 규칙" items={w.rules} max={12} onChange={(v) => set({ rules: v })} placeholder="예: 몰리는 양말 모양일 때만 말을 한다" />
        <LineList label="나오면 안 되는 것" items={w.taboos} max={16} onChange={(v) => set({ taboos: v })} placeholder="예: 휴대폰 통화 · 욕설" help="시대착오, 시청 연령에 맞지 않는 것. 대본과 그림·영상에서 피합니다." />
      </div>
    </StageShell>
  );
}

// ───────────────────────── 4. 시놉시스·회차 구성 ─────────────────────────

export function PlanStage({ doc, go }: P) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("plan", fn);
  const patch = (id: string, p: Partial<SeriesData["episodes"][number]>) => set((x) => ({ ...x, episodes: x.episodes.map((e) => (e.id === id ? { ...e, ...p } : e)) }));
  const filled = Boolean(d.synopsis.trim()) || d.episodes.length > 0;
  return (
    <StageShell {...shell(doc, "plan", go)} help={`작품 전체의 줄거리와, ${d.episodeCount}화를 어떻게 나눌지 정합니다. 회차마다 회차당 ${fmtSeconds(d.episodeSeconds)}에 담을 수 있는 만큼만 넣습니다.`}>
      <AiButton
        kind="sx_plan"
        label={filled ? "시놉시스·회차 구성 다시 만들기" : "시놉시스·회차 구성 만들기"}
        withNote
        disabled={!adoptedLogline(d)}
        reason="먼저 로그라인을 채택하세요."
        confirm={filled ? "지금 시놉시스와 회차 구성을 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
      />
      <div className="card p-4">
        <TextField label="시놉시스" rows={8} value={d.synopsis} onChange={(v) => set((x) => ({ ...x, synopsis: v }))} placeholder="기승전결이 보이게 6~12문장" />
      </div>
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="section-title">회차 구성</h3>
          <span className={`pill ${d.episodes.length === d.episodeCount ? "" : "pill-warn"}`}>
            {d.episodes.length}화 / 설정 {d.episodeCount}화
          </span>
          {canEdit && d.episodes.length !== d.episodeCount && (
            <>
              <button className="btn btn-sm" onClick={() => set((x) => ({ ...x, episodes: fitEpisodes(x) }))}>
                {d.episodes.length < d.episodeCount ? `빈 회차를 더해 ${d.episodeCount}화로` : `뒤를 잘라 ${d.episodeCount}화로`}
              </button>
              {d.episodes.length > 0 && (
                <button className="btn btn-sm" onClick={() => doc.edit("idea", (x) => ({ ...x, episodeCount: x.episodes.length }))}>
                  작품 설정을 {d.episodes.length}화로
                </button>
              )}
            </>
          )}
        </div>
        <ol className="space-y-3">
          {d.episodes.map((e, i) => (
            <li key={e.id} className="rounded-xl border border-line p-3 space-y-2">
              <div className="flex items-center gap-2">
                <span className="grid place-items-center size-8 rounded-full bg-[#26301f] text-white text-sm font-bold shrink-0">{i + 1}</span>
                <input className="input" value={e.title} disabled={!canEdit} placeholder={`${i + 1}화 제목`} aria-label={`${i + 1}화 제목`} onChange={(ev) => patch(e.id, { title: ev.target.value })} />
                {canEdit && (
                  <button
                    className="btn btn-sm btn-danger shrink-0"
                    aria-label={`${i + 1}화 지우기`}
                    onClick={() => {
                      if (e.projectId && !window.confirm("이 회차에는 이미 씬 구성·대본 문서가 있습니다. 구성에서 빼면 회차 목록에서 사라집니다(문서 자체는 지워지지 않습니다). 뺄까요?")) return;
                      set((x) => ({ ...x, episodes: x.episodes.filter((k) => k.id !== e.id) }));
                    }}
                  >
                    빼기
                  </button>
                )}
              </div>
              <TextField label="줄거리" rows={3} value={e.summary} onChange={(v) => patch(e.id, { summary: v })} />
              <TextField label="훅과 끝" rows={2} value={e.hook} onChange={(v) => patch(e.id, { hook: v })} placeholder="첫 장면의 훅 · 다음 화를 보게 하는 끝" />
            </li>
          ))}
        </ol>
        {canEdit && d.episodes.length < MAX_EPISODES && (
          <button className="btn btn-sm" onClick={() => set((x) => ({ ...x, episodes: [...x.episodes, { id: newId(), title: "", summary: "", hook: "", projectId: "" }] }))}>
            + 회차 더하기
          </button>
        )}
      </div>
    </StageShell>
  );
}

// ───────────────────────── 5. 캐릭터 ─────────────────────────

export function CharactersStage({ doc, go }: P) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("characters", fn);
  const patch = (id: string, p: Partial<Character>) => set((x) => ({ ...x, characters: x.characters.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const filled = d.characters.length > 0;
  return (
    <StageShell {...shell(doc, "characters", go)} help="인물의 성격과 말투는 대본으로, 외형과 의상은 그림으로 갑니다. 이름은 대본과 그림에서 인물을 가리는 열쇠라 서로 겹치면 안 됩니다. (인물 그림·목소리는 다음 업데이트에서 이 단계에 붙습니다.)">
      <div className="flex flex-wrap items-start gap-3">
        <AiButton
          kind="sx_characters"
          label={filled ? "캐릭터 다시 만들기" : "캐릭터 만들기"}
          withNote
          disabled={!adoptedLogline(d)}
          reason="먼저 로그라인을 채택하세요."
          confirm={filled ? "지금 캐릭터 전체를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
        />
      </div>
      <ul className="grid gap-3 xl:grid-cols-2">
        {d.characters.map((c) => (
          <li key={c.id} className="card p-4 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[160px]">
                <TextField label="이름" value={c.name} onChange={(v) => patch(c.id, { name: v })} />
              </div>
              <div role="group" aria-label="역할">
                <div className="seg">
                  {ROLES.map((r) => (
                    <button key={r} type="button" aria-pressed={c.role === r} disabled={!canEdit} onClick={() => patch(c.id, { role: r })}>
                      {ROLE_LABEL[r]}
                    </button>
                  ))}
                </div>
              </div>
              {canEdit && (
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    if (window.confirm(`${c.name || "이 인물"}을(를) 지울까요?`)) set((x) => ({ ...x, characters: x.characters.filter((k) => k.id !== c.id) }));
                  }}
                >
                  지우기
                </button>
              )}
            </div>
            <TextField label="한 줄 소개 (나이·직업)" value={c.intro} onChange={(v) => patch(c.id, { intro: v })} />
            <TextField label="성격·행동 습관" rows={2} value={c.personality} onChange={(v) => patch(c.id, { personality: v })} />
            <TextField label="원하는 것·두려워하는 것" rows={2} value={c.want} onChange={(v) => patch(c.id, { want: v })} />
            <TextField label="외형" rows={3} value={c.appearance} onChange={(v) => patch(c.id, { appearance: v })} help="체형·얼굴·머리·색 — 그림의 기준" />
            <TextField label="기본 의상" rows={2} value={c.costume} onChange={(v) => patch(c.id, { costume: v })} />
            <TextField label="목소리·말투" rows={2} value={c.voice} onChange={(v) => patch(c.id, { voice: v })} />
          </li>
        ))}
      </ul>
      {canEdit && d.characters.length < 40 && (
        <button
          className="btn"
          onClick={() => set((x) => ({ ...x, characters: [...x.characters, { id: newId(), name: "", role: "support", intro: "", personality: "", want: "", appearance: "", costume: "", voice: "" }] }))}
        >
          + 인물 더하기
        </button>
      )}
    </StageShell>
  );
}
