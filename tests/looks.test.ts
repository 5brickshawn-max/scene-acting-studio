import { describe, expect, it } from "vitest";
import { keyframePrompt, sequencePrompt, sequencesOf } from "@/lib/series/acting";
import { LookSchema, addLookPicture, approveStage, createEpisode, createSeries, seriesAssetIds, seriesBasis, setShotLook, stageStatus, type EpisodeData, type SeriesData } from "@/lib/series/model";
import { PLAN_OUT, applyEpisodeJob, applySeriesJob } from "@/lib/series/jobs";
import { lookPrompt, seriesPlan } from "@/lib/higgsfield/series-plan";

const shot = (p: object) => ({ size: "MS", angle: "eye", move: "static", lens: 35, seconds: 3, description: "", characters: [], assets: [], looks: [], blocks: [], bearing: 0, moved: [], ...p });

function setup(shots: object[]): { series: SeriesData; ep: EpisodeData; molly: string; hana: string } {
  let series = createSeries("하나와 몰리", "series", { episodeCount: 1, episodeSeconds: 30 });
  const person = (name: string) => ({ name, role: "lead", intro: "", personality: "", want: "", appearance: "분홍 양말 인형", costume: "", voice: "" });
  series = applySeriesJob(series, "sx_characters", { characters: [person("하나"), person("몰리")] });
  series = applySeriesJob(series, "sx_assets", { items: [{ kind: "location", name: "캠핑장", description: "숲속", character: "" }] });
  const look = (id: string, kind: string, name: string, description: string, sheetAssetId = "") => LookSchema.parse({ id, kind, name, description, sheetAssetId });
  series = {
    ...series,
    style: { ...series.style, prompt: "Soft 2D animation" },
    assets: series.assets.map((a) => ({ ...a, imageAssetId: "pic-camp" })),
    characters: series.characters.map((c) =>
      c.name === "하나"
        ? { ...c, imageAssetId: "img-hana", sheetAssetId: "sheet-hana", looks: [look("camp", "outfit", "캠핑", "노란 야구모자, 파란 멜빵바지", "sheet-hana-camp"), look("rain", "outfit", "우비", "노란 우비와 장화")] }
        : { ...c, imageAssetId: "img-molly", sheetAssetId: "sheet-molly", looks: [look("eagle", "form", "독수리", "커다란 분홍 독수리", "sheet-eagle"), look("umbrella", "form", "우산", "분홍 우산")] },
    ),
  };
  let ep = createEpisode("s", 1, "");
  ep = applyEpisodeJob(ep, "ep_scenes", { scenes: [{ intExt: "EXT", place: "캠핑장", time: "낮", summary: "길을 찾는다", seconds: 12 }] });
  ep = applyEpisodeJob(ep, "ep_script", { scenes: [{ scene: 1, blocks: [{ kind: "action", character: "", paren: "", text: "몰리가 독수리로 변해 날아오른다." }] }] });
  ep = applyEpisodeJob(ep, "ep_shots", { cast: [], scenes: [{ scene: 1, set: [], staging: [], shots }] }, {}, series);
  const id = (name: string) => series.characters.find((c) => c.name === name)!.id;
  return { series, ep, molly: id("몰리"), hana: id("하나") };
}

describe("의상 변형·변신 형태", () => {
  it("the AI's shot list names looks; they are kept as ids, with what changes on screen", () => {
    const { ep, molly, hana } = setup([
      shot({ characters: ["하나", "몰리"], looks: [{ character: "하나", look: "캠핑", from: "" }] }),
      shot({ characters: ["몰리"], looks: [{ character: "몰리", look: "‘독수리’", from: "기본" }] }),
      shot({ characters: ["몰리"], looks: [{ character: "몰리", look: "기본", from: "독수리" }, { character: "하나", look: "캠핑", from: "" }, { character: "몰리", look: "없는 모습", from: "" }] }),
    ]);
    const [a, b, c] = ep.scenes[0].shots;
    expect(a.looks).toEqual({ [hana]: "camp" });
    expect(a.lookFrom).toEqual({});
    expect(b.looks).toEqual({ [molly]: "eagle" });
    expect(b.lookFrom).toEqual({ [molly]: "base" });
    // back to the base design on screen; someone who is not in the shot is left out
    expect(c.looks).toEqual({});
    expect(c.lookFrom).toEqual({ [molly]: "eagle" });
  });

  it("a sequence sends one sheet per look it shows and every shot says which look it is", () => {
    const { series, ep } = setup([
      shot({ characters: ["하나", "몰리"], looks: [{ character: "하나", look: "캠핑", from: "" }] }),
      shot({ characters: ["몰리"], looks: [{ character: "몰리", look: "독수리", from: "기본" }] }),
      shot({ characters: ["하나", "몰리"], looks: [{ character: "하나", look: "캠핑", from: "" }, { character: "몰리", look: "독수리", from: "" }] }),
    ]);
    const sc = ep.scenes[0];
    const r = sequencePrompt(series, ep, sc, sequencesOf(sc)[0]);
    expect(r.refs.map((x) => [x.n, x.name, x.assetId])).toEqual([
      [1, "하나 — 캠핑", "sheet-hana-camp"],
      [2, "몰리", "sheet-molly"],
      [3, "몰리 — 독수리", "sheet-eagle"],
      [4, "캠핑장", "pic-camp"],
    ]);
    expect(r.prompt).toContain('- Image 1: 하나 in the outfit "캠핑", design sheet');
    expect(r.prompt).toContain("- Image 2: 몰리, character design sheet — the base design.");
    expect(r.prompt).toContain('- Image 3: 몰리 transformed into the form "독수리", design sheet of that form.');
    expect(r.prompt).toContain('하나 wears the outfit "캠핑" (Image 1).\n몰리 is in the base design (Image 2).');
    expect(r.prompt).toContain('몰리 begins in the base design (Image 2) and changes on screen into the form "독수리" (Image 3)');
    expect(r.prompt).toContain('몰리 is in the form "독수리" (Image 3).');
    expect(r.prompt).toContain("Each character appears in the look their shot names");
    expect(r.prompt).not.toContain("The characters, their costumes and the place stay the same");
    expect(r.warnings.join()).not.toContain("시트");
    // the first frame shows the first shot as it begins: no eagle yet
    const k = keyframePrompt(series, ep, sc, sequencesOf(sc)[0]);
    expect(k.refs.map((x) => [x.n, x.assetId])).toEqual([[1, "sheet-hana-camp"], [2, "sheet-molly"], [3, "pic-camp"]]);
    expect(k.prompt).toContain('하나 wears the outfit "캠핑" (Image 1).');
    expect(k.prompt).not.toContain("독수리");
  });

  it("a look without a sheet goes by its description: an outfit on the base sheet, a form by words alone — and the team is told", () => {
    const { series, ep } = setup([shot({ characters: ["하나", "몰리"], looks: [{ character: "하나", look: "우비", from: "" }, { character: "몰리", look: "우산", from: "" }] })]);
    const sc = ep.scenes[0];
    const r = sequencePrompt(series, ep, sc, sequencesOf(sc)[0]);
    expect(r.refs.map((x) => x.assetId)).toEqual(["sheet-hana", "pic-camp"]);
    expect(r.prompt).toContain('하나 wears the outfit "우비" (노란 우비와 장화).');
    expect(r.prompt).toContain('몰리 is in the form "우산" (분홍 우산).');
    expect(r.warnings.filter((w) => w.includes("시트가 없습니다")).length).toBe(2);
  });

  it("characters who only show the base design are sent as before, whatever looks they have", () => {
    const { series, ep } = setup([shot({ characters: ["하나", "몰리"] })]);
    const sc = ep.scenes[0];
    const r = sequencePrompt(series, ep, sc, sequencesOf(sc)[0]);
    const plain = sequencePrompt({ ...series, characters: series.characters.map((c) => ({ ...c, looks: [] })) }, ep, sc, sequencesOf(sc)[0]);
    expect(r.prompt).toBe(plain.prompt);
    expect(r.prompt).toContain("The characters, their costumes and the place stay the same from shot to shot.");
  });

  it("a look set on a shot holds on the shots after it, up to the next change", () => {
    const { ep, molly } = setup([shot({ characters: ["몰리"] }), shot({ characters: ["몰리"] }), shot({ characters: ["몰리"] }), shot({ characters: ["몰리"], looks: [{ character: "몰리", look: "우산", from: "" }] }), shot({ characters: ["몰리"] })]);
    const shots = ep.scenes[0].shots;
    const out = setShotLook(shots, shots[1].id, molly, "eagle");
    expect(out.map((sh) => sh.looks[molly] ?? "")).toEqual(["", "eagle", "eagle", "umbrella", ""]);
    const back = setShotLook(out, out[1].id, molly, "");
    expect(back.map((sh) => sh.looks[molly] ?? "")).toEqual(["", "", "", "umbrella", ""]);
  });

  it("a look's sheet is drawn from the character's own design; the picture goes to that look", () => {
    const { series, molly, hana } = setup([shot({})]);
    const form = lookPrompt(series, molly, "umbrella");
    expect(form.references).toEqual(["img-molly"]);
    expect(form.prompt).toContain("In this form the character has turned into: 우산 — 분홍 우산");
    expect(form.prompt).toContain("must read at a glance as this same character transformed");
    const outfit = lookPrompt(series, hana, "rain");
    expect(outfit.prompt).toContain("Outfit of this sheet: 우비 — 노란 우비와 장화");
    expect(outfit.prompt).toContain("identical hair");
    const plan = seriesPlan({ target: "sx_character", model: "nano_banana_2_1", characterId: molly, lookId: "umbrella" }, series);
    expect(plan.kind).toBe("hf_sx_char");
    expect(plan.items[0].meta).toMatchObject({ characterId: molly, lookId: "umbrella" });
    expect(plan.items[0].label).toContain("몰리 · 우산 시트");
    let d = addLookPicture(series, molly, "umbrella", "new-sheet");
    const look = () => d.characters.find((c) => c.id === molly)!.looks.find((l) => l.id === "umbrella")!;
    expect(look().sheetAssetId).toBe("new-sheet");
    d = addLookPicture(d, molly, "umbrella", "second");
    expect(look().sheetAssetId).toBe("new-sheet");
    expect(look().images).toEqual(["second", "new-sheet"]);
    expect(seriesAssetIds(d)).toEqual(expect.arrayContaining(["new-sheet", "second", "sheet-eagle", "sheet-hana-camp"]));
    expect(addLookPicture(d, molly, "gone", "x")).toBe(d);
  });

  it("the AI's list of looks from the story is added per character; what the team has stays", () => {
    const { series, molly, hana } = setup([shot({})]);
    const answer = {
      looks: [
        { character: "몰리", kind: "form", name: "나비", description: "분홍 날개의 작은 나비", where: "S#4" },
        { character: "몰리", kind: "form", name: "독수리", description: "다른 설명", where: "S#2, 길을 찾을 때" },
        { character: "하나", kind: "outfit", name: "우 비", description: "덮어쓰지 않음", where: "S#5" },
        { character: "하나", kind: "outfit", name: "기본", description: "", where: "" },
        { character: "없는 사람", kind: "outfit", name: "잠옷", description: "", where: "" },
      ],
    };
    expect(PLAN_OUT.sx_looks.safeParse(answer).success).toBe(true);
    const approved = approveStage(series, "characters");
    const d = applySeriesJob(approved, "sx_looks", answer);
    const of = (id: string) => d.characters.find((c) => c.id === id)!.looks;
    expect(of(molly).map((l) => [l.name, l.kind, l.sheetAssetId])).toEqual([["독수리", "form", "sheet-eagle"], ["우산", "form", ""], ["나비", "form", ""]]);
    // an existing look keeps its text and sheet; only the empty note is filled
    expect(of(molly)[0]).toMatchObject({ description: "커다란 분홍 독수리", where: "S#2, 길을 찾을 때" });
    expect(of(molly)[2]).toMatchObject({ description: "분홍 날개의 작은 나비", where: "S#4" });
    expect(of(hana).map((l) => l.name)).toEqual(["캠핑", "우비"]);
    expect(of(hana)[1].description).toBe("노란 우비와 장화");
    // a new look re-opens the stage; an answer that only fills notes does not
    expect(stageStatus(d, "characters")).not.toBe("approved");
    const notes = applySeriesJob(approved, "sx_looks", { looks: [answer.looks[1]] });
    expect(stageStatus(notes, "characters")).toBe("approved");
    expect(applySeriesJob(approved, "sx_looks", { looks: [] })).toBe(approved);
  });

  it("characters arrive with their outfits and forms in one answer", () => {
    const person = { name: "몰리", role: "lead", intro: "", personality: "", want: "", appearance: "", costume: "", voice: "" };
    const answer = { characters: [{ ...person, looks: [{ kind: "form", name: "독수리", description: "분홍 독수리", where: "S#2" }, { kind: "form", name: "독 수리", description: "", where: "" }, { kind: "outfit", name: "기본", description: "", where: "" }] }, { ...person, name: "하나", looks: [] }] };
    expect(PLAN_OUT.sx_characters.safeParse(answer).success).toBe(true);
    const d = applySeriesJob(createSeries("t", "series"), "sx_characters", answer);
    expect(d.characters.map((c) => [c.name, c.looks.map((l) => [l.kind, l.name, l.where])])).toEqual([["몰리", [["form", "독수리", "S#2"]]], ["하나", []]]);
    // an answer asked for before looks existed still reads
    expect(applySeriesJob(createSeries("t", "series"), "sx_characters", { characters: [person] }).characters[0].looks).toEqual([]);
  });

  it("looks are part of the characters stage; a character without any reads as before looks existed", () => {
    const { series, hana } = setup([shot({})]);
    const none = { ...series, characters: series.characters.map((c) => ({ ...c, looks: [] })) };
    expect(seriesBasis(series)).not.toBe(seriesBasis(none));
    let d = approveStage(series, "characters");
    expect(stageStatus(d, "characters")).toBe("approved");
    // a candidate picture is not a decision
    d = { ...d, characters: d.characters.map((c) => (c.id === hana ? { ...c, looks: c.looks.map((l) => ({ ...l, images: ["x"] })) } : c)) };
    expect(stageStatus(d, "characters")).toBe("approved");
  });
});
