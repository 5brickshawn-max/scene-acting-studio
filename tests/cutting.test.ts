import { describe, expect, it } from "vitest";
import { createProjectData, parseProjectData, stepIssues, type ProjectData } from "@/lib/domain/project";
import { cutWarnings, CUT_PRINCIPLES_KO, shotPlanText, type ShotPlan } from "@/lib/domain/cutting";
import { buildExpressionHandoffs, buildSketchHandoffs, buildVideoHandoff } from "@/lib/domain/handoff";
import { englishSources } from "@/lib/domain/english";
import { projectContext } from "@/lib/ai/prompts";

/** 컷 분할 원칙 (Shot-X 연출 스터디, 2026-12-04): every shot has a reason and joins the one before without a jump. */
function rescue(): ProjectData {
  const d = createProjectData("구조", 2, "storyboard");
  d.cast = [
    { ...d.cast[0], name: "샤리" },
    { ...d.cast[1], name: "미카엘" },
  ];
  d.style = "2D 셀 채색";
  d.expressionSetup.count = 4;
  const [shari, mikael] = d.cast.map((c) => c.id);
  const plans: ShotPlan[] = [
    { role: "공간 소개", reason: "하늘을 나는 두 사람의 위치", focus: "갈기를 쥔 샤리", join: "open", bridge: "", size: "wide", view: "side", subject: shari },
    { role: "원인 인서트", reason: "몸이 떨어지는 직접 원인으로 관심을 옮긴다", focus: "샤리의 빈 오른손", join: "insert", bridge: "갈기를 쥐던 오른손", size: "insert", view: "front_3q", subject: shari },
    { role: "결과", reason: "지지를 잃은 몸이 떨어진다", focus: "떨어지는 샤리", join: "result", bridge: "빈 오른손이 허공을 더듬음", size: "full", view: "side", subject: shari },
    { role: "반응", reason: "미카엘이 알아차린다", focus: "미카엘의 눈", join: "reaction", bridge: "샤리가 떨어진 화면 아래쪽", size: "close", view: "front_3q", subject: mikael },
  ];
  d.expressions = d.expressions.slice(0, 4).map((e, i) => ({
    ...e,
    characterId: i === 3 ? shari : shari,
    emotion: ["비행", "빈손", "추락", "알아차림"][i],
    action: ["샤리가 갈기를 쥐고 난다.", "오른손이 빈 곳을 쥔다.", "샤리가 떨어진다.", "미카엘이 아래를 본다."][i],
    camera: ["와이드", "손 인서트", "전신", "얼굴 클로즈업"][i],
    shotPlan: plans[i],
  }));
  d.acting.duration = 8;
  d.acting.segments = d.expressions.map((e, i) => ({ expressionId: e.id, start: i * 2, end: i * 2 + 2, transition: "" }));
  d.dialogue.lines = d.expressions.map((e, i) => ({ expressionId: e.id, line: i === 3 ? "샤리!" : "", meaning: "", delivery: "" }));
  return d;
}

describe("컷 분할 원칙 (Shot-X)", () => {
  it("older data and new panels start with an empty plan", () => {
    const d = createProjectData("새 장면", 2, "storyboard");
    expect(d.expressions[0].shotPlan).toEqual({ role: "", reason: "", focus: "", join: "", bridge: "", size: "", view: "", subject: "" });
    const raw = JSON.parse(JSON.stringify(d));
    delete raw.expressions[0].shotPlan;
    expect(parseProjectData(raw).expressions[0].shotPlan.join).toBe("");
    expect(cutWarnings(d)).toEqual([]);
  });

  it("points out the same subject at the same size twice in a row (a jump cut), unless time or place moved on", () => {
    const d = rescue();
    expect(cutWarnings(d)).toEqual([]);
    d.expressions[2].shotPlan = { ...d.expressions[2].shotPlan, size: "insert" };
    const w = cutWarnings(d);
    expect(w).toHaveLength(1);
    expect(w[0].panel).toBe(3);
    expect(w[0].message).toContain("샤리을(를) 같은 크기");
    expect(stepIssues(d, 1).map((i) => i.message).join(" ")).toContain("점프 후보");
    // an intended break is not a jump
    d.expressions[2].shotPlan.join = "time";
    expect(cutWarnings(d)).toEqual([]);
  });

  it("points out the same two people from the same side at a size one step closer (the 3→4 jump of 미카엘 사르휘나)", () => {
    const d = rescue();
    // 3: eye-level side, track-in ending on a medium close-up two-shot · 4: eye-level side close-up two-shot
    d.expressions[2].shotPlan = { ...d.expressions[2].shotPlan, join: "action", size: "medium_close", view: "side", subject: "group" };
    d.expressions[3].shotPlan = { ...d.expressions[3].shotPlan, join: "action", size: "close", view: "side", subject: "group" };
    const w = cutWarnings(d).filter((x) => x.panel === 4);
    expect(w).toHaveLength(1);
    expect(w[0].message).toContain("3→4번 컷: 두 사람(투샷)을(를) 같은 방향(측면 (옆모습))에서 크기만 한 단계(바스트 → 클로즈업) 바꿔");
    // a reverse over his shoulder onto her three-quarter face is a real new shot
    d.expressions[3].shotPlan = { ...d.expressions[3].shotPlan, view: "ots", subject: d.cast[0].id };
    expect(cutWarnings(d).filter((x) => x.panel === 4)).toEqual([]);
    // two sizes apart from the same side is a clear change (an axial cut)
    d.expressions[3].shotPlan = { ...d.expressions[3].shotPlan, view: "side", subject: "group", size: "extreme_close" };
    expect(cutWarnings(d).filter((x) => x.panel === 4)).toEqual([]);
    // three in a row from the same side
    for (const e of d.expressions) e.shotPlan = { ...e.shotPlan, view: "side", size: ["wide", "insert", "full", "close"][d.expressions.indexOf(e)] as "wide" };
    expect(cutWarnings(d).map((x) => x.message).join(" ")).toContain("모두 측면 (옆모습)에서 찍혀");
  });

  it("points out three shots in a row at one size and a cut with no reason", () => {
    const d = rescue();
    for (const e of d.expressions.slice(1)) e.shotPlan = { ...e.shotPlan, size: "medium", subject: "" };
    expect(cutWarnings(d).map((w) => w.message).join(" ")).toContain("모두 미디엄");
    d.expressions[1].shotPlan.reason = "";
    expect(cutWarnings(d).some((w) => w.panel === 2 && w.message.includes("컷하는 이유"))).toBe(true);
  });

  it("gives Claude the plan and the principles", () => {
    const d = rescue();
    const ctx = projectContext(d, 1);
    expect(ctx).toContain("컷 설계: 역할 원인 인서트 · 컷 이유 몸이 떨어지는 직접 원인으로 관심을 옮긴다 · 먼저 볼 것 샤리의 빈 오른손");
    expect(shotPlanText(d.expressions[3].shotPlan)).toContain("연결 반응 — 말·사건을 받는 사람 (단서: 샤리가 떨어진 화면 아래쪽)");
    expect(CUT_PRINCIPLES_KO).toContain("한 동작의 중간 자세");
    expect(CUT_PRINCIPLES_KO).toContain("같은 대상을 비슷한 크기로");
  });

  it("puts the join, the size and what to read first into the video, picture and sketch prompts", () => {
    const d = rescue();
    const h = buildVideoHandoff(d);
    const v = h.prompt;
    expect(v).toContain("HARD CUT to a new shot here (insert; carried over: 갈기를 쥐던 오른손).");
    expect(v).toContain("Shot: insert close-up, from a three-quarter front angle — first read: 샤리의 빈 오른손.");
    expect(v).toContain("Shot: wide shot, from the side (profiles) — first read: 갈기를 쥔 샤리.");
    // the joins are explained once, in the header
    expect(v).toContain("Every cut shows something new");
    expect(v).toContain("Cut types used below: insert = a close detail (a hand, a prop, a point of contact) that carries the cause; result = what the cause in the previous shot leads to; reaction shot = ");
    expect(v.match(/carries the cause/g)).toHaveLength(1);
    expect(v.length).toBeLessThanOrEqual(h.lengthTarget);
    // a reaction shot holds on the listener while the line is heard
    d.expressions[3].characterId = d.cast[0].id;
    expect(buildVideoHandoff(d).prompt).toContain("샤리 is heard (off screen or from behind) while the shot holds on 미카엘's reaction");
    const pic = buildExpressionHandoffs(d)[1].prompt;
    expect(pic).toContain("How this shot joins the one before: insert");
    expect(pic).toContain("first read: 샤리의 빈 오른손");
    expect(buildExpressionHandoffs(d)[3].prompt).toContain("This is 미카엘's reaction while 샤리's line is heard");
    const sk = buildSketchHandoffs(d);
    expect(sk[0].prompt).not.toContain("How this shot joins");
    expect(sk[2].prompt).toContain("How this shot joins the one before: result: what the cause in the previous shot leads to — carried over: 빈 오른손이 허공을 더듬음.");
    // a time cut is named as one, so the change of pose reads as intended
    d.expressions[2].shotPlan.join = "time";
    expect(buildVideoHandoff(d).prompt).toContain("HARD CUT to a new shot here (time cut; carried over:");
    expect(sk[2].prompt).toContain("Shot: full shot (whole body), from the side (profiles)");
  });

  it("makes the English stale only when a plan is written (older English stays fresh)", () => {
    const d = rescue();
    const before = englishSources(d).beats[0].source;
    expect(before).toContain("하늘을 나는 두 사람의 위치");
    d.expressions[0].shotPlan = { role: "", reason: "", focus: "", join: "", bridge: "", size: "", view: "", subject: "" };
    expect(englishSources(d).beats[0].source).not.toContain("하늘을 나는");
    expect(englishSources(d).beats[0].source.endsWith(']')).toBe(true);
  });
});
