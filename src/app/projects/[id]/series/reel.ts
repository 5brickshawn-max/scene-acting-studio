/**
 * 이어 붙이기 (browser): plays the episode's clips one after another onto a canvas — trimmed, with subtitles, the
 * music under them and a fade at the end — and records exactly that into one file. The preview and the export are
 * the same code, so the file is what the preview showed.
 *
 * The export runs in real time (a two-minute episode takes two minutes) and needs the tab in front: browsers stop
 * drawing in a hidden tab, so the recording pauses there and goes on when the tab is back.
 */

export type ReelSource = { url: string; in: number; out: number; start: number; seconds: number; volume: number };
export type ReelCue = { start: number; dur: number; text: string };
export type ReelLook = { cues: ReelCue[]; subsOn: boolean; fadeOut: number };
export type ReelOpts = ReelLook & {
  canvas: HTMLCanvasElement;
  clips: ReelSource[];
  music?: { url: string; volume: number; duck: boolean } | null;
  onTime?: (t: number) => void;
  onState?: (playing: boolean) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
};

type Slot = { el: HTMLVideoElement; ready: Promise<void>; gain: GainNode | null; node: MediaElementAudioSourceNode | null };

/** The file type this browser records: MP4 where it can (plays everywhere), else WebM. */
export function recordingType(): { mime: string; ext: "mp4" | "webm" } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const tries: [string, "mp4" | "webm"][] = [
    ["video/mp4;codecs=avc1.640028,mp4a.40.2", "mp4"],
    ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "mp4"],
    ["video/webm;codecs=vp9,opus", "webm"],
    ["video/webm;codecs=vp8,opus", "webm"],
    ["video/webm", "webm"],
  ];
  for (const [mime, ext] of tries) if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  return null;
}

/** Lines of a subtitle that fit the width. Breaks at spaces; a long unbroken run is cut by letters. */
export function wrapLines(text: string, fits: (s: string) => boolean, max = 3): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    line = "";
    let rest = word;
    while (rest && !fits(rest)) {
      let n = rest.length - 1;
      while (n > 1 && !fits(rest.slice(0, n))) n--;
      out.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line) out.push(line);
  return out.slice(0, max);
}

export class Reel {
  time = 0;
  playing = false;
  readonly total: number;
  private o: ReelOpts;
  private g: CanvasRenderingContext2D;
  private slots = new Map<number, Slot>();
  private blobs = new Map<number, string>();
  private idx = 0;
  private raf = 0;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: HTMLAudioElement | null = null;
  private musicGain: GainNode | null = null;
  private dead = false;
  private recording: MediaRecorder | null = null;

  constructor(o: ReelOpts) {
    this.o = o;
    this.g = o.canvas.getContext("2d")!;
    this.total = o.clips.reduce((t, c) => Math.max(t, c.start + c.seconds), 0);
    if (o.music?.url) {
      const a = new Audio();
      a.crossOrigin = "anonymous";
      a.loop = true;
      a.preload = "auto";
      a.src = o.music.url;
      a.volume = Math.min(1, o.music.volume);
      this.music = a;
    }
    this.g.fillStyle = "#000";
    this.g.fillRect(0, 0, o.canvas.width, o.canvas.height);
    if (o.clips.length) {
      this.slot(0, o.clips[0].in);
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  /** Subtitles and the fade change without reloading the clips. */
  setLook(l: ReelLook) {
    this.o = { ...this.o, ...l };
  }

  private slot(i: number, at: number): Slot {
    const have = this.slots.get(i);
    if (have) return have;
    const c = this.o.clips[i];
    const el = document.createElement("video");
    el.crossOrigin = "anonymous";
    el.playsInline = true;
    el.preload = "auto";
    el.volume = Math.min(1, c.volume);
    const ready = new Promise<void>((res) => {
      const t = setTimeout(res, 8000);
      const done = () => {
        clearTimeout(t);
        res();
      };
      el.addEventListener(
        "loadedmetadata",
        () => {
          const to = Math.min(at, Math.max(0, (el.duration || at) - 0.05));
          if (to < 0.01) el.addEventListener("loadeddata", done, { once: true });
          else {
            el.addEventListener("seeked", done, { once: true });
            el.currentTime = to;
          }
          if (el.readyState >= 2 && to < 0.01) done();
        },
        { once: true },
      );
      el.addEventListener(
        "error",
        () => {
          this.o.onError?.(`${i + 1}번째 영상을 불러오지 못했습니다. 화면을 새로 고친 뒤 다시 시도하세요.`);
          done();
        },
        { once: true },
      );
    });
    el.src = this.blobs.get(i) ?? c.url;
    const s: Slot = { el, ready, gain: null, node: null };
    this.slots.set(i, s);
    this.wire(s, c.volume);
    return s;
  }

  private wire(s: Slot, volume: number) {
    if (!this.ctx || !this.master || s.node) return;
    try {
      s.node = this.ctx.createMediaElementSource(s.el);
      s.gain = this.ctx.createGain();
      s.gain.gain.value = volume;
      s.node.connect(s.gain).connect(this.master);
      s.el.volume = 1;
    } catch {
      /* the element keeps its own volume */
    }
  }

  private drop(i: number) {
    const s = this.slots.get(i);
    if (!s) return;
    s.el.pause();
    s.node?.disconnect();
    s.gain?.disconnect();
    s.el.removeAttribute("src");
    s.el.load();
    this.slots.delete(i);
  }

  /** Sound goes through one mixer (clip volumes, the music under the lines, the fade). Needs a click first. */
  private audio() {
    if (this.ctx) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.slots.forEach((s, i) => this.wire(s, this.o.clips[i].volume));
    if (this.music) {
      try {
        const node = this.ctx.createMediaElementSource(this.music);
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = this.o.music!.volume;
        node.connect(this.musicGain).connect(this.master);
        this.music.volume = 1;
      } catch {
        /* plays at its element volume */
      }
    }
  }

  async play() {
    if (this.dead || !this.o.clips.length) return;
    this.audio();
    void this.ctx?.resume();
    if (this.time >= this.total - 0.05) await this.seek(0);
    const s = this.slot(this.idx, this.o.clips[this.idx].in);
    await s.ready;
    if (this.dead) return;
    this.playing = true;
    this.o.onState?.(true);
    void s.el.play().catch(() => {});
    if (this.music) {
      const d = this.music.duration;
      this.music.currentTime = d && isFinite(d) ? this.time % d : 0;
      void this.music.play().catch(() => {});
    }
    if (this.idx + 1 < this.o.clips.length) this.slot(this.idx + 1, this.o.clips[this.idx + 1].in);
  }

  pause() {
    this.playing = false;
    this.slots.forEach((s) => s.el.pause());
    this.music?.pause();
    this.o.onState?.(false);
  }

  /** Jump to a time of the film. Keeps playing if it was. */
  async seek(t: number) {
    const was = this.playing;
    if (was) this.pause();
    const clips = this.o.clips;
    if (!clips.length) return;
    const to = Math.max(0, Math.min(t, this.total - 0.05));
    let i = clips.findIndex((c) => to < c.start + c.seconds);
    if (i < 0) i = clips.length - 1;
    const local = clips[i].in + (to - clips[i].start);
    [...this.slots.keys()].forEach((k) => k !== i && this.drop(k));
    const s = this.slots.get(i);
    if (s) {
      await s.ready;
      await new Promise<void>((res) => {
        const timer = setTimeout(res, 3000);
        s.el.addEventListener("seeked", () => (clearTimeout(timer), res()), { once: true });
        s.el.currentTime = local;
      });
    } else await this.slot(i, local).ready;
    this.idx = i;
    this.time = to;
    if (was) await this.play();
  }

  private advance() {
    const clips = this.o.clips;
    this.slots.get(this.idx)?.el.pause();
    const n = this.idx + 1;
    if (n >= clips.length) {
      this.playing = false;
      this.time = this.total;
      this.music?.pause();
      this.o.onTime?.(this.total);
      this.o.onState?.(false);
      this.o.onEnd?.();
      return;
    }
    this.idx = n;
    const s = this.slot(n, clips[n].in);
    void s.ready.then(() => {
      if (this.playing && this.idx === n) void s.el.play().catch(() => {});
    });
    if (n + 1 < clips.length) this.slot(n + 1, clips[n + 1].in);
    this.drop(n - 1);
  }

  private tick = () => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.tick);
    const c = this.o.clips[this.idx];
    const s = this.slots.get(this.idx);
    if (!c || !s) return;
    const el = s.el;
    const end = Math.min(c.out, el.duration && isFinite(el.duration) ? el.duration : c.out);
    if (el.readyState >= 1) {
      const t = c.start + Math.max(0, Math.min(el.currentTime, end) - c.in);
      if (this.playing || el.readyState >= 2) this.time = Math.min(t, this.total);
    }
    this.draw(el, this.time);
    this.o.onTime?.(this.time);
    if (this.playing && el.readyState >= 1 && (el.currentTime >= end - 0.03 || el.ended)) this.advance();
  };

  private draw(el: HTMLVideoElement, t: number) {
    const { canvas, fadeOut, subsOn, cues } = this.o;
    const g = this.g;
    const W = canvas.width;
    const H = canvas.height;
    if (el.readyState >= 2 && el.videoWidth) {
      g.fillStyle = "#000";
      g.fillRect(0, 0, W, H);
      const k = Math.min(W / el.videoWidth, H / el.videoHeight);
      const w = el.videoWidth * k;
      const h = el.videoHeight * k;
      g.drawImage(el, (W - w) / 2, (H - h) / 2, w, h);
    }
    const left = this.total - t;
    const fade = fadeOut > 0 && left < fadeOut ? Math.max(0, left / fadeOut) : 1;
    const cue = subsOn ? cues.find((x) => t >= x.start && t < x.start + x.dur) : undefined;
    if (cue && el.readyState >= 2) this.subtitle(cue.text, W, H);
    if (fade < 1) {
      g.fillStyle = `rgba(0,0,0,${1 - fade})`;
      g.fillRect(0, 0, W, H);
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(fade, this.ctx.currentTime, 0.03);
    if (this.musicGain && this.ctx && this.o.music) {
      const speaking = this.o.music.duck && cues.some((x) => t >= x.start - 0.2 && t < x.start + x.dur + 0.2);
      this.musicGain.gain.setTargetAtTime(this.o.music.volume * (speaking ? 0.4 : 1), this.ctx.currentTime, 0.15);
    }
  }

  private subtitle(text: string, W: number, H: number) {
    const g = this.g;
    const tall = H > W;
    const size = Math.round(tall ? W * 0.058 : H * 0.052);
    g.font = `700 ${size}px Pretendard, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    const lines = wrapLines(text, (s) => g.measureText(s).width <= W * 0.86);
    const bottom = H - (tall ? H * 0.17 : H * 0.075);
    lines.forEach((line, i) => {
      const y = bottom - (lines.length - 1 - i) * size * 1.3;
      g.strokeStyle = "rgba(0,0,0,0.9)";
      g.lineWidth = size * 0.2;
      g.strokeText(line, W / 2, y);
      g.fillStyle = "#fff";
      g.fillText(line, W / 2, y);
    });
  }

  /** Downloads every clip first, so nothing stalls while recording. */
  private async preload(onProgress: (done: number, of: number) => void) {
    const clips = this.o.clips;
    for (let i = 0; i < clips.length; i++) {
      onProgress(i, clips.length);
      if (this.blobs.has(i) || clips[i].url.startsWith("blob:")) continue;
      const res = await fetch(clips[i].url);
      if (!res.ok) throw new Error(`${i + 1}번째 영상을 내려받지 못했습니다(${res.status}). 화면을 새로 고친 뒤 다시 시도하세요.`);
      this.blobs.set(i, URL.createObjectURL(await res.blob()));
      if (this.dead) return;
    }
    onProgress(clips.length, clips.length);
    [...this.slots.keys()].forEach((k) => this.drop(k));
  }

  /**
   * Plays the film from the start and records it. Resolves with the file. `size` is the picture's pixel size.
   * The speakers stay silent meanwhile.
   */
  async record(opts: { width: number; height: number; onLoad: (done: number, of: number) => void; signal?: AbortSignal }): Promise<{ blob: Blob; ext: "mp4" | "webm" }> {
    const type = recordingType();
    const canvas = this.o.canvas;
    if (!type || !("captureStream" in canvas)) throw new Error("이 브라우저는 영상 파일로 내보내기를 지원하지 않습니다. 최신 Chrome이나 Edge에서 다시 시도하세요.");
    this.pause();
    const before = { w: canvas.width, h: canvas.height, onEnd: this.o.onEnd };
    await this.preload(opts.onLoad);
    canvas.width = opts.width;
    canvas.height = opts.height;
    this.audio();
    await this.ctx?.resume();
    const dest = this.ctx?.createMediaStreamDestination() ?? null;
    if (dest && this.master && this.ctx) {
      this.master.disconnect();
      this.master.connect(dest);
    }
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...(dest?.stream.getAudioTracks() ?? [])]);
    const rec = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: Math.round(opts.width * opts.height * 30 * 0.14), audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const hidden = () => {
      if (rec.state === "inactive") return;
      if (document.hidden && rec.state === "recording") {
        rec.pause();
        this.pause();
      } else if (!document.hidden && rec.state === "paused") {
        rec.resume();
        void this.play();
      }
    };
    document.addEventListener("visibilitychange", hidden);
    const restore = () => {
      document.removeEventListener("visibilitychange", hidden);
      stream.getTracks().forEach((t) => t.stop());
      if (dest && this.master && this.ctx) {
        this.master.disconnect();
        this.master.connect(this.ctx.destination);
      }
      canvas.width = before.w;
      canvas.height = before.h;
      this.o.onEnd = before.onEnd;
      this.recording = null;
    };
    try {
      await this.seek(0);
      // the first frame is on the canvas before the recorder starts
      await new Promise((r) => setTimeout(r, 150));
      const ended = new Promise<void>((res, rej) => {
        this.o.onEnd = () => res();
        opts.signal?.addEventListener("abort", () => rej(new Error("내보내기를 멈췄습니다.")), { once: true });
        rec.onerror = () => rej(new Error("녹화 중 오류가 났습니다. 다시 시도하세요."));
      });
      const stopped = new Promise<void>((res) => (rec.onstop = () => res()));
      this.recording = rec;
      rec.start(1000);
      await this.play();
      await ended;
      await new Promise((r) => setTimeout(r, 200));
      rec.stop();
      await stopped;
      return { blob: new Blob(chunks, { type: type.mime.split(";")[0] }), ext: type.ext };
    } catch (e) {
      if (rec.state !== "inactive") rec.stop();
      this.pause();
      throw e;
    } finally {
      restore();
    }
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    if (this.recording && this.recording.state !== "inactive") this.recording.stop();
    [...this.slots.keys()].forEach((k) => this.drop(k));
    this.music?.pause();
    this.music?.removeAttribute("src");
    this.blobs.forEach((u) => URL.revokeObjectURL(u));
    void this.ctx?.close().catch(() => {});
  }
}

/** Saves a file from the page. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Stills of a clip at the given times (seconds), as JPEGs no longer than `side` pixels — what the AI review looks at.
 * The clip must be readable by the page (same origin, or served with CORS).
 */
export async function captureFrames(url: string, times: number[], side = 960): Promise<Blob[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`영상을 내려받지 못했습니다(${res.status}). 화면을 새로 고친 뒤 다시 시도하세요.`);
  const src = URL.createObjectURL(await res.blob());
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.preload = "auto";
  try {
    await new Promise<void>((ok, no) => {
      el.addEventListener("loadeddata", () => ok(), { once: true });
      el.addEventListener("error", () => no(new Error("이 브라우저가 영상을 읽지 못했습니다.")), { once: true });
      el.src = src;
    });
    const k = Math.min(1, side / Math.max(el.videoWidth, el.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(el.videoWidth * k);
    canvas.height = Math.round(el.videoHeight * k);
    const g = canvas.getContext("2d")!;
    const out: Blob[] = [];
    for (const t of times) {
      const to = Math.max(0, Math.min(t, (isFinite(el.duration) ? el.duration : t) - 0.05));
      await new Promise<void>((ok) => {
        const timer = setTimeout(ok, 4000);
        el.addEventListener("seeked", () => (clearTimeout(timer), ok()), { once: true });
        el.currentTime = to;
      });
      g.drawImage(el, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
      if (!blob) throw new Error("영상에서 장면을 뽑지 못했습니다.");
      out.push(blob);
    }
    return out;
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(src);
  }
}
