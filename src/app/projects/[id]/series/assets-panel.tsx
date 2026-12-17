"use client";
/**
 * 애셋: the places, props and costumes the episodes use. The AI lists them from the written episodes; each gets its
 * picture once (in the series' style) and is reused by the storyboard and the videos. A library, not a stage: it
 * grows as episodes are written, and changes no approval.
 */
import { ASSET_KINDS, ASSET_KIND_LABEL, AssetItemSchema, FORMAT_ASPECT, MAX_ASSET_ITEMS, MAX_ASSET_REFS, newId, type AssetItem, type AssetKindSx } from "@/lib/series/model";
import { AiButton, TextField, usePlan } from "./shared";
import { GenBox, RefImages, Thumb, seriesModel } from "./visual";
import type { SeriesDoc } from "./stages";

const KIND_HELP: Record<AssetKindSx, string> = {
  location: "씬 제목의 장소마다 배경 그림 한 장. 사람 없는 빈 공간으로 그립니다.",
  prop: "이야기에서 역할이 있는 물건. 물건 하나만 따로 그립니다.",
  costume: "기본 의상 말고 갈아입는 옷. 입는 인물의 기준 그림에 옷만 바꿔 그립니다.",
};

export function AssetsPanel({ doc }: { doc: SeriesDoc }) {
  const { canEdit } = usePlan();
  const d = doc.data;
  const model = seriesModel(d.style.model);
  const set = (fn: (list: AssetItem[]) => AssetItem[]) => doc.edit("settings", (x) => ({ ...x, assets: fn(x.assets) }));
  const patch = (id: string, p: Partial<AssetItem>) => set((list) => list.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const styleReady = Boolean(d.style.prompt.trim() || d.style.description.trim() || d.style.sampleAssetId);
  const written = d.episodes.slice(0, d.episodeCount).some((e) => e.projectId);
  const wide = FORMAT_ASPECT[d.format] === "16:9";
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">애셋 — 장소 · 소품 · 의상</h2>
      <p className="text-muted -mt-2">
        회차에 나오는 장소·소품·의상을 한 번씩 그려 두고, 스토리보드와 영상에서 같은 그림을 계속 씁니다. AI가 지금까지 쓴 회차의 씬과 대본에서 뽑아 주고, 직접 더하거나 고칠 수 있습니다. 회차를 더 쓴 뒤 다시 뽑으면 새로 나온 것만 더해집니다.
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
      {ASSET_KINDS.map((kind) => {
        const items = d.assets.filter((a) => a.kind === kind);
        return (
          <div key={kind} className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-3">
              <h3 className="text-lg font-bold">
                {ASSET_KIND_LABEL[kind]} <span className="text-muted font-normal text-[15px]">{items.length}개</span>
              </h3>
              <span className="text-[13px] text-muted">{KIND_HELP[kind]}</span>
            </div>
            <ul className="grid gap-3 xl:grid-cols-2">
              {items.map((a) => {
                const name = a.name.trim() || ASSET_KIND_LABEL[kind];
                const owner = d.characters.find((c) => c.id === a.characterId);
                const big = kind === "location" && wide;
                return (
                  <li key={a.id} className="card p-4 space-y-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="flex-1 min-w-[160px]">
                        <TextField label="이름" value={a.name} onChange={(v) => patch(a.id, { name: v })} placeholder={kind === "location" ? "씬 제목의 장소 이름 그대로" : undefined} />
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
                            if (window.confirm(`${name}을(를) 애셋에서 지울까요?`)) set((list) => list.filter((x) => x.id !== a.id));
                          }}
                        >
                          지우기
                        </button>
                      )}
                    </div>
                    <TextField label="모습" rows={3} value={a.description} onChange={(v) => patch(a.id, { description: v })} help="형태·색·재질·크기 — 그림의 기준" />
                    <RefImages label="참고 그림" wide={big} ids={a.refAssetIds} max={MAX_ASSET_REFS} onChange={(v) => patch(a.id, { refAssetIds: v })} actions={(id) => (canEdit && a.imageAssetId !== id ? <button type="button" className="btn btn-sm" onClick={() => patch(a.id, { imageAssetId: id })}>이 그림을 쓰기</button> : null)} />
                    <GenBox
                      label={a.imageAssetId ? "그림 후보 더 그리기" : "그림 그리기"}
                      primary={!a.imageAssetId}
                      counts
                      spec={{ target: "sx_asset", model, itemId: a.id }}
                      match={(j) => j.kind === "hf_sx_asset" && (j.input as { itemId?: string } | null)?.itemId === a.id}
                      disabled={!styleReady || (!a.description.trim() && !a.refAssetIds.length)}
                      reason={!styleReady ? "먼저 스타일 단계에서 화풍을 정하세요." : "모습을 적거나 참고 그림을 올리세요."}
                    />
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
                  </li>
                );
              })}
            </ul>
            {canEdit && d.assets.length < MAX_ASSET_ITEMS && (
              <button className="btn btn-sm" onClick={() => set((list) => [...list, AssetItemSchema.parse({ id: newId(), kind })])}>
                + {ASSET_KIND_LABEL[kind]} 더하기
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
