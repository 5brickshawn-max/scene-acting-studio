/**
 * 고화질 내보내기 (browser, frame by frame): every frame of the film is taken from the clips' files at its exact
 * time, drawn by the same Painter as the preview, and encoded here — nothing is played, so a slow computer makes it
 * slower, never choppy, and the tab does not have to stay in front. The sound is mixed in one go (clip volumes,
 * dissolves, the music under the lines, the fades) and encoded next to it.
 *
 * Needs WebCodecs (recent Chrome, Edge, Safari). MP4 (H.264 + AAC) where the browser encodes them, else WebM.
 */
import {
  ALL_FORMATS,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  WebMOutputFormat,
  canEncodeAudio,
  canEncodeVideo,
  type StreamTargetChunk,
  type WrappedCanvas,
} from "mediabunny";
import { Painter, type Pic, type ReelLook, type ReelSource } from "./reel";

export type MasterKind = { ext: "mp4" | "webm"; video: "avc" | "vp9"; audio: "aac" | "opus" | null };
export const masterBitrate = (width: number, height: number) => Math.round(Math.max(6e6, width * height * 7.7));

/** What this browser can encode at this size, or null when it cannot export frame by frame. */
export async function masterKind(width: number, height: number): Promise<MasterKind | null> {
  if (typeof VideoEncoder === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  const bitrate = masterBitrate(width, height);
  try {
    if (await canEncodeVideo("avc", { width, height, bitrate })) return { ext: "mp4", video: "avc", audio: (await canEncodeAudio("aac")) ? "aac" : (await canEncodeAudio("opus")) ? "opus" : null };
    if (await canEncodeVideo("vp9", { width, height, bitrate })) return { ext: "webm", video: "vp9", audio: (await canEncodeAudio("opus")) ? "opus" : null };
  } catch {
    /* no encoder */
  }
  return null;
}

/** The frames of one clip, asked for in rising time. */
class Frames {
  private it: AsyncGenerator<WrappedCanvas, void, unknown>;
  private cur: WrappedCanvas | null = null;
  private next: WrappedCanvas | null = null;
  private done = false;
  constructor(sink: CanvasSink, from: number) {
    this.it = sink.canvases(Math.max(0, from - 0.001));
  }
  private async pull() {
    if (this.done) return null;
    const r = await this.it.next();
    if (r.done) {
      this.done = true;
      return null;
    }
    return r.value;
  }
  /** The frame showing at `t` seconds of the clip's file (its first frame before that, its last after the end). */
  async at(t: number): Promise<Pic | null> {
    if (!this.cur) this.cur = await this.pull();
    if (!this.next && !this.done) this.next = await this.pull();
    while (this.next && this.next.timestamp <= t + 0.001) {
      this.cur = this.next;
      this.next = await this.pull();
    }
    const c = this.cur?.canvas;
    return c ? { src: c, w: c.width, h: c.height } : null;
  }
  close() {
    this.done = true;
    void this.it.return();
  }
}

export type MasterOpts = {
  clips: ReelSource[];
  look: ReelLook;
  head: number;
  tail: number;
  music?: { url: string; volume: number; duck: boolean } | null;
  width: number;
  height: number;
  kind: MasterKind;
  /** where the file is written as it grows (a file the user picked); without it the film is kept in memory */
  file?: WritableStream<StreamTargetChunk> | null;
  onProgress: (p: { phase: "load" | "sound" | "frames"; done: number; of: number }) => void;
  signal?: AbortSignal;
};

const STOPPED = "내보내기를 멈췄습니다.";

/** The film's sound: every clip at its place and level, the music under it. Null when nothing can be heard. */
async function mixSound(o: MasterOpts, blobs: Blob[], painter: Painter): Promise<AudioBuffer | null> {
  const OAC = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OAC) return null;
  const rate = 48000;
  const total = painter.total;
  const ctx = new OAC(2, Math.ceil(total * rate), rate);
  const STEP = 0.02;
  let heard = false;
  const curve = (from: number, seconds: number, level: (t: number) => number) => {
    const n = Math.max(2, Math.ceil(seconds / STEP) + 1);
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.max(0, level(from + (i * seconds) / (n - 1)));
    return v;
  };
  for (let i = 0; i < o.clips.length; i++) {
    const c = o.clips[i];
    if (c.volume <= 0) continue;
    let buf: AudioBuffer;
    try {
      buf = await ctx.decodeAudioData(await blobs[i].arrayBuffer());
    } catch {
      continue; // a clip without sound
    }
    const next = o.clips[i + 1];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    // the level follows the picture: the fades and dips, and the dissolves into and out of the clip
    const level = (t: number) => {
      let k = c.volume * painter.light(t);
      if (c.tr === "dissolve" && c.trSec && i > 0) k *= Math.min(1, (t - c.start) / c.trSec);
      if (next?.tr === "dissolve" && next.trSec && t > next.start) k *= Math.max(0, 1 - (t - next.start) / next.trSec);
      return k;
    };
    const seconds = Math.min(c.seconds, Math.max(0.05, buf.duration - c.in), total - c.start);
    if (seconds <= 0.05) continue;
    gain.gain.setValueCurveAtTime(curve(c.start, seconds, level), c.start, seconds);
    src.connect(gain).connect(ctx.destination);
    src.start(c.start, c.in, seconds);
    heard = true;
  }
  if (o.music?.url && o.music.volume > 0) {
    try {
      const res = await fetch(o.music.url);
      if (!res.ok) throw new Error(String(res.status));
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      const { cues, fadeOut } = o.look;
      const out = painter.total > painter.end + 0.01 ? Math.max(fadeOut, 0.5) : fadeOut;
      // under the lines the music goes down, over about a third of a second
      const near = (t: number) => {
        let d = Infinity;
        for (const x of cues) d = Math.min(d, t < x.start - 0.2 ? x.start - 0.2 - t : t > x.start + x.dur + 0.2 ? t - (x.start + x.dur + 0.2) : 0);
        return d;
      };
      const level = (t: number) => o.music!.volume * (o.music!.duck ? 0.4 + 0.6 * Math.min(1, near(t) / 0.3) : 1) * (out > 0 && total - t < out ? Math.max(0, (total - t) / out) : 1);
      gain.gain.setValueCurveAtTime(curve(0, total, level), 0, total);
      src.connect(gain).connect(ctx.destination);
      src.start(0);
      heard = true;
    } catch {
      throw new Error("배경 음악을 읽지 못했습니다. 음악을 빼거나 다른 파일로 바꾼 뒤 다시 시도하세요.");
    }
  }
  return heard ? await ctx.startRendering() : null;
}

/** Makes the film's file. Resolves with it (null when it was written to `file`). */
export async function exportMaster(o: MasterOpts): Promise<{ blob: Blob | null; ext: "mp4" | "webm"; fps: number; sound: boolean }> {
  const stop = () => {
    if (o.signal?.aborted) throw new Error(STOPPED);
  };
  const clips = o.clips;
  const end = clips.reduce((t, c) => Math.max(t, c.start + c.seconds), 0);
  const total = end + Math.max(0, o.tail);
  const canvas = new OffscreenCanvas(o.width, o.height);
  const painter = new Painter(canvas, o.look, clips, Math.max(0, o.head), end, total);

  // every clip's file, once (the same file may be used by several clips)
  const blobs: Blob[] = [];
  const byUrl = new Map<string, Blob>();
  for (let i = 0; i < clips.length; i++) {
    stop();
    o.onProgress({ phase: "load", done: i, of: clips.length });
    let b = byUrl.get(clips[i].url);
    if (!b) {
      const res = await fetch(clips[i].url);
      if (!res.ok) throw new Error(`${i + 1}번째 영상을 내려받지 못했습니다(${res.status}). 화면을 새로 고친 뒤 다시 시도하세요.`);
      b = await res.blob();
      byUrl.set(clips[i].url, b);
    }
    blobs.push(b);
  }
  const inputs: Input[] = [];
  const sinks: CanvasSink[] = [];
  let output: Output | null = null;
  try {
    let fps = 0;
    for (let i = 0; i < clips.length; i++) {
      const input = new Input({ source: new BlobSource(blobs[i]), formats: ALL_FORMATS });
      inputs.push(input);
      const track = await input.getPrimaryVideoTrack().catch(() => null);
      if (!track || !(await track.canDecode())) throw new Error(`${i + 1}번째 영상을 이 브라우저가 풀지 못합니다. ‘화면 녹화로 내보내기’를 쓰세요.`);
      sinks.push(new CanvasSink(track, { poolSize: 3 }));
      if (!fps) fps = (await track.computePacketStats(60)).averagePacketRate;
    }
    // the clips' own frame rate (24, 25 or 30 as a rule), so no frame is doubled or dropped
    fps = fps > 1 ? Math.max(12, Math.min(60, Math.round(fps * 1000) / 1000)) : 30;
    if (Math.abs(fps - Math.round(fps)) < 0.02) fps = Math.round(fps);

    o.onProgress({ phase: "sound", done: 0, of: 1 });
    const sound = o.kind.audio ? await mixSound(o, blobs, painter) : null;
    stop();

    output = new Output({
      format: o.kind.ext === "mp4" ? new Mp4OutputFormat({ fastStart: o.file ? false : "in-memory" }) : new WebMOutputFormat(),
      target: o.file ? new StreamTarget(o.file, { chunked: true }) : new BufferTarget(),
    });
    const video = new CanvasSource(canvas, { codec: o.kind.video, bitrate: masterBitrate(o.width, o.height), keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: fps });
    const audio = sound && o.kind.audio ? new AudioBufferSource({ codec: o.kind.audio, bitrate: 192_000 }) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    if (audio && sound) await audio.add(sound);

    const frames = Math.max(1, Math.round(total * fps));
    const readers = new Map<number, Frames>();
    const reader = (i: number, from: number) => {
      let r = readers.get(i);
      if (!r) readers.set(i, (r = new Frames(sinks[i], from)));
      return r;
    };
    for (let n = 0; n < frames; n++) {
      if (n % 15 === 0) {
        stop();
        o.onProgress({ phase: "frames", done: n, of: frames });
        // lets the page breathe (the progress, the stop button)
        await new Promise((r) => setTimeout(r, 0));
      }
      const t = n / fps;
      if (t < painter.head || t >= end) painter.paint(null, null, 0, t);
      else {
        let i = clips.findIndex((c) => t < c.start + c.seconds);
        if (i < 0) i = clips.length - 1;
        const c = clips[i];
        [...readers.keys()].forEach((k) => k < i && (readers.get(k)!.close(), readers.delete(k)));
        const a = await reader(i, c.in).at(c.in + Math.max(0, t - c.start));
        const nc = clips[i + 1];
        let over: Pic | null = null;
        let mix = 0;
        if (nc?.tr === "dissolve" && nc.trSec && t >= nc.start) {
          mix = Math.max(0, Math.min(1, (t - nc.start) / nc.trSec));
          over = await reader(i + 1, nc.in).at(nc.in + (t - nc.start));
        }
        painter.paint(a, over, mix, t);
      }
      await video.add(t, 1 / fps);
    }
    readers.forEach((r) => r.close());
    o.onProgress({ phase: "frames", done: frames, of: frames });
    await output.finalize();
    const buffer = o.file ? null : (output.target as BufferTarget).buffer;
    return { blob: buffer ? new Blob([buffer], { type: o.kind.ext === "mp4" ? "video/mp4" : "video/webm" }) : null, ext: o.kind.ext, fps, sound: Boolean(audio) };
  } catch (e) {
    await output?.cancel().catch(() => {});
    throw e;
  } finally {
    inputs.forEach((i) => i.dispose());
  }
}
