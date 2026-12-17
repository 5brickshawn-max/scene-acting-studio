/**
 * 편집 (시리즈 제작): the episode as one film — the picked take of every sequence in order, each trimmed, with the
 * subtitles of its lines. Pure: the times come from the shot list and the team's corrections; the player and the
 * export (app/projects/[id]/series/reel.ts) follow this timeline.
 */
import { NO_CUT, NO_SUB, shotCode, type EpisodeData, type Transition } from "./model";
import { LINE_LEAD, sequencesOf, shotLines, speechSeconds } from "./acting";

/** A subtitle. `at` is seconds inside its clip (before trimming); `start` is its time in the film. */
export type Cue = { id: string; who: string; text: string; at: number; dur: number; start: number; auto: boolean; hide: boolean };
export type ReelClip = {
  seqId: string;
  sceneId: string;
  sceneIndex: number;
  code: string;
  assetId: string;
  /** the take's length as it was asked for (the file may differ by a fraction) */
  length: number;
  in: number;
  out: number;
  /** where it starts in the film, and how long it plays */
  start: number;
  seconds: number;
  volume: number;
  /** how the film comes into this clip, and for how long (0 for a cut; the first clip always starts plainly) */
  tr: Transition;
  trSec: number;
  /** every line of the sequence, also the hidden ones and those trimmed away (for the editor) */
  lines: Cue[];
};
export type Reel = {
  clips: ReelClip[];
  /** the whole film: title card, clips, credits */
  seconds: number;
  cues: Cue[];
  /** seconds of title card before the first clip, and of credits after the last */
  head: number;
  tail: number;
  title: { text: string; sub: string; seconds: number; over: boolean } | null;
  credits: string[];
};
export const MAX_CREDIT_LINES = 14;

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 클립 순서: the film's order of sequences. `order` is the team's (by sequence id); a sequence it does not name
 * (picked later, or new after a re-split) goes right after the one before it in the shot order.
 */
export function clipOrder(natural: string[], order: string[]): string[] {
  const have = new Set(natural);
  const out = [...new Set(order.filter((id) => have.has(id)))];
  if (!out.length) return natural;
  const placed = new Set(out);
  natural.forEach((id, i) => {
    if (placed.has(id)) return;
    const at = i ? out.indexOf(natural[i - 1]) + 1 : 0;
    out.splice(at, 0, id);
    placed.add(id);
  });
  return out;
}
/** Whether the film plays in the order of the shot list. */
export const inShotOrder = (reel: Reel, ep: EpisodeData) => {
  const natural = ep.scenes.flatMap((sc) => sequencesOf(sc).map((q) => q.id));
  const at = reel.clips.map((c) => natural.indexOf(c.seqId));
  return at.every((n, i) => !i || n > at[i - 1]);
};

export function reelOf(ep: EpisodeData, seriesTitle = ""): Reel {
  const clips: ReelClip[] = [];
  const cues: Cue[] = [];
  const e = ep.edit;
  const titleText = e.title.text.trim() || seriesTitle.trim() || ep.title.trim();
  const title = e.title.on && titleText ? { text: titleText, sub: e.title.sub.trim() || (e.title.text.trim() || seriesTitle.trim() ? [`${ep.number}화`, ep.title.trim()].filter(Boolean).join(" · ") : ""), seconds: e.title.seconds, over: e.title.over } : null;
  const credits = e.credits.on ? e.credits.text.split("\n").map((l) => l.trim()).slice(0, MAX_CREDIT_LINES) : [];
  while (credits.length && !credits[credits.length - 1]) credits.pop();
  const head = title && !title.over ? title.seconds : 0;
  let start = head;
  const natural = ep.scenes.flatMap((sc, sceneIndex) =>
    sequencesOf(sc).flatMap((seq) => {
      const clip = sc.clips[seq.id];
      const take = clip?.pick ? clip.takes.find((t) => t.assetId === clip.pick) : undefined;
      return take ? [{ sc, sceneIndex, seq, take }] : [];
    }),
  );
  const byId = new Map(natural.map((x) => [x.seq.id, x]));
  {
    for (const id of clipOrder(natural.map((x) => x.seq.id), e.order)) {
      const { sc, sceneIndex, seq, take } = byId.get(id)!;
      const cut = ep.edit.cuts[seq.id] ?? NO_CUT;
      const length = take.seconds || seq.seconds;
      const cin = Math.min(cut.in, Math.max(0, length - 0.5));
      const cout = cut.out > cin + 0.2 ? Math.min(cut.out, length) : length;
      const seconds = r2(cout - cin);
      // a dissolve plays the two clips over each other: this one starts that much earlier
      const before = clips[clips.length - 1];
      const tr: Transition = before ? cut.tr : "cut";
      const trSec = tr === "cut" ? 0 : r2(Math.max(0.2, Math.min(cut.trSec, before.seconds / 2, seconds / 2)));
      if (tr === "dissolve") start -= trSec;
      const lines: Cue[] = [];
      let from = 0;
      for (const sh of seq.shots) {
        let t = from;
        for (const b of shotLines(sc, sh)) {
          const sub = ep.edit.subs[b.id] ?? NO_SUB;
          const need = speechSeconds(b.text);
          const at = sub.at >= 0 ? sub.at : t + LINE_LEAD;
          const dur = sub.dur > 0 ? sub.dur : Math.max(1, need);
          t += LINE_LEAD + need;
          lines.push({ id: b.id, who: b.character.trim(), text: sub.text.trim() || b.text.trim(), at: r2(at), dur: r2(dur), start: r2(start + at - cin), auto: sub.at < 0, hide: sub.hide });
        }
        from += sh.seconds;
      }
      for (const c of lines) {
        if (c.hide || c.at >= cout - 0.2 || c.at + c.dur <= cin + 0.2) continue;
        const s = Math.max(start, c.start);
        cues.push({ ...c, start: r2(s), dur: r2(Math.min(c.start + c.dur, start + seconds) - s) });
      }
      clips.push({ seqId: seq.id, sceneId: sc.id, sceneIndex, code: shotCode(sceneIndex, seq.first), assetId: take.assetId, length, in: r2(cin), out: r2(cout), start: r2(start), seconds, volume: cut.volume, tr, trSec, lines });
      start += seconds;
    }
  }
  // a subtitle gives way to the next one
  cues.sort((a, b) => a.start - b.start);
  cues.forEach((c, i) => {
    const next = cues[i + 1];
    if (next && c.start + c.dur > next.start) c.dur = r2(Math.max(0.3, next.start - c.start));
  });
  const tail = clips.length && credits.length ? e.credits.seconds : 0;
  return { clips, seconds: r2(clips.length ? start + tail : 0), cues, head: clips.length ? head : 0, tail, title: clips.length ? title : null, credits: tail ? credits : [] };
}

const stamp = (sec: number, sep: string) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};
/** 자막 파일 (SubRip): for an editing program, or for uploading next to the film. */
export const srtOf = (reel: Reel) => reel.cues.map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.start + c.dur, ",")}\n${c.text}\n`).join("\n");

/** 편집 목록: which file plays when — for rebuilding the cut in an editing program. */
export function cutListOf(reel: Reel, fileOf: (assetId: string) => string): string {
  const rows = reel.clips.map((c, i) => [i + 1, c.code, fileOf(c.assetId), stamp(c.in, "."), stamp(c.out, "."), stamp(c.start, "."), stamp(c.start + c.seconds, "."), Math.round(c.volume * 100), c.tr, c.trSec].join(","));
  return ["no,shot,file,source_in,source_out,record_in,record_out,volume_percent,transition_in,transition_seconds", ...rows].join("\n") + "\n";
}

/** The clip's file name in a download: its place in the film first, so a folder sorts in order. */
export const clipFileName = (title: string, n: number, code: string, ext: string) => `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "episode"}_${String(n).padStart(3, "0")}_${code.replace("#", "")}.${ext}`;
