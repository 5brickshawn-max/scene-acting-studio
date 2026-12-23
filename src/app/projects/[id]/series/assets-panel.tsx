"use client";
/**
 * 애셋: the places, props, costumes and art elements the episodes use. The AI lists them from the written episodes;
 * each gets its picture once (drawn in the series' style, or uploaded) and is reused by the storyboard and the
 * videos. A library, not a stage: it grows as episodes are written, and changes no approval.
 *
 * One tab per kind; a tab is a grid of cards (the picture, or an empty box to draw or upload into), and a card opens
 * the item's own page.
 */
import { useId, useState } from "react";
import { uploadAsset } from "@/lib/upload";
import { ASSET_KINDS, ASSET_KIND_LABEL, AssetItemSchema, FORMAT_ASPECT, MAX_ASSET_ITEMS, MAX_ASSET_REFS, newId, type AssetItem, type AssetKindSx } from "@/lib/series/model";
import { AiButton, TextField, usePlan } from "./shared";
import { GenBox, RefImages, Thumb, seriesModel } from "./visual";
import type { SeriesDoc } from "./stages";

const KIND_HELP: Record<AssetKindSx, string> = {
  location: "씬 제목의 장소마다 배경 그림 한 장. 사람 없는 빈 공간으로 그립니다.",
  prop: "이야기에서 역할이 있는 물건. 물건 하나만 따로 그립니다.",
  costume: "기본 의상 말고 갈아입는 옷. 입는 인물의 기준 그림에 옷만 바꿔 그립니다.",
  art: "화면에 얹는 그림 요소 — 상상 풍선, 감정 표시, 화면에 뜨는 표지, 효과 그림. 요소 하나만 따로 그립니다.",
};

/** 내 이미지 올리기: one picture, picked or dropped, becomes the item's picture. */
export function UploadPicture({ onDone, label, className }: { onDone: (id: string) => void; label: string; className?: string }) {
  const { workspaceId, projectId, addAsset } = usePlan();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  async function add(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("image/")) return setError("그림 파일(JPG·PNG·WebP)만 올릴 수 있습니다.");
    setBusy(true);
    try {
      const a = await uploadAsset({ file, kind: "design_ref", workspaceId, projectId });
      addAsset(a);
      onDone(a.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "올리지 못했습니다.");
    }
    setBusy(false);
  }
  return (
    <>
      <label htmlFor={inputId} className={`${className ?? "btn btn-sm"} ${busy ? "opacity-50 pointer-events-none" : ""}`}>
        {busy ? "올리는 중…" : label}
        <input
          id={inputId}
          type="file"
          accept="image/*"
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void add(f);
          }}
        />
      </label>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
    </>
  );
}

/** An uploaded picture is the team's own: kept with the item's references (the newest pushes the oldest out), and used. */
const withUpload = (a: AssetItem, id: string): AssetItem => ({ ...a, refAssetIds: [...a.refAssetIds.filter((x) => x !== id), id].slice(-MAX_ASSET_REFS), imageAssetId: id });

export function AssetsPanel({ doc, tab: firstTab, open: firstOpen, next }: { doc: SeriesDoc; tab?: AssetKindSx; open?: string; next?: { label: string; go: () => void; busy?: boolean } }) {
  const { canEdit, assets: pictures, workspaceId, projectId, addAsset } = usePlan();
  const d = doc.data;
  const model = seriesModel(d.style.model);
  const [tab, setTab] = useState<AssetKindSx>(firstTab ?? "location");
  const [openId, setOpenId] = useState(firstOpen ?? "");
  const [emptyOnly, setEmptyOnly] = useState(false);
  const [over, setOver] = useState("");
  const [dropError, setDropError] = useState<string | null>(null);
  const set = (fn: (list: AssetItem[]) => AssetItem[]) => doc.edit("settings", (x) => ({ ...x, assets: fn(x.assets) }));
  const patch = (id: string, p: Partial<AssetItem>) => set((list) => list.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const upload = (id: string, pic: string) => set((list) => list.map((a) => (a.id === id ? withUpload(a, pic) : a)));
  const styleReady = Boolean(d.style.prompt.trim() || d.style.description.trim() || d.style.sampleAssetId);
  const written = d.episodes.slice(0, d.episodeCount).some((e) => e.projectId);
  const wide = FORMAT_ASPECT[d.format] === "16:9";
  const genProps = (a: AssetItem) => ({
    counts: true,
    spec: { target: "sx_asset" as const, model, itemId: a.id },
    match: (j: { kind: string; input: unknown }) => j.kind === "hf_sx_asset" && (j.input as { itemId?: string } | null)?.itemId === a.id,
    disabled: !styleReady || (!a.description.trim() && !a.refAssetIds.length),
    reason: !styleReady ? "먼저 스타일 단계에서 화풍을 정하세요." : "모습을 적거나 참고 그림을 올리세요.",
  });
  async function drop(a: AssetItem, files: FileList) {
    const file = [...files].find((f) => f.type.startsWith("image/"));
    setDropError(file ? null : "그림 파일(JPG·PNG·WebP)만 올릴 수 있습니다.");
    if (!file) return;
    try {
      const pic = await uploadAsset({ file, kind: "design_ref", workspaceId, projectId });
      addAsset(pic);
      upload(a.id, pic.id);
    } catch (e) {
      setDropError(e instanceof Error ? e.message : "올리지 못했습니다.");
    }
  }

  const opened = d.assets.find((a) => a.id === openId);
  if (opened) {
    const a = opened;
    const kind = a.kind;
    const name = a.name.trim() || ASSET_KIND_LABEL[kind];
    const owner = d.characters.find((c) => c.id === a.characterId);
    const big = kind === "location" && wide;
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-sm" onClick={() => setOpenId("")}>← 애셋 목록</button>
          <h2 className="text-xl font-bold">{name}</h2>
          <span className="pill">{ASSET_KIND_LABEL[kind]}</span>
        </div>
        <div className="card p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[160px]">
              <TextField label="이름" value={a.name} onChange={(v) => patch(a.id, { name: v })} placeholder={kind === "location" ? "씬 제목의 장소 이름 그대로" : undefined} />
            </div>
            <div>
              <label className="field-label" htmlFor={`kind-${a.id}`}>분류</label>
              <select id={`kind-${a.id}`} className="select w-auto" value={kind} disabled={!canEdit} onChange={(e) => patch(a.id, { kind: e.target.value as AssetKindSx })}>
                {ASSET_KINDS.map((k) => (
                  <option key={k} value={k}>{ASSET_KIND_LABEL[k]}</option>
                ))}
              </select>
            </div>
            {kind === "costume" && (
              <div>
                <label className="field-label" htmlFor={`owner-${a.id}`}>입는 인물</label>
                <select id={`owner-${a.id}`} className="select w-auto" value={a.characterId} disabled={!canEdit} onChange={(e) => patch(a.id, { characterId: e.target.value })}>
                  <option value="">정하지 않음</option>
                  {d.characters.filter((c) => c.name.trim()).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            )}
            {canEdit && (
              <button
                className="btn btn-sm btn-danger"
                onClick={() => {
                  if (!window.confirm(`${name}을(를) 애셋에서 지울까요?`)) return;
                  set((list) => list.filter((x) => x.id !== a.id));
                  setOpenId("");
                }}
              >
                지우기
              </button>
            )}
          </div>
          <p className="field-help">{KIND_HELP[kind]}</p>
          <TextField label="모습" rows={3} value={a.description} onChange={(v) => patch(a.id, { description: v })} help="형태·색·재질·크기 — 그림의 기준" />
          <RefImages label="내가 올린 그림 · 참고 그림" wide={big} ids={a.refAssetIds} max={MAX_ASSET_REFS} onChange={(v) => patch(a.id, { refAssetIds: v })} help="올린 그림을 그대로 애셋 그림으로 쓰거나, AI가 그릴 때 참고하게 둘 수 있습니다." actions={(id) => (canEdit && a.imageAssetId !== id ? <button type="button" className="btn btn-sm" onClick={() => patch(a.id, { imageAssetId: id })}>이 그림을 쓰기</button> : null)} />
          <GenBox label={a.imageAssetId ? "그림 후보 더 그리기" : "AI로 그리기"} primary={!a.imageAssetId} {...genProps(a)} />
          {kind === "costume" && owner && !owner.imageAssetId && <p className="field-help">{owner.name}의 기준 그림이 아직 없습니다. 기준 그림을 먼저 정하면 같은 얼굴로 옷만 바꿔 그립니다.</p>}
          {(a.imageAssetId || a.images.length > 0) && (
            <ul className={`grid gap-2 ${big ? "grid-cols-2" : "grid-cols-3 sm:grid-cols-4"}`}>
              {[...new Set([a.imageAssetId, ...a.images].filter(Boolean))].map((id, i) => (
                <li key={id}>
                  <Thumb id={id} alt={`${name} 그림 ${i + 1}`} badge={a.imageAssetId === id ? "사용 중" : undefined} wide={big}>
                    {canEdit && a.imageAssetId !== id && <button type="button" className="btn btn-sm" onClick={() => patch(a.id, { imageAssetId: id })}>이 그림을 쓰기</button>}
                    {canEdit && a.imageAssetId !== id && <button type="button" className="btn btn-sm btn-ghost" onClick={() => patch(a.id, { images: a.images.filter((x) => x !== id) })}>빼기</button>}
                  </Thumb>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    );
  }

  const count = (k: AssetKindSx) => d.assets.filter((a) => a.kind === k).length;
  const items = d.assets.filter((a) => a.kind === tab && (!emptyOnly || !a.imageAssetId));
  const empty = d.assets.filter((a) => !a.imageAssetId).length;
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">애셋 — 장소 · 소품 · 의상 · 미술</h2>
      <p className="text-muted -mt-2">
        회차에 나오는 장소·소품·의상·미술을 한 번씩 그려 두고, 스토리보드와 영상에서 같은 그림을 계속 씁니다. AI가 지금까지 쓴 회차의 씬과 대본에서 뽑아 주고, 직접 더하거나 고칠 수 있습니다. 회차를 더 쓴 뒤 다시 뽑으면 새로 나온 것만 더해집니다.
      </p>
      {!styleReady && <p className="notice notice-warn">스타일 단계에서 화풍을 먼저 정해야 애셋 그림을 그릴 수 있습니다.</p>}
      <AiButton
        kind="sx_assets"
        label={d.assets.length ? "대본에서 애셋 더 뽑기" : written ? "대본에서 애셋 뽑기" : "시놉시스에서 애셋 뽑기"}
        withNote
        disabled={!d.synopsis.trim() && !written}
        reason="시놉시스를 쓰거나 회차를 시작한 뒤에 뽑을 수 있습니다."
      />
      {!written && <p className="field-help">아직 시작한 회차가 없어 시놉시스와 세계관만 보고 뽑습니다. 씬 구성·대본을 쓴 뒤에 뽑으면 실제로 나오는 장소와 소품이 정확히 잡힙니다.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <div className="seg" role="tablist" aria-label="애셋 분류">
          {ASSET_KINDS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>
              {ASSET_KIND_LABEL[k]} {count(k)}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" checked={emptyOnly} onChange={(e) => setEmptyOnly(e.target.checked)} /> 빈 것만 보기
        </label>
        {d.assets.length > 0 && <span className="text-[13px] text-muted">{empty ? `그림이 없는 애셋 ${empty}개` : "모든 애셋에 그림이 있습니다"}</span>}
      </div>
      <p className="field-help">{KIND_HELP[tab]}</p>
      {dropError && <p className="notice notice-error" role="alert">{dropError}</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {items.map((a) => {
          const name = a.name.trim() || ASSET_KIND_LABEL[a.kind];
          const pic = a.imageAssetId ? pictures.get(a.imageAssetId) : undefined;
          const more = new Set([...a.images, ...a.refAssetIds].filter((id) => id && id !== a.imageAssetId)).size;
          return (
            <li key={a.id} className="card p-3 space-y-2">
              {a.imageAssetId ? (
                <button type="button" className="relative block w-full aspect-square rounded-lg bg-[#f1f4ec] overflow-hidden" onClick={() => setOpenId(a.id)} aria-label={`${name} 열기`}>
                  {pic ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pic.previewUrl} alt={`${name} 그림`} className="absolute inset-0 size-full object-contain" loading="lazy" />
                  ) : (
                    <span className="absolute inset-0 grid place-items-center text-[13px] text-muted">불러오는 중…</span>
                  )}
                </button>
              ) : (
                <div
                  className={`aspect-square rounded-lg border-2 border-dashed grid place-items-center p-3 ${over === a.id ? "border-accent bg-[#f1f4ec]" : "border-line"}`}
                  onDragOver={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setOver(a.id);
                  }}
                  onDragLeave={() => setOver("")}
                  onDrop={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setOver("");
                    void drop(a, e.dataTransfer.files);
                  }}
                >
                  <div className="w-full space-y-2 text-center">
                    {a.description.trim() && <p className="text-[13px] text-muted line-clamp-3">{a.description}</p>}
                    {canEdit ? (
                      <>
                        <div className="flex justify-center"><GenBox label="AI로 만들기" primary {...genProps(a)} /></div>
                        <div><UploadPicture label="내 이미지 올리기" onDone={(id) => upload(a.id, id)} /></div>
                        <p className="text-[13px] text-muted">또는 이미지를 끌어 놓기</p>
                      </>
                    ) : (
                      <p className="text-[13px] text-muted">그림 없음</p>
                    )}
                  </div>
                </div>
              )}
              <button type="button" className="block w-full text-left font-bold hover:underline" onClick={() => setOpenId(a.id)}>
                {name}
              </button>
              <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <span className="pill">{ASSET_KIND_LABEL[a.kind]}</span>
                {!a.imageAssetId ? <span className="pill pill-warn">비어 있음</span> : <span className="pill">{a.refAssetIds.includes(a.imageAssetId) ? "올림" : "AI"}</span>}
                {more > 0 && <span className="text-muted">다른 그림 {more}장</span>}
              </div>
            </li>
          );
        })}
      </ul>
      {!items.length && <p className="text-muted">{emptyOnly && count(tab) ? `그림이 없는 ${ASSET_KIND_LABEL[tab]}이(가) 없습니다.` : `아직 ${ASSET_KIND_LABEL[tab]} 애셋이 없습니다.`}</p>}
      {canEdit && d.assets.length < MAX_ASSET_ITEMS && (
        <button
          className="btn btn-sm"
          onClick={() => {
            const item = AssetItemSchema.parse({ id: newId(), kind: tab });
            set((list) => [...list, item]);
            setOpenId(item.id);
          }}
        >
          + {ASSET_KIND_LABEL[tab]} 더하기
        </button>
      )}
      {next && (
        <div className="card p-4 flex flex-wrap items-center gap-3">
          <button className="btn btn-primary" disabled={next.busy} onClick={next.go}>
            다음: {next.label} →
          </button>
          <span className="text-sm text-muted">
            {!d.assets.length ? "아직 애셋이 없습니다. " : empty ? `그림이 없는 애셋이 ${empty}개 있습니다. ` : "모든 애셋에 그림이 있습니다. "}
            {(!d.assets.length || empty > 0) && "지금 넘어가고 영상을 만들기 전에 채워도 됩니다."}
          </span>
        </div>
      )}
    </section>
  );
}
