import { describe, expect, it } from "vitest";
import { eraseLines, snapBoxes } from "@/lib/series/figures";
import { applySeriesJob } from "@/lib/series/jobs";
import { createSeries } from "@/lib/series/model";
import { sizeItems, type CropBox } from "@/lib/series/sizes";

const W = 400, H = 200;
type Rgb = [number, number, number];
function canvas() {
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  const rect = (x: number, y: number, w: number, h: number, c: Rgb) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px.set([...c, 255], (j * W + i) * 4);
  };
  return { px, rect };
}
const px4 = (b: CropBox) => [Math.round(b[0] * W), Math.round(b[1] * H), Math.round(b[2] * W), Math.round(b[3] * H)];

describe("비례도에서 전신 찾기", () => {
  it("closes rough boxes in on the figures, through grid lines and past a name's letters", () => {
    const { px, rect } = canvas();
    for (const y of [20, 60, 100, 140, 180]) rect(0, y, W, 2, [230, 150, 190]);
    rect(50, 80, 40, 100, [200, 60, 40]); // stands on the floor line
    rect(200, 30, 60, 150, [240, 150, 190]); // almost the colour of the lines
    for (let i = 0; i < 6; i++) rect(205 + i * 8, 188, 4, 6, [20, 20, 20]);
    expect(snapBoxes(px, W, H, [[0.1, 0.35, 0.15, 0.6], [0.48, 0.2, 0.2, 0.78]]).map(px4)).toEqual([[50, 80, 40, 100], [200, 30, 60, 150]]);
    // the straight outline of a tall figure is no grid line
    const tall = canvas();
    tall.rect(100, 40, 80, 140, [240, 190, 150]);
    tall.rect(178, 40, 2, 140, [20, 20, 20]);
    expect(eraseLines(tall.px, W, H)).toBe(0);
    // a figure in front of a line keeps its pixels
    expect(eraseLines(px, W, H)).toBe(5);
    expect([...px.slice((100 * W + 230) * 4, (100 * W + 230) * 4 + 3)]).toEqual([240, 150, 190]);
    expect([...px.slice((100 * W + 150) * 4, (100 * W + 150) * 4 + 3)]).toEqual([255, 255, 255]);
  });

  it("cuts figures that touch at their own boxes, and leaves a box on a painted background alone", () => {
    const { px, rect } = canvas();
    rect(50, 50, 60, 130, [200, 60, 40]);
    rect(110, 120, 60, 60, [40, 60, 200]);
    const [a, b] = snapBoxes(px, W, H, [[0.125, 0.27, 0.15, 0.62], [0.275, 0.58, 0.15, 0.31]]).map(px4);
    expect([a[1], a[3], b[1], b[3]]).toEqual([50, 130, 114, 66].map((v, i) => (i < 2 ? v : [b[1], b[3]][i - 2])));
    expect(b[1] + b[3]).toBe(180);
    const noise = canvas();
    for (let i = 0; i < W * H; i++) noise.px.set([(i * 37) % 255, (i * 91) % 255, (i * 53) % 255, 255], i * 4);
    const box: CropBox = [0.2, 0.2, 0.2, 0.4];
    expect(snapBoxes(noise.px, W, H, [box])).toEqual([box]);
  });
});

describe("비례도 읽기의 적용", () => {
  const who = (name: string, forms: string[] = []) => ({ name, role: "lead", intro: "", personality: "", want: "", appearance: "", costume: "", voice: "", looks: forms.map((f) => ({ kind: "form", name: f, description: "", where: "" })) });
  const start = () => {
    const d = applySeriesJob(createSeries("t", "series", { episodeCount: 1 }), "sx_characters", { characters: [who("하나"), who("아빠"), who("몰리", ["백조"])] });
    return { ...d, sizes: { ...d.sizes, lineupAssetId: "row" } };
  };
  const fig = (character: string, form: string, top: number, writtenCm = 0) => ({ character, form, left: 100, top, right: 200, bottom: 900, writtenCm });
  const out = (p: object = {}) => ({ assetId: "row", figures: [fig("하나", "", 400), fig("아빠", "", 100), fig("몰리", "‘백조’", 650), fig("누구", "", 100)], base: { character: "아빠", form: "", cm: 180 }, ...p });
  const cms = (d: ReturnType<typeof start>) => sizeItems(d).map((i) => i.cm);

  it("sets everyone's figure and height, against the base's own height when it has one", () => {
    const d = applySeriesJob(start(), "sx_lineup", out());
    expect(cms(d)).toEqual([113, 180, 0, 56]);
    expect(sizeItems(d).map((i) => i.assetId)).toEqual(["row", "row", "", "row"]);
    expect(sizeItems(d)[0].box.map((v) => +v.toFixed(3))).toEqual([0.1, 0.4, 0.1, 0.5]);
    const set = start();
    const dad = set.characters[1].id;
    expect(cms(applySeriesJob({ ...set, sizes: { ...set.sizes, of: { [dad]: { cm: 176, assetId: "", box: [0, 0, 1, 1] } } } }, "sx_lineup", out()))).toEqual([110, 176, 0, 55]);
  });

  it("heights written on the picture count first; an answer about an earlier picture is dropped", () => {
    expect(cms(applySeriesJob(start(), "sx_lineup", out({ figures: [fig("하나", "", 400, 100), fig("아빠", "", 100)] })))).toEqual([100, 160, 0, 0]);
    const d = start();
    expect(applySeriesJob(d, "sx_lineup", out({ assetId: "old" }))).toBe(d);
  });
});
