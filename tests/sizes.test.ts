import { describe, expect, it } from "vitest";
import { keyframePrompt, sequencePrompt, sequencesOf } from "@/lib/series/acting";
import { applyEpisodeJob, applySeriesJob } from "@/lib/series/jobs";
import { actorsOf, standHeight } from "@/lib/series/board";
import { LINEUP_PENDING, MAX_VIDEO_REFS, episodeVideoPlan, keyRequest, videoRequest } from "@/lib/higgsfield/episode-plan";
import { backgroundMask, contentBounds, gridStep, heightOf, lineupOf, measureLineup, setSize, sizeItems, sizeKey } from "@/lib/series/sizes";
import { approveStage, basisOf, createEpisode, createSeries, nextEpisode, parseSeries, seriesAssetIds, seriesBasis, stageStatus, type EpisodeData, type SeriesData } from "@/lib/series/model";

const who = (name: string, looks: object[] = []) => ({ name, role: "lead", intro: "", personality: "", want: "", appearance: "", costume: "", voice: "", looks });
function setup(): { series: SeriesData; ep: EpisodeData } {
  let series = applySeriesJob(createSeries("하나와 몰리", "series", { episodeCount: 1 }), "sx_characters", {
    characters: [who("하나"), who("아빠"), who("몰리", [{ kind: "form", name: "독수리", description: "큰 독수리", where: "" }, { kind: "outfit", name: "우비", description: "", where: "" }])],
  });
  series = { ...series, characters: series.characters.map((c) => ({ ...c, sheetAssetId: `sheet-${c.name}` })) };
  let ep = applyEpisodeJob(createEpisode("s", 1, ""), "ep_scenes", { scenes: [{ intExt: "EXT", place: "숲", time: "낮", summary: "", seconds: 10 }] });
  const shot = (characters: string[], looks: object[] = []) => ({ size: "MS", angle: "eye", move: "static", lens: 35, seconds: 4, description: "선다", characters, assets: [], blocks: [], bearing: 0, moved: [], looks });
  ep = applyEpisodeJob(ep, "ep_shots", { cast: [{ name: "하나", body: "child", scale: 1 }], scenes: [{ scene: 1, set: [], staging: [], shots: [shot(["하나"]), shot(["하나", "아빠"])] }] }, {}, series);
  return { series, ep };
}
const id = (s: SeriesData, name: string) => s.characters.find((c) => c.name === name)!.id;
const put = (s: SeriesData, name: string, cm: number, assetId = "") => setSize(s, id(s, name), { cm, assetId });

describe("크기 비교", () => {
  it("lists each character and its forms (an outfit changes no height)", () => {
    expect(sizeItems(setup().series).map((i) => i.name)).toEqual(["하나", "아빠", "몰리", "몰리 — 독수리"]);
  });

  it("heights re-open no approval, and an earlier document reads as it did", () => {
    const { series } = setup();
    const before = approveStage(series, "characters");
    const after = put(before, "하나", 110, "sheet-하나");
    expect([basisOf(after, "characters"), seriesBasis(after), stageStatus(after, "characters")]).toEqual([basisOf(before, "characters"), seriesBasis(before), stageStatus(before, "characters")]);
    const old: Record<string, unknown> = { ...series };
    delete old.sizes;
    expect(parseSeries(old).sizes).toEqual({ of: {}, lineupAssetId: "" });
    expect(nextEpisode(after, "root", 2, true).sizes).toEqual(after.sizes);
    expect(seriesAssetIds({ ...after, sizes: { ...after.sizes, lineupAssetId: "row" } })).toContain("row");
  });

  it("the AI fills only what is empty, forms included", () => {
    const d = applySeriesJob(put(setup().series, "아빠", 182), "sx_heights", { heights: [{ character: "하나", form: "", cm: 112.4 }, { character: "아빠", form: "", cm: 170 }, { character: "몰리", form: "‘독수리’", cm: 260 }, { character: "몰리", form: "없는 것", cm: 9 }, { character: "누구", form: "", cm: 100 }] });
    const mol = d.characters[2];
    expect(sizeItems(d).map((i) => i.cm)).toEqual([112, 182, 0, 260]);
    expect(d.sizes.of[sizeKey(mol.id, mol.looks[0].id)].cm).toBe(260);
  });

  it("measures a line-up against one known height; figures of other pictures stay", () => {
    let d = setup().series;
    d = setSize(d, id(d, "아빠"), { cm: 180, assetId: "row", box: [0.5, 0.1, 0.2, 0.8] });
    d = setSize(d, id(d, "하나"), { assetId: "row", box: [0.1, 0.5, 0.2, 0.4] });
    d = setSize(d, id(d, "몰리"), { cm: 30, assetId: "sheet", box: [0, 0, 1, 1] });
    const m = measureLineup(d.sizes, id(d, "아빠"));
    expect([m.of[id(d, "하나")].cm, m.of[id(d, "아빠")].cm, m.of[id(d, "몰리")].cm]).toEqual([90, 180, 30]);
    // no height to start from
    expect(measureLineup(d.sizes, id(d, "하나"))).toBe(d.sizes);
  });

  it("only those in the sequence are compared: in words, and in a picture that comes last", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0], seq = sequencesOf(sc)[0];
    const bare = sequencePrompt(series, ep, sc, seq);
    expect(bare.prompt).not.toContain("RELATIVE HEIGHTS");
    let d = put(put(put(series, "하나", 110, "a"), "아빠", 180), "몰리", 25, "c");
    // one figure missing: words only
    expect(videoRequest(d, ep, sc, seq, "seedance_2_5").chart).toEqual([]);
    expect(videoRequest(d, ep, sc, seq, "seedance_2_5").built.prompt).toContain("아빠 is the tallest, 180 cm; 하나 is 110 cm, 61% of 아빠's height.");
    d = put(d, "아빠", 180, "b");
    const r = videoRequest(d, ep, sc, seq, "seedance_2_5");
    expect(r.chart.map((i) => i.name)).toEqual(["하나", "아빠"]);
    expect(r.built.refs.at(-1)).toMatchObject({ kind: "size", n: bare.refs.length + 1, assetId: LINEUP_PENDING });
    expect(r.built.prompt).toContain(`Image ${bare.refs.length + 1}: size chart. From left to right: 하나, 아빠`);
    expect(r.built.prompt).not.toContain("몰리");
    // what is sent reads as the preview did
    const plan = (lineups?: Record<string, string>) => episodeVideoPlan({ target: "sx_video", model: "seedance_2_5", resolution: "720p", sceneId: sc.id, seqIds: [seq.id], lineups }, d, ep).items[0];
    expect(plan({ [seq.id]: "pic" }).params.prompt).toBe(r.built.prompt);
    expect(plan({ [seq.id]: "pic" }).medias.at(-1)).toEqual({ assetId: "pic", role: "image_references" });
    expect(plan().medias).toHaveLength(bare.refs.length);
    // turned off: nothing about sizes
    const off = { ...ep, sendSizes: false };
    expect(videoRequest(d, off, sc, seq, "seedance_2_5").built.prompt).toBe(bare.prompt);
  });

  it("no room, or a start image alone: the picture stays out, the words go", () => {
    const { series, ep } = setup();
    const d = put(put(series, "하나", 110, "a"), "아빠", 180, "b");
    const sc = ep.scenes[0], seq = sequencesOf(sc)[0];
    const many = { ...d, assets: Array.from({ length: MAX_VIDEO_REFS.kling4_0 - 2 }, (_, i) => ({ id: `p${i}`, kind: "prop" as const, name: `물건${i}`, description: "", characterId: "", refAssetIds: [], imageAssetId: `pic${i}`, images: [] })) };
    const full = { ...sc, shots: sc.shots.map((s, i) => (i ? s : { ...s, assetIds: many.assets.map((a) => a.id) })) };
    const r = videoRequest(many as SeriesData, ep, full, sequencesOf(full)[0], "kling4_0");
    expect([r.chart.length, r.built.refs.length]).toEqual([0, 10]);
    expect(r.built.prompt).toContain("RELATIVE HEIGHTS");
    const keyed = { ...sc, clips: { [seq.id]: { takes: [], pick: "", keys: ["k"], key: "k", fix: "" } } };
    const k = videoRequest(d, ep, keyed, seq, "kling4_0");
    expect([k.chart.length, k.built.refs.map((x) => x.kind)]).toEqual([0, ["key"]]);
    expect(k.built.prompt).toContain("RELATIVE HEIGHTS");
  });

  it("a first frame compares who is in its first shot; the layout comes after the chart", () => {
    const { series, ep } = setup();
    const d = put(put(series, "하나", 110, "a"), "아빠", 180, "b");
    const sc = ep.scenes[0];
    expect(keyRequest(d, ep, sc, sequencesOf(sc)[0], "nano_banana_2_1", true).chart).toEqual([]);
    const both = { ...sc, shots: sc.shots.slice(1) };
    const r = keyRequest(d, ep, both, sequencesOf(both)[0], "nano_banana_2_1", true);
    const n = r.built.refs.length;
    expect(r.built.prompt).toContain(`Image ${n}: size chart`);
    expect(r.built.prompt).toContain(`Image ${n + 1}: a rough layout`);
    expect(keyframePrompt(d, ep, both, sequencesOf(both)[0]).prompt).toContain("RELATIVE HEIGHTS");
  });

  it("a form is compared in its own size", () => {
    const { series, ep } = setup();
    const mol = series.characters[2], eagle = mol.looks[0].id;
    const d = setSize(put(put(series, "하나", 110, "a"), "몰리", 25, "m"), sizeKey(mol.id, eagle), { cm: 300, assetId: "e" });
    const sc = { ...ep.scenes[0], shots: [{ ...ep.scenes[0].shots[0], characterIds: [id(d, "하나"), mol.id], looks: { [mol.id]: eagle } }] };
    expect(lineupOf(sequencePrompt(d, ep, sc, sequencesOf(sc)[0]).sizes).map((i) => [i.name, i.cm])).toEqual([["하나", 110], ["몰리 — 독수리", 300]]);
  });

  it("콘티 dummies stand as tall as the chart says", () => {
    const { series, ep } = setup();
    const d = put(series, "하나", 95);
    const f = { id: id(d, "하나"), name: "", x: 0, z: 0, rot: 0, head: 0, pose: "stand" as const, fly: 0 };
    const at = (cm?: number) => standHeight(actorsOf([f], [{ id: f.id, name: "하나", cm }], ep.dummies)[0]);
    expect(at(heightOf(d, f.id))).toBeCloseTo(0.95);
    expect(at()).toBeCloseTo(1.116);
  });

  it("cuts a figure from its blank background; white inside it stays", () => {
    const w = 40, h = 60, px = new Uint8ClampedArray(w * h * 4).fill(255);
    const dot = (x: number, y: number) => px.set([20, 20, 20, 255], (y * w + x) * 4);
    for (let y = 10; y < 50; y++) for (let x = 12; x < 28; x++) if (y < 13 || y > 46 || x < 15 || x > 24) dot(x, y);
    const mask = backgroundMask(px, w, h);
    expect([mask[0], mask[30 * w + 20]]).toEqual([1, 0]);
    expect(contentBounds(mask, w, h)).toEqual({ x: 12, y: 10, w: 16, h: 40 });
    expect(contentBounds(new Uint8Array(w * h).fill(1), w, h)).toBeNull();
    expect([gridStep(200), gridStep(40), gridStep(3000)]).toEqual([50, 5, 500]);
  });
});
