"use client";
/**
 * 크기 비교: cutting figures out of the characters' pictures and standing them side by side on one scale (canvas,
 * browser only). The measuring and the prompt are in lib/series/sizes.ts.
 */
import { uploadAsset } from "@/lib/upload";
import type { AssetView } from "@/lib/types";
import { eraseLines } from "@/lib/series/figures";
import { backgroundMask, contentBounds, type CropBox, type SizeItem } from "@/lib/series/sizes";

const pictures = new Map<string, Promise<ImageBitmap>>();
/** the picture's own pixels (fetched, so the canvas can be read back) */
function picture(a: AssetView): Promise<ImageBitmap> {
  let p = pictures.get(a.id);
  if (!p) {
    p = (async () => {
      const res = await fetch(a.url);
      if (!res.ok) throw new Error("그림을 읽지 못했습니다. 화면을 새로 고친 뒤 다시 시도하세요.");
      return createImageBitmap(await res.blob());
    })();
    // a failed read is tried again next time
    p.catch(() => pictures.delete(a.id));
    pictures.set(a.id, p);
  }
  return p;
}

const cleaned = new Map<string, Promise<ImageBitmap | HTMLCanvasElement>>();
/** The picture without the grid lines of a height chart (the picture itself when it has none). */
function clean(a: AssetView): Promise<ImageBitmap | HTMLCanvasElement> {
  let p = cleaned.get(a.id);
  if (!p) {
    p = picture(a).then((im) => {
      const k = Math.min(1, 2400 / Math.max(im.width, im.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(im.width * k);
      canvas.height = Math.round(im.height * k);
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(im, 0, 0, canvas.width, canvas.height);
      const data = g.getImageData(0, 0, canvas.width, canvas.height);
      if (!eraseLines(data.data, canvas.width, canvas.height)) return im;
      g.putImageData(data, 0, 0);
      return canvas;
    });
    p.catch(() => cleaned.delete(a.id));
    cleaned.set(a.id, p);
  }
  return p;
}

const MAX_CUT = 1000;
async function crop(a: AssetView, [x, y, w, h]: CropBox) {
  const im = await clean(a);
  const sw = Math.max(1, w * im.width), sh = Math.max(1, h * im.height);
  const k = Math.min(1, MAX_CUT / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(im, x * im.width, y * im.height, sw, sh, 0, 0, canvas.width, canvas.height);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  return { canvas, g, data, mask: backgroundMask(data.data, canvas.width, canvas.height) };
}

const cuts = new Map<string, Promise<HTMLCanvasElement>>();
/** One figure without its blank background. */
export function cutout(a: AssetView, box: CropBox): Promise<HTMLCanvasElement> {
  const key = `${a.id}|${box.join(",")}`;
  let p = cuts.get(key);
  if (!p) {
    p = crop(a, box).then(({ canvas, g, data, mask }) => {
      for (let i = 0; i < mask.length; i++) if (mask[i]) data.data[i * 4 + 3] = 0;
      g.putImageData(data, 0, 0);
      return canvas;
    });
    p.catch(() => cuts.delete(key));
    cuts.set(key, p);
  }
  return p;
}

/** The box drawn by hand, closed in on the figure: its top is the head, its bottom the feet. */
export async function trimBox(a: AssetView, box: CropBox): Promise<CropBox> {
  const { canvas, mask } = await crop(a, box);
  const b = contentBounds(mask, canvas.width, canvas.height);
  if (!b || b.w < canvas.width * 0.05 || b.h < canvas.height * 0.1) return box;
  const [x, y, w, h] = box;
  return [x + (b.x / canvas.width) * w, y + (b.y / canvas.height) * h, (b.w / canvas.width) * w, (b.h / canvas.height) * h];
}

const H = 1000, GAP = 60, PAD = 50, MAX_W = 2400;
/** Everyone on one floor line at one scale, on white — no names, no lines: nothing a video could copy. */
export async function drawLineup(items: SizeItem[], assets: Map<string, AssetView>): Promise<HTMLCanvasElement> {
  const cut = await Promise.all(
    items.map((i) => {
      const a = assets.get(i.assetId);
      if (!a) throw new Error(`${i.name}의 전신 그림을 불러오지 못했습니다. 화면을 새로 고치거나 캐릭터 단계의 크기 비교표에서 다시 고르세요.`);
      return cutout(a, i.box);
    }),
  );
  const max = Math.max(...items.map((i) => i.cm));
  const sized = items.map((i, n) => {
    const h = (i.cm / max) * H;
    return { h, w: (cut[n].width / cut[n].height) * h };
  });
  const total = sized.reduce((t, s) => t + s.w, 0) + GAP * (items.length - 1) + PAD * 2;
  const k = Math.min(1, MAX_W / total);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(total * k);
  canvas.height = Math.round((H + PAD * 2) * k);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(k, k);
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#c9ccd1";
  g.fillRect(PAD / 2, PAD + H, total - PAD, 3);
  let x = PAD;
  sized.forEach((s, n) => {
    g.drawImage(cut[n], x, PAD + H - s.h, s.w, s.h);
    x += s.w + GAP;
  });
  return canvas;
}

const sent = new Map<string, Promise<string>>();
/** The chart as a stored picture, to send with a generation. The same people at the same heights are stored once per visit. */
export function uploadLineup(items: SizeItem[], assets: Map<string, AssetView>, to: { workspaceId: string; projectId: string }): Promise<string> {
  const key = JSON.stringify([to.projectId, items.map((i) => [i.key, i.cm, i.assetId, i.box])]);
  let p = sent.get(key);
  if (!p) {
    p = (async () => {
      const canvas = await drawLineup(items, assets);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (!blob) throw new Error("크기 비교표를 만들지 못했습니다. ‘크기 비교표 함께 보내기’를 끄고 다시 시도하세요.");
      return (await uploadAsset({ file: new File([blob], "크기 비교표.png", { type: "image/png" }), kind: "acting_ref", ...to })).id;
    })();
    p.catch(() => sent.delete(key));
    sent.set(key, p);
  }
  return p;
}
