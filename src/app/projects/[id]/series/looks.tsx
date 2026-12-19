"use client";
/**
 * 의상 변형·변신 형태 (2026-12-19): what a character looks like besides the base design. Each look has its own
 * sheet — uploaded, or drawn from the 기준 그림 — and the shots of an episode say which look they show.
 */
import { useState } from "react";
import { LOOK_KIND_LABEL, LookSchema, MAX_LOOKS, MAX_LOOK_REFS, newId, type Character, type Look, type LookKind, type SeriesData, type Stage } from "@/lib/series/model";
import type { Doc } from "../use-project-doc";
import { TextField, usePlan } from "./shared";
import { GenBox, RefImages, Thumb, seriesModel } from "./visual";

export function CharacterLooks({ doc, c }: { doc: Doc<SeriesData, Stage | "settings">; c: Character }) {
  const { canEdit } = usePlan();
  // the first look that still needs its sheet is open: what to do next is in view
  const [picked, setOpen] = useState<string | null>(null);
  const open = picked ?? c.looks.find((l) => !l.sheetAssetId)?.id ?? "";
  const [name, setName] = useState("");
  const model = seriesModel(doc.data.style.model);
  const who = c.name.trim() || "이 인물";
  const setLooks = (stage: "characters" | "settings", fn: (looks: Look[]) => Look[]) => doc.edit(stage, (x) => ({ ...x, characters: x.characters.map((k) => (k.id === c.id ? { ...k, looks: fn(k.looks) } : k)) }));
  const patch = (id: string, p: Partial<Look>) => setLooks("characters", (ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));
  // the candidates to pick from are not a decision: the stage's approval stays
  const keep = (id: string, p: Partial<Look>) => setLooks("settings", (ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const add = (kind: LookKind, from?: Look) => {
    const look = LookSchema.parse(from ? { ...from, id: newId(), name: `${from.name} 복사`.slice(0, 60), images: [] } : { id: newId(), kind, name: name.trim().slice(0, 60) });
    setLooks("characters", (ls) => [...ls, look].slice(0, MAX_LOOKS));
    setOpen(look.id);
    setName("");
  };
  const look = c.looks.find((l) => l.id === open) ?? null;
  const full = c.looks.length >= MAX_LOOKS;
  const styleReady = Boolean(doc.data.style.prompt.trim() || doc.data.style.description.trim() || doc.data.style.sampleAssetId);
  const hasBase = Boolean(c.imageAssetId || c.sheetAssetId);
  const form = look?.kind === "form";

  return (
    <div className="rounded-lg border border-line p-3 space-y-3 bg-[#fafbf7]">
      <div className="flex flex-wrap items-center gap-2">
        <div className="eyebrow flex-1 min-w-[140px]">의상 변형 · 변신 형태 (선택)</div>
        {canEdit && (
          <>
            <input className="input w-[150px] !min-h-[32px] !py-1 text-sm" value={name} maxLength={60} placeholder="이름 (예: 우비, 독수리)" aria-label={`${who}의 새 모습 이름`} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="btn btn-sm" disabled={full} onClick={() => add("outfit")}>+ 의상 변형</button>
            <button type="button" className="btn btn-sm" disabled={full} onClick={() => add("form")}>+ 변신 형태</button>
          </>
        )}
      </div>
      <p className="field-help">
        필요할 때만 씁니다. ‘외형’ 탭의 기준 그림·캐릭터 시트가 <b>기본 모습</b>입니다. 같은 회차 안에서 옷이 크게 달라지면 의상 변형을, 다른 동물·사물로 변하면 변신 형태를 더하세요. 모습마다 시트를 올리거나 그릴 수 있고, ‘쇼트 분할’에서 쇼트마다 어느 모습인지 고르면 그 시트가 연기 설계·키프레임·영상에 쓰입니다.
      </p>
      <div className="grid gap-3 md:grid-cols-[210px_minmax(0,1fr)] items-start">
        <ul className="space-y-1" role="tablist" aria-label={`${who}의 모습 목록`}>
          <li className="flex items-center gap-2 rounded-lg px-3 py-2 text-[14px]" title="‘외형’ 탭의 기준 그림과 캐릭터 시트">
            <span className="flex-1 font-semibold">기본</span>
            <span aria-hidden>★</span>
            {hasBase && <span className="text-ok" aria-label="그림 있음">✓</span>}
          </li>
          {c.looks.map((l) => (
            <li key={l.id}>
              <button type="button" role="tab" aria-selected={open === l.id} className={`w-full text-left rounded-lg border px-3 py-2 flex items-center gap-2 text-[14px] ${open === l.id ? "border-accent bg-[#fff1e8]" : "border-transparent hover:border-line"}`} onClick={() => setOpen(l.id)}>
                <span className="font-semibold truncate">{l.name.trim() || "(이름 없음)"}</span>
                <span className="pill !py-0 text-[12px]">{LOOK_KIND_LABEL[l.kind]}</span>
                <span className="flex-1" />
                {l.sheetAssetId ? <span className="text-ok" aria-label="시트 있음">✓</span> : <span className="text-[12px] text-muted">시트 없음</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0">
          {!look && <p className="field-help">{c.looks.length ? "왼쪽에서 모습을 고르세요." : "아직 다른 모습이 없습니다. 이야기에서 찾거나(단계 위의 ‘의상·변신 찾기’), 위에서 이름을 적고 더하세요."}</p>}
          {look && (
        <div className="rounded-md border border-line bg-white p-3 space-y-3" role="tabpanel">
          <div className="grid gap-3 sm:grid-cols-[minmax(120px,200px)_minmax(0,1fr)]">
            <div>
              <TextField label={form ? "형태 이름" : "룩 이름"} value={look.name} onChange={(v) => patch(look.id, { name: v })} />
              {look.where.trim() && <p className="field-help">나오는 곳: {look.where}</p>}
            </div>
            <TextField
              label={form ? "형태 설명" : "의상·헤어 (기본과 달라지는 점)"}
              rows={2}
              value={look.description}
              onChange={(v) => patch(look.id, { description: v })}
              help={form ? "생김새를 적으세요. 시트·키프레임·영상이 이것으로 그려집니다 (예: 분홍 우산, 하늘색 손잡이, 우산 천에 눈·입)." : "옷의 종류·색·무늬, 모자·신발, 머리 모양이 바뀌면 그것도 (예: 노란 야구모자를 뒤로 쓰고, 파란 멜빵바지)."}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg" role="group" aria-label="종류">
              {(["outfit", "form"] as const).map((k) => (
                <button key={k} type="button" aria-pressed={look.kind === k} disabled={!canEdit} onClick={() => patch(look.id, { kind: k })}>
                  {k === "outfit" ? "의상 변형" : "변신 형태"}
                </button>
              ))}
            </div>
            {canEdit && <button type="button" className="btn btn-sm" disabled={full} onClick={() => add(look.kind, look)}>복제</button>}
            {canEdit && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => {
                  if (!window.confirm(`${who}의 ‘${look.name || "이 모습"}’을(를) 지울까요? 이 모습을 고른 쇼트는 기본 모습으로 돌아갑니다.`)) return;
                  setLooks("characters", (ls) => ls.filter((l) => l.id !== look.id));
                  setOpen("");
                }}
              >
                삭제
              </button>
            )}
          </div>
          <div>
            <div className="field-label">이 모습의 시트</div>
            {look.sheetAssetId ? (
              <Thumb id={look.sheetAssetId} alt={`${who} ${look.name} 시트`} badge="시트" wide>
                {canEdit && <button type="button" className="btn btn-sm btn-ghost" onClick={() => patch(look.id, { sheetAssetId: "" })}>내리기</button>}
              </Thumb>
            ) : (
              <p className="field-help">아직 없습니다. 시트가 없으면 {form ? "설명 글만으로" : "기본 시트와 설명 글로"} 보내서 쇼트마다 모습이 달라질 수 있습니다.</p>
            )}
          </div>
          <RefImages
            label="내 그림 올리기"
            ids={look.refAssetIds}
            max={MAX_LOOK_REFS}
            onChange={(v) => patch(look.id, { refAssetIds: v })}
            actions={(id) => (canEdit && look.sheetAssetId !== id ? <button type="button" className="btn btn-sm" onClick={() => patch(look.id, { sheetAssetId: id })}>시트로 쓰기</button> : null)}
            help="이미 그려 둔 시트나 설정화가 있으면 올리고 ‘시트로 쓰기’를 누르면 생성 없이 그대로 씁니다. 스케치·참고 그림이면 올려 두고 아래에서 시트를 그리세요."
          />
          <div className="flex flex-wrap items-start gap-3">
            <GenBox
              label={look.sheetAssetId ? "시트 후보 더 그리기" : "시트 그리기"}
              primary={!look.sheetAssetId}
              counts
              spec={{ target: "sx_character", model, characterId: c.id, lookId: look.id }}
              match={(j) => (j.input as { characterId?: string; lookId?: string } | null)?.characterId === c.id && (j.input as { lookId?: string } | null)?.lookId === look.id}
              disabled={!styleReady || (!look.description.trim() && !look.refAssetIds.length) || (!hasBase && !look.refAssetIds.length)}
              reason={!styleReady ? "먼저 스타일 단계에서 화풍을 정하세요." : !look.description.trim() && !look.refAssetIds.length ? "설명을 적거나 그림을 올리세요." : "먼저 이 인물의 기준 그림을 정하세요(같은 캐릭터로 보이도록 기준 그림에서 그립니다)."}
            />
          </div>
          {look.images.length > 0 && (
            <div>
              <div className="field-label">생성한 시트</div>
              <ul className="grid gap-2 grid-cols-2 sm:grid-cols-3">
                {look.images.map((id, i) => (
                  <li key={id}>
                    <Thumb id={id} alt={`${who} ${look.name} 시트 후보 ${i + 1}`} badge={look.sheetAssetId === id ? "시트" : undefined} wide>
                      {canEdit && look.sheetAssetId !== id && <button type="button" className="btn btn-sm" onClick={() => patch(look.id, { sheetAssetId: id })}>시트로 쓰기</button>}
                      {canEdit && look.sheetAssetId !== id && <button type="button" className="btn btn-sm btn-ghost" onClick={() => keep(look.id, { images: look.images.filter((x) => x !== id) })}>빼기</button>}
                    </Thumb>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
