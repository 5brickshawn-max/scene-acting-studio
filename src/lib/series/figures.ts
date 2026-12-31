/**
 * 비례도 읽기: where the figures of a line-up really begin and end. The AI says who stands where, roughly; the pixels
 * say where the head and the soles are. Pure (RGBA pixels in, boxes out), for the server and the browser.
 */
import { backgroundMask, edgeColor, type CropBox } from "./sizes";

type Line = { from: number; to: number; color: [number, number, number] };

/** Thin straight lines across the picture (a height chart's grid): rows, or columns with `across` = false. */
function thinLines(px: Uint8ClampedArray, w: number, h: number, bg: [number, number, number], across: boolean): Line[] {
  const n = across ? h : w, len = across ? w : h;
  const at = (i: number, k: number) => (across ? i * w + k : k * w + i) * 4;
  const hit: ([number, number, number] | null)[] = [];
  for (let i = 0; i < n; i++) {
    const seen = new Map<number, [number, number, number, number, number, number]>();
    for (let k = 0; k < len; k++) {
      const p = at(i, k);
      if (px[p + 3] < 16 || Math.abs(px[p] - bg[0]) + Math.abs(px[p + 1] - bg[1]) + Math.abs(px[p + 2] - bg[2]) < 18) continue;
      const key = ((px[p] >> 5) << 6) | ((px[p + 1] >> 5) << 3) | (px[p + 2] >> 5);
      const c = seen.get(key) ?? [0, 0, 0, 0, k, k];
      seen.set(key, [c[0] + 1, c[1] + px[p], c[2] + px[p + 1], c[3] + px[p + 2], c[4], k]);
    }
    const best = [...seen.values()].reduce((a, b) => (b[0] > a[0] ? b : a), [0, 0, 0, 0, 0, 0]);
    // a grid line runs from side to side; the outline of a tall figure does not
    hit.push(best[0] >= len * 0.35 && best[4] <= len * 0.15 && best[5] >= len * 0.85 ? [best[1] / best[0], best[2] / best[0], best[3] / best[0]] : null);
  }
  const out: Line[] = [];
  const thick = Math.max(4, Math.round(n * 0.012));
  for (let i = 0; i < n; i++) {
    if (!hit[i]) continue;
    let to = i;
    while (to + 1 < n && hit[to + 1]) to++;
    if (to - i < thick) out.push({ from: i, to, color: hit[i]! });
    i = to;
  }
  return out;
}

/**
 * Takes the grid lines out of the picture, in place: only where there is background on both sides of the line, so a
 * figure in front of one keeps its pixels; under the soles only the line's own colour goes. Returns how many lines there were.
 */
export function eraseLines(px: Uint8ClampedArray, w: number, h: number): number {
  const bg = edgeColor(px, w, h);
  const blank = (p: number) => px[p + 3] < 16 || (Math.abs(px[p] - bg[0]) <= 34 && Math.abs(px[p + 1] - bg[1]) <= 34 && Math.abs(px[p + 2] - bg[2]) <= 34);
  let count = 0;
  for (const across of [true, false]) {
    const n = across ? h : w, len = across ? w : h;
    const at = (i: number, k: number) => (across ? i * w + k : k * w + i) * 4;
    for (const line of thinLines(px, w, h, bg, across)) {
      count++;
      // the soft edge of the line goes with it
      const a = Math.max(0, line.from - 2), b = Math.min(n - 1, line.to + 2);
      for (let k = 0; k < len; k++) {
        const before = a === 0 || blank(at(a, k)), after = b === n - 1 || blank(at(b, k));
        if (!before && !after) continue;
        const open = before && after;
        // something stands on the line (or hangs from it): only the line itself goes
        for (let i = open ? a : line.from; i <= (open ? b : line.to); i++) {
          const p = at(i, k);
          if (!open && Math.abs(px[p] - line.color[0]) + Math.abs(px[p + 1] - line.color[1]) + Math.abs(px[p + 2] - line.color[2]) > 60) continue;
          [px[p], px[p + 1], px[p + 2], px[p + 3]] = [bg[0], bg[1], bg[2], 255];
        }
      }
    }
  }
  return count;
}

type Blob = { area: number; x0: number; y0: number; x1: number; y1: number };

/** Everything that stands apart from the background, piece by piece (label 0 = background or a speck). */
function pieces(mask: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h);
  const blobs: Blob[] = [{ area: 0, x0: 0, y0: 0, x1: 0, y1: 0 }];
  const stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (mask[s] || label[s]) continue;
    const n = blobs.length;
    const b: Blob = { area: 0, x0: w, y0: h, x1: 0, y1: 0 };
    label[s] = n;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w, y = (i / w) | 0;
      b.area++;
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
      b.y0 = Math.min(b.y0, y);
      b.y1 = Math.max(b.y1, y);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const j = yy * w + xx;
          if (!mask[j] && !label[j]) {
            label[j] = n;
            stack.push(j);
          }
        }
    }
    blobs.push(b);
  }
  return { label, blobs };
}

/**
 * Rough boxes closed in on the figures they mean. A box takes the piece it covers most of; figures that touch are one
 * piece and are cut at their own boxes. A box the pixels say nothing about (a painted background) stays as it was.
 */
export function snapBoxes(source: Uint8ClampedArray, w: number, h: number, boxes: CropBox[]): CropBox[] {
  const px = new Uint8ClampedArray(source);
  eraseLines(px, w, h);
  const { label, blobs } = pieces(backgroundMask(px, w, h), w, h);
  const area = boxes.map(([x, y, bw, bh]) => ({ x0: Math.max(0, Math.floor(x * w)), y0: Math.max(0, Math.floor(y * h)), x1: Math.min(w - 1, Math.ceil((x + bw) * w)), y1: Math.min(h - 1, Math.ceil((y + bh) * h)) }));
  const main = area.map((a) => {
    const inside = new Map<number, number>();
    for (let y = a.y0; y <= a.y1; y++) for (let x = a.x0; x <= a.x1; x++) if (label[y * w + x]) inside.set(label[y * w + x], (inside.get(label[y * w + x]) ?? 0) + 1);
    return [...inside].reduce((m, c) => (c[1] > m[1] ? c : m), [0, 0])[0];
  });
  return boxes.map((box, n) => {
    const m = main[n], a = area[n];
    if (!m) return box;
    let b = { ...blobs[m] };
    if (main.filter((k) => k === m).length > 1) {
      // touching figures: this one's share is what lies in its box, with a little room
      const mx = Math.round((a.x1 - a.x0) * 0.04), my = Math.round((a.y1 - a.y0) * 0.1);
      const r = { x0: Math.max(0, a.x0 - mx), x1: Math.min(w - 1, a.x1 + mx), y0: Math.max(0, a.y0 - my), y1: Math.min(h - 1, a.y1 + my) };
      b = { area: 0, x0: w, y0: h, x1: 0, y1: 0 };
      for (let y = r.y0; y <= r.y1; y++)
        for (let x = r.x0; x <= r.x1; x++)
          if (label[y * w + x] === m) b = { area: b.area + 1, x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) };
      if (b.y0 <= r.y0 && b.y1 >= r.y1) return box;
    } else
      // a part drawn apart from the body (a floating hat); the letters of a name are too small to count
      blobs.forEach((k, i) => {
        const cx = (k.x0 + k.x1) / 2, cy = (k.y0 + k.y1) / 2;
        if (i && i !== m && !main.includes(i) && k.area >= blobs[m].area * 0.02 && cx >= a.x0 && cx <= a.x1 && cy >= a.y0 && cy <= a.y1) b = { area: b.area, x0: Math.min(b.x0, k.x0), y0: Math.min(b.y0, k.y0), x1: Math.max(b.x1, k.x1), y1: Math.max(b.y1, k.y1) };
      });
    const tall = (b.y1 - b.y0 + 1) / (a.y1 - a.y0 + 1), wide = (b.x1 - b.x0 + 1) / (a.x1 - a.x0 + 1);
    if (tall < 0.4 || tall > 2.2 || wide > 3) return box;
    return [b.x0 / w, b.y0 / h, (b.x1 - b.x0 + 1) / w, (b.y1 - b.y0 + 1) / h];
  });
}
