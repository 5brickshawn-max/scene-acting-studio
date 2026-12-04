import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createProjectData, type Direction, type ProjectData } from "@/lib/domain/project";
import { BREATH_BLINK_EN, buildVideoHandoff, CHANGE_DEF_EN, FACES_IN_MOTION_EN, HEAD_TURN_EN, headTurnEn, TURN_ROOM } from "@/lib/domain/handoff";
import { buildEnglishSheet, englishStale } from "@/lib/domain/english";
import { ACTING_PRINCIPLES } from "@/lib/ai/prompts";

/** Three-quarter left, then near front with the chin down, then three-quarter right with the chin up. */
const DIRS: Direction[] = [
  { facing: "left_3q", pitch: "level", tilt: "none", gaze: "camera", body: "left_3q" },
  { facing: "front", pitch: "down", tilt: "none", gaze: "camera", body: "left_3q" },
  { facing: "right_3q", pitch: "up", tilt: "none", gaze: "camera", body: "right_3q" },
];

/** 영어 정리 with the acting part (states), short. */
const out = (multi: boolean) => ({
  language: "Old English",
  style: "Cel shading with painterly texture.",
  continuity: "",
  arc: "",
  cast: Array.from({ length: multi ? 2 : 1 }, (_, i) => ({
    character: i + 1,
    look: i === 0 ? ["thick crimson rope braids"] : ["silver bob"],
    outfit: "Crimson wrap top.",
    voice: i === 0 ? "Low alto." : "Deep baritone.",
  })),
  beats: [0, 1, 2].map((k) => ({
    panel: k + 1,
    emotion: ["fear", "grief", "resolve"][k],
    face: "Inner brows lift.",
    body: "Screen-right fist on her heart.",
    others: multi ? [{ character: 2, emotion: "listening", face: "Brows knit.", body: "Arms crossed." }] : [],
    transition: k < 2 ? "On a breath her lids loosen." : "",
    delivery: "",
    state: "",
    mood: ["braced fear", "open grief", "iron resolve"][k],
    signs: "inner brows raised",
    facework: "",
    change: k ? ("slow" as const) : ("" as const),
    trigger: ["", "the memory surfaces", "she decides"][k],
    action: "She inhales; her shoulders rise and her screen-right fist presses her heart.",
    hold: "",
    result: k === 2 ? "Fists clenched, chin raised." : "",
  })),
  scene: "Kaliela draws a line.",
  eyeline: "",
  frameZero: "She is already inhaling.",
  weight: "",
  heavy: "",
  light: "",
});

function scene(castCount = 1, english = true): ProjectData {
  const d = createProjectData("칼리엘라", castCount, "cast");
  d.baseAssetId = "base-1";
  d.cast[0] = { ...d.cast[0], name: "칼리엘라", locks: "1) 붉은 땋은 머리", voice: "낮은 알토" };
  if (castCount > 1) d.cast[1] = { ...d.cast[1], name: "브람", locks: "1) 은발", voice: "굵은 바리톤" };
  d.style = "셀 채색";
  d.expressionSetup.framing = "bust";
  d.expressionSetup.count = 3;
  d.expressions = d.expressions.slice(0, 3).map((e, i) => ({
    ...e,
    characterId: d.cast[0].id,
    emotion: ["두려움", "슬픔", "결의"][i],
    gesture: "화면 오른쪽 손을 가슴에.",
    direction: { ...DIRS[i] },
    imageAssetId: `img-${i}`,
    imageFraming: "bust" as const,
    imageAspect: castCount > 1 ? "16:9" : "3:4",
  }));
  d.dialogue = { ...d.dialogue, language: "고대 영어", lines: d.expressions.map((e, i) => ({ expressionId: e.id, line: ["Wite þū!", "For Mīcaēle.", ""][i], meaning: "", delivery: "" })) };
  d.acting.duration = 15;
  d.acting.segments = d.expressions.map((e, i) => ({ expressionId: e.id, start: [0, 5, 10][i], end: [5, 10, 15][i], transition: "" }));
  if (english) d.english = buildEnglishSheet(d, out(castCount > 1));
  return d;
}
/** The beat block of the states prompt that carries this state. */
const beatOf = (p: string, mood: string) => p.split("\n\n").find((b) => b.includes(`, ${mood}`)) ?? "";

describe("the team's head-turn guide (2026-12-04, as in Facial Acting Studio): place, arc, the turn before the face, brief blinks", () => {
  it("3. turns the head on an arc, the chin dipping or lifting by where it arrives", () => {
    expect(headTurnEn(DIRS[0], { facing: "left_3q", pitch: "down" })).toBe("");
    expect(headTurnEn(DIRS[0], DIRS[1])).toBe("Head turn: on a low arc, the chin dipping as it turns and staying low; it settles before the face changes.");
    expect(headTurnEn(DIRS[1], DIRS[2])).toBe("Head turn: on a high arc, the chin lifting as it turns; it settles before the face changes.");
    expect(headTurnEn(DIRS[1], { facing: "left_3q", pitch: "level" })).toBe(
      "Head turn: on a low arc, the chin dipping a little through the middle of the turn and landing level; it settles before the face changes.",
    );
  });

  it("writes the acting states with the head's place, the arc of each turn, the turn first and brief blinks", () => {
    const d = scene();
    expect(englishStale(d)).toEqual([]);
    const h = buildVideoHandoff(d);
    const p = h.prompt;
    expect(p).toContain("DIRECTOR'S NOTES:");
    // 2. the head keeps its size and place through a turn and rests where it ends (the face no longer passes the front)
    expect(p).toContain(`${HEAD_TURN_EN}; an arm travels from the shoulder`);
    expect(HEAD_TURN_EN).toContain("through the turn the head keeps its size and its place in the frame, starting slowly and slowing into rest where the turn ends");
    expect(p).not.toContain("the face passing the front");
    // 3. the arc of the turn on the beats whose head faces another way, after the picture
    expect(p.match(/\nHead turn: /g)).toHaveLength(2);
    expect(beatOf(p, "OPEN GRIEF")).toMatch(/Expression target: [^\n]*\nHead turn: on a low arc, the chin dipping as it turns and staying low; it settles before the face changes\./);
    expect(beatOf(p, "IRON RESOLVE")).toContain("Head turn: on a high arc, the chin lifting as it turns; it settles before the face changes.");
    expect(beatOf(p, "BRACED FEAR")).not.toContain("Head turn:");
    // 4. the one slow change lands the turn before the face changes
    expect(p).toContain(`Every change of expression plays very slowly. ${CHANGE_DEF_EN.slow}`);
    expect(CHANGE_DEF_EN.slow).toContain("Eyes first; a turn of the head settles before the face changes, the expression held while the head turns; then brows and lids, then mouth.");
    // 5. brief blinks, while the head is still
    expect(p).toContain(BREATH_BLINK_EN);
    expect(BREATH_BLINK_EN).toContain("natural blinks every few seconds, each one brief, the lids closed only for an instant, while the head is still;");
    expect(p).toContain("Each expression change rides on a physical action (a breath, a move of the shoulders, a hand passing the face, or a blink while the head is still).");
    // the notes take no room from the design; the team's own view keeps its words
    expect(p.length).toBeLessThanOrEqual(h.lengthTarget);
    expect(p).toContain("Keep visible: thick crimson rope braids.");
    expect(h.promptKo).not.toContain("Head turn:");
  });

  it("says the same in the earlier structure (before 영어 정리), with room for each turn", () => {
    const d = scene(1, false);
    const h = buildVideoHandoff(d);
    expect(h.prompt).not.toContain("DIRECTOR'S NOTES:");
    expect(h.prompt).toContain(
      "Stay alive between and during the lines (breathing, brief blinks while the head is still, small head and shoulder accents). Each expression change is acted, not morphed: it rides on a physical action (a breath, a hand passing the face, a turn of the head that settles before the face changes, or a blink while the head is still) and steps through in-between poses, the hand arriving last and settling, the loose ends trailing behind and settling.",
    );
    expect(h.prompt).toContain(`${HEAD_TURN_EN}.`);
    expect(h.prompt.match(/\nHead turn: /g)).toHaveLength(2);
    expect(h.prompt.length).toBeLessThanOrEqual(h.lengthTarget);
    const still = scene(1, false);
    still.expressions.forEach((e) => (e.direction = { ...DIRS[0] }));
    const hs = buildVideoHandoff(still);
    expect(hs.prompt).not.toContain("Head turn:");
    expect(h.lengthTarget - hs.lengthTarget).toBe(2 * TURN_ROOM);
  });

  it("counts a turn only when the same character leads both beats", () => {
    const same = buildVideoHandoff(scene(2, false));
    expect(same.prompt.match(/\nHead turn: /g)).toHaveLength(2);
    const d = scene(2, false);
    d.expressions[1].characterId = d.cast[1].id;
    expect(buildVideoHandoff(d).prompt).not.toContain("Head turn:");
  });

  it("puts the same into the storyboard's FACES IN MOTION line", () => {
    expect(FACES_IN_MOTION_EN).toContain("part by part (eyes first; a turn of the head settles before the face changes; then brows and lids, then mouth)");
    expect(FACES_IN_MOTION_EN).toContain("led by a breath, the body leaving the old pose slowly and slowing again into the new one");
    expect(FACES_IN_MOTION_EN).toContain("the hand arriving last and settling and the loose ends trailing behind and settling");
    expect(FACES_IN_MOTION_EN).toContain(`${HEAD_TURN_EN}.`);
    expect(FACES_IN_MOTION_EN).toContain("blinks are brief, the lids closed only for an instant, while the head is still;");
  });

  it("asks the AI for the same: the turn lands first, on an arc, blinks brief and while the head is still", () => {
    expect(ACTING_PRINCIPLES).toContain("고개가 돌아가는 전환은 고개가 먼저 돌아 자리 잡고, 도는 동안 표정은 그대로 둔 뒤 눈썹·눈꺼풀·입이 바뀝니다");
    expect(ACTING_PRINCIPLES).toContain("깜빡임은 짧게(눈꺼풀이 닫힌 순간은 아주 잠깐), 고개가 멈춰 있을 때 합니다");
    const run = readFileSync("src/lib/ai/run.ts", "utf-8");
    expect(run).toContain("'her head turns and lands, chin dipping on the way; only then her brows release'");
    expect(run).toContain("고개가 돌아가면 고개가 먼저 돌아 자리 잡은 뒤 얼굴이 바뀝니다");
    expect(run).toContain("깜빡임(짧게, 고개가 멈춰 있을 때. 고개가 도는 동안에는 깜빡이지 않음)");
    expect(readFileSync("src/lib/ai/schemas.ts", "utf-8")).toContain("고개가 돌면 고개가 먼저 자리 잡은 뒤 얼굴이 바뀜");
  });

  it("connects the poses with the 8원칙 again, in words the model sees (Facial Acting Studio, 바헬 v46)", () => {
    for (const w of [
      "led by a breath and a small dip of the shoulders",
      "the body leaves the old pose slowly, travels through in-between poses and slows again as it arrives in the new one",
      "the shoulder before the elbow before the hand, the hand arriving last and settling",
      "hair ends, cloth and cord trail behind and settle after the body has stopped",
    ])
      expect(CHANGE_DEF_EN.slow).toContain(w);
    expect(HEAD_TURN_EN).toContain("starting slowly and slowing into rest where the turn ends");
    expect(HEAD_TURN_EN).not.toContain("exactly");
    const h = buildVideoHandoff(scene());
    expect(h.prompt).toContain(CHANGE_DEF_EN.slow);
    expect(h.prompt.length).toBeLessThanOrEqual(h.lengthTarget);
    expect(h.prompt).toContain("Keep visible: thick crimson rope braids.");
    // the studio block's stepped cadence asks for no smooth interpolation: the app's own words never ease
    for (const s of [CHANGE_DEF_EN.slow, HEAD_TURN_EN, FACES_IN_MOTION_EN]) expect(s).not.toMatch(/eas(?:e|es|ed|ing)\b|smooth/i);
    expect(ACTING_PRINCIPLES).toContain("천천히 출발해 도착한 자리에 천천히 안착합니다");
  });

  it("says it all as what is seen: no prohibition, no speed-up, and the change stays the slow one", () => {
    const texts = [HEAD_TURN_EN, headTurnEn(DIRS[0], DIRS[1]), headTurnEn(DIRS[1], DIRS[2]), CHANGE_DEF_EN.slow, BREATH_BLINK_EN, FACES_IN_MOTION_EN];
    for (const s of texts) {
      expect(s).not.toMatch(/\b(?:no|not|never|without|avoid)\b/i);
      expect(s).not.toMatch(/two-thirds|\bquick(?:ly)?\b|\bfaster\b|\bsnaps?\b|sped up|overshoot/i);
    }
  });
});
