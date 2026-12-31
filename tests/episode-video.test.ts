import { describe, expect, it } from "vitest";
import { keyframePrompt, reviewTimes, sequencePrompt, sequencesOf } from "@/lib/series/acting";
import { reviewRequest } from "@/lib/series/run";
import { EpisodeSchema, MAX_KEYS, addKey, addTake, approveEpStage, createEpisode, createSeries, epStageIssues, epStageStatus, parseEpisode, pickedClips, sceneSeqIds, seriesBasis, textMark, type EpisodeData, type SeriesData } from "@/lib/series/model";
import { PLAN_OUT, applyEpisodeJob, applySeriesJob } from "@/lib/series/jobs";
import { clipSeconds, episodeVideoPlan, seriesResolution, seriesVideoChoice, SERIES_VIDEO_MODELS, seriesResolutions } from "@/lib/higgsfield/episode-plan";
import { VIDEO_MODELS } from "@/lib/higgsfield/models";

function setup(format: "series" | "shorts" = "series"): { series: SeriesData; ep: EpisodeData } {
  let series = createSeries("하나와 몰리", format, { episodeCount: 1, episodeSeconds: 30 });
  series = applySeriesJob(series, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "씩씩함", want: "", appearance: "단발", costume: "", voice: "" }, { name: "아빠", role: "support", intro: "어른", personality: "겁 많음", want: "", appearance: "", costume: "", voice: "" }] });
  series = applySeriesJob(series, "sx_assets", { items: [{ kind: "location", name: "캠핑장", description: "숲속", character: "" }, { kind: "prop", name: "손전등", description: "노란 손전등", character: "" }] });
  series = {
    ...series,
    style: { ...series.style, prompt: "Soft 3D animation" },
    characters: series.characters.map((c, i) => (i ? { ...c, imageAssetId: "img-dad" } : { ...c, sheetAssetId: "sheet-hana", voiceSampleAssetId: "voice-hana" })),
    assets: series.assets.map((a) => ({ ...a, imageAssetId: `pic-${a.name}` })),
  };
  let ep = createEpisode("s", 1, "");
  ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "캠핑장", time: "밤", summary: "길을 잃는다", seconds: 30 }] });
  ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 손전등을 켠다." }, { kind: "dialogue", character: "아빠", paren: "", text: "하나야!" }, { kind: "dialogue", character: "하나", paren: "", text: "토끼를 봤어!" }] }] });
  const shot = (p: object) => ({ size: "MS", angle: "eye", move: "static", lens: 35, seconds: 4, description: "", characters: [], assets: [], blocks: [], bearing: 0, moved: [], ...p });
  ep = applyEpisodeJob(
    ep,
    "ep_shots",
    {
      cast: [],
      scenes: [{ scene: 1, set: [], staging: [], shots: [
        shot({ size: "WS", seconds: 4, description: "하나가 손전등을 켠다.", characters: ["하나", "아빠"], assets: ["손전등"], blocks: [1] }),
        shot({ size: "MCU", seconds: 3.5, description: "아빠가 부른다.", characters: ["아빠"], blocks: [2] }),
        shot({ size: "CU", seconds: 3, description: "하나가 대답한다.", characters: ["하나"], blocks: [3] }),
        shot({ size: "FS", seconds: 9, description: "하나가 숲으로 걸어간다.", characters: ["하나"] }),
        shot({ size: "CU", seconds: 2, description: "손전등 불빛.", assets: ["손전등"] }),
      ] }],
    },
    {},
    series,
  );
  return { series, ep };
}

describe("영상 생성: what is sent for a sequence", () => {
  it("one clip per sequence: the acting prompt, the references in the prompt's order, the format's shape", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const seqs = sequencesOf(sc);
    expect(seqs.map((q) => q.shots.length)).toEqual([3, 2]);
    expect(sceneSeqIds(sc)).toEqual(seqs.map((q) => q.id));
    const p = episodeVideoPlan({ target: "sx_video", model: "happy_wan", resolution: "720p", sceneId: sc.id, seqIds: [seqs[0].id] }, series, ep);
    expect(p.kind).toBe("hf_sx_video");
    expect(p.tool).toBe("generate_video_batch");
    expect(p.padTo).toBe("16:9");
    expect(p.items).toHaveLength(1);
    const it0 = p.items[0];
    const built = sequencePrompt(series, ep, sc, seqs[0]);
    expect(it0.params).toMatchObject({ model: "happy_wan", mode: "generate", aspect_ratio: "16:9", duration: 11, resolution: "720p", prompt: built.prompt });
    // 10.5 s of shots → an 11 s clip
    expect(it0.medias).toEqual([
      { assetId: "sheet-hana", role: "image_references" },
      { assetId: "img-dad", role: "image_references" },
      { assetId: "pic-캠핑장", role: "image_references" },
      { assetId: "pic-손전등", role: "image_references" },
    ]);
    expect(it0.meta).toMatchObject({ sceneId: sc.id, seqId: seqs[0].id, mark: textMark(built.prompt), duration: 11 });
    expect(it0.label).toContain("S#01-C01–C03");
  });

  it("several sequences and takes in one request, each with its own length; a vertical series is 9:16", () => {
    const { series, ep } = setup("shorts");
    const sc = ep.scenes[0];
    const ids = sceneSeqIds(sc);
    const p = episodeVideoPlan({ target: "sx_video", model: "kling4_0", resolution: "1080p", sceneId: sc.id, seqIds: ids, count: 2 }, series, ep);
    expect(p.items.map((i) => i.params.duration)).toEqual([11, 11, 11, 11]);
    expect(p.items[0].params).toMatchObject({ model: "kling4_0", mode: "reference-to-video", aspect_ratio: "9:16" });
    expect(p.padTo).toBe("9:16");
    expect(p.items[0].meta.seqId).toBe(ids[0]);
    expect(p.items[2].meta.seqId).toBe(ids[1]);
  });

  it("refuses what the model cannot make", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const ids = sceneSeqIds(sc);
    const spec = { target: "sx_video" as const, model: "happy_wan", resolution: "720p", sceneId: sc.id, seqIds: [ids[0]] };
    expect(() => episodeVideoPlan({ ...spec, model: "minimax_h3" }, series, ep)).toThrow("지원하지 않는 영상 모델");
    expect(() => episodeVideoPlan({ ...spec, resolution: "draft" }, series, ep)).toThrow("해상도");
    expect(() => episodeVideoPlan({ ...spec, seqIds: ["gone"] }, series, ep)).toThrow("시퀀스가 바뀌었습니다");
    expect(() => episodeVideoPlan({ ...spec, sceneId: "x" }, series, ep)).toThrow("씬을 찾을 수 없습니다");
    expect(() => episodeVideoPlan({ ...spec, seqIds: ids, count: 4 }, series, ep)).not.toThrow();
    expect(() => episodeVideoPlan({ ...spec, seqIds: [...ids, ...ids.map((x) => x)], count: 4 }, series, ep)).not.toThrow(); // duplicates count once
    // a very short sequence is made at the model's shortest length
    expect(clipSeconds(VIDEO_MODELS.happy_wan, 1.2)).toBe(2);
    expect(clipSeconds(VIDEO_MODELS.kling4_0, 2)).toBe(3);
    expect(clipSeconds(VIDEO_MODELS.kling4_0, 12)).toBe(12);
    expect(seriesResolutions(VIDEO_MODELS.seedance_2_5).map((r) => r.key)).not.toContain("draft");
    // the four choices; Happy Wan 720p unless the team picked another, also for an episode set to a model no longer offered
    expect(SERIES_VIDEO_MODELS.flatMap((k) => seriesResolutions(VIDEO_MODELS[k]).map((r) => `${k} ${r.key}`))).toEqual(["happy_wan 720p", "happy_wan 1080p", "kling4_0 720p", "kling4_0 1080p", "magi_2_5 1080p"]);
    expect(seriesVideoChoice({ videoModel: "", videoRes: "" })).toEqual({ model: "happy_wan", resolution: "720p" });
    expect(seriesVideoChoice({ videoModel: "seedance_2_5", videoRes: "1080p" })).toEqual({ model: "happy_wan", resolution: "720p" });
    expect(seriesVideoChoice({ videoModel: "kling4_0", videoRes: "1080p" })).toEqual({ model: "kling4_0", resolution: "1080p" });
    const magi = episodeVideoPlan({ ...spec, model: "magi_2_5", resolution: "1080p" }, series, { ...ep, videoVoices: true }).items[0];
    expect(magi.params).toMatchObject({ model: "magi_2_5", mode: "omni_reference", resolution: "1080p", duration: 11 });
    expect(magi.medias.map((m) => m.role)).toEqual(["image_references", "image_references", "image_references", "image_references", "audio_references"]);
    expect(() => episodeVideoPlan({ ...spec, model: "magi_2_5" }, series, ep)).toThrow("해상도");
    expect(() => episodeVideoPlan({ ...spec, model: "seedance_2_5" }, series, ep)).toThrow("지원하지 않는 영상 모델");
    expect(seriesResolution(VIDEO_MODELS.kling4_0, "")).toBe("720p");
    expect(seriesResolution(VIDEO_MODELS.kling4_0, "1080p")).toBe("1080p");
  });

  it("voice samples go as audio references only when turned on, to the model that takes them", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const id = sceneSeqIds(sc)[0];
    const spec = { target: "sx_video" as const, model: "happy_wan", resolution: "720p", sceneId: sc.id, seqIds: [id] };
    const off = episodeVideoPlan(spec, series, ep).items[0];
    expect(off.medias.some((m) => m.role === "audio_references")).toBe(false);
    expect(String(off.params.prompt)).not.toContain("Voice references");
    const on = episodeVideoPlan(spec, series, { ...ep, videoVoices: true }).items[0];
    expect(on.medias.at(-1)).toEqual({ assetId: "voice-hana", role: "audio_references" });
    expect(String(on.params.prompt)).toContain("- Audio 1: the voice of 하나.");
    // 아빠 speaks too, but has no sample
    expect(sequencePrompt(series, ep, sc, sequencesOf(sc)[0], { voices: true }).warnings.join(" ")).toContain("목소리 샘플이 없는 인물이 말합니다: 아빠");
    const kling = episodeVideoPlan({ ...spec, model: "kling4_0" }, series, { ...ep, videoVoices: true }).items[0];
    expect(kling.medias.some((m) => m.role === "audio_references")).toBe(false);
  });
});

describe("영상 생성: takes and the stage", () => {
  const take = (assetId: string) => ({ assetId, model: "happy_wan", resolution: "720p", seconds: 11, mark: "m", at: "", note: "" });
  it("the first take is picked; later ones wait; the same clip is not added twice", () => {
    const { ep } = setup();
    const sc = ep.scenes[0];
    const [a, b] = sceneSeqIds(sc);
    let d = addTake(ep, sc.id, a, take("v1"));
    d = addTake(d, sc.id, a, take("v2"));
    d = addTake(d, sc.id, a, take("v2"));
    expect(d.scenes[0].clips[a]).toMatchObject({ pick: "v1" });
    expect(d.scenes[0].clips[a].takes.map((t) => t.assetId)).toEqual(["v1", "v2"]);
    expect(pickedClips(d)).toEqual([{ sceneIndex: 0, seqId: a, assetId: "v1" }]);
    d = addTake(d, sc.id, b, take("v3"));
    expect(pickedClips(d).map((p) => p.assetId)).toEqual(["v1", "v3"]);
    expect(parseEpisode(JSON.parse(JSON.stringify(d))).scenes[0].clips[b].pick).toBe("v3");
    // an older document has no clips
    const old = JSON.parse(JSON.stringify(ep));
    delete old.scenes[0].clips;
    delete old.approved.video;
    expect(parseEpisode(old).scenes[0].clips).toEqual({});
  });

  it("the stage is approved when every sequence has a picked take, and re-opens when a pick changes", () => {
    const { series, ep } = setup();
    const mark = seriesBasis(series);
    let d = ep;
    for (const st of ["scenes", "script", "shots", "acting"] as const) d = approveEpStage(d, st, mark);
    const sc = d.scenes[0];
    const [a, b] = sceneSeqIds(sc);
    expect(epStageStatus(d, "video", mark)).toBe("empty");
    expect(epStageIssues(d, "video", mark, []).join(" ")).toContain("채택한 테이크가 없는 시퀀스가 2개");
    d = addTake(d, sc.id, a, take("v1"));
    expect(epStageStatus(d, "video", mark)).toBe("draft");
    d = addTake(d, sc.id, b, take("v2"));
    expect(epStageIssues(d, "video", mark, [])).toEqual([]);
    d = approveEpStage(d, "video", mark);
    expect(epStageStatus(d, "video", mark)).toBe("approved");
    expect(d.approvedThrough).toBe(4);
    // a take that is only added changes nothing; another pick does
    const more = addTake(d, sc.id, a, take("v9"));
    expect(epStageStatus(more, "video", mark)).toBe("approved");
    const other = { ...more, scenes: more.scenes.map((x) => ({ ...x, clips: { ...x.clips, [a]: { ...x.clips[a], pick: "v9" } } })) };
    expect(epStageStatus(other, "video", mark)).toBe("recheck");
  });
});

describe("AI 검수: stills of a take against the shot list", () => {
  const take = (assetId: string) => ({ assetId, model: "happy_wan", resolution: "720p", seconds: 11, mark: "m", at: "", note: "" });
  it("stills: two per shot, inside the clip; one per shot when there are many", () => {
    const { ep } = setup();
    const [q1, q2] = sequencesOf(ep.scenes[0]);
    expect(reviewTimes(q1, 11)).toEqual([
      { shot: 1, at: 1.2 }, { shot: 1, at: 3.4 },
      { shot: 2, at: 5.05 }, { shot: 2, at: 6.98 },
      { shot: 3, at: 8.4 }, { shot: 3, at: 10.05 },
    ]);
    // the second sequence starts at the scene's fourth shot; a clip shorter than planned keeps the stills inside it
    expect(reviewTimes(q2, 10).map((x) => x.shot)).toEqual([4, 4, 5, 5]);
    expect(Math.max(...reviewTimes(q2, 10).map((x) => x.at))).toBeLessThanOrEqual(9.9);
    const many = { ...q1, shots: Array.from({ length: 6 }, () => ({ ...q1.shots[0], seconds: 2 })) };
    expect(reviewTimes(many, 12)).toHaveLength(6);
  });

  it("the request shows the references first, then the stills, and lists what each shot should show", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const [a] = sceneSeqIds(sc);
    const d = addTake(ep, sc.id, a, take("v1"));
    const input = { sceneIds: [sc.id], seqId: a, takeId: "v1", frames: [{ assetId: "f1", shot: 1, at: 1.2 }, { assetId: "f2", shot: 2, at: 5.05 }] };
    const r = reviewRequest(d, series, input);
    expect(r.items.map((i) => i.assetId)).toEqual(["sheet-hana", "img-dad", "pic-캠핑장", "pic-손전등", "f1", "f2"]);
    expect(r.items[0].label).toContain("캐릭터 하나");
    expect(r.items[4].label).toBe("[테이크의 장면 — 쇼트 1, 영상의 1.2초]");
    expect(r.text).toContain("쇼트 2 (4~7.5초): 바스트");
    expect(r.text).toContain("화면에 있어야 하는 인물: 아빠");
    expect(r.text).toContain("대사하는 인물: 아빠");
    expect(r.text).toContain("소리, 대사, 입 모양");
    expect(() => reviewRequest(d, series, { ...input, takeId: "gone" })).toThrow("검수할 테이크를 찾을 수 없습니다");
    expect(() => reviewRequest(d, series, { ...input, frames: [] })).toThrow("장면이 없습니다");
  });

  it("the answer is kept with its take; its correction goes into the next take's prompt", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const [a] = sceneSeqIds(sc);
    let d = addTake(addTake(ep, sc.id, a, take("v1")), sc.id, a, take("v2"));
    const out = { verdict: "fix", summary: "아빠의 옷 색이 2번 쇼트에서 달라졌습니다.", shots: [{ shot: 1, ok: true, note: "좋음" }, { shot: 2, ok: false, note: "아빠의 재킷이 파란색으로 바뀜" }], fix: "In shot 2, Dad wears the green jacket of image 2." };
    expect(PLAN_OUT.ep_review.safeParse(out).success).toBe(true);
    d = applyEpisodeJob(d, "ep_review", out, { sceneIds: [sc.id], seqId: a, takeId: "v2" }, series);
    const c = d.scenes[0].clips[a];
    expect(c.takes[0].review.verdict).toBe("");
    expect(c.takes[1].review).toMatchObject({ verdict: "fix", fix: out.fix });
    expect(c.takes[1].review.shots[1]).toEqual({ shot: 2, ok: false, note: "아빠의 재킷이 파란색으로 바뀜" });
    expect(c.pick).toBe("v1");
    // a take that is gone: nothing changes
    expect(applyEpisodeJob(d, "ep_review", out, { sceneIds: [sc.id], seqId: a, takeId: "gone" }, series)).toEqual(d);
    // "ok" carries no correction
    const ok = applyEpisodeJob(d, "ep_review", { ...out, verdict: "ok" }, { sceneIds: [sc.id], seqId: a, takeId: "v1" }, series);
    expect(ok.scenes[0].clips[a].takes[0].review).toMatchObject({ verdict: "ok", fix: "" });
    // the team puts the correction into the sequence: the next prompt carries it, and older takes show as made before it
    const before = sequencePrompt(series, d, d.scenes[0], sequencesOf(d.scenes[0])[0]).prompt;
    const fixed = { ...d, scenes: d.scenes.map((x) => ({ ...x, clips: { ...x.clips, [a]: { ...x.clips[a], fix: out.fix } } })) };
    const after = sequencePrompt(series, fixed, fixed.scenes[0], sequencesOf(fixed.scenes[0])[0]).prompt;
    expect(before).not.toContain("CORRECTIONS");
    expect(after).toContain("CORRECTIONS (an earlier take got these wrong; get them right this time): In shot 2, Dad wears the green jacket of image 2.");
    expect(after.indexOf("CORRECTIONS")).toBeGreaterThan(after.indexOf("SHOTS:"));
    expect(textMark(after)).not.toBe(textMark(before));
    expect(parseEpisode(JSON.parse(JSON.stringify(fixed))).scenes[0].clips[a].fix).toBe(out.fix);
  });
});

describe("키프레임(선택): the first frame as a picture, then the video from it", () => {
  it("the picture request: same references, the shot's first moment, the 콘티 as the last picture", () => {
    const { series, ep } = setup();
    const sc = ep.scenes[0];
    const seq = sequencesOf(sc)[0];
    const built = keyframePrompt(series, ep, sc, seq, { layout: true });
    expect(built.aspect).toBe("16:9");
    expect(built.prompt).toContain("very first frame");
    expect(built.prompt).toContain(`Image ${built.refs.length + 1}: a rough layout`);
    expect(keyframePrompt(series, ep, sc, seq).prompt).not.toContain("rough layout");
    const p = episodeVideoPlan({ target: "sx_key", model: "nano_banana_2_1", sceneId: sc.id, seqId: seq.id, count: 2, layoutAssetId: "conti-1" }, series, ep);
    expect(p.kind).toBe("hf_sx_key");
    expect(p.tool).toBe("generate_image_batch");
    expect(p.items).toHaveLength(2);
    expect(p.items[0].params).toMatchObject({ model: "nano_banana_2_1", aspect_ratio: "16:9", prompt: built.prompt });
    expect(p.items[0].medias.map((m) => m.assetId)).toEqual([...built.refs.map((r) => r.assetId), "conti-1"]);
    expect(p.items[0].meta).toMatchObject({ sceneId: sc.id, seqId: seq.id });
    expect(() => episodeVideoPlan({ target: "sx_key", model: "seedance_2_5", sceneId: sc.id, seqId: seq.id }, series, ep)).toThrow();
  });

  it("the first picture made is used; picking another or none is kept; the list is capped", () => {
    const { ep } = setup();
    const sc = ep.scenes[0];
    const id = sequencesOf(sc)[0].id;
    let d = addKey(ep, sc.id, id, "k1");
    expect(d.scenes[0].clips[id]).toMatchObject({ keys: ["k1"], key: "k1" });
    d = addKey(d, sc.id, id, "k2");
    expect(d.scenes[0].clips[id]).toMatchObject({ keys: ["k1", "k2"], key: "k1" });
    expect(addKey(d, sc.id, id, "k2")).toEqual(d);
    // the team chose to go without: a new candidate does not switch it back on
    d = { ...d, scenes: d.scenes.map((s) => ({ ...s, clips: { ...s.clips, [id]: { ...s.clips[id], key: "" } } })) };
    d = addKey(d, sc.id, id, "k3");
    expect(d.scenes[0].clips[id].key).toBe("");
    for (let i = 4; i < 14; i++) d = addKey(d, sc.id, id, `k${i}`);
    expect(d.scenes[0].clips[id].keys).toHaveLength(MAX_KEYS);
    expect(EpisodeSchema.safeParse(d).success).toBe(true);
  });

  it("Happy Wan takes the keyframe as picture 1 among the references; Kling as the start image alone", () => {
    const { series, ep } = setup();
    const sc0 = ep.scenes[0];
    const seq = sequencesOf(sc0)[0];
    const d = addKey(ep, sc0.id, seq.id, "key-1");
    const sc = d.scenes[0];
    const plain = sequencePrompt(series, d, sc, seq);
    const ref = sequencePrompt(series, d, sc, seq, { key: "ref" });
    expect(ref.refs[0]).toMatchObject({ n: 1, kind: "key", assetId: "key-1" });
    expect(ref.refs).toHaveLength(plain.refs.length + 1);
    expect(ref.prompt).toContain("Image 1");
    const a = episodeVideoPlan({ target: "sx_video", model: "happy_wan", resolution: "720p", sceneId: sc.id, seqIds: [seq.id] }, series, d).items[0];
    expect(a.params).toMatchObject({ mode: "generate", prompt: ref.prompt });
    expect(a.medias[0]).toEqual({ assetId: "key-1", role: "image_references" });
    expect(a.medias).toHaveLength(plain.refs.length + 1);
    const b = episodeVideoPlan({ target: "sx_video", model: "kling4_0", resolution: "720p", sceneId: sc.id, seqIds: [seq.id] }, series, d).items[0];
    expect(b.params).toMatchObject({ mode: "image-to-video" });
    expect(b.medias).toEqual([{ assetId: "key-1", role: "start_image" }]);
    expect(String(b.params.prompt)).not.toMatch(/Image [2-9]/);
    // without a keyframe nothing changes
    const c = episodeVideoPlan({ target: "sx_video", model: "kling4_0", resolution: "720p", sceneId: sc0.id, seqIds: [seq.id] }, series, ep).items[0];
    expect(c.params).toMatchObject({ mode: "reference-to-video", prompt: plain.prompt });
  });
});
