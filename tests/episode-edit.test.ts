import { describe, expect, it } from "vitest";
import { NO_CUT, addTake, approveEpStage, createEpisode, createSeries, epStageIssues, epStageStatus, parseEpisode, sceneSeqIds, seriesBasis, type EpisodeData, type SeriesData } from "@/lib/series/model";
import { applyEpisodeJob, applySeriesJob } from "@/lib/series/jobs";
import { clipFileName, clipOrder, inShotOrder, cutListOf, reelOf, srtOf } from "@/lib/series/edit";
import { wrapLines } from "@/app/projects/[id]/series/reel";

function setup(): { series: SeriesData; ep: EpisodeData; a: string; b: string; lines: string[] } {
  let series = createSeries("하나와 몰리", "series", { episodeCount: 1, episodeSeconds: 30 });
  series = applySeriesJob(series, "sx_characters", { characters: [{ name: "하나", role: "lead", intro: "", personality: "", want: "", appearance: "단발", costume: "", voice: "" }, { name: "아빠", role: "support", intro: "", personality: "", want: "", appearance: "", costume: "", voice: "" }] });
  let ep = createEpisode("s", 1, "");
  ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "캠핑장", time: "밤", summary: "길을 잃는다", seconds: 30 }] });
  ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 손전등을 켠다." }, { kind: "dialogue", character: "아빠", paren: "", text: "하나야!" }, { kind: "dialogue", character: "하나", paren: "", text: "토끼를 봤어!" }, { kind: "dialogue", character: "아빠", paren: "", text: "같이 가자." }] }] });
  const shot = (p: object) => ({ size: "MS", angle: "eye", move: "static", lens: 35, seconds: 4, description: "", characters: [], assets: [], blocks: [], bearing: 0, moved: [], ...p });
  ep = applyEpisodeJob(ep, "ep_shots", { cast: [], scenes: [{ scene: 1, set: [], staging: [], shots: [
    shot({ seconds: 4, description: "하나가 손전등을 켠다.", characters: ["하나"], blocks: [1] }),
    shot({ seconds: 6, description: "둘이 말한다.", characters: ["아빠", "하나"], blocks: [2, 3] }),
    shot({ seconds: 9, description: "하나가 숲으로 걸어간다.", characters: ["하나"] }),
    shot({ seconds: 3, description: "아빠가 따라간다.", characters: ["아빠"], blocks: [4] }),
  ] }] }, {}, series);
  const sc = ep.scenes[0];
  const [a, b] = sceneSeqIds(sc);
  const take = (assetId: string, seconds: number) => ({ assetId, model: "seedance_2_5", resolution: "720p", seconds, mark: "", at: "", note: "" });
  ep = addTake(ep, sc.id, a, take("v1", 10));
  ep = addTake(ep, sc.id, b, take("v2", 12));
  return { series, ep, a, b, lines: sc.blocks.filter((x) => x.kind === "dialogue").map((x) => x.id) };
}

describe("편집: the picked takes as one film", () => {
  it("clips follow each other; lines become subtitles timed from the shot list", () => {
    const { ep } = setup();
    const r = reelOf(ep);
    expect(r.clips.map((c) => [c.code, c.assetId, c.start, c.seconds])).toEqual([["S#01-C01", "v1", 0, 10], ["S#01-C03", "v2", 10, 12]]);
    expect(r.seconds).toBe(22);
    // shot 2 starts at 4 s: the first line half a second in, the second after it
    expect(r.cues.map((c) => c.text)).toEqual(["하나야!", "토끼를 봤어!", "같이 가자."]);
    expect(r.cues[0].start).toBe(4.5);
    expect(r.cues[1].start).toBeGreaterThan(r.cues[0].start + 0.5);
    // the third line is in the second clip, in its second shot (9 s in)
    expect(r.cues[2].start).toBe(10 + 9 + 0.5);
    for (let i = 1; i < r.cues.length; i++) expect(r.cues[i - 1].start + r.cues[i - 1].dur).toBeLessThanOrEqual(r.cues[i].start + 0.001);
  });

  it("trims move everything after them; a trimmed-away line is left out; corrections win", () => {
    const { ep, a, b, lines } = setup();
    let d: EpisodeData = { ...ep, edit: { ...ep.edit, cuts: { [a]: { ...NO_CUT, in: 1, out: 8, volume: 0.5 }, [b]: { ...NO_CUT, in: 0, out: 9.2, volume: 1 } } } };
    let r = reelOf(d);
    expect(r.clips.map((c) => [c.in, c.out, c.start, c.seconds, c.volume])).toEqual([[1, 8, 0, 7, 0.5], [0, 9.2, 7, 9.2, 1]]);
    expect(r.seconds).toBe(16.2);
    expect(r.cues.map((c) => c.text)).toEqual(["하나야!", "토끼를 봤어!"]);
    expect(r.cues[0].start).toBe(3.5);
    // the editor still lists the line that was cut away
    expect(r.clips[1].lines.map((l) => l.text)).toEqual(["같이 가자."]);
    d = { ...d, edit: { ...d.edit, subs: { [lines[0]]: { text: "하나야—!", at: 2, dur: 1.5, hide: false }, [lines[1]]: { text: "", at: -1, dur: 0, hide: true } } } };
    r = reelOf(d);
    expect(r.cues).toHaveLength(1);
    expect(r.cues[0]).toMatchObject({ text: "하나야—!", start: 1, dur: 1.5, auto: false });
    // nonsense trims fall back to the whole clip
    r = reelOf({ ...ep, edit: { ...ep.edit, cuts: { [a]: { ...NO_CUT, in: 50, out: 2, volume: 1 } } } });
    expect(r.clips[0].seconds).toBeGreaterThan(0.4);
    expect(r.clips[0].out).toBe(10);
  });

  it("a sequence without a picked take is skipped", () => {
    const { ep, a } = setup();
    const d = { ...ep, scenes: ep.scenes.map((sc) => ({ ...sc, clips: { ...sc.clips, [a]: { ...sc.clips[a], pick: "" } } })) };
    const r = reelOf(d);
    expect(r.clips.map((c) => c.assetId)).toEqual(["v2"]);
    expect(r.clips[0].start).toBe(0);
  });

  it("subtitle file, cut list and file names", () => {
    const { ep } = setup();
    const r = reelOf(ep);
    const srt = srtOf(r);
    expect(srt.startsWith("1\n00:00:04,500 --> ")).toBe(true);
    expect(srt).toContain("\n\n3\n00:00:19,500 --> ");
    expect(srt).toContain("같이 가자.");
    const csv = cutListOf(r, (id) => `${id}.mp4`);
    expect(csv.split("\n")[0]).toBe("no,shot,file,source_in,source_out,record_in,record_out,volume_percent,transition_in,transition_seconds");
    expect(csv.split("\n")[2]).toBe("2,S#01-C03,v2.mp4,00:00:00.000,00:00:12.000,00:00:10.000,00:00:22.000,100,cut,0");
    expect(clipFileName("하나와 몰리 1화", 2, "S#01-C03", "mp4")).toBe("하나와 몰리 1화_002_S01-C03.mp4");
    expect(clipFileName('a/b:c', 1, "S#01-C01", "webm")).toBe("a b c_001_S01-C01.webm");
  });

  it("subtitles wrap to the picture's width", () => {
    const fits = (s: string) => s.length <= 10;
    expect(wrapLines("토끼를 봤어! 저기 숲 속에", fits)).toEqual(["토끼를 봤어! 저기", "숲 속에"]);
    expect(wrapLines("가나다라마바사아자차카타파하", fits)).toEqual(["가나다라마바사아자차", "카타파하"]);
    expect(wrapLines("a b c d e f g h i j k l m n o p q r s t u v w x y z", (s) => s.length <= 5)).toHaveLength(3);
  });

  it("the stage: approved after the video, re-opened by an edit; older documents read", () => {
    const { series, ep, a } = setup();
    const mark = seriesBasis(series);
    let d = ep;
    for (const st of ["scenes", "script", "shots", "acting"] as const) d = approveEpStage(d, st, mark);
    expect(epStageIssues(d, "edit", mark, 30, []).join(" ")).toContain("먼저 영상 생성을 승인하세요");
    d = approveEpStage(d, "video", mark);
    expect(epStageIssues(d, "edit", mark, 30, [])).toEqual([]);
    expect(epStageStatus(d, "edit", mark)).toBe("empty");
    d = approveEpStage(d, "edit", mark);
    expect(d.approvedThrough).toBe(5);
    const cut = { ...d, edit: { ...d.edit, cuts: { [a]: { ...NO_CUT, in: 1, out: 0, volume: 1 } } } };
    expect(epStageStatus(cut, "edit", mark)).toBe("recheck");
    expect(epStageStatus(cut, "video", mark)).toBe("approved");
    const old = JSON.parse(JSON.stringify(ep));
    delete old.edit;
    delete old.approved.edit;
    expect(parseEpisode(old).edit).toMatchObject({ subsOn: true, fadeOut: 1, cuts: {} });
  });
});

describe("편집 5b: transitions, the title and the credits", () => {
  it("a dissolve overlaps the two clips and shortens the film; a dip to black does not; subtitles move along", () => {
    const { ep, b } = setup();
    let r = reelOf({ ...ep, edit: { ...ep.edit, cuts: { [b]: { ...NO_CUT, tr: "dissolve", trSec: 1 } } } });
    expect(r.clips.map((c) => [c.start, c.seconds, c.tr, c.trSec])).toEqual([[0, 10, "cut", 0], [9, 12, "dissolve", 1]]);
    expect(r.seconds).toBe(21);
    expect(r.cues[2].start).toBe(9 + 9 + 0.5);
    r = reelOf({ ...ep, edit: { ...ep.edit, cuts: { [b]: { ...NO_CUT, tr: "dip", trSec: 1 } } } });
    expect(r.clips[1]).toMatchObject({ start: 10, tr: "dip", trSec: 1 });
    expect(r.seconds).toBe(22);
    // never longer than half of either clip; the first clip has nothing before it
    const { a } = setup();
    r = reelOf({ ...ep, edit: { ...ep.edit, cuts: { [ep.scenes[0].shots[0].id]: { ...NO_CUT, tr: "dissolve", trSec: 2 }, [b]: { ...NO_CUT, in: 0, out: 3, tr: "dissolve", trSec: 3 } } } });
    expect(a).toBeTruthy();
    expect(r.clips[0]).toMatchObject({ start: 0, tr: "cut", trSec: 0 });
    expect(r.clips[1]).toMatchObject({ trSec: 1.5, start: 8.5 });
    expect(cutListOf(r, (id) => id).split("\n")[2]).toMatch(/,dissolve,1\.5$/);
  });

  it("the title card goes before the film and moves everything; over the picture it adds nothing; credits follow", () => {
    const { ep } = setup();
    const d = (edit: object) => parseEpisode({ ...ep, title: "길 잃은 밤", edit: { ...ep.edit, ...edit } });
    let r = reelOf(d({ title: { on: true, seconds: 3 } }), "하나와 몰리");
    expect(r.head).toBe(3);
    expect(r.title).toEqual({ text: "하나와 몰리", sub: "1화 · 길 잃은 밤", seconds: 3, over: false });
    expect(r.clips.map((c) => c.start)).toEqual([3, 13]);
    expect(r.cues[0].start).toBe(7.5);
    expect(r.seconds).toBe(25);
    expect(srtOf(r)).toContain("00:00:07,500 -->");
    r = reelOf(d({ title: { on: true, text: "몰리", sub: "첫 번째 이야기", over: true } }), "하나와 몰리");
    expect(r.head).toBe(0);
    expect(r.title).toMatchObject({ text: "몰리", sub: "첫 번째 이야기", over: true });
    expect(r.seconds).toBe(22);
    // credits: blank lines at the end go; without text nothing is added
    r = reelOf(d({ credits: { on: true, text: "연출: 홍길동\n\n© 2026\n\n", seconds: 5 } }));
    expect(r.credits).toEqual(["연출: 홍길동", "", "© 2026"]);
    expect(r.tail).toBe(5);
    expect(r.seconds).toBe(27);
    expect(reelOf(d({ credits: { on: true, text: "  \n" } })).tail).toBe(0);
    expect(reelOf(d({ credits: { on: true, text: Array.from({ length: 30 }, (_, i) => `줄 ${i}`).join("\n") } })).credits).toHaveLength(14);
    // old documents open with everything off
    const old = parseEpisode({ ...ep, edit: { cuts: { x: { in: 1, out: 0, volume: 1 } }, subsOn: false } });
    expect(old.edit).toMatchObject({ fadeIn: 0, title: { on: false }, credits: { on: false }, cuts: { x: { tr: "cut", trSec: 0.6 } } });
    expect(reelOf(old)).toMatchObject({ head: 0, tail: 0, title: null, credits: [] });
  });
});

describe("편집: 클립 순서 바꾸기", () => {
  it("the team's order wins; a clip it does not name follows its neighbour of the shot order", () => {
    expect(clipOrder(["a", "b", "c"], [])).toEqual(["a", "b", "c"]);
    expect(clipOrder(["a", "b", "c"], ["c", "a", "b"])).toEqual(["c", "a", "b"]);
    // "b" was picked later; "x" is gone
    expect(clipOrder(["a", "b", "c"], ["c", "x", "a"])).toEqual(["c", "a", "b"]);
    expect(clipOrder(["a", "b", "c"], ["c", "b"])).toEqual(["a", "c", "b"]);
    expect(clipOrder(["a", "b"], ["x"])).toEqual(["a", "b"]);
  });

  it("the film, its subtitles and the cut list follow the order; the first clip has no transition", () => {
    const { ep, a, b } = setup();
    const d = { ...ep, edit: { ...ep.edit, order: [b, a], cuts: { [b]: { ...NO_CUT, tr: "dissolve" as const, trSec: 1 } } } };
    const r = reelOf(d);
    expect(r.clips.map((c) => [c.code, c.start, c.seconds, c.tr])).toEqual([["S#01-C03", 0, 12, "cut"], ["S#01-C01", 12, 10, "cut"]]);
    expect(r.cues.map((c) => c.text)).toEqual(["같이 가자.", "하나야!", "토끼를 봤어!"]);
    expect(r.cues[1].start).toBe(12 + 4.5);
    expect(inShotOrder(r, d)).toBe(false);
    expect(inShotOrder(reelOf(ep), ep)).toBe(true);
    expect(cutListOf(r, (id) => id).split("\n")[1]).toContain("S#01-C03");
    expect(parseEpisode(d).edit.order).toEqual([b, a]);
  });
});
