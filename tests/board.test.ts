import { describe, expect, it } from "vitest";
import { analyze, actorsOf, aspectOf, checkCut, guessDummy, layoutLine, planCam, reframe, sceneBoards, SHOT_SIZES, type CastEntry, type Fig, type ShotLike } from "@/lib/series/board";
import { approveEpStage, createEpisode, createSeries, editEpStage, epStageIssues, epStageStatus, parseEpisode, seriesBasis } from "@/lib/series/model";
import { applyEpisodeJob, applySeriesJob, nextShotBatch, PLAN_OUT } from "@/lib/series/jobs";

const cast: CastEntry[] = [
  { id: "a", name: "하나", text: "여섯 살 아이" },
  { id: "b", name: "아빠", text: "겁 많은 어른" },
];
const fig = (id: string, x: number, rot: number, p: Partial<Fig> = {}): Fig => ({ id, name: "", x, z: 0, rot, head: 0, pose: "stand", fly: 0, ...p });
const W = aspectOf("16:9");

describe("콘티 geometry", () => {
  it("the camera placed for a size gives that size back, in both frame shapes and at every angle that keeps the subject", () => {
    const actors = actorsOf([fig("b", 0, 0)], cast, {});
    for (const aspect of [W, aspectOf("9:16")])
      for (const size of SHOT_SIZES)
        for (const angle of ["eye", "low", "high"] as const) {
          const cam = planCam(actors, { size, angle, lens: 35, focus: ["b"], bearing: 20 }, aspect);
          const a = analyze(cam, actors, aspect);
          // a tilted camera foreshortens the figure: within one step
          if (angle === "eye" || (size !== "CU" && size !== "ECU")) expect(Math.abs(SHOT_SIZES.indexOf(a.size!) - SHOT_SIZES.indexOf(size)), `${size} ${angle}`).toBeLessThanOrEqual(angle === "eye" ? 0 : 1);
          if (size !== "ECU" && size !== "CU") expect(a.figs[0].visible).toBe(true);
          if (angle !== "eye" && size !== "EWS") expect(a.angle).toBe(angle);
        }
  });

  it("guesses a dummy from the character sheet", () => {
    expect(guessDummy("여섯 살 아이").body).toBe("child");
    expect(guessDummy("말하는 양말 인형").body).toBe("blob");
    expect(guessDummy("늑대").body).toBe("quad");
    expect(guessDummy("회사원").body).toBe("adult");
  });

  it("draws every shot of a scene from its settings: people keep their places, the drafts never cross the line", () => {
    const shots: ShotLike[] = [
      { size: "WS", angle: "eye", lens: 24, characterIds: ["a", "b"], board: null },
      { size: "MCU", angle: "eye", lens: 50, characterIds: ["a"], board: null },
      { size: "MCU", angle: "ots", lens: 50, characterIds: ["b"], board: null },
    ];
    const boards = sceneBoards(shots, cast, {}, W);
    expect(boards.every((b) => b.auto)).toBe(true);
    expect(boards[0].board.figs.map((f) => f.id)).toEqual(["a", "b"]);
    const seen = boards.map((b) => analyze(b.board.cam, actorsOf(b.board.figs, cast, {}), W));
    expect(seen[0].figs.every((f) => f.visible)).toBe(true);
    expect(seen[1].subject).toBe("a");
    // over the shoulder: both are there, the one the shot is about is the smaller (farther) of the two heads
    expect(boards[2].board.figs).toHaveLength(2);
    expect(checkCut(seen[0], seen[1]).join()).not.toContain("180도");
    expect(checkCut(seen[0], seen[2]).join()).not.toContain("180도");
  });

  it("warns about a crossed line and a jump cut", () => {
    const actors = actorsOf([fig("a", -0.7, 90), fig("b", 0.7, -90)], cast, {});
    const front = analyze(planCam(actors, { size: "MS", angle: "eye", lens: 35, focus: [], bearing: 0 }, W), actors, W);
    const back = analyze(planCam(actors, { size: "MS", angle: "eye", lens: 35, focus: [], bearing: 180 }, W), actors, W);
    expect(checkCut(front, back).join()).toContain("180도 선을 넘었습니다");
    const one = analyze(planCam(actors, { size: "MCU", angle: "eye", lens: 35, focus: ["a"], bearing: 10 }, W), actors, W);
    const same = analyze(planCam(actors, { size: "MCU", angle: "eye", lens: 50, focus: ["a"], bearing: 20 }, W), actors, W);
    expect(checkCut(one, same).join()).toContain("점프컷 위험");
    const other = analyze(planCam(actors, { size: "FS", angle: "eye", lens: 35, focus: ["a"], bearing: 60 }, W), actors, W);
    expect(checkCut(one, other)).toEqual([]);
  });

  it("a saved board follows the shot's settings, and tells the video prompt who stands where", () => {
    const figs = [fig("a", -0.7, 90), fig("b", 0.7, -90, { pose: "sit" })];
    const board = { figs, cam: planCam(actorsOf(figs, cast, {}), { size: "FS", angle: "eye", lens: 35, focus: [], bearing: 0 }, W) };
    expect(layoutLine(board, cast, {}, W)).toBe("하나 at screen left, standing, facing screen right; 아빠 at screen right, sitting, facing screen left.");
    const close = reframe(board, { size: "CU", angle: "low", lens: 85, characterIds: ["b"], board }, cast, {}, W);
    const a = analyze(close.cam, actorsOf(close.figs, cast, {}), W);
    expect(a.subject).toBe("b");
    expect(a.angle).toBe("low");
    expect(a.lens).toBe(85);
    expect(close.figs).toEqual(figs);
  });
});

describe("쇼트 분할", () => {
  function setup() {
    let series = createSeries("하나와 몰리", "shorts", { episodeCount: 1, episodeSeconds: 60 });
    series = applySeriesJob(series, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "여섯 살", personality: "", want: "", appearance: "단발", costume: "", voice: "" }, { name: "아빠", role: "support", intro: "어른", personality: "", want: "", appearance: "", costume: "", voice: "" }] });
    series = applySeriesJob(series, "sx_assets", { items: [{ kind: "prop", name: "손전등", description: "노란 손전등", character: "" }] });
    let ep = createEpisode("s", 1, "");
    ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "숲", time: "밤", summary: "길을 잃는다", seconds: 30 }, { intExt: "INT", place: "텐트", time: "밤", summary: "잠든다", seconds: 30 }] });
    ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 손전등을 켠다." }, { kind: "dialogue", character: "아빠", paren: "", text: "하나야!" }] }] });
    return { series, ep };
  }
  const answer = {
    cast: [{ name: "하나", body: "child", scale: 1 }, { name: "없는 사람", body: "giant", scale: 2 }],
    scenes: [
      {
        scene: 1,
        set: [{ type: "tree", label: "큰 나무", x: -2, z: -2, rot: 0 }],
        staging: [{ name: "하나", x: 0, z: 0, rot: 0, pose: "stand" }, { name: "아빠", x: 0.1, z: 0, rot: -90, pose: "stand" }],
        shots: [
          { size: "WS", angle: "eye", move: "static", lens: 24, seconds: 4, description: "숲 한가운데 하나가 손전등을 켠다.", characters: ["하나", "아빠"], assets: ["손전등"], looks: [], blocks: [1], bearing: 0, moved: [] },
          { size: "MCU", angle: "low", move: "push_in", lens: 52, seconds: 2.3, description: "아빠가 부른다.", characters: ["아빠", "유령"], assets: [], looks: [], blocks: [2, 9], bearing: 400, moved: [{ name: "아빠", x: 2, z: 1, rot: -90, pose: "run" }] },
        ],
      },
    ],
  };

  it("the answer's schema is one the model can be asked for, and it goes into the scenes it was asked for", () => {
    expect(PLAN_OUT.ep_shots.safeParse(answer).success).toBe(true);
    const { series, ep } = setup();
    expect(nextShotBatch(ep)).toEqual([ep.scenes[0].id]);
    const d = applyEpisodeJob(ep, "ep_shots", answer, { sceneIds: [ep.scenes[0].id] }, series);
    const [hana, dad] = series.characters;
    const sc = d.scenes[0];
    expect(sc.shots).toHaveLength(2);
    expect(sc.set[0]).toMatchObject({ type: "tree", label: "큰 나무" });
    expect(d.dummies).toEqual({ [hana.id]: { body: "child", scale: 1 } });
    expect(sc.shots[0]).toMatchObject({ size: "WS", lens: 24, seconds: 4, characterIds: [hana.id, dad.id], assetIds: [series.assets[0].id], blockIds: [sc.blocks[0].id] });
    // people standing on each other are moved apart
    const [f1, f2] = sc.shots[0].board!.figs;
    expect(Math.hypot(f1.x - f2.x, f1.z - f2.z)).toBeGreaterThanOrEqual(0.59);
    // the second shot: an unknown name dropped, lens snapped, seconds to the half, the moved person in the new place
    expect(sc.shots[1]).toMatchObject({ lens: 50, seconds: 2.5, characterIds: [dad.id], blockIds: [sc.blocks[1].id], move: "push_in" });
    expect(sc.shots[1].board!.figs.find((f) => f.id === dad.id)).toMatchObject({ x: 2, z: 1, pose: "run" });
    const a = analyze(sc.shots[1].board!.cam, actorsOf(sc.shots[1].board!.figs, series.characters.map((c) => ({ id: c.id, name: c.name })), d.dummies), aspectOf("9:16"));
    expect(a.subject).toBe(dad.id);
    expect(nextShotBatch(d)).toEqual([]);
    // stored and read back unchanged
    expect(parseEpisode(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it("is a stage of its own: it follows the script, and the 콘티 re-opens nothing", () => {
    const { series, ep } = setup();
    const mark = seriesBasis(series);
    let d = approveEpStage(approveEpStage(ep, "scenes", mark), "script", mark);
    expect(d.approvedThrough).toBe(1);
    expect(epStageStatus(d, "shots", mark)).toBe("empty");
    expect(epStageIssues(d, "shots", mark, 60, []).join()).toContain("S#1: 쇼트가 없습니다.");
    d = applyEpisodeJob(d, "ep_shots", answer, { sceneIds: [d.scenes[0].id] }, series);
    expect(epStageStatus(d, "shots", mark)).toBe("draft");
    d = approveEpStage(d, "shots", mark);
    expect(d.approvedThrough).toBe(2);
    const moved = editEpStage(d, "board", (x) => ({ ...x, dummies: {} }));
    expect(epStageStatus(moved, "shots", mark)).toBe("approved");
    const rewritten = editEpStage(d, "script", (x) => ({ ...x, scenes: x.scenes.map((sc, i) => (i ? sc : { ...sc, blocks: sc.blocks.slice(0, 1) })) }));
    expect(epStageStatus(rewritten, "shots", mark)).toBe("recheck");
    // an episode saved before shots existed still opens
    const old = JSON.parse(JSON.stringify(ep));
    delete old.dummies;
    delete old.approved.shots;
    old.scenes.forEach((sc: Record<string, unknown>) => (delete sc.shots, delete sc.set));
    expect(parseEpisode(old).scenes[0].shots).toEqual([]);
    expect(parseEpisode(old).scenes[0].blocks).toHaveLength(2);
  });
});
