import { describe, expect, it } from "vitest";
import { BREATH_BLINK, CHANGE_DEF, MOVING_HOLDS, STUDIO_CONSTRAINTS, SEQ_MAX_SECONDS, sequencePrompt, sequencesOf, shotSpeechSeconds, speechSeconds } from "@/lib/series/acting";
import { approveEpStage, createEpisode, createSeries, editEpStage, epStageIssues, epStageStatus, parseEpisode, seriesBasis, type EpisodeData, type SeriesData } from "@/lib/series/model";
import { actingParts, mergeActing, openSequences, settleAll } from "@/lib/series/acting-parts";
import { episodeRequest } from "@/lib/series/run";
import { applyEpisodeJob, applySeriesJob, PLAN_OUT } from "@/lib/series/jobs";

function setup(): { series: SeriesData; ep: EpisodeData } {
  let series = createSeries("하나와 몰리", "series", { episodeCount: 1, episodeSeconds: 30 });
  series = applySeriesJob(series, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "씩씩함", want: "", appearance: "단발", costume: "", voice: "" }, { name: "아빠", role: "support", intro: "어른", personality: "겁 많음", want: "", appearance: "", costume: "", voice: "" }] });
  series = applySeriesJob(series, "sx_assets", { items: [{ kind: "location", name: "캠핑장", description: "숲속", character: "" }, { kind: "prop", name: "손전등", description: "노란 손전등", character: "" }] });
  series = { ...series, style: { ...series.style, prompt: "Soft 3D animation, rounded forms, warm palette" }, characters: series.characters.map((c, i) => (i ? c : { ...c, sheetAssetId: "sheet-hana", imageAssetId: "img-hana" })), assets: series.assets.map((a) => ({ ...a, imageAssetId: `pic-${a.name}` })) };
  let ep = createEpisode("s", 1, "");
  ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "캠핑장", time: "밤", summary: "길을 잃는다", seconds: 30 }] });
  ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 손전등을 켠다." }, { kind: "dialogue", character: "아빠", paren: "", text: "하나야… 어디 가니!" }, { kind: "dialogue", character: "하나", paren: "", text: "토끼를 봤어!" }] }] });
  const shot = (p: object) => ({ size: "MS", angle: "eye", move: "static", lens: 35, seconds: 4, description: "", characters: [], assets: [], blocks: [], bearing: 0, moved: [], ...p });
  ep = applyEpisodeJob(
    ep,
    "ep_shots",
    {
      cast: [],
      scenes: [{ scene: 1, set: [], staging: [{ name: "하나", x: -0.7, z: 0, rot: 90, pose: "stand" }, { name: "아빠", x: 0.7, z: 0, rot: -90, pose: "stand" }], shots: [
        shot({ size: "WS", seconds: 4, description: "밤의 캠핑장. 하나가 손전등을 켠다.", characters: ["하나", "아빠"], assets: ["손전등"], blocks: [1] }),
        shot({ size: "MCU", seconds: 2, move: "push_in", description: "아빠가 하나를 부른다.", characters: ["아빠"], blocks: [2] }),
        shot({ size: "CU", seconds: 3, description: "하나가 눈을 반짝인다.", characters: ["하나"], blocks: [3] }),
        shot({ size: "FS", seconds: 8, description: "하나가 숲으로 걸어간다.", characters: ["하나"] }),
      ] }],
    },
    {},
    series,
  );
  return { series, ep };
}
const acting = {
  summary: "쇼트 2의 대사가 쇼트 길이를 넘습니다.",
  scenes: [{
    scene: 1,
    sequences: [{ first: 1, setting: "A forest campsite at night, one lantern, cold blue moonlight", scene: "Hana has seen something in the dark and nothing will hold her back. This sequence is the birth of her dare", start: "Hana stands with the torch low in her screen-left hand, Dad a step behind her, both already breathing" }],
    shots: [
      { shot: 1, en: "Hana clicks the torch on at the edge of the dark campsite", ko: "하나가 숨을 들이쉬고 손전등을 켠다.", hold: "", cast: [{ name: "하나", state: "curious", signs: "chin forward, weight on her toes", change: "", action: "Standing with the torch low in her screen-left hand, she lifts it and clicks it on, leaning her whole body after the beam", face: "", delivery: "" }, { name: "없는 사람", state: "X", signs: "", change: "", action: "x", face: "", delivery: "" }] },
      { shot: 2, en: "Dad calls after her", ko: "아빠가 놀라 부른다.", hold: "", cast: [{ name: "아빠", state: "ALARMED", signs: "brows up, shoulders high", change: "snap", action: "To stop her, his screen-right hand shoots out on \"어디\"", face: "brows: both up, the screen-left one higher; lids: wide; eyes: locked on her; cheeks: tight", delivery: "raised, stress on \"어디\"" }] },
      { shot: 3, en: "Hana's eyes shine", ko: "하나의 눈이 빛난다.", hold: "She holds the grin, shoulders still rising with each breath", cast: [{ name: "하나", state: "DELIGHTED", signs: "cheeks lifted", change: "slow", action: "She turns her eyes first, then her head toward the trees", face: "brows: lifted; lids: soft; eyes: to the trees; cheeks: lifted", delivery: "normal, bright" }] },
    ],
  }],
};

describe("연기 설계, a request per sequence", () => {
  it("asks for one sequence, the open ones, or the whole scene", () => {
    const { series, ep } = setup();
    const id = ep.scenes[0].id;
    expect(actingParts(ep, { sceneIds: [id] }).map((p) => [p.no, p.first, p.shots])).toEqual([[1, 1, [1, 2, 3]], [2, 4, [4]]]);
    const d = applyEpisodeJob(ep, "ep_acting", acting, { sceneIds: [id] }, series);
    expect(actingParts(d, { sceneIds: [id], open: true }).map((p) => p.no)).toEqual([2]);
    expect(actingParts(d, { sceneIds: [id], seqId: d.scenes[0].shots[0].id }).map((p) => p.no)).toEqual([1]);
    expect(actingParts(d, {})).toEqual([]);
    const text = episodeRequest("ep_acting", d, 1, series, "", { sceneIds: [id] }, actingParts(d, { sceneIds: [id], open: true })[0]);
    expect(text).toContain("시퀀스 2(쇼트 4)의 연기만");
    expect(text).toContain("이미 설계한 연기: 아빠가 놀라 부른다.");
    expect(text.match(/← 이번에 설계할 시퀀스/g)).toHaveLength(1);
  });

  it("keeps what came back and names what did not; an answer cannot write outside its sequence", () => {
    const { series, ep } = setup();
    const parts = actingParts(ep, { sceneIds: [ep.scenes[0].id] });
    const half = mergeActing(parts, [acting as never, null]);
    expect(half.summary).toContain("시퀀스 2의 연기는 이번에 쓰지 못했습니다");
    expect(openSequences(applyEpisodeJob(ep, "ep_acting", half, { sceneIds: [ep.scenes[0].id] }, series).scenes[0])).toHaveLength(1);
    expect(mergeActing([parts[1]], [acting as never]).scenes).toEqual([]);
  });

  it("runs a few at a time and goes on past a failure", async () => {
    let now = 0;
    let most = 0;
    const r = await settleAll([1, 2, 3, 4, 5], 2, async (n) => {
      most = Math.max(most, ++now);
      await new Promise((f) => setTimeout(f, 2));
      now--;
      if (n === 2) throw new Error("x");
      return n;
    });
    expect(most).toBe(2);
    expect(r.map((x) => x.status === "fulfilled")).toEqual([true, false, true, true, true]);
  });
});

describe("연기·영상 프롬프트", () => {
  it("counts a line's pauses and tells when it will not fit its shot", () => {
    expect(speechSeconds("토끼를 봤어!")).toBe(1.1);
    // 8 syllables and one held pause
    expect(speechSeconds("하나야… 어디 가니!")).toBe(2.3);
    expect(speechSeconds("")).toBe(0);
    const { ep } = setup();
    expect(shotSpeechSeconds(ep.scenes[0], ep.scenes[0].shots[1])).toBe(2.8);
    expect(shotSpeechSeconds(ep.scenes[0], ep.scenes[0].shots[3])).toBe(0);
  });

  it("groups a scene's shots into sequences: by length, and where the team cuts", () => {
    const { ep } = setup();
    const sc = ep.scenes[0];
    // 4 + 2 + 3 = 9 s; the 8 s shot would pass the clip's length
    expect(sequencesOf(sc).map((q) => [q.first, q.shots.length, q.seconds])).toEqual([[0, 3, 9], [3, 1, 8]]);
    expect(SEQ_MAX_SECONDS).toBe(15);
    const cut = { ...sc, shots: sc.shots.map((sh, i) => (i === 1 ? { ...sh, seqBreak: true } : sh)) };
    expect(sequencesOf(cut).map((q) => q.shots.length)).toEqual([1, 3]);
    expect(sequencesOf(cut)[1].id).toBe(sc.shots[1].id);
  });

  it("the acting answer goes onto the shots and the sequences it names; unknown people are dropped", () => {
    expect(PLAN_OUT.ep_acting.safeParse(acting).success).toBe(true);
    const { series, ep } = setup();
    const d = applyEpisodeJob(ep, "ep_acting", acting, { sceneIds: [ep.scenes[0].id] }, series);
    const sc = d.scenes[0];
    expect(sc.shots[0].acting.cast).toHaveLength(1);
    expect(sc.shots[0].acting.cast[0]).toMatchObject({ characterId: series.characters[0].id, state: "curious" });
    expect(sc.shots[1].acting.cast[0].change).toBe("snap");
    expect(sc.shots[3].acting.cast).toEqual([]);
    expect(sc.seqs[sc.shots[0].id].scene).toContain("birth of her dare");
    // the last shot is still without acting
    expect(openSequences(sc).map((q) => q.first)).toEqual([3]);
    expect(parseEpisode(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it("builds a sequence's prompt: references, timed shots with their acting and lines, the studio's fixed lines", () => {
    const { series, ep } = setup();
    const d = applyEpisodeJob(ep, "ep_acting", acting, {}, series);
    const sc = d.scenes[0];
    const [first, second] = sequencesOf(sc);
    const r = sequencePrompt(series, d, sc, first);
    expect(r.refs.map(({ n, kind, name, assetId }) => ({ n, kind, name, assetId }))).toEqual([
      { n: 1, kind: "character", name: "하나", assetId: "sheet-hana" },
      { n: 2, kind: "location", name: "캠핑장", assetId: "pic-캠핑장" },
      { n: 3, kind: "prop", name: "손전등", assetId: "pic-손전등" },
    ]);
    expect(r.warnings.join("\n")).toContain("아빠: 캐릭터 시트나 기준 그림이 없습니다");
    expect(r.warnings.join("\n")).toContain("쇼트 2: 대사에 약 2.8초가 필요한데 쇼트는 2.0초입니다");
    expect(r.designed).toBe(true);
    const p = r.prompt;
    expect(p.startsWith("16:9 animated sequence, 3 shots, 9.0 seconds in all. Hard cut exactly at each listed time")).toBe(true);
    expect(p).toContain("- Image 1: 하나, character design sheet.");
    expect(p).toContain("SETTING: A forest campsite at night, one lantern, cold blue moonlight.");
    expect(p).toContain("THE SCENE: Hana has seen something");
    expect(p).toContain("FIRST FRAME: Hana stands with the torch low");
    expect(p).toContain("[0.0–4.0s] Shot 1: wide shot, eye level, locked-off static camera, normal lens. Hana clicks the torch on at the edge of the dark campsite.");
    expect(p).toContain("In frame: 하나, 아빠.");
    expect(p).toContain("Layout: 하나 at left of centre, standing, facing screen right; 아빠 at right of centre, standing, facing screen left.");
    expect(p).toContain("하나: CURIOUS (chin forward, weight on her toes). Standing with the torch low");
    expect(p).toContain("[4.0–6.0s] Shot 2: medium close-up, eye level, slow push-in, normal lens. Dad calls after her.");
    expect(p).toContain("In frame: 아빠 (only).");
    expect(p).toContain("Same place and moment as the shot before, another angle; poses, hands and props carry over the cut.");
    expect(p).toContain('아빠: ALARMED (brows up, shoulders high). SNAP CHANGE. To stop her, his screen-right hand shoots out on "어디". Face: brows: both up');
    expect(p).toContain('아빠 says (raised, stress on "어디"): "하나야… 어디 가니!"');
    expect(p).toContain("Moving hold: She holds the grin, shoulders still rising with each breath.");
    expect(p).toContain(BREATH_BLINK);
    expect(p).toContain(MOVING_HOLDS);
    expect(p).toContain(CHANGE_DEF.snap);
    expect(p).toContain(CHANGE_DEF.slow);
    expect(p).toContain("The lines are spoken exactly as written, in Korean");
    expect(p).toContain("STYLE: Soft 3D animation, rounded forms, warm palette.");
    expect(p.endsWith(STUDIO_CONSTRAINTS)).toBe(true);
    // the acting comes before the fixed lines, the constraints last
    expect(p.indexOf("SHOTS:")).toBeLessThan(p.indexOf("FACE AND BODY:"));
    // a shot without a design goes with its description, and says so
    const lone = sequencePrompt(series, d, sc, second);
    expect(lone.designed).toBe(false);
    expect(lone.prompt).toContain("One continuous shot, no cuts.");
    expect(lone.prompt).toContain("하나가 숲으로 걸어간다.");
    expect(lone.prompt).toContain("No dialogue.");
    expect(lone.prompt).not.toContain("SNAP CHANGE");
    expect(lone.warnings.join()).toContain("연기 설계가 없는 쇼트가 있습니다");
  });

  it("is the episode's fourth stage: it follows the shots, and a changed shot asks for another look", () => {
    const { series, ep } = setup();
    const mark = seriesBasis(series);
    let d = ep;
    for (const st of ["scenes", "script", "shots"] as const) d = approveEpStage(d, st, mark);
    expect(d.approvedThrough).toBe(2);
    expect(epStageIssues(d, "acting", mark, []).join()).toContain("S#1: 연기 설계가 없는 쇼트가 4개 있습니다.");
    d = applyEpisodeJob(d, "ep_acting", acting, {}, series);
    expect(epStageStatus(d, "acting", mark)).toBe("draft");
    expect(epStageStatus(d, "shots", mark)).toBe("approved");
    d = approveEpStage(d, "acting", mark);
    expect(d.approvedThrough).toBe(3);
    const changed = editEpStage(d, "shots", (x) => ({ ...x, scenes: x.scenes.map((sc) => ({ ...sc, shots: sc.shots.map((sh, i) => (i ? sh : { ...sh, description: "다른 쇼트" })) })) }));
    expect(epStageStatus(changed, "acting", mark)).toBe("recheck");
    const board = editEpStage(d, "board", (x) => ({ ...x, dummies: {} }));
    expect(epStageStatus(board, "acting", mark)).toBe("approved");
  });
});

describe("함께 말하는 대사", () => {
  it("goes to the video model as two people speaking together, each with their voice", () => {
    const { series: base, ep: e } = setup();
    const series = { ...base, characters: base.characters.map((c) => ({ ...c, voiceSampleAssetId: `v-${c.name}` })) };
    const ep = { ...e, scenes: e.scenes.map((s) => ({ ...s, blocks: s.blocks.map((b, i) => (i === 1 ? { ...b, character: "하나 / 아빠" } : b)) })) };
    const sc = ep.scenes[0];
    const out = sequencePrompt(series, ep, sc, sequencesOf(sc)[0], { voices: true });
    expect(out.prompt).toContain("하나 and 아빠 say together");
    expect(out.warnings.join()).not.toContain("목소리 샘플이 없는");
  });
});
