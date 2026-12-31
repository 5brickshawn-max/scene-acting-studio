"use client";
/**
 * 크기 비교표 (캐릭터 단계의 맨 아래): everyone standing side by side on one scale. A line-up the team uploads is read
 * by the AI first (who stands where, how tall); then a height is typed, dragged on the chart, or measured again. Nothing here re-opens an approval.
 */
import { useEffect, useRef, useState } from "react";
import type { SeriesData } from "@/lib/series/model";
import { LineupResult, namedSize } from "@/lib/series/jobs";
import { MAX_CM, drawable, gridStep, measureLineup, setSize, sizeItems, type CropBox, type SizeItem } from "@/lib/series/sizes";
import { UploadPicture } from "./assets-panel";
import { cutout, trimBox } from "./lineup";
import { AiButton, usePlan } from "./shared";
import type { SeriesDoc } from "./stages";

const CHART = 340;

/** One figure cut from its picture, as tall as it is told to be. */
function Figure({ item, height }: { item: SizeItem; height: number }) {
  const { assets } = usePlan();
  const a = assets.get(item.assetId);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const box = item.box.join(",");
  useEffect(() => {
    let on = true;
    if (!a) return;
    cutout(a, box.split(",").map(Number) as CropBox)
      .then((c) => {
        if (!on) return;
        setSrc(c.toDataURL());
        setFailed(false);
      })
      .catch(() => on && setFailed(true));
    return () => {
      on = false;
    };
  }, [a, box]);
  if (src && !failed)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" draggable={false} style={{ height }} className="block w-auto max-w-none select-none" />;
  // no figure yet: a block of the right height stands in for it
  return (
    <span style={{ height, width: Math.max(28, height * 0.3) }} className="grid place-items-center rounded-t-lg border border-dashed border-line bg-[#eef0ea] text-[12px] text-muted text-center overflow-hidden">
      {failed ? "그림을 읽지 못함" : item.assetId ? "…" : height > 60 ? "전신 없음" : ""}
    </span>
  );
}

function Chart({ items, onCm, onPick, canEdit }: { items: SizeItem[]; onCm: (key: string, cm: number) => void; onPick: (key: string) => void; canEdit: boolean }) {
  const [drag, setDrag] = useState<{ key: string; cm: number; max: number } | null>(null);
  const shown = items.filter((i) => i.cm > 0);
  if (!shown.length) return <p className="rounded-lg border border-dashed border-line p-6 text-center text-muted">아래에서 키를 적으면 여기에 나란히 섭니다.</p>;
  // the scale stands still while a head is dragged
  const max = drag?.max ?? Math.max(...shown.map((i) => i.cm)) * 1.12;
  const step = gridStep(max);
  const lines = Array.from({ length: Math.floor(max / step) + 1 }, (_, n) => n * step);
  const y = (cm: number) => (cm / max) * CHART;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-white">
      <div className="relative min-w-full w-max pl-14 pr-6 pt-6">
        <div className="absolute left-0 right-0 top-6" style={{ height: CHART }} aria-hidden>
          {lines.map((cm) => (
            <div key={cm} className="absolute left-0 right-0 border-t border-[#e6b9cf]" style={{ bottom: y(cm) }}>
              <span className="absolute left-1.5 -top-2.5 bg-white px-0.5 text-[11px] text-muted">{cm}</span>
            </div>
          ))}
        </div>
        <ul className="relative flex items-end gap-10" style={{ height: CHART }} aria-label="크기 비교표">
          {shown.map((i) => {
            const cm = drag?.key === i.key ? drag.cm : i.cm;
            return (
              <li key={i.key} className="relative shrink-0">
                <button type="button" className="block" onClick={() => onPick(i.key)} aria-label={`${i.name} ${cm}cm — 전신 그림 고르기`}>
                  <Figure item={i} height={y(cm)} />
                </button>
                {canEdit && (
                  <span
                    title="끌어서 키 바꾸기"
                    aria-hidden
                    className="absolute -top-2 left-1/2 -translate-x-1/2 h-4 w-10 cursor-ns-resize touch-none grid place-items-center"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDrag({ key: i.key, cm: i.cm, max });
                    }}
                    onPointerMove={(e) => {
                      if (drag?.key !== i.key) return;
                      const floor = e.currentTarget.closest("ul")!.getBoundingClientRect().bottom;
                      const v = ((floor - e.clientY) / CHART) * drag.max;
                      setDrag({ ...drag, cm: Math.max(1, Math.min(MAX_CM, drag.max, v < 20 ? Math.round(v * 2) / 2 : Math.round(v))) });
                    }}
                    onPointerUp={() => {
                      if (drag?.key === i.key && drag.cm !== i.cm) onCm(i.key, drag.cm);
                      setDrag(null);
                    }}
                    onPointerCancel={() => setDrag(null)}
                  >
                    <span className="h-1.5 w-8 rounded-full bg-accent" />
                  </span>
                )}
                <span className="absolute top-full left-1/2 -translate-x-1/2 pt-1.5 max-w-32 truncate text-[12px] font-semibold" title={`${i.name} ${cm}cm`}>{i.name}</span>
                {drag?.key === i.key && <span className="absolute -top-8 left-1/2 -translate-x-1/2 pill pill-accent whitespace-nowrap">{cm}cm</span>}
              </li>
            );
          })}
        </ul>
        <div className="h-9" />
      </div>
    </div>
  );
}

/** A height box: typed freely, taken when left (or Enter). */
function CmInput({ item, onCm, disabled }: { item: SizeItem; onCm: (cm: number) => void; disabled: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const take = () => {
    if (text === null) return;
    const v = Number(text);
    setText(null);
    if (text.trim() === "") return onCm(0);
    if (Number.isFinite(v) && v > 0) onCm(Math.min(MAX_CM, Math.round(v * 10) / 10));
  };
  return (
    <span className="flex items-center gap-1">
      <input
        className="input !w-24 !min-h-9 text-right"
        inputMode="decimal"
        aria-label={`${item.name}의 키(cm)`}
        placeholder="키"
        value={text ?? (item.cm ? String(item.cm) : "")}
        disabled={disabled}
        onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))}
        onBlur={take}
        onKeyDown={(e) => e.key === "Enter" && take()}
      />
      <span className="text-[13px] text-muted">cm</span>
    </span>
  );
}

/** 전신 고르기: a picture with the figures' boxes; drag a new one from head to feet. */
function BoxPicker({ assetId, boxes, active, tight, onBox }: { assetId: string; boxes: SizeItem[]; active?: SizeItem; /** close in on the figure after drawing */ tight: boolean; onBox: (box: CropBox) => void }) {
  const { assets, canEdit: mayEdit } = usePlan();
  // nobody chosen: the picture is only shown
  const canEdit = mayEdit && Boolean(active);
  const a = assets.get(assetId);
  const ref = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState<[number, number] | null>(null);
  const [to, setTo] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const at = (e: React.PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
  };
  const take = async (box: CropBox) => {
    setError("");
    if (!tight || !a) return onBox(box);
    setBusy(true);
    try {
      onBox(await trimBox(a, box));
    } catch (e) {
      setError(e instanceof Error ? e.message : "그림을 읽지 못했습니다.");
    }
    setBusy(false);
  };
  if (!a) return <p className="text-muted">그림을 불러오는 중…</p>;
  const pct = (v: number) => `${v * 100}%`;
  const live: CropBox | null = from && to ? [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])] : null;
  return (
    <div className="space-y-2">
      <div
        ref={ref}
        className={`relative w-fit max-w-full select-none ${canEdit ? "cursor-crosshair touch-none" : ""}`}
        onPointerDown={(e) => {
          if (!canEdit || busy) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setFrom(at(e));
          setTo(at(e));
        }}
        onPointerMove={(e) => from && setTo(at(e))}
        onPointerUp={() => {
          setFrom(null);
          setTo(null);
          // a click is no box
          if (live && live[2] > 0.01 && live[3] > 0.03) void take(live);
        }}
        onPointerCancel={() => (setFrom(null), setTo(null))}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.previewUrl || a.url} alt="전신을 고를 그림" draggable={false} className="block max-w-full max-h-[60vh] rounded-lg border border-line" />
        {boxes.map((i) => (
          <span key={i.key} className={`absolute border-2 pointer-events-none ${i.key === active?.key ? "border-accent" : "border-[#2f6fd0]/60"}`} style={{ left: pct(i.box[0]), top: pct(i.box[1]), width: pct(i.box[2]), height: pct(i.box[3]) }}>
            <span className={`absolute left-0 top-0 px-1 text-[12px] text-white ${i.key === active?.key ? "bg-accent" : "bg-[#2f6fd0]/80"}`}>{i.name}</span>
          </span>
        ))}
        {live && <span className="absolute border-2 border-dashed border-accent bg-accent/10 pointer-events-none" style={{ left: pct(live[0]), top: pct(live[1]), width: pct(live[2]), height: pct(live[3]) }} />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && tight && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void take([0, 0, 1, 1])}>전신 하나만 있는 그림이면: 그림 전체 쓰기</button>}
        {busy && <span className="text-[13px] text-muted">여백을 정리하는 중…</span>}
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
    </div>
  );
}

export function SizesPanel({ doc, open: firstOpen }: { doc: SeriesDoc; open?: string }) {
  const { canEdit, assets, ask, jobs } = usePlan();
  const d = doc.data;
  const set = (fn: (x: SeriesData) => SeriesData) => doc.edit("settings", fn);
  const items = sizeItems(d);
  const [openKey, setOpenKey] = useState(firstOpen ?? "");
  const [source, setSource] = useState("");
  const picker = useRef<HTMLDivElement>(null);
  const lineup = d.sizes.lineupAssetId;
  /** who is being marked by hand on the line-up */
  const [marking, setMarking] = useState("");
  // a line-up just uploaded is read by the AI, once the document points at it
  const [fresh, setFresh] = useState("");
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!fresh || fresh !== lineup) return;
    setFresh("");
    void ask("sx_lineup").then((id) => setRefused(!id));
  }, [fresh, lineup, ask]);
  if (!items.length) return null;

  const item = items.find((i) => i.key === openKey);
  const c = item && d.characters.find((x) => x.id === item.characterId);
  const form = c?.looks.find((l) => l.id === item?.formId);
  // the pictures this figure can be cut from
  const own = (form ? [form.sheetAssetId, ...form.images, ...form.refAssetIds] : c ? [c.sheetAssetId, c.imageAssetId, ...c.images, ...c.refAssetIds] : []).filter(Boolean);
  const choices = [...new Set([...own, ...(lineup ? [lineup] : [])])];
  const picked = choices.includes(source) ? source : item?.assetId && choices.includes(item.assetId) ? item.assetId : choices[0] ?? "";
  const open = (key: string, src = "") => {
    setOpenKey(key);
    setSource(src);
    setTimeout(() => picker.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 0);
  };
  const cm = (key: string, v: number) => set((x) => setSize(x, key, { cm: v }));
  const without = items.filter((i) => !i.cm).length;
  const noFigure = items.filter((i) => i.cm > 0 && !i.assetId).length;
  const onLineup = items.filter((i) => lineup && i.assetId === lineup);
  const refs = onLineup.filter((i) => i.cm > 0);
  const marked = items.find((i) => i.key === marking);
  const job = jobs.jobs.find((j) => j.kind === "sx_lineup" && j.status === "done");
  const parsed = LineupResult.safeParse(job?.output);
  const read = parsed.success && parsed.data.assetId === lineup ? parsed.data : null;
  const baseItem = read && items.find((i) => i.key === namedSize(d, read.base));
  const missing = items.filter((i) => i.assetId !== lineup);

  return (
    <section className="card p-4 space-y-4" aria-label="크기 비교표">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h3 className="text-lg font-bold">크기 비교표 (선택)</h3>
          <p className="field-help">
            캐릭터와 변신 형태를 같은 축척으로 나란히 세웁니다. 둘 이상 나오는 시퀀스의 영상과 첫 프레임에 그 인물들만 세운 비교표와 키 비율을 함께 보내고, 콘티 더미의 키도 이 숫자를 따릅니다. 키를 바꿔도 승인은 풀리지 않습니다.
          </p>
        </div>
        <AiButton kind="sx_heights" label={without ? `AI로 빈 키 채우기 (${without})` : "키가 모두 있음"} disabled={!without} small />
      </div>

      <div className="rounded-lg border border-line p-3 space-y-3 bg-[#fafbf7]">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-bold flex-1 min-w-[180px]">비례 참조 그림</h4>
          {canEdit && (
            <UploadPicture
              label={lineup ? "다른 그림으로 바꾸기" : "비례 참조 그림 올리기"}
              onDone={(id) => {
                setMarking("");
                setRefused(false);
                set((x) => ({ ...x, sizes: { ...x.sizes, lineupAssetId: id } }));
                setFresh(id);
              }}
            />
          )}
          {canEdit && lineup && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                if (onLineup.length && !window.confirm(`이 그림에서 고른 전신 ${onLineup.length}개도 함께 빠집니다(키는 남습니다). 계속할까요?`)) return;
                setMarking("");
                set((x) => ({ ...x, sizes: { lineupAssetId: "", of: Object.fromEntries(Object.entries(x.sizes.of).map(([k, v]) => [k, v.assetId === lineup ? { ...v, assetId: "", box: [0, 0, 1, 1] as CropBox } : v])) } }));
              }}
            >
              지우기
            </button>
          )}
        </div>
        <p className="field-help">인물이 같은 축척으로 나란히 선 그림을 올리면 AI가 누가 누구인지 찾아 전신과 키를 한 번에 채웁니다. 이미 적은 키와 고른 전신도 이 그림의 것으로 바뀝니다(이전 내용은 버전 기록에 남습니다). 그다음 아래에서 직접 고치세요.</p>
        {lineup && (
          <>
            <BoxPicker key={`${lineup}-${marking}`} assetId={lineup} active={marked} tight={false} boxes={onLineup} onBox={(box) => marked && set((x) => setSize(x, marked.key, { assetId: lineup, box }))} />
            {marked && <p className="text-sm font-semibold text-accent" role="status">{marked.name}: 그림에서 머리끝부터 발끝까지 끌어서 두르세요.</p>}
            <AiButton
              kind="sx_lineup"
              label={onLineup.length ? "자동으로 다시 맞추기" : "자동으로 전신·키 맞추기"}
              small
              confirm={onLineup.length ? "이 그림에서 찾은 인물의 전신과 키를 자동으로 찾은 것으로 다시 바꿉니다. 직접 고친 것도 바뀝니다. 계속할까요?" : undefined}
            />
            {refused && <p className="notice notice-error" role="alert">{jobs.requestError ?? "자동으로 맞추지 못했습니다. 위 버튼을 눌러 다시 시도하세요."}</p>}
            {onLineup.length > 0 && read && (
              <p className="text-[13px] text-muted">
                {read.figures.some((f) => f.writtenCm > 0) ? "키는 그림에 적힌 숫자를 따랐습니다." : baseItem ? `‘${baseItem.name}’의 키를 기준으로 그림의 비율대로 계산했습니다. 기준은 아래에서 바꿀 수 있습니다.` : ""}
                {missing.length > 0 && ` 이 그림에서 찾지 못한 대상: ${missing.map((i) => i.name).join(", ")}.`}
              </p>
            )}
            {onLineup.length > 1 && canEdit && (
              refs.length ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">기준을 골라 {onLineup.length}명의 키 다시 계산:</span>
                  {refs.map((i) => (
                    <button key={i.key} type="button" className="btn btn-sm" onClick={() => set((x) => ({ ...x, sizes: measureLineup(x.sizes, i.key) }))}>{i.name} {i.cm}cm 기준</button>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-warn">표시한 인물 가운데 한 명의 키를 아래에 적으면 나머지를 계산할 수 있습니다.</p>
              )
            )}
            {canEdit && (
              <details>
                <summary className="cursor-pointer text-sm font-semibold">직접 표시하기 · 고치기</summary>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {items.map((i) => (
                    <button key={i.key} type="button" aria-pressed={i.key === marking} className={`btn btn-sm ${i.key === marking ? "btn-primary" : ""}`} onClick={() => setMarking(i.key === marking ? "" : i.key)}>
                      {i.assetId === lineup ? "✓ " : ""}{i.name}
                    </button>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </div>

      <Chart items={items} onCm={cm} onPick={(k) => open(k)} canEdit={canEdit} />
      {noFigure > 0 && <p className="text-[13px] text-warn">⚠ 전신 그림을 고르지 않은 대상 {noFigure}개: 비교표 그림에는 빠지고, 키 비율만 글로 보냅니다.</p>}

      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((i) => (
          <li key={i.key} className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 ${i.key === openKey ? "border-accent" : "border-line"}`}>
            <span className="flex-1 min-w-[90px] font-semibold truncate" title={i.name}>{i.formId ? `↳ ${i.name}` : i.name}</span>
            <CmInput item={i} disabled={!canEdit} onCm={(v) => cm(i.key, v)} />
            <button type="button" className={`btn btn-sm ${i.assetId ? "" : "btn-dark"}`} aria-expanded={i.key === openKey} onClick={() => (i.key === openKey ? setOpenKey("") : open(i.key))}>
              {i.assetId ? "전신 바꾸기" : "전신 고르기"}
            </button>
          </li>
        ))}
      </ul>

      {item && (
        <div ref={picker} className="rounded-lg border border-accent p-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-bold flex-1">{item.name}의 전신 고르기</h4>
            {canEdit && item.assetId && <button type="button" className="btn btn-sm btn-ghost" onClick={() => set((x) => setSize(x, item.key, { assetId: "", box: [0, 0, 1, 1] }))}>고른 전신 빼기</button>}
            <button type="button" className="btn btn-sm" onClick={() => setOpenKey("")}>닫기</button>
          </div>
          {choices.length ? (
            <>
              <p className="field-help">그림에서 똑바로 선 전신 하나를 머리끝부터 발끝까지 끌어서 두르세요.{picked === lineup ? " 올린 비례도에서는 두른 높이로 키를 계산하니 머리끝과 발끝에 딱 맞추세요." : " 여백은 자동으로 정리합니다."}</p>
              {choices.length > 1 && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="전신을 고를 그림">
                  {choices.map((id) => {
                    const a = assets.get(id);
                    return (
                      <button key={id} type="button" aria-pressed={id === picked} aria-label={id === lineup ? "올린 비례도" : a?.name ?? "그림"} onClick={() => setSource(id)} className={`h-16 w-20 rounded-md border-2 overflow-hidden bg-[#f1f4ec] ${id === picked ? "border-accent" : "border-line"}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {a && <img src={a.previewUrl} alt="" className="size-full object-contain" loading="lazy" />}
                      </button>
                    );
                  })}
                </div>
              )}
              <BoxPicker
                key={`${item.key}-${picked}`}
                assetId={picked}
                active={item}
                tight={picked !== lineup}
                boxes={picked === lineup ? onLineup : item.assetId === picked ? [item] : []}
                onBox={(box) => set((x) => setSize(x, item.key, { assetId: picked, box }))}
              />
            </>
          ) : (
            <p className="text-muted">아직 그림이 없습니다. 이 캐릭터의 기준 그림이나 시트를 만들거나 올리고, 또는 위에 비례 참조 그림을 올리세요.</p>
          )}
        </div>
      )}

      {items.filter(drawable).length >= 2 && <p className="text-[13px] text-muted">준비된 대상 {items.filter(drawable).length}개. 영상 생성 단계에서 끄고 켤 수 있습니다.</p>}
    </section>
  );
}
