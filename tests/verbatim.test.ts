import { describe, expect, it } from "vitest";
import { changedLines, correctionRequest, type ScriptOut } from "@/lib/series/verbatim";

const given = `S#1. 캠핑장 - 밤
하나가 손전등을 켠다. 숲 쪽에서 바스락 소리가 난다.
아빠
하나야, 어디 가니!
하나
(작게) 쉿… 토끼를 봤어.
아빠
토끼? 이 밤중에?
하나
같이 가자. 무섭지 않아.`;
const out = (lines: [string, string][]): ScriptOut => ({ scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "하나가 손전등을 켠다." }, ...lines.map(([character, text]) => ({ kind: "dialogue" as const, character, paren: "", text }))] }] });

describe("원고 그대로: the script the team gave is not rewritten", () => {
  it("finds the lines that are not in the given script; spacing and punctuation do not count", () => {
    expect(changedLines(given, out([["아빠", "하나야, 어디 가니!"], ["하나", "쉿… 토끼를 봤어."], ["아빠", "토끼? 이 밤중에?"], ["하나", "같이 가자.  무섭지 않아"]]))).toEqual([]);
    const off = changedLines(given, out([["아빠", "하나야, 어디 가!"], ["하나", "쉿… 토끼를 봤어."], ["아빠", "토끼? 이 밤중에?"], ["하나", "같이 가자. 하나도 안 무서워."]]));
    expect(off.map((l) => l.text)).toEqual(["하나야, 어디 가!", "같이 가자. 하나도 안 무서워."]);
    expect(correctionRequest(off)).toContain("- S#1 하나: 같이 가자. 하나도 안 무서워.");
  });

  it("a treatment is not a script: lines written from it are not held to it", () => {
    const treatment = "하나는 캠핑장에서 토끼를 보고 숲으로 들어간다. 아빠는 겁이 많지만 하나를 따라간다. 둘은 숲에서 길을 잃고, 말하는 양말 인형 몰리를 만난다.";
    expect(changedLines(treatment, out([["아빠", "하나야, 어디 가니!"], ["하나", "토끼를 봤어!"], ["아빠", "같이 가자."]]))).toEqual([]);
    expect(changedLines("", out([["아빠", "하나야!"], ["하나", "응."]]))).toEqual([]);
  });
});

import { PlanInput } from "@/lib/series/jobs";
describe("대본 쓰기 / 대본 옮기기", () => {
  it("a request can ask for a new script instead of the given one", () => {
    expect(PlanInput.parse({ sceneIds: ["a"], fresh: true }).fresh).toBe(true);
    expect(PlanInput.parse({ sceneIds: ["a"] }).fresh).toBeUndefined();
  });
});

import { sceneHeadings, scenesCorrection } from "@/lib/series/verbatim";
describe("씬 구성: the scenes of the given script", () => {
  it("reads the numbered headings in the forms scripts use", () => {
    expect(sceneHeadings(given + "\nS#2. 숲 - 밤\n몰리가 나타난다.").map((h) => h.number)).toEqual([1, 2]);
    expect(sceneHeadings("씬 1. 거실 / 낮\n엄마: 밥 먹자.\n씬 2. 마당 / 밤\n개가 짖는다.\n씬3 옥상").map((h) => h.text)).toEqual(["씬 1. 거실 / 낮", "씬 2. 마당 / 밤", "씬3 옥상"]);
    expect(sceneHeadings("## Scene 1 - Kitchen\nhi\n**#2 Garden**\nbye")).toHaveLength(2);
    expect(sceneHeadings("INT. 거실 - 낮\n대사\nEXT. 마당 - 밤\n대사\nINT./EXT. 차 안 - 밤")).toHaveLength(3);
  });
  it("a treatment has none, and a text of several episodes is not counted", () => {
    expect(sceneHeadings("하나는 캠핑장에서 토끼를 본다.\n신 3명이 내려온다.\n#해시태그")).toEqual([]);
    expect(sceneHeadings("S#1 집\nS#2 숲\nS#1 학교\nS#2 운동장")).toEqual([]);
    expect(sceneHeadings("S#1 집")).toEqual([]);
  });
  it("the correction lists the headings", () => {
    const heads = sceneHeadings("S#1 집\nS#2 숲\nS#3 강");
    const t = scenesCorrection(heads, 2);
    expect(t).toContain("씬이 3개");
    expect(t).toContain("3. S#3 강");
  });
});
