/**
 * 이어 붙이기 (browser): plays the episode's clips one after another onto a canvas — trimmed, with subtitles, the
 * music under them, the transitions between them, a title before and credits after — and records exactly that into one file. The preview and the export are
 * the same code, so the file is what the preview showed.
 *
 * The export runs in real time (a two-minute episode takes two minutes) and needs the tab in front: browsers stop
 * drawing in a hidden tab, so the recording pauses there and goes on when the tab is back.
 */

/** `tr` is how the film comes into the clip: a dissolve overlaps the clip before by `trSec` (its `start` is that much earlier) */
export type ReelSource = { url: string; in: number; out: number; start: number; seconds: number; volume: number; tr?: "cut" | "dissolve" | "dip"; trSec?: number };
export type ReelCue = { start: number; dur: number; text: string };
export type ReelTitle = { text: string; sub: string; seconds: number; over: boolean };
export type ReelLook = { cues: ReelCue[]; subsOn: boolean; fadeOut: number; fadeIn?: number; title?: ReelTitle | null; credits?: string[] };
export type ReelOpts = ReelLook & {
  canvas: HTMLCanvasElement;
  clips: ReelSource[];
  /** seconds of black before the first clip (the title card) and after the last (the credits) */
  head?: number;
  tail?: number;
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

/** A picture to draw: a video element's frame or a decoded frame. */
export type Pic = { src: CanvasImageSource; w: number; h: number };

/**
 * Draws one moment of the film onto the canvas: the clip's frame (and the one coming up over it in a dissolve),
 * the subtitle, the fades, the title and the credits. The preview, the recording and the frame-by-frame export all
 * draw through this, so they look the same.
 */
export class Painter {
  private g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    public look: ReelLook,
    private clips: ReelSource[],
    /** where the clips start and end in the film, and the film's length */
    readonly head: number,
    readonly end: number,
    readonly total: number,
  ) {
    this.g = canvas.getContext("2d") as CanvasRenderingContext2D;
    this.g.fillStyle = "#000";
    this.g.fillRect(0, 0, canvas.width, canvas.height);
  }

  /** How bright the picture is at a time (1 = as it is): the fade in, the fade out, the dips to black between clips. */
  light(t: number): number {
    const { fadeOut, fadeIn = 0 } = this.look;
    const clips = this.clips;
    let k = 1;
    if (fadeIn > 0 && t < this.head + fadeIn) k = Math.min(k, (t - this.head) / fadeIn);
    if (fadeOut > 0 && t > this.end - fadeOut) k = Math.min(k, (this.end - t) / fadeOut);
    for (const c of clips) {
      if (c.tr !== "dip" || !c.trSec) continue;
      const half = c.trSec / 2;
      if (Math.abs(t - c.start) < half) k = Math.min(k, Math.abs(t - c.start) / half);
    }
    return Math.max(0, Math.min(1, k));
  }

  /** `el` null = black (the title card, the credits); "keep" = the frame is not there yet, leave the picture as it is. */
  paint(el: Pic | null | "keep", over: Pic | null, mix: number, t: number) {
    const { fadeOut, subsOn, cues, title, credits } = this.look;
    const canvas = this.canvas;
    const g = this.g;
    const W = canvas.width;
    const H = canvas.height;
    const put = (v: Pic) => {
      const k = Math.min(W / v.w, H / v.h);
      const w = v.w * k;
      const h = v.h * k;
      g.drawImage(v.src, (W - w) / 2, (H - h) / 2, w, h);
    };
    if (!el) {
      g.fillStyle = "#000";
      g.fillRect(0, 0, W, H);
    } else if (el !== "keep") {
      g.fillStyle = "#000";
      g.fillRect(0, 0, W, H);
      put(el);
      if (over && mix > 0) {
        g.globalAlpha = mix;
        g.fillRect(0, 0, W, H);
        put(over);
        g.globalAlpha = 1;
      }
    }
    const cue = subsOn && el && el !== "keep" ? cues.find((x) => t >= x.start && t < x.start + x.dur) : undefined;
    if (cue) this.subtitle(cue.text, W, H);
    const light = el ? this.light(t) : 1;
    if (light < 1) {
      g.fillStyle = `rgba(0,0,0,${1 - light})`;
      g.fillRect(0, 0, W, H);
    }
    // the title: on its black card, or over the first seconds of the picture
    if (title) {
      const from = title.over ? this.head : 0;
      const u = t - from;
      if (u >= 0 && u < title.seconds) this.titleCard(title, Math.max(0, Math.min(1, u / 0.5, (title.seconds - u) / 0.5)), W, H);
    }
    if (credits?.length && t >= this.end) this.creditLines(credits, Math.max(0, Math.min(1, (t - this.end) / 0.5)), W, H);
    // the very end (with credits: they go to black too)
    const tailFade = this.total > this.end + 0.01 ? Math.max(fadeOut, 0.5) : 0;
    if (tailFade && this.total - t < tailFade) {
      g.fillStyle = `rgba(0,0,0,${1 - Math.max(0, (this.total - t) / tailFade)})`;
      g.fillRect(0, 0, W, H);
    }
  }

  private titleCard(title: ReelTitle, alpha: number, W: number, H: number) {
    const g = this.g;
    const tall = H > W;
    const font = (px: number, weight: number) => `${weight} ${Math.round(px)}px Pretendard, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    let size = tall ? W * 0.11 : H * 0.11;
    g.font = font(size, 800);
    let lines = wrapLines(title.text, (s) => g.measureText(s).width <= W * 0.84, 3);
    if (lines.length > 2) {
      size *= 0.75;
      g.font = font(size, 800);
      lines = wrapLines(title.text, (s) => g.measureText(s).width <= W * 0.84, 3);
    }
    const subSize = size * 0.42;
    const block = lines.length * size * 1.25 + (title.sub ? subSize * 2 : 0);
    let y = H / 2 - block / 2 + size;
    g.save();
    g.globalAlpha = alpha;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    const text = (line: string, px: number, yy: number) => {
      if (title.over) {
        g.strokeStyle = "rgba(0,0,0,0.85)";
        g.lineWidth = px * 0.16;
        g.strokeText(line, W / 2, yy);
      }
      g.fillStyle = "#fff";
      g.fillText(line, W / 2, yy);
    };
    for (const line of lines) {
      text(line, size, y);
      y += size * 1.25;
    }
    if (title.sub) {
      g.font = font(subSize, 600);
      text(wrapLines(title.sub, (s) => g.measureText(s).width <= W * 0.84, 1)[0] ?? "", subSize, y + subSize * 0.5);
    }
    g.restore();
  }

  /** The credits, centred. "역할: 이름" is set as two columns around the middle; other lines are centred. */
  private creditLines(lines: string[], alpha: number, W: number, H: number) {
    const g = this.g;
    const tall = H > W;
    const size = Math.min(tall ? W * 0.05 : H * 0.05, (H * 0.8) / (lines.length * 1.7));
    const font = (weight: number) => `${weight} ${Math.round(size)}px Pretendard, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    const fit = (s: string, max: number) => {
      let out = s;
      while (out.length > 1 && g.measureText(out).width > max) out = out.slice(0, -1);
      return out === s ? s : `${out.slice(0, -1)}…`;
    };
    g.save();
    g.globalAlpha = alpha;
    g.textBaseline = "alphabetic";
    let y = H / 2 - (lines.length * size * 1.7) / 2 + size * 1.2;
    for (const line of lines) {
      const m = /^([^:：]{1,20})[:：]\s*(.+)$/.exec(line);
      if (m) {
        g.font = font(500);
        g.textAlign = "right";
        g.fillStyle = "rgba(255,255,255,0.6)";
        g.fillText(fit(m[1].trim(), W * 0.4), W / 2 - size * 0.6, y);
        g.font = font(700);
        g.textAlign = "left";
        g.fillStyle = "#fff";
        g.fillText(fit(m[2].trim(), W * 0.44), W / 2 + size * 0.6, y);
      } else if (line) {
        g.font = font(700);
        g.textAlign = "center";
        g.fillStyle = "#fff";
        g.fillText(fit(line, W * 0.9), W / 2, y);
      }
      y += size * 1.7;
    }
    g.restore();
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
}

export class Reel {
  time = 0;
  playing = false;
  readonly total: number;
  /** where the clips start and end in the film */
  private head: number;
  private end: number;
  private phase: "head" | "clips" | "tail" = "clips";
  private last = 0;
  private o: ReelOpts;
  private p: Painter;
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
    this.head = o.clips.length ? Math.max(0, o.head ?? 0) : 0;
    this.end = o.clips.reduce((t, c) => Math.max(t, c.start + c.seconds), 0);
    this.total = this.end + (o.clips.length ? Math.max(0, o.tail ?? 0) : 0);
    if (this.head > 0) this.phase = "head";
    if (o.music?.url) {
      const a = new Audio();
      a.crossOrigin = "anonymous";
      a.loop = true;
      a.preload = "auto";
      a.src = o.music.url;
      a.volume = Math.min(1, o.music.volume);
      this.music = a;
    }
    this.p = new Painter(o.canvas, o, o.clips, this.head, this.end, this.total);
    if (o.clips.length) {
      this.slot(0, o.clips[0].in);
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  /** Subtitles and the fade change without reloading the clips. */
  setLook(l: ReelLook) {
    this.o = { ...this.o, ...l };
    this.p.look = this.o;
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
    // on the title card and the credits only the clock runs
    if (this.phase === "clips") void s.el.play().catch(() => {});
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
    const phase = to < this.head ? "head" : to >= this.end ? "tail" : "clips";
    let i = phase === "head" ? 0 : clips.findIndex((c) => to < c.start + c.seconds);
    if (i < 0) i = clips.length - 1;
    const local = phase === "head" ? clips[0].in : phase === "tail" ? Math.max(clips[i].in, clips[i].out - 0.05) : clips[i].in + (to - clips[i].start);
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
    // inside a dissolve the clip after is under way too
    const n = clips[i + 1];
    if (phase === "clips" && n?.tr === "dissolve" && to >= n.start) await this.slot(i + 1, n.in + (to - n.start)).ready;
    this.idx = i;
    this.phase = phase;
    this.time = to;
    if (was) await this.play();
  }

  private advance() {
    const clips = this.o.clips;
    this.slots.get(this.idx)?.el.pause();
    const n = this.idx + 1;
    if (n >= clips.length) {
      if (this.total > this.end + 0.01) {
        this.phase = "tail";
        this.time = this.end;
      } else this.finish();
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

  private finish() {
    this.playing = false;
    this.time = this.total;
    this.music?.pause();
    this.o.onTime?.(this.total);
    this.o.onState?.(false);
    this.o.onEnd?.();
  }

  private level(s: Slot, v: number) {
    if (s.gain && this.ctx) s.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    else s.el.volume = Math.max(0, Math.min(1, v));
  }

  private tick = (now: number) => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    const c = this.o.clips[this.idx];
    const s = this.slots.get(this.idx);
    if (!c || !s) return;
    if (this.phase !== "clips") {
      // the title card and the credits: black, timed by the clock
      if (this.playing) this.time += dt;
      if (this.phase === "head" && this.time >= this.head) {
        this.time = this.head;
        this.phase = "clips";
        if (this.playing) void s.el.play().catch(() => {});
      }
      this.draw(null, null, 0, this.time);
      this.o.onTime?.(Math.min(this.time, this.total));
      if (this.phase === "tail" && this.playing && this.time >= this.total) this.finish();
      return;
    }
    const el = s.el;
    const end = Math.min(c.out, el.duration && isFinite(el.duration) ? el.duration : c.out);
    if (el.readyState >= 1) {
      const t = c.start + Math.max(0, Math.min(el.currentTime, end) - c.in);
      if (this.playing || el.readyState >= 2) this.time = Math.min(t, this.total);
    }
    // a dissolve: the clip after starts under this one and comes up over it
    const nc = this.o.clips[this.idx + 1];
    let over: HTMLVideoElement | null = null;
    let mix = 0;
    if (nc?.tr === "dissolve" && nc.trSec && this.time >= nc.start) {
      const ns = this.slot(this.idx + 1, nc.in);
      mix = Math.max(0, Math.min(1, (this.time - nc.start) / nc.trSec));
      over = ns.el;
      if (this.playing && ns.el.paused && ns.el.readyState >= 2) void ns.el.play().catch(() => {});
      this.level(ns, nc.volume * mix * this.p.light(this.time));
    }
    this.level(s, c.volume * (1 - mix) * this.p.light(this.time));
    this.draw(el, over, mix, this.time);
    this.o.onTime?.(this.time);
    if (this.playing && el.readyState >= 1 && (el.currentTime >= end - 0.03 || el.ended)) this.advance();
  };

  private draw(el: HTMLVideoElement | null, over: HTMLVideoElement | null, mix: number, t: number) {
    const pic = (v: HTMLVideoElement | null): Pic | null => (v && v.readyState >= 2 && v.videoWidth ? { src: v, w: v.videoWidth, h: v.videoHeight } : null);
    this.p.paint(el ? (pic(el) ?? "keep") : null, pic(over), mix, t);
    const { cues, fadeOut } = this.o;
    const tailFade = this.total > this.end + 0.01 ? Math.max(fadeOut, 0.5) : 0;
    if (this.musicGain && this.ctx && this.o.music) {
      const speaking = this.o.music.duck && cues.some((x) => t >= x.start - 0.2 && t < x.start + x.dur + 0.2);
      const out = tailFade || fadeOut;
      const fade = out > 0 && this.total - t < out ? Math.max(0, (this.total - t) / out) : 1;
      this.musicGain.gain.setTargetAtTime(this.o.music.volume * (speaking ? 0.4 : 1) * fade, this.ctx.currentTime, 0.15);
    }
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
