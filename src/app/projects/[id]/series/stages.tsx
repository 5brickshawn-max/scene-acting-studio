"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import {
  EP_STAGE_LABEL,
  isSingle,
  FORMATS,
  FORMAT_ASPECT,
  MAX_CHARACTER_REFS,
  MAX_STYLE_REFS,
  MAX_WORLD_REFS,
  FORMAT_HELP,
  FORMAT_LABEL,
  ROLES,
  ROLE_LABEL,
  STAGES,
  STAGE_LABEL,
  CharacterSchema,
  adoptedIdea,
  adoptedLogline,
  approveStage,
  editStage,
  newId,
  stageIssues,
  stageStatus,
  type Character,
  type SeriesData,
  type Stage,
} from "@/lib/series/model";
import type { Doc } from "../use-project-doc";
import { IMAGE_MODELS } from "@/lib/higgsfield/models";
import { AiButton, LineList, StageShell, TextField, usePlan } from "./shared";
import { GenBox, RefImages, Thumb, VoicePicker, seriesModel } from "./visual";
import { CharacterLooks } from "./looks";
import { SizesPanel } from "./sizes-panel";

/** "settings": the episode count and length — changed at any time, re-opening no stage */
export type SeriesDoc = Doc<SeriesData, Stage | "settings">;
type P = { doc: SeriesDoc; go: (s: Stage | "episodes") => void };

function shell(doc: SeriesDoc, stage: Stage, go: P["go"]) {
  const i = STAGES.indexOf(stage);
  const nextStage = STAGES[i + 1];
  return {
    title: `${i + 1}. ${STAGE_LABEL[stage]}`,
    status: stageStatus(doc.data, stage),
    issues: stageIssues(doc.data, stage),
    onApprove: () => void doc.commit(approveStage(doc.data, stage), "approve", `${STAGE_LABEL[stage]} 승인`),
    onReopen: () => void doc.commit(editStage(doc.data, stage, (d) => d), "unapprove", `${STAGE_LABEL[stage]} 승인 취소`),
    next: nextStage ? { label: STAGE_LABEL[nextStage], go: () => go(nextStage) } : { label: isSingle(doc.data) ? EP_STAGE_LABEL.scenes : "회차 작업", go: () => go("episodes") },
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
    <StageShell {...shell(doc, "idea", go)} help="작품의 형식을 정하고, 아이디어 카드 가운데 하나를 채택합니다. 원고가 있으면 원고에서 시작할 수 있습니다.">
      <div className="card p-4 space-y-4">
        <h3 className="section-title">작품 설정</h3>
        <div role="group" aria-label="형식">
          <div className="field-label">형식</div>
          <div className="seg">
            {FORMATS.map((f) => (
              <button key={f} type="button" aria-pressed={d.format === f} disabled={!canEdit} onClick={() => set((x) => ({ ...x, format: f }))}>
                {FORMAT_LABEL[f]}
              </button>
            ))}
          </div>
          <p className="field-help">{FORMAT_HELP[d.format]}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="장르" value={d.genre} onChange={(v) => set((x) => ({ ...x, genre: v }))} placeholder="예: 유아 어드벤처 · 로맨틱 코미디" />
          <TextField label="시청층" value={d.audience} onChange={(v) => set((x) => ({ ...x, audience: v }))} placeholder="예: 4~7세와 부모 · 20대 여성" />
        </div>
        <p className="field-help">회차 수와 회차당 길이는 화면 위 ‘분량’에서 언제든 바꿉니다.</p>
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
  const { ask } = usePlan();
  // 세계관이 확정되면: with a manuscript attached, the cast — characters with their outfits and forms — is listed
  // from it right away (once; the buttons on the characters stage ask again)
  const hasCast = d.characters.some((c) => c.name.trim());
  const auto = Boolean(d.source.projectId) && !d.autoCast && !(hasCast && d.characters.some((c) => c.looks.length));
  const base = shell(doc, "world", go);
  const onApprove = () =>
    void (async () => {
      const v = await doc.commit({ ...approveStage(doc.data, "world"), autoCast: doc.data.autoCast || auto }, "approve", `${STAGE_LABEL.world} 승인`);
      if (v && auto) void ask(hasCast ? "sx_looks" : "sx_characters");
    })();
  return (
    <StageShell {...base} onApprove={onApprove} help="시대·장소·말·모습을 정합니다. 여기서 정한 것이 대본의 말투부터 인물의 의상, 장소·소품 그림, 영상까지 모든 단계에 들어갑니다.">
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
        <div className="rounded-lg border border-line p-3 space-y-3 bg-[#fafbf7]">
          <RefImages
            label="참고 그림 (의상·건축·거리·소품)"
            wide
            ids={w.refAssetIds}
            max={MAX_WORLD_REFS}
            onChange={(v) => set({ refAssetIds: v })}
            help="이 세계를 보여 주는 그림이나 사진을 올리세요. AI가 읽어 위 ‘모습’ 글을 그림에 맞춰 쓰고, 스타일 샘플을 그릴 때도 참고 그림으로 함께 보냅니다."
          />
          <AiButton
            kind="sx_world_look"
            small
            label="참고 그림을 읽어 ‘모습’ 채우기"
            disabled={!w.refAssetIds.length}
            reason="참고 그림을 먼저 올리세요."
            confirm={w.look.trim() ? "‘모습’ 글을 참고 그림에 맞춰 다시 씁니다. 지금 글은 버전 기록에 남습니다. 계속할까요?" : undefined}
          />
        </div>
        <TextField label="톤·분위기" rows={2} value={w.tone} onChange={(v) => set({ tone: v })} />
        <LineList label="이 세계의 규칙" items={w.rules} max={12} onChange={(v) => set({ rules: v })} placeholder="예: 몰리는 양말 모양일 때만 말을 한다" />
        <LineList label="나오면 안 되는 것" items={w.taboos} max={16} onChange={(v) => set({ taboos: v })} placeholder="예: 휴대폰 통화 · 욕설" help="시대착오, 시청 연령에 맞지 않는 것. 대본과 그림·영상에서 피합니다." />
      </div>
    </StageShell>
  );
}

// ───────────────────────── 4. 시놉시스 ─────────────────────────

export function PlanStage({ doc, go }: P) {
  const d = doc.data;
  const filled = Boolean(d.synopsis.trim());
  return (
    <StageShell {...shell(doc, "plan", go)} help="작품 전체의 줄거리를 씁니다. 회차는 제목이나 회차별 줄거리 없이 숫자(회차 수 × 회차당 길이)로만 정하며, 화면 위 ‘분량’에서 언제든 바꿀 수 있습니다.">
      <AiButton
        kind="sx_plan"
        label={filled ? "시놉시스 다시 만들기" : "시놉시스 만들기"}
        withNote
        disabled={!adoptedLogline(d)}
        reason="먼저 로그라인을 채택하세요."
        confirm={filled ? "지금 시놉시스를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
      />
      <div className="card p-4">
        <TextField label="시놉시스" rows={12} value={d.synopsis} onChange={(v) => doc.edit("plan", (x) => ({ ...x, synopsis: v }))} placeholder="기승전결이 보이게 6~12문장" />
      </div>
    </StageShell>
  );
}

// ───────────────────────── 5. 스타일 ─────────────────────────

export function StyleStage({ doc, go }: P) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const st = d.style;
  const set = (p: Partial<SeriesData["style"]>) => doc.edit("style", (x) => ({ ...x, style: { ...x.style, ...p } }));
  /** candidates and the model are not a decision of the stage: its approval stays */
  const keep = (p: Partial<SeriesData["style"]>) => doc.edit("settings", (x) => ({ ...x, style: { ...x.style, ...p } }));
  const filled = Boolean(st.description.trim() || st.prompt.trim());
  const wide = FORMAT_ASPECT[d.format] === "16:9";
  const model = seriesModel(st.model);
  return (
    <StageShell
      {...shell(doc, "style", go)}
      help="작품 전체를 하나의 화풍으로 묶습니다. 여기서 정한 화풍과 채택한 샘플 그림이 캐릭터 그림부터 장소·소품, 스토리보드, 영상까지 모든 그림에 기준으로 함께 보내집니다."
    >
      <div className="card p-4 space-y-4">
        <RefImages
          label="화풍 참고 그림"
          wide={wide}
          ids={st.refAssetIds}
          max={MAX_STYLE_REFS}
          onChange={(v) => set({ refAssetIds: v })}
          help="닮고 싶은 그림체의 그림을 올리세요. 그리는 방식(선·색·명암·등신)만 가져오고, 그림 속 인물이나 장소는 가져오지 않습니다. 이미 완성한 작품의 그림이면 ‘샘플로 채택’해 그대로 기준으로 쓸 수 있습니다."
          actions={(id) =>
            canEdit && st.sampleAssetId !== id ? (
              <button type="button" className="btn btn-sm" onClick={() => set({ sampleAssetId: id })}>
                샘플로 채택
              </button>
            ) : null
          }
        />
        <AiButton
          kind="sx_style"
          label={st.refAssetIds.length ? (filled ? "참고 그림으로 화풍 다시 정리" : "참고 그림을 읽어 화풍 정리") : filled ? "화풍 다시 제안 받기" : "화풍 제안 받기"}
          withNote
          confirm={filled ? "화풍 설명과 스타일 프롬프트를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
        />
        <TextField label="화풍 설명" rows={4} max={1200} value={st.description} onChange={(v) => set({ description: v })} placeholder="예: 굵고 둥근 외곽선, 파스텔 톤의 평면 채색에 옅은 그림자 한 단계. 인물은 3등신, 눈은 큰 점. 배경은 수채화 질감으로 단순하게." />
        <TextField
          label="스타일 프롬프트 (영어 — 그림 모델에 그대로 보냄)"
          rows={4}
          max={1200}
          value={st.prompt}
          onChange={(v) => set({ prompt: v })}
          help="그리는 방식만 씁니다(재료, 선, 색, 명암, 질감, 등신, 배경 처리). 작품 내용이나 특정 작가·작품 이름은 쓰지 않습니다."
        />
      </div>
      <div className="card p-4 space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="field-label" htmlFor="sx-model">그림 모델</label>
            <select id="sx-model" className="select w-auto" value={model} disabled={!canEdit} onChange={(e) => keep({ model: e.target.value })}>
              {Object.entries(IMAGE_MODELS).map(([k, m]) => (
                <option key={k} value={k}>{m.label}</option>
              ))}
            </select>
          </div>
          <p className="field-help flex-1 min-w-[220px]">이 작품의 그림은 모두 이 모델로 그립니다(스타일 샘플, 캐릭터). 모델을 섞으면 그림체가 흔들립니다. 크레딧은 팀의 Higgsfield 계정에서 쓰이며, 생성 전에 얼마가 드는지 먼저 보여 줍니다.</p>
        </div>
        <GenBox label={st.candidates.length ? "스타일 샘플 더 그리기" : "스타일 샘플 그리기"} primary counts spec={{ target: "sx_style", model }} match={(j) => j.kind === "hf_sx_style"} disabled={!filled} reason="먼저 화풍 설명이나 스타일 프롬프트를 채우세요." />
        {st.sampleAssetId && !st.candidates.includes(st.sampleAssetId) && (
          <div className="max-w-sm">
            <div className="field-label">채택한 스타일 샘플</div>
            <Thumb id={st.sampleAssetId} alt="채택한 스타일 샘플" badge="채택됨" wide={wide}>
              {canEdit && <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ sampleAssetId: "" })}>채택 취소</button>}
            </Thumb>
          </div>
        )}
        {st.candidates.length > 0 && (
          <div>
            <div className="field-label">스타일 샘플 후보</div>
            <ul className={`grid gap-3 ${wide ? "sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4"}`}>
              {st.candidates.map((id, i) => (
                <li key={id}>
                  <Thumb id={id} alt={`스타일 샘플 후보 ${i + 1}`} badge={st.sampleAssetId === id ? "채택됨" : undefined} wide={wide}>
                    {canEdit && st.sampleAssetId !== id && <button type="button" className="btn btn-sm btn-primary" onClick={() => set({ sampleAssetId: id })}>이 샘플 채택</button>}
                    {canEdit && st.sampleAssetId !== id && <button type="button" className="btn btn-sm btn-ghost" onClick={() => keep({ candidates: st.candidates.filter((x) => x !== id) })}>후보에서 빼기</button>}
                  </Thumb>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!st.sampleAssetId && <p className="field-help">샘플을 채택하지 않아도 승인할 수 있지만, 채택한 샘플이 있어야 캐릭터와 이후의 그림이 같은 그림체로 나옵니다.</p>}
      </div>
    </StageShell>
  );
}

// ───────────────────────── 6. 캐릭터 ─────────────────────────

/** One character's pictures: 참고 그림, 기준 그림 and 시트, and the generated candidates. */
function CharacterPictures({ doc, c }: { doc: SeriesDoc; c: Character }) {
  const { canEdit } = usePlan();
  const model = seriesModel(doc.data.style.model);
  const patch = (p: Partial<Character>) => doc.edit("characters", (x) => ({ ...x, characters: x.characters.map((k) => (k.id === c.id ? { ...k, ...p } : k)) }));
  const keep = (p: Partial<Character>) => doc.edit("settings", (x) => ({ ...x, characters: x.characters.map((k) => (k.id === c.id ? { ...k, ...p } : k)) }));
  // (a look's sheet is its own job: see CharacterLooks)
  const mine = (j: { input: unknown }) => (j.input as { characterId?: string; lookId?: string } | null)?.characterId === c.id && !(j.input as { lookId?: string } | null)?.lookId;
  const name = c.name.trim() || "이 인물";
  const asBase = (id: string) =>
    canEdit && c.imageAssetId !== id ? (
      <button type="button" className="btn btn-sm" onClick={() => patch({ imageAssetId: id })}>
        기준 그림으로
      </button>
    ) : null;
  const styleReady = Boolean(doc.data.style.prompt.trim() || doc.data.style.description.trim() || doc.data.style.sampleAssetId);
  return (
    <div className="rounded-lg border border-line p-3 space-y-3 bg-[#fafbf7]">
      <div className="eyebrow">그림</div>
      {(c.imageAssetId || c.sheetAssetId) && (
        <div className="grid gap-3 grid-cols-[minmax(110px,180px)_minmax(0,1fr)] items-start">
          <div>
            <div className="field-label">기준 그림</div>
            {c.imageAssetId ? (
              <Thumb id={c.imageAssetId} alt={`${name}의 기준 그림`} badge="기준">
                {canEdit && <button type="button" className="btn btn-sm btn-ghost" onClick={() => patch({ imageAssetId: "" })}>내리기</button>}
              </Thumb>
            ) : (
              <p className="field-help">아직 없습니다.</p>
            )}
          </div>
          <div>
            <div className="field-label">캐릭터 시트</div>
            {c.sheetAssetId ? (
              <Thumb id={c.sheetAssetId} alt={`${name}의 캐릭터 시트`} badge="시트" wide>
                {canEdit && <button type="button" className="btn btn-sm btn-ghost" onClick={() => patch({ sheetAssetId: "" })}>내리기</button>}
              </Thumb>
            ) : (
              <p className="field-help">기준 그림에서 앞·옆·뒤 모습과 표정을 한 장에 그립니다. 스토리보드와 영상에서 인물을 같게 유지하는 데 씁니다.</p>
            )}
          </div>
        </div>
      )}
      <RefImages
        label="참고 그림"
        ids={c.refAssetIds}
        max={MAX_CHARACTER_REFS}
        onChange={(v) => patch({ refAssetIds: v })}
        actions={asBase}
        help="가진 그림(스케치, 설정화, 사진)을 올리세요. AI가 읽어 외형·의상 글을 그림에 맞추고, 그림을 그릴 때 참고 그림으로 보냅니다. 이미 완성된 그림이면 ‘기준 그림으로’를 눌러 생성 없이 그대로 씁니다."
      />
      <div className="flex flex-wrap items-start gap-3">
        <AiButton
          kind="sx_char_look"
          small
          label="참고 그림을 읽어 외형·의상 채우기"
          input={{ characterId: c.id }}
          match={mine}
          disabled={!c.refAssetIds.length && !c.imageAssetId}
          reason="참고 그림을 먼저 올리세요."
          confirm={c.appearance.trim() || c.costume.trim() ? `${name}의 외형·의상 글을 그림에 맞춰 다시 씁니다. 지금 글은 버전 기록에 남습니다. 계속할까요?` : undefined}
        />
        <GenBox
          label={c.imageAssetId ? "기준 그림 후보 더 그리기" : "기준 그림 그리기"}
          primary={!c.imageAssetId}
          counts
          spec={{ target: "sx_character", model, characterId: c.id }}
          match={(j) => mine(j) && !(j.input as { sheet?: boolean } | null)?.sheet}
          disabled={!styleReady || (!c.appearance.trim() && !c.refAssetIds.length)}
          reason={!styleReady ? "먼저 스타일 단계에서 화풍을 정하세요." : "외형을 적거나 참고 그림을 올리세요."}
        />
        <GenBox
          label={c.sheetAssetId ? "캐릭터 시트 다시 그리기" : "캐릭터 시트 그리기"}
          spec={{ target: "sx_character", model, characterId: c.id, sheet: true }}
          match={(j) => mine(j) && Boolean((j.input as { sheet?: boolean } | null)?.sheet)}
          disabled={!c.imageAssetId}
          reason="기준 그림을 먼저 정하세요."
        />
      </div>
      {c.images.length > 0 && (
        <div>
          <div className="field-label">생성한 그림</div>
          <ul className="grid gap-2 grid-cols-3 sm:grid-cols-4">
            {c.images.map((id, i) => (
              <li key={id}>
                <Thumb id={id} alt={`${name} 생성 그림 ${i + 1}`} badge={c.imageAssetId === id ? "기준" : c.sheetAssetId === id ? "시트" : undefined}>
                  {asBase(id)}
                  {canEdit && c.sheetAssetId !== id && c.imageAssetId !== id && <button type="button" className="btn btn-sm" onClick={() => patch({ sheetAssetId: id })}>시트로</button>}
                  {canEdit && c.imageAssetId !== id && c.sheetAssetId !== id && <button type="button" className="btn btn-sm btn-ghost" onClick={() => keep({ images: c.images.filter((x) => x !== id) })}>빼기</button>}
                </Thumb>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const CAST_TABS = ["profile", "design", "looks", "voice"] as const;
export type CastTab = (typeof CAST_TABS)[number];
const CAST_TAB_LABEL: Record<CastTab, string> = { profile: "프로필", design: "외형", looks: "의상·변신(선택)", voice: "보이스" };

/** 캐릭터: the list of characters, and the picked one in tabs — 프로필 · 외형 · 의상·변신 · 보이스. */
export function CharactersStage({ doc, go, tab: firstTab }: P & { tab?: CastTab }) {
  const { canEdit, assets } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("characters", fn);
  const patch = (id: string, p: Partial<Character>) => set((x) => ({ ...x, characters: x.characters.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const filled = d.characters.length > 0;
  // the list of cards first; a card opens that character's tabs
  const [picked, setPicked] = useState(firstTab ? d.characters[0]?.id ?? "" : "");
  const [tab, setTab] = useState<CastTab>(firstTab ?? "profile");
  const c = d.characters.find((x) => x.id === picked) ?? null;
  const open = (id: string, t: CastTab = "profile") => {
    setPicked(id);
    setTab(t);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const todo = d.characters.flatMap((x) => x.looks.filter((l) => !l.sheetAssetId).map((l) => `${x.name.trim() || "이름 없음"} · ${l.name.trim() || "(이름 없음)"}`));
  const done = (x: Character, t: CastTab) =>
    t === "profile" ? Boolean(x.name.trim() && x.intro.trim()) : t === "design" ? Boolean(x.imageAssetId || x.sheetAssetId) : t === "looks" ? x.looks.length > 0 && x.looks.every((l) => l.sheetAssetId) : Boolean(x.voiceId);
  return (
    <StageShell {...shell(doc, "characters", go)} help="인물의 성격과 말투는 대본으로, 외형과 의상은 그림으로 갑니다. 이름은 대본과 그림에서 인물을 가리는 열쇠라 서로 겹치면 안 됩니다. 인물 카드를 누르면 프로필 · 외형 · 의상·변신 · 보이스 탭이 열립니다.">
      <div className="flex flex-wrap items-start gap-3">
        <AiButton
          kind="sx_characters"
          label={filled ? "캐릭터·의상·변신 다시 만들기" : "캐릭터·의상·변신 만들기"}
          withNote
          disabled={!adoptedLogline(d)}
          reason="먼저 로그라인을 채택하세요."
          confirm={filled ? "지금 캐릭터 전체(그림·시트·의상·변신 포함)를 새로 쓴 것으로 바꿉니다. 지금 내용은 버전 기록에 남습니다. 계속할까요?" : undefined}
        />
        <AiButton
          kind="sx_looks"
          label={d.characters.some((x) => x.looks.length) ? "이야기에서 의상·변신 더 찾기" : "이야기에서 의상·변신 찾기"}
          withNote
          disabled={!filled}
          reason="먼저 캐릭터를 만드세요."
        />
      </div>
      <p className="field-help -mt-1">
        원고를 붙이고 세계관을 승인하면 캐릭터 목록과 인물별 의상 변형·변신 형태 목록이 한 번에 만들어집니다. ‘더 찾기’는 지금 있는 인물과 모습·시트는 그대로 두고 새로 찾은 것만 더합니다.
      </p>
      {todo.length > 0 && (
        <p className="notice notice-warn">
          시트가 아직 없는 모습 {todo.length}개: {todo.slice(0, 12).join(", ")}
          {todo.length > 12 ? " …" : ""}. 인물 카드를 열어 ‘의상·변신’ 탭에서 그림을 올리거나 시트를 그리세요.
        </p>
      )}
      {!c && (
        <>
          <ul className="grid gap-4 grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="캐릭터 목록">
            {d.characters.map((x) => {
              const outfits = x.looks.filter((l) => l.kind === "outfit").length;
              const forms = x.looks.length - outfits;
              const pic = assets.get(x.imageAssetId || x.sheetAssetId);
              const name = x.name.trim() || "(이름 없음)";
              return (
                <li key={x.id}>
                  <button type="button" onClick={() => open(x.id)} className="card w-full text-left p-3 space-y-2 hover:border-accent" aria-label={`${name} 열기`}>
                    <span className="block aspect-square rounded-lg overflow-hidden bg-[#f1f2ee] border border-line">
                      {pic ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={pic.previewUrl || pic.url} alt={`${name}의 그림`} className="size-full object-cover object-top" />
                      ) : (
                        // no picture yet: the written design stands in for it
                        <span className="flex size-full flex-col justify-center gap-1 p-3 text-[13px] text-muted">
                          <span className="font-semibold text-ink">{x.imageAssetId || x.sheetAssetId ? "그림 불러오는 중…" : "그림 없음"}</span>
                          <span className="line-clamp-4">{x.appearance.trim() || "외형이 아직 적히지 않았습니다."}</span>
                          {x.costume.trim() && <span className="line-clamp-2">의상: {x.costume}</span>}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-bold flex-1 truncate">{name}</span>
                      <span className={`pill !py-0 text-[12px] ${x.role === "lead" ? "pill-accent" : ""}`}>{ROLE_LABEL[x.role]}</span>
                    </span>
                    <span className="block text-[13px] text-muted truncate">{x.intro.trim() || "\u00a0"}</span>
                    <span className="flex flex-wrap gap-1 text-[12px]">
                      {x.sheetAssetId ? <span className="pill pill-ok !py-0">시트 완료</span> : x.imageAssetId ? <span className="pill !py-0">기준 그림</span> : null}
                      {x.voiceId && <span className="pill pill-ok !py-0">🎙 {x.voiceName || "목소리"}</span>}
                      {outfits > 0 && <span className="pill !py-0">의상 변형 {outfits}</span>}
                      {forms > 0 && <span className="pill !py-0">변신 {forms}</span>}
                      {x.looks.some((l) => !l.sheetAssetId) && <span className="pill pill-warn !py-0">시트 없는 모습 {x.looks.filter((l) => !l.sheetAssetId).length}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {!filled && <p className="card p-8 text-center text-muted">아직 캐릭터가 없습니다. 위에서 만들거나 ‘+ 인물 더하기’를 누르세요.</p>}
          {canEdit && d.characters.length < 40 && (
            <button
              className="btn"
              onClick={() => {
                const made = CharacterSchema.parse({ id: newId() });
                set((x) => ({ ...x, characters: [...x.characters, made] }));
                open(made.id);
              }}
            >
              + 인물 더하기
            </button>
          )}
          <SizesPanel doc={doc} />
        </>
      )}
      <div>
        {c && (
          <div className="card p-4 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-sm" onClick={() => setPicked("")}>← 캐릭터 목록</button>
              <h3 className="text-lg font-bold flex-1 min-w-[120px] truncate">
                {c.name.trim() || "(이름 없음)"} <span className="text-sm font-normal text-muted">{c.intro}</span>
              </h3>
              {canEdit && (
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    if (!window.confirm(`${c.name || "이 인물"}을(를) 지울까요?`)) return;
                    set((x) => ({ ...x, characters: x.characters.filter((k) => k.id !== c.id) }));
                    setPicked("");
                  }}
                >
                  지우기
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1 border-b border-line" role="tablist" aria-label={`${c.name.trim() || "이 인물"}의 설정`}>
              {CAST_TABS.map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-2 text-[14px] font-semibold border-b-2 -mb-px ${tab === t ? "border-accent text-accent" : "border-transparent text-muted"}`}>
                  {done(c, t) ? "✓ " : ""}
                  {CAST_TAB_LABEL[t]}
                  {t === "looks" && c.looks.length ? ` ${c.looks.length}` : ""}
                </button>
              ))}
            </div>
            {tab === "profile" && (
              <div className="space-y-3" role="tabpanel">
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
                </div>
                <TextField label="한 줄 소개 (나이·직업)" value={c.intro} onChange={(v) => patch(c.id, { intro: v })} />
                <TextField label="성격·행동 습관" rows={2} value={c.personality} onChange={(v) => patch(c.id, { personality: v })} />
                <TextField label="원하는 것·두려워하는 것" rows={2} value={c.want} onChange={(v) => patch(c.id, { want: v })} />
                <TextField label="목소리·말투" rows={2} value={c.voice} onChange={(v) => patch(c.id, { voice: v })} help="대본이 이 말투로 쓰입니다. 실제 목소리는 ‘보이스’ 탭에서 고릅니다." />
              </div>
            )}
            {tab === "design" && (
              <div className="space-y-3" role="tabpanel">
                <TextField label="외형" rows={3} value={c.appearance} onChange={(v) => patch(c.id, { appearance: v })} help="체형·얼굴·머리·색 — 그림의 기준" />
                <TextField label="기본 의상" rows={2} value={c.costume} onChange={(v) => patch(c.id, { costume: v })} />
                <CharacterPictures doc={doc} c={c} />
              </div>
            )}
            {tab === "looks" && (
              <div role="tabpanel">
                <CharacterLooks key={c.id} doc={doc} c={c} />
              </div>
            )}
            {tab === "voice" && (
              <div role="tabpanel">
                <VoicePicker
                  c={c}
                  // the voice is tried and changed freely: the stage's approval stays
                  onPick={(p) => doc.edit("settings", (x) => ({ ...x, characters: x.characters.map((k) => (k.id === c.id ? { ...k, ...p } : k)) }))}
                  onLine={(v) => doc.edit("settings", (x) => ({ ...x, characters: x.characters.map((k) => (k.id === c.id ? { ...k, voiceLine: v } : k)) }))}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </StageShell>
  );
}
