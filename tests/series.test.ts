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
  seriesBasis,
  stageIssues,
  stageStatus,
  type SeriesData,
} from "@/lib/series/model";
import { applyEpisodeJob, applySeriesJob, nextScriptBatch, PLAN_OUT } from "@/lib/series/jobs";
import { docxText, fileText } from "@/lib/series/import-text";
import { seriesContext } from "@/lib/series/run";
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
  d = applySeriesJob(d, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "씩씩함", want: "모험", appearance: "단발머리", costume: "노란 우비", voice: "또랑또랑" }, { name: "아빠", role: "support", intro: "유리 공예가", personality: "겁이 많음", want: "딸의 영웅", appearance: "마른 체형", costume: "체크 셔츠", voice: "다정함" }] });
  return d;
}
const approveAll = (d: SeriesData) => STAGES.reduce((x, s) => approveStage(x, s), d);

describe("시리즈 기획", () => {
  it("a new series starts empty, with the format's length and nothing approved", () => {
    const d = createSeries("새 작품", "shorts");
    expect(d.episodeCount).toBe(10);
    expect(d.episodeSeconds).toBe(90);
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(["empty", "empty", "empty", "empty", "empty"]);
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
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(5).fill("approved"));
    expect(d.approvedThrough).toBe(4);
    // the world changes: its own approval ends, the stages built on it ask for another look, earlier ones stay
    d = editStage(d, "world", (x) => ({ ...x, world: { ...x.world, place: "제주도" } }));
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(["approved", "approved", "draft", "recheck", "recheck"]);
    expect(d.approvedThrough).toBe(1);
    d = approveStage(approveStage(approveStage(d, "world"), "plan"), "characters");
    expect(d.approvedThrough).toBe(4);
    // a new candidate that is not adopted changes nothing that was decided
    const more = applySeriesJob(d, "sx_loglines", { loglines: [{ text: "다른 문장", protagonist: "", goal: "", obstacle: "", stakes: "" }] });
    expect(STAGES.map((s) => stageStatus(more, s))).toEqual(Array(5).fill("approved"));
  });

  it("episodes are only a number: changing the count or the length re-opens nothing, and opened episodes keep their documents", () => {
    let d = approveAll(planned());
    // 분량 is a setting ("settings" edits re-open no stage)
    d = { ...d, episodeCount: 12, episodeSeconds: 600 };
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(5).fill("approved"));
    expect(stageIssues(d, "plan")).toEqual([]);
    // the third episode is opened: its slot remembers the document
    d = { ...d, episodes: episodeSlots(d, 3).map((e, i) => (i === 2 ? { ...e, projectId: "ep-3" } : e)) };
    expect(d.episodes.map((e) => e.projectId)).toEqual(["", "", "ep-3"]);
    // fewer episodes: the slot stays, and is there again when the count grows
    d = { ...d, episodeCount: 2 };
    expect(episodeSlots(d)[2].projectId).toBe("ep-3");
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(Array(5).fill("approved"));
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
    expect(STAGES.map((s) => stageStatus(d, s))).toEqual(["draft", "draft", "draft", "draft", "draft"]);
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
    expect(epStageIssues(ep, "scenes", mark, 420, ["하나", "아빠"])).toEqual(["씬을 하나 이상 만드세요."]);
    ep = applyEpisodeJob(ep, "ep_scenes", scenes);
    expect(ep.scenes.map((s) => s.place)).toEqual(["캠핑장", "숲"]);
    expect(epStageIssues(ep, "scenes", mark, 420, [])).toEqual([]);
    expect(epStageIssues(ep, "script", mark, 420, []).some((m) => m === "먼저 씬 구성을 승인하세요.")).toBe(true);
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
    const issues = epStageIssues(ep, "script", mark, 420, ["아빠"]);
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
    expect(Object.keys(PLAN_OUT).sort()).toEqual(["ep_scenes", "ep_script", "sx_characters", "sx_ideas", "sx_loglines", "sx_plan", "sx_scenario", "sx_world"]);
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
