import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import {
  STAGES,
  approveStage,
  blockSeconds,
  createEpisode,
  createSeries,
  docKind,
  editStage,
  epStageIssues,
  epStageStatus,
  approveEpStage,
  editEpStage,
  episodeSlots,
  fmtSeconds,
  newId,
  parseSeries,
  readSeries,
  addAssetPicture,
  setVoiceSample,
  addCharacterPicture,
  addStyleSample,
  seriesAssetIds,
  seriesBasis,
  stageIssues,
  stageStatus,
  type SeriesData,
} from "@/lib/series/model";
import { applyEpisodeJob, applySeriesJob, nextScriptBatch, PLAN_OUT } from "@/lib/series/jobs";
import { docxText, fileText } from "@/lib/series/import-text";
import { seriesContext } from "@/lib/series/run";
import { assetPrompt, characterPrompt, seriesPlan, styleSamplePrompt, voiceRequest } from "@/lib/higgsfield/series-plan";
import { parseVoices } from "@/lib/higgsfield/voices";
import { creditsIn } from "@/lib/higgsfield/gen";
import { createProjectData } from "@/lib/domain/project";

/** 시리즈 애니메이션 제작 (2026-12-17): idea → logline → world → plan → characters, then every episode's scenes and script. */
function planned(): SeriesData {
  let d = createSeries("하나와 몰리", "series", { episodeCount: 2, episodeSeconds: 420 });
  d = applySeriesJob(d, "sx_ideas", { ideas: [{ title: "캠핑 소동", pitch: "겁 많은 아빠가 숲에서 길을 잃은 딸을 찾는다.", hook: "애벌레에 비명을 지르는 아빠", target: "4~7세와 부모", tags: ["가족", "모험"] }] });
  d = editStage(d, "idea", (x) => ({ ...x, ideaId: x.ideas[0].id }));
  d = applySeriesJob(d, "sx_loglines", { loglines: [{ text: "겁 많은 아빠가 딸을 구하러 폭우 치는 숲에 들어간다.", protagonist: "아빠", goal: "딸을 찾는다", obstacle: "벌레와 뱀", stakes: "딸의 믿음" }] });
  d = editStage(d, "logline", (x) => ({ ...x, loglineId: x.loglines[0].id }));
  d = applySeriesJob(d, "sx_world", { world: { summary: "유리 공예의 섬", era: "현대", place: "무라노 섬", language: "한국어", life: "", look: "파스텔 집", rules: ["몰리는 양말이다"], taboos: ["욕설"], tone: "포근함" } });
  d = applySeriesJob(d, "sx_plan", { synopsis: "캠핑을 간 가족이 숲에서 소동을 겪는다." });
  d = applySeriesJob(d, "sx_style", { description: "굵은 외곽선과 파스텔 평면 채색", prompt: "2D cel animation, bold rounded outlines, flat pastel colours" });
  d = applySeriesJob(d, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "씩씩함", want: "모험", appearance: "단발머리", costume: "노란 우비", voice: "또랑또랑" }, { name: "아빠", role: "support", intro: "유리 공예가", personality: "겁이 많음", want: "딸의 영웅", appearance: "마른 체형", costume: "체크 셔츠", voice: "다정함" }] });
  return d;
}
const approveAll = (d: SeriesData) => STAGES.reduce((x, s) => approveStage(x, s), d);

describe("시리즈 기획", () => {
  it("a new series starts empty, with the format's length and nothing approved", () => {
    const d = createSeries("새 작품", "shorts");
    expect(d.episodeCount).toBe(10);
    expect(d.episodeSeconds).toBe(90);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("empty"));
    expect(d.approvedThrough).toBe(-1);
    expect(stageIssues(d, "idea")).toEqual(["아이디어를 하나 채택하세요."]);
    // what the database reads for the list
    expect(parseSeries(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(docKind(d)).toBe("series");
    expect(docKind(createProjectData("장면"))).toBe("scene");
    expect(readSeries({ schema: "series", episodeCount: "many" }).recovered).toBe(true);
  });

  it("AI candidates are added and one is adopted; a stage that is one thing is replaced", () => {
    let d = planned();
    expect(d.ideas).toHaveLength(1);
    d = applySeriesJob(d, "sx_ideas", { ideas: [{ title: "다른 안", pitch: "p", hook: "h", target: "t", tags: [] }] });
    expect(d.ideas.map((i) => i.title)).toEqual(["다른 안", "캠핑 소동"]);
    expect(d.ideaId).toBe(d.ideas[1].id);
    expect(d.world.rules).toEqual(["몰리는 양말이다"]);
    expect(d.synopsis).toBe("캠핑을 간 가족이 숲에서 소동을 겪는다.");
    expect(d.characters.map((c) => c.role)).toEqual(["lead", "support"]);
    expect(STAGES.flatMap((s) => stageIssues(approveAll(d), s))).toEqual([]);
  });

  it("stages are approved in order, and a later stage asks to be checked again when an earlier one changes", () => {
    let d = planned();
    expect(stageIssues(d, "logline").at(-1)).toBe("먼저 앞 단계를 승인하세요: 아이디어.");
    d = approveAll(d);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
    expect(d.approvedThrough).toBe(5);
    // the world changes: its own approval ends, the stages built on it ask for another look, earlier ones stay
    d = editStage(d, "world", (x) => ({ ...x, world: { ...x.world, place: "제주도" } }));
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(["approved", "approved", "draft", "recheck", "recheck", "recheck"]);
    expect(d.approvedThrough).toBe(1);
    d = approveStage(approveStage(approveStage(approveStage(d, "world"), "plan"), "style"), "characters");
    expect(d.approvedThrough).toBe(5);
    // a new candidate that is not adopted changes nothing that was decided
    const more = applySeriesJob(d, "sx_loglines", { loglines: [{ text: "다른 문장", protagonist: "", goal: "", obstacle: "", stakes: "" }] });
    expect(STAGES.map((s) => stageStatus(more, s))).toEqual(Array(6).fill("approved"));
  });

  it("episodes are only a number: changing the count or the length re-opens nothing, and opened episodes keep their documents", () => {
    let d = approveAll(planned());
    // 분량 is a setting ("settings" edits re-open no stage)
    d = { ...d, episodeCount: 12, episodeSeconds: 600 };
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
    expect(stageIssues(d, "plan")).toEqual([]);
    // the third episode is opened: its slot remembers the document
    d = { ...d, episodes: episodeSlots(d, 3).map((e, i) => (i === 2 ? { ...e, projectId: "ep-3" } : e)) };
    expect(d.episodes.map((e) => e.projectId)).toEqual(["", "", "ep-3"]);
    // fewer episodes: the slot stays, and is there again when the count grows
    d = { ...d, episodeCount: 2 };
    expect(episodeSlots(d)[2].projectId).toBe("ep-3");
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
    const dup = editStage(d, "characters", (x) => ({ ...x, characters: [...x.characters, { ...x.characters[0], id: newId() }] }));
    expect(stageIssues(dup, "characters").join(" ")).toContain("이름이 겹칩니다: 하나");
  });

  it("reading a scenario fills every planning stage at once", () => {
    const d = applySeriesJob(createSeries("원고 작품", "series"), "sx_scenario", {
      idea: { title: "캠핑 소동", pitch: "p", hook: "h", target: "t", tags: ["가족"] },
      logline: { text: "문장", protagonist: "아빠", goal: "g", obstacle: "o", stakes: "s" },
      world: { summary: "섬", era: "현대", place: "무라노", language: "영어", life: "", look: "", rules: [], taboos: [], tone: "" },
      synopsis: "시놉시스",
      characters: [{ name: "하나", role: "lead", intro: "", personality: "", want: "", appearance: "단발", costume: "", voice: "" }],
      genre: "어드벤처",
      audience: "프리스쿨",
    });
    expect([d.ideaId, d.loglineId]).toEqual([d.ideas[0].id, d.loglines[0].id]);
    expect([d.world.place, d.synopsis, d.characters[0].name, d.genre]).toEqual(["무라노", "시놉시스", "하나", "어드벤처"]);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(["draft", "draft", "draft", "draft", "empty", "draft"]);
  });

  it("gives Claude only what is decided so far", () => {
    const d = planned();
    const upToLogline = seriesContext(d, "logline");
    expect(upToLogline).toContain("형식: OTT·TV 시리즈 (가로 16:9) · 화면비 16:9");
    expect(upToLogline).toContain("분량: 2화 × 회차당 7분");
    expect(upToLogline).toContain("[채택한 로그라인]\n겁 많은 아빠가 딸을 구하러");
    expect(upToLogline).not.toContain("[세계관·배경]");
    const all = seriesContext(d);
    expect(all).toContain("나오면 안 되는 것:\n- 욕설");
    expect(all).toContain("[시놉시스]\n캠핑을 간 가족이");
    expect(all).not.toContain("[회차 구성]");
    expect(all).toContain("하나 (주인공) — 여섯 살");
  });
});

describe("회차: 씬 구성과 대본", () => {
  const series = approveAll(planned());
  const mark = seriesBasis(series);
  const scenes = { scenes: [{ intExt: "EXT", place: "캠핑장", time: "낮", summary: "텐트를 친다.", seconds: 200 }, { intExt: "EXT", place: "숲", time: "해질녘", summary: "길을 잃는다.", seconds: 220 }] };

  it("scene cards come first; the script is written scene by scene and its length is estimated", () => {
    let ep = createEpisode("s", 1, "캠핑 소동");
    expect(docKind(ep)).toBe("episode");
    expect(epStageIssues(ep, "scenes", mark, ["하나", "아빠"])).toEqual(["씬을 하나 이상 만드세요."]);
    ep = applyEpisodeJob(ep, "ep_scenes", scenes);
    expect(ep.scenes.map((s) => s.place)).toEqual(["캠핑장", "숲"]);
    expect(epStageIssues(ep, "scenes", mark, [])).toEqual([]);
    expect(epStageIssues(ep, "script", mark, []).some((m) => m === "먼저 씬 구성을 승인하세요.")).toBe(true);
    ep = approveEpStage(ep, "scenes", mark);
    // one request writes the scenes it was asked for and leaves the others alone
    ep = applyEpisodeJob(
      ep,
      "ep_script",
      { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "아빠가 망치질을 한다." }, { kind: "dialogue", character: "하나", paren: "(신나서)", text: "아빠, 벌레!" }] }, { scene: 2, blocks: [{ kind: "action", character: "", paren: "", text: "쓰지 말아야 할 씬" }] }] },
      { sceneIds: [ep.scenes[0].id] },
    );
    expect(ep.scenes[0].blocks.map((b) => [b.kind, b.character, b.paren, b.text])).toEqual([["action", "", "", "아빠가 망치질을 한다."], ["dialogue", "하나", "신나서", "아빠, 벌레!"]]);
    expect(ep.scenes[1].blocks).toEqual([]);
    expect(blockSeconds(ep.scenes[0].blocks[1])).toBeCloseTo(4 / 5.5 + 0.6, 5);
    expect(epStageStatus(ep, "scenes", mark)).toBe("approved");
    const issues = epStageIssues(ep, "script", mark, ["아빠"]);
    expect(issues).toContain("S#2: 대본이 비어 있습니다.");
    expect(issues.join(" ")).toContain("캐릭터에 없는 이름이 대사를 합니다: 하나");
  });

  it("writes about three minutes of screen time per request", () => {
    let ep = applyEpisodeJob(createEpisode("s", 1, ""), "ep_scenes", { scenes: [100, 100, 100, 400, 30].map((seconds, i) => ({ intExt: "INT", place: `p${i}`, time: "낮", summary: "s", seconds })) });
    const ids = ep.scenes.map((s) => s.id);
    expect(nextScriptBatch(ep)).toEqual([ids[0]]);
    ep = { ...ep, scenes: ep.scenes.map((s, i) => (i === 0 ? { ...s, seconds: 60 } : s)) };
    expect(nextScriptBatch(ep)).toEqual([ids[0], ids[1]]);
    // a long scene still goes out, alone
    ep = { ...ep, scenes: ep.scenes.map((s, i) => (i < 3 ? { ...s, blocks: [{ id: "b", kind: "action", character: "", paren: "", text: "x" }] } : s)) };
    expect(nextScriptBatch(ep)).toEqual([ids[3]]);
  });

  it("an episode approved before the plan changed asks to be checked again", () => {
    let ep = approveEpStage(applyEpisodeJob(createEpisode("s", 1, ""), "ep_scenes", scenes), "scenes", mark);
    expect(ep.approvedThrough).toBe(0);
    const changed = seriesBasis(editStage(series, "characters", (x) => ({ ...x, characters: x.characters.slice(0, 1) })));
    expect(epStageStatus(ep, "scenes", changed)).toBe("recheck");
    // changing a scene card re-opens the scene stage
    ep = editEpStage(ep, "scenes", (x) => ({ ...x, scenes: x.scenes.map((s) => ({ ...s, place: "동굴" })) }));
    expect(epStageStatus(ep, "scenes", mark)).toBe("draft");
    expect(fmtSeconds(455.4)).toBe("7분 35초");
  });

  it("every job has an answer shape", () => {
    expect(Object.keys(PLAN_OUT).sort()).toEqual(["ep_acting", "ep_review", "ep_scenes", "ep_script", "ep_shots", "sx_assets", "sx_char_look", "sx_characters", "sx_heights", "sx_ideas", "sx_lineup", "sx_loglines", "sx_looks", "sx_plan", "sx_scenario", "sx_style", "sx_world", "sx_world_look"]);
  });
});

describe("비주얼: 스타일, 참고 그림, 캐릭터 그림", () => {
  it("style is its own stage before the characters; its sample and candidates are kept apart from what is decided", () => {
    expect(STAGES).toEqual(["idea", "logline", "world", "plan", "style", "characters"]);
    const blank = editStage(planned(), "style", (x) => ({ ...x, style: { ...x.style, description: "", prompt: "" } }));
    expect(stageIssues(blank, "style").slice(0, 2)).toEqual(["화풍 설명을 적으세요.", "그림 모델에 보낼 스타일 프롬프트(영어)를 적거나 ‘화풍 제안 받기’로 채우세요."]);
    let d = approveAll(planned());
    // the first sample drawn is adopted (a decision: the style stage opens again, the characters ask for another look)
    d = addStyleSample(d, "s1");
    expect([d.style.sampleAssetId, d.style.candidates]).toEqual(["s1", ["s1"]]);
    expect([stageStatus(d, "style"), stageStatus(d, "characters")]).toEqual(["draft", "recheck"]);
    d = approveStage(approveStage(d, "style"), "characters");
    // more candidates, another model: nothing decided changed
    d = addStyleSample(d, "s2");
    d = { ...d, style: { ...d.style, model: "seedream_v5_pro" } };
    expect([d.style.sampleAssetId, d.style.candidates]).toEqual(["s1", ["s2", "s1"]]);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
  });

  it("reading reference pictures rewrites only the look of the world, or one character's appearance and costume", () => {
    let d = planned();
    d = applySeriesJob(d, "sx_world_look", { look: "유리 타일 지붕, 좁은 운하" });
    expect([d.world.look, d.world.place, d.world.rules]).toEqual(["유리 타일 지붕, 좁은 운하", "무라노 섬", ["몰리는 양말이다"]]);
    const dad = d.characters[1].id;
    d = applySeriesJob(d, "sx_char_look", { appearance: "키가 크고 마른 체형, 둥근 안경", costume: "초록 체크 셔츠" }, { characterId: dad });
    expect(d.characters.map((c) => c.appearance)).toEqual(["단발머리", "키가 크고 마른 체형, 둥근 안경"]);
    expect(d.characters[1].voice).toBe("다정함");
    // a character deleted while the AI was reading: nothing changes
    expect(applySeriesJob(d, "sx_char_look", { appearance: "x", costume: "y" }, { characterId: "gone" })).toBe(d);
  });

  it("a character's first picture becomes the 기준 그림, later ones are candidates; the sheet is drawn from it", () => {
    let d = approveAll(planned());
    const hana = d.characters[0].id;
    d = addCharacterPicture(d, hana, "p1", false);
    expect([d.characters[0].imageAssetId, d.characters[0].images, stageStatus(d, "characters")]).toEqual(["p1", ["p1"], "draft"]);
    d = approveStage(d, "characters");
    const mark = seriesBasis(d);
    d = addCharacterPicture(d, hana, "p2", false);
    expect([d.characters[0].imageAssetId, d.characters[0].images, stageStatus(d, "characters")]).toEqual(["p1", ["p2", "p1"], "approved"]);
    // candidates are not part of what the episodes are built on
    expect(seriesBasis(d)).toBe(mark);
    d = addCharacterPicture(d, hana, "sh1", true);
    expect([d.characters[0].sheetAssetId, d.characters[0].imageAssetId]).toEqual(["sh1", "p1"]);
    expect(addCharacterPicture(d, "gone", "p9", false)).toBe(d);
    d = { ...d, world: { ...d.world, refAssetIds: ["w1"] }, style: { ...d.style, refAssetIds: ["r1"], sampleAssetId: "s1", candidates: ["s1"] } };
    expect(seriesAssetIds(d).sort()).toEqual(["p1", "p2", "r1", "s1", "sh1", "w1"]);
  });

  it("the picture model gets the style first, references named by their position, and no text in the picture", () => {
    let d = planned();
    d = { ...d, world: { ...d.world, refAssetIds: ["w1", "w2", "w3", "w4"] }, style: { ...d.style, refAssetIds: ["r1", "r2"] } };
    const s = styleSamplePrompt(d);
    expect(s.aspect).toBe("16:9");
    // style references first, then at most three of the world's
    expect(s.references).toEqual(["r1", "r2", "w1", "w2", "w3"]);
    expect(s.prompt).toContain("ART STYLE (the point of this picture — every later picture of the series copies it): 2D cel animation, bold rounded outlines, flat pastel colours");
    expect(s.prompt).toContain("Image references 1-2: STYLE references.");
    expect(s.prompt).toContain("Image references 3-5: design references for this world");
    expect(s.prompt).toContain("In the scene: 하나 (여섯 살)");
    expect(s.prompt).toContain("Must not appear: 욕설.");
    expect(s.prompt).toContain("No text, no captions");
    expect(() => styleSamplePrompt(createSeries("빈", "shorts"))).toThrow("먼저 화풍 설명이나 스타일 프롬프트를 적으세요");

    const hana = d.characters[0].id;
    d = { ...d, style: { ...d.style, sampleAssetId: "s1" }, characters: d.characters.map((c) => (c.id === hana ? { ...c, refAssetIds: ["c1", "c2"] } : c)) };
    const one = characterPrompt(d, hana, false);
    expect([one.aspect, one.references]).toEqual(["3:4", ["s1", "c1", "c2"]]);
    expect(one.prompt).toContain("Image reference 1: the series' style sample.");
    expect(one.prompt).toContain("Image references 2-3: this character's design references from the team.");
    expect(one.prompt).toContain("Appearance: 단발머리 Costume: 노란 우비");
    expect(one.prompt).toContain("A single figure, not a sheet with several views.");
    // the sheet needs the 기준 그림, and is drawn from it
    expect(() => characterPrompt(d, hana, true)).toThrow("하나: 먼저 기준 그림을 정하세요");
    d = addCharacterPicture(d, hana, "p1", false);
    const sheet = characterPrompt(d, hana, true);
    expect([sheet.aspect, sheet.references]).toEqual(["16:9", ["p1", "s1"]]);
    expect(sheet.prompt).toContain("front view, three-quarter view, side view, back view");

    const plan = seriesPlan({ target: "sx_character", model: "nano_banana_2_1", characterId: hana, count: 2 }, d);
    expect([plan.kind, plan.items.length, plan.items[0].label]).toEqual(["hf_sx_char", 2, "하나 기준 그림 · Nano Banana 2.1 · 1K"]);
    expect(plan.items[0].meta).toEqual({ model: "nano_banana_2_1", aspect: "3:4", characterId: hana, sheet: false });
    expect(plan.items[0].medias).toEqual([{ assetId: "s1", role: "image_references" }, { assetId: "c1", role: "image_references" }, { assetId: "c2", role: "image_references" }]);
    expect(seriesPlan({ target: "sx_style", model: "nano_banana_2_1" }, d).kind).toBe("hf_sx_style");
    expect(() => seriesPlan({ target: "sx_style", model: "nope" }, d)).toThrow("지원하지 않는 이미지 모델입니다.");
    // the style and the adopted sample reach the later stages' AI
    expect(seriesContext(d, "all")).toContain("[스타일(화풍)]\n굵은 외곽선과 파스텔 평면 채색\n스타일 프롬프트: 2D cel animation");
  });
});

describe("애셋과 목소리", () => {
  const drawn = () => {
    let d = approveAll(planned());
    d = applySeriesJob(d, "sx_assets", {
      items: [
        { kind: "location", name: "숲속 캠핑장", description: "전나무에 둘러싸인 작은 공터, 주황색 텐트 하나", character: "" },
        { kind: "prop", name: "유리 랜턴", description: "손바닥만 한 파란 유리 랜턴", character: "" },
        { kind: "costume", name: "노란 잠옷", description: "별무늬 노란 잠옷", character: "하나" },
      ],
    });
    return d;
  };

  it("assets are a library: the AI's list only adds, pictures become candidates, and no approval changes", () => {
    let d = drawn();
    expect(d.assets.map((a) => [a.kind, a.name])).toEqual([["location", "숲속 캠핑장"], ["prop", "유리 랜턴"], ["costume", "노란 잠옷"]]);
    expect(d.assets[2].characterId).toBe(d.characters[0].id);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
    const camp = d.assets[0].id;
    d = { ...d, assets: d.assets.map((a) => (a.id === camp ? { ...a, description: "팀이 고친 모습" } : a.kind === "prop" ? { ...a, description: "" } : a)) };
    d = addAssetPicture(addAssetPicture(d, camp, "a1"), camp, "a2");
    expect([d.assets[0].imageAssetId, d.assets[0].images]).toEqual(["a1", ["a2", "a1"]]);
    // asked again after more episodes: the same names are not repeated (spacing aside), an empty description is filled, new ones are added
    d = applySeriesJob(d, "sx_assets", {
      items: [
        { kind: "location", name: "숲속  캠핑장", description: "다른 설명", character: "" },
        { kind: "prop", name: "유리 랜턴", description: "다시 쓴 랜턴", character: "" },
        { kind: "location", name: "유리 공방", description: "가마가 있는 작업실", character: "" },
      ],
    });
    expect(d.assets.map((a) => a.name)).toEqual(["숲속 캠핑장", "유리 랜턴", "노란 잠옷", "유리 공방"]);
    expect([d.assets[0].description, d.assets[0].imageAssetId, d.assets[1].description]).toEqual(["팀이 고친 모습", "a1", "다시 쓴 랜턴"]);
    expect(addAssetPicture(d, "gone", "x")).toBe(d);
    expect(seriesAssetIds(d)).toEqual(["a1", "a2"]);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
  });

  it("each kind of asset is drawn its own way, in the series' style", () => {
    let d = drawn();
    const hana = d.characters[0].id;
    d = { ...d, world: { ...d.world, refAssetIds: ["w1", "w2", "w3"] }, style: { ...d.style, sampleAssetId: "s1" }, characters: d.characters.map((c) => (c.id === hana ? { ...c, imageAssetId: "p1" } : c)) };
    d = { ...d, assets: d.assets.map((a) => (a.kind === "location" ? { ...a, refAssetIds: ["l1"] } : a)) };
    const [camp, lantern, pajamas] = d.assets.map((a) => assetPrompt(d, a.id));
    expect([camp.aspect, camp.references]).toEqual(["16:9", ["s1", "l1", "w1", "w2"]]);
    expect(camp.prompt).toContain("Location: 숲속 캠핑장 — 전나무에 둘러싸인 작은 공터, 주황색 텐트 하나");
    expect(camp.prompt).toContain("Image reference 1: the series' style sample.");
    expect(camp.prompt).toContain("Image reference 2: the team's design references for this place.");
    expect(camp.prompt).toContain("Image references 3-4: design references for this world's architecture and props.");
    expect(camp.prompt).toContain("EMPTY set: no people, no characters, no animals.");
    expect([lantern.aspect, lantern.references]).toEqual(["1:1", ["s1"]]);
    expect(lantern.prompt).toContain("ONE object, whole and centred");
    // a costume is drawn on its wearer: the 기준 그림 comes first
    expect([pajamas.aspect, pajamas.references]).toEqual(["3:4", ["p1", "s1"]]);
    expect(pajamas.prompt).toContain("Image reference 1: the character who wears it. Keep the face, hair and body exactly; change only the clothes.");
    expect(pajamas.prompt).toContain("Costume to wear: 노란 잠옷 — 별무늬 노란 잠옷");
    const plan = seriesPlan({ target: "sx_asset", model: "nano_banana_2_1", itemId: d.assets[0].id }, d);
    expect([plan.kind, plan.items[0].label, plan.items[0].meta.itemId]).toEqual(["hf_sx_asset", "숲속 캠핑장 애셋 그림 · Nano Banana 2.1 · 1K", d.assets[0].id]);
    const bare = { ...d, style: { ...d.style, description: "", prompt: "", sampleAssetId: "" } };
    expect(() => assetPrompt(bare, d.assets[0].id)).toThrow("먼저 스타일 단계에서 화풍을 정하세요");
  });

  it("a character's voice is picked and tried without touching approvals; a sample remembers its voice", () => {
    let d = approveAll(planned());
    const hana = d.characters[0].id;
    expect(() => voiceRequest(d, hana)).toThrow("하나: 먼저 목소리를 고르세요.");
    d = { ...d, characters: d.characters.map((c) => (c.id === hana ? { ...c, voiceId: "v-1", voiceType: "preset", voiceName: "Brielle" } : c)) };
    expect(voiceRequest(d, hana)).toEqual({ name: "하나", line: "안녕, 나는 하나. 오늘은 무슨 일이 일어날까?", voiceId: "v-1", voiceType: "preset", voiceName: "Brielle" });
    const plan = seriesPlan({ target: "sx_voice", characterId: hana }, d);
    expect([plan.kind, plan.tool, plan.single]).toEqual(["hf_sx_voice", "generate_audio_batch", "generate_audio"]);
    expect(plan.items[0].params).toEqual({ model: "seed_audio", prompt: "안녕, 나는 하나. 오늘은 무슨 일이 일어날까?", voice_type: "preset", voice_id: "v-1", format: "mp3" });
    d = setVoiceSample(d, hana, "au1", "v-1");
    expect([d.characters[0].voiceSampleAssetId, d.characters[0].voiceSampleOf]).toEqual(["au1", "v-1"]);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(6).fill("approved"));
    expect(seriesAssetIds(d)).toContain("au1");
  });

  it("reads the voice list and a price from whatever shape the answer has", () => {
    expect(parseVoices({ voices: [{ voice_id: "a", voice_type: "element", name: "우리 성우", preview_url: "https://x/a.mp3" }, { id: "b", name: "Grady" }], next_cursor: "n2" })).toEqual({
      voices: [{ id: "a", type: "element", name: "우리 성우", previewUrl: "https://x/a.mp3" }, { id: "b", type: "preset", name: "Grady", previewUrl: "" }],
      next: "n2",
    });
    expect(parseVoices({ text: "2 voice(s):\n- Grady (voice_id=e2a2, voice_type=preset)\n- Ainsley (voice_id=731b, voice_type=preset)" }).voices.map((v) => [v.name, v.id])).toEqual([["Grady", "e2a2"], ["Ainsley", "731b"]]);
    expect(parseVoices(null)).toEqual({ voices: [], next: "" });
    expect([creditsIn({ cost: { credits: 2 } }), creditsIn({ credits: 0.5 }), creditsIn({ quote: { credits: 3 } }), creditsIn({ text: "Estimated cost: 1.5 credits" }), creditsIn({})]).toEqual([2, 0.5, 3, 1.5, null]);
  });
});

describe("시나리오 파일 읽기", () => {
  it("reads a Word file's paragraphs and plain text; names what it cannot read", async () => {
    const xml = `<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>S#1 캠핑장 - 낮</w:t></w:r></w:p><w:p><w:r><w:t>하나</w:t></w:r><w:r><w:tab/><w:t>아빠 &amp; 몰리!</w:t></w:r></w:p></w:body></w:document>`;
    const docx = zipSync({ "word/document.xml": strToU8(xml), "other.xml": strToU8("<x/>") });
    expect(docxText(docx)).toBe("S#1 캠핑장 - 낮\n하나\t아빠 & 몰리!");
    expect((await fileText("대본.DOCX", docx)).text).toContain("아빠 & 몰리!");
    expect(await fileText("a.txt", new TextEncoder().encode("\ufeff첫 줄\r\n\r\n\r\n\r\n둘째 줄  \n"))).toEqual({ text: "첫 줄\n\n둘째 줄", truncated: false });
    await expect(fileText("a.hwp", new Uint8Array([1]))).rejects.toThrow("한글(.hwp) 파일은 PDF나 DOCX로");
  });
});

import { applySeriesJob as applyJob } from "@/lib/series/jobs";
describe("미술 애셋", () => {
  it("an art element is listed by the AI and drawn alone, square", () => {
    let d = applyJob(parseSeries({}), "sx_assets", { items: [{ kind: "art", name: "상상풍선", description: "구름 모양 흰 풍선", character: "" }] });
    d = { ...d, style: { ...d.style, prompt: "soft 2D" } };
    expect(d.assets[0].kind).toBe("art");
    const p = assetPrompt(d, d.assets[0].id);
    expect(p.aspect).toBe("1:1");
    expect(p.prompt).toContain("Graphic element");
    expect(p.prompt).toContain("상상풍선");
  });
});

import { epStageNotes, speakersOf } from "@/lib/series/model";
describe("함께 말하는 대사", () => {
  const cast = ["하나", "몰리", "아빠", "할아버지(논노)", "이탈리안 남자", "이탈리안 여자"];
  const line = (character: string, text: string) => ({ id: character + text, kind: "dialogue" as const, character, paren: "", text });
  const withLines = (blocks: ReturnType<typeof line>[]) => {
    const ep = applyEpisodeJob(createEpisode("s", 1, ""), "ep_scenes", { scenes: [{ intExt: "EXT", place: "숲", time: "밤", summary: "s", seconds: 10 }] });
    return { ...ep, scenes: ep.scenes.map((s) => ({ ...s, blocks })) };
  };
  it("a joint line belongs to each of its speakers", () => {
    expect(speakersOf("하나 / 몰리", cast)).toEqual(["하나", "몰리"]);
    expect(speakersOf("할아버지(논노) / 아빠", cast)).toEqual(["할아버지(논노)", "아빠"]);
    expect(speakersOf("할아버지(논노, 72세)", cast)).toEqual(["할아버지(논노, 72세)"]);
    expect(speakersOf("R/C", ["R/C"])).toEqual(["R/C"]);
    expect(speakersOf(" ", cast)).toEqual([]);
  });
  it("only a name the cast lacks is reported", () => {
    const ok = withLines([line("하나 / 몰리", "아빠!"), line("이탈리안 남자 / 이탈리안 여자", "Ciao!")]);
    expect(epStageIssues(ok, "script", "m", cast).join()).not.toContain("캐릭터에 없는 이름");
    expect(epStageIssues(withLines([line("하나 / 유령", "으악!")]), "script", "m", cast).join()).toContain("캐릭터에 없는 이름이 대사를 합니다: 유령.");
  });
  it("an English line is timed by its words, and the length is a note, not a block", () => {
    expect(blockSeconds(line("아빠", "Yes! They’re asleep!"))).toBeCloseTo(3 / 2.7 + 0.6, 5);
    const ep = withLines([line("하나", "아빠, 벌레!")]);
    expect(epStageNotes(ep, "script", 600).join()).toContain("30% 넘게 차이");
    expect(epStageIssues(ep, "script", "m", cast).join()).not.toContain("30%");
  });
});
