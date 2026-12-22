import { describe, expect, it } from "vitest";
import { dummyStyle } from "@/lib/series/dummy-look";
import { actorsOf, type Fig } from "@/lib/series/board";

const of = (name: string, text: string, kind: "biped" | "quad" | "blob" = "biped") => dummyStyle(name, text, kind, "#D64533");

describe("콘티 더미의 모습", () => {
  it("wears what the character is said to wear, each piece in its own colour", () => {
    expect(of("하나", "여섯 살 여자아이. 빨간 곱슬머리를 양갈래로 묶었다. 파란 눈. 노란 모자, 흰 티셔츠에 파란 멜빵 반바지, 노란 운동화")).toMatchObject({
      hair: "#CF4336", hairStyle: "pigtails", hat: "cap", hatColor: "#F0C63C", outfit: "overalls", over: "#3E78C9", top: "#F1F0EB", shortSleeves: true, legs: "short", shoes: "#F0C63C",
    });
    expect(of("할아버지", "흰 수염. 회색 챙 넓은 모자, 베이지색 조끼, 하늘색 티셔츠, 남색 반바지")).toMatchObject({ beard: "full", hat: "brim", hatColor: "#8E9298", outfit: "vest", over: "#E3D2AE", top: "#86BFE6", bottom: "#2B3A67" });
    expect(of("탐험가", "짧은 금발의 남자").hair).toBe("#E6BE55");
    expect(of("엄마", "머리는 검은색이고 안경을 썼다")).toMatchObject({ hair: "#2A2B31", glasses: true });
  });

  it("a colour belongs to its own thing, and what is denied is not worn", () => {
    expect(of("a", "파란 눈과 갈색 머리").hair).toBe("#7B5134");
    expect(of("a", "붉은색 망토. 신발은 은색").cape).toBe("#CF4336");
    expect(of("a", "a boy that is covered in mud")).toMatchObject({ hat: "", hair: "#4A3528" });
    expect(of("a", "안경은 쓰지 않는다. 수염이 없다.")).toMatchObject({ glasses: false, beard: "" });
  });

  it("nothing said: the marker colour and plain hair", () => {
    expect(of("엑스트라", "")).toMatchObject({ top: "#D64533", hat: "", outfit: "shirt", species: "" });
  });

  it("an animal looks like its kind; a person who owns one stays a person", () => {
    expect(of("뭉치", "하얀 강아지", "quad")).toMatchObject({ species: "dog", fur: "#F1F0EB" });
    expect(of("음매", "순한 젖소", "quad").species).toBe("cow");
    expect(of("삐약이", "노란 병아리", "blob").species).toBe("bird");
    expect(of("하나", "강아지를 좋아하는 아이").species).toBe("");
    expect(of("토끼 아저씨", "회색 털").species).toBe("rabbit");
  });

  it("clothes are drawn but never change the body", () => {
    const f = { id: "a", name: "", x: 0, z: 0, rot: 0, head: 0, pose: "stand", fly: 0 } as Fig;
    const [a] = actorsOf([f], [{ id: "a", name: "하나", text: "여섯 살 아이", wears: "토끼 귀가 달린 분홍 후드" }], {});
    expect(a.body).toBe("child");
    expect(a.style).toMatchObject({ species: "", top: "#EE93B0" });
  });
});
