/**
 * 크기 비교: how tall every character — and every form it transforms into — is, and where its full figure can be cut
 * from (its sheet, its 기준 그림, or a line-up the team drew). From these come the chart of the characters stage, the
 * picture sent along with a clip or a keyframe (only those who are in it, on one scale), the sentence that says the
 * same in words, and the height of the 콘티 dummies.
 *
 * Kept beside the characters, not in them: a height is tuned at any time and re-opens no approval.
 */
import { z } from "zod";
import type { Character, Look, SeriesData } from "./model";

export const MAX_CM = 20_000;
/** x, y, width, height as parts (0–1) of the picture: from the top of the head to the soles */
export type CropBox = [number, number, number, number];
const part = z.number().min(0).max(1);
export const SizeSchema = z.object({
  /** 0 = not set */
  cm: z.number().min(0).max(MAX_CM).default(0),
  assetId: z.string().max(64).default(""),
  box: z.tuple([part, part, part, part]).default([0, 0, 1, 1]),
});
export type Size = z.infer<typeof SizeSchema>;
export const SizesSchema = z.object({
  /** by sizeKey */
  of: z.record(z.string().max(140), SizeSchema).default({}),
  /** 올린 비례도: the team's own line-up, a picture to measure and cut figures from */
  lineupAssetId: z.string().max(64).default(""),
});
export type Sizes = z.infer<typeof SizesSchema>;

export const sizeKey = (characterId: string, formId = "") => (formId ? `${characterId}:${formId}` : characterId);
const NONE: Size = { cm: 0, assetId: "", box: [0, 0, 1, 1] };

export type SizeItem = Size & { key: string; characterId: string; formId: string; /** "하나" · "하나 — 독수리" */ name: string };
const itemOf = (d: SeriesData, c: Character, form: Look | null): SizeItem => {
  const key = sizeKey(c.id, form?.id);
  return { ...(d.sizes.of[key] ?? NONE), key, characterId: c.id, formId: form?.id ?? "", name: form ? `${c.name.trim()} — ${form.name.trim() || "변신"}` : c.name.trim() };
};

/** Everyone the chart lists: each character, then its forms (an outfit changes no height). */
export function sizeItems(d: SeriesData): SizeItem[] {
  return d.characters.filter((c) => c.name.trim()).flatMap((c) => [itemOf(d, c, null), ...c.looks.filter((l) => l.kind === "form").map((l) => itemOf(d, c, l))]);
}

/** Has a height and a figure: can stand in the chart. */
export const drawable = (i: Size) => i.cm > 0 && Boolean(i.assetId);

/** The sizes a run of shots shows, in the cast's order. `looks` tells which looks of a character a run shows (null = base). */
export function sizesIn(d: SeriesData, people: Character[], looks: (c: Character) => (Look | null)[]): SizeItem[] {
  return people.flatMap((c) => {
    const shown = looks(c);
    const forms = [...new Set(shown)].filter((l): l is Look => l?.kind === "form");
    return [...(shown.some((l) => l?.kind !== "form") ? [itemOf(d, c, null)] : []), ...forms.map((l) => itemOf(d, c, l))];
  });
}

const cmText = (cm: number) => (cm >= 1000 ? `${Math.round(cm / 10) / 10} m` : `${Math.round(cm * 10) / 10} cm`);

/** The heights in words, against the tallest ("" when fewer than two are known: nothing to compare). */
export function sizesLine(items: SizeItem[]): string {
  const known = items.filter((i) => i.cm > 0);
  if (known.length < 2) return "";
  const tallest = known.reduce((m, i) => (i.cm > m.cm ? i : m));
  const rest = known.filter((i) => i !== tallest);
  const pct = (i: SizeItem) => Math.max(1, Math.round((i.cm / tallest.cm) * 100));
  return `RELATIVE HEIGHTS (standing, side by side at the same distance from the camera; keep them in every shot): ${tallest.name} is the tallest, ${cmText(tallest.cm)}; ${rest
    .map((i) => (pct(i) >= 99 ? `${i.name} is the same height` : `${i.name} is ${cmText(i.cm)}, ${pct(i)}% of ${tallest.name}'s height`))
    .join("; ")}.`;
}

/** Those who can stand in the picture sent along: empty when there are not two to compare. */
export function lineupOf(items: SizeItem[]): SizeItem[] {
  const list = items.filter(drawable);
  return list.length >= 2 ? list : [];
}

export const lineupRefLine = (n: number, items: SizeItem[], frame = false) =>
  `- Image ${n}: size chart. From left to right: ${items.map((i) => i.name).join(", ")}, all drawn to one scale on one floor line. Take from it only how tall each one is next to the others. Faces and costumes come from the design sheets; the row, the poses and the blank background are not part of the ${frame ? "picture" : "scene"}.`;

/** A character's own height in cm, if it is set (the 콘티 dummies). */
export const heightOf = (d: SeriesData, characterId: string) => d.sizes.of[characterId]?.cm || undefined;

/**
 * 비례도에서 키 계산: everyone marked on the same line-up is as tall as their box says, measured against one whose
 * height is known.
 */
export function measureLineup(sizes: Sizes, refKey: string): Sizes {
  const ref = sizes.of[refKey];
  if (!ref || !ref.cm || !ref.box[3] || !ref.assetId) return sizes;
  return {
    ...sizes,
    of: Object.fromEntries(
      Object.entries(sizes.of).map(([k, v]) => [k, k !== refKey && v.assetId === ref.assetId && v.box[3] ? { ...v, cm: Math.max(1, Math.min(MAX_CM, Math.round((ref.cm * v.box[3]) / ref.box[3]))) } : v]),
    ),
  };
}

/** One figure found on the line-up: whose, where, and the height written beside it (0 = none written). */
export type Found = { key: string; box: CropBox; cm: number };
/**
 * The line-up read by the AI, put in: everyone found takes the figure and the height from the picture. Heights written
 * on it count first; otherwise they are measured against `base`, at the height it already has (or the AI's guess).
 */
export function takeLineup(sizes: Sizes, assetId: string, found: Found[], base: { key: string; cm: number }): Sizes {
  const list = found.filter((f, i) => f.box[3] > 0 && found.findIndex((g) => g.key === f.key) === i);
  const written = list.filter((f) => f.cm > 0).map((f) => f.cm / f.box[3]).sort((a, b) => a - b);
  const from = list.find((f) => f.key === base.key);
  const known = from ?? list.find((f) => sizes.of[f.key]?.cm);
  const cm = known ? sizes.of[known.key]?.cm || (known === from ? base.cm : 0) : 0;
  const scale = written.length ? written[written.length >> 1] : known ? cm / known.box[3] : 0;
  const of = { ...sizes.of };
  for (const f of list) {
    const v = f.cm > 0 ? f.cm : f.box[3] * scale;
    of[f.key] = { cm: v > 0 ? Math.max(1, Math.min(MAX_CM, Math.round(v))) : of[f.key]?.cm ?? 0, assetId, box: f.box };
  }
  return { ...sizes, of };
}

export const setSize = (d: SeriesData, key: string, p: Partial<Size>): SeriesData => ({ ...d, sizes: { ...d.sizes, of: { ...d.sizes.of, [key]: { ...(d.sizes.of[key] ?? NONE), ...p } } } });

/** Chart lines: a round step that gives about four to nine lines. */
export function gridStep(maxCm: number) {
  for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) if (maxCm / s <= 8) return s;
  return 5000;
}

// ───────────────────────── cutting a figure out of its picture ─────────────────────────

/** The commonest colour along the edge of the picture: what a sheet's blank background looks like. */
export function edgeColor(px: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const count = new Map<number, [number, number, number, number]>();
  const see = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    // a see-through edge has no colour of its own
    if (px[i + 3] < 16) return;
    const k = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    const c = count.get(k) ?? [0, 0, 0, 0];
    count.set(k, [c[0] + 1, c[1] + px[i], c[2] + px[i + 1], c[3] + px[i + 2]]);
  };
  for (let x = 0; x < w; x++) (see(x, 0), see(x, h - 1));
  for (let y = 0; y < h; y++) (see(0, y), see(w - 1, y));
  if (!count.size) return [-999, -999, -999];
  const best = [...count.values()].reduce((a, b) => (b[0] > a[0] ? b : a));
  return [best[1] / best[0], best[2] / best[0], best[3] / best[0]];
}

/**
 * Which pixels are background: those of the edge's colour that can be reached from the edge (white inside the figure
 * — a shirt, the eyes — stays). 1 = background.
 */
export function backgroundMask(px: Uint8ClampedArray, w: number, h: number, tolerance = 34): Uint8Array {
  const mask = new Uint8Array(w * h);
  if (!w || !h) return mask;
  const [r, g, b] = edgeColor(px, w, h);
  const like = (i: number) => px[i * 4 + 3] < 16 || (Math.abs(px[i * 4] - r) <= tolerance && Math.abs(px[i * 4 + 1] - g) <= tolerance && Math.abs(px[i * 4 + 2] - b) <= tolerance);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!mask[i] && like(i)) {
      mask[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) (push(x), push((h - 1) * w + x));
  for (let y = 0; y < h; y++) (push(y * w), push(y * w + w - 1));
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return mask;
}

/** What is left without the blank margins, in pixels (null = nothing stands out from the background). */
export function contentBounds(mask: Uint8Array, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let i = 0; i < mask.length; i++) if (!mask[i]) (rows[(i / w) | 0]++, cols[i % w]++);
  // a speck of noise is no head
  const minR = Math.max(1, w * 0.008), minC = Math.max(1, h * 0.008);
  const first = (a: Uint32Array, m: number) => a.findIndex((v) => v > m);
  const last = (a: Uint32Array, m: number) => a.length - 1 - [...a].reverse().findIndex((v) => v > m);
  const y = first(rows, minR), x = first(cols, minC);
  if (x < 0 || y < 0) return null;
  return { x, y, w: last(cols, minC) - x + 1, h: last(rows, minR) - y + 1 };
}
