/**
 * 콘티(더미 스토리보드) — a shot's picture drawn by code, not by an image model: block dummies standing on a floor
 * plan, seen through the shot's camera. This file is the geometry (no drawing library): where the camera goes for
 * a shot size, what size a camera really gives, the cut-to-cut checks, and the sentence the video prompt gets.
 *
 * Coordinates: metres; x to the right, z towards the viewer, y up. `rot` is where a figure faces in degrees
 * (0 = +z, 90 = +x). A camera `bearing` uses the same rule: 0 looks from +z towards −z.
 *
 * What makes it more than a sketch pad: the text settings of a shot (size, angle, lens, who is in it) are enough
 * to draw it (`autoBoard`), a board changed by hand reports its real size and angle back to the shot, and the set
 * (walls, furniture) belongs to the scene, so every shot of a scene shows the same room.
 */
import { z } from "zod";
import { dummyStyle, type DummyStyle } from "./dummy-look";

const DEG = Math.PI / 180;
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (lo: number, hi: number, d: number) => z.preprocess((v) => clamp(v, lo, hi, d), z.number());

// ───────────────────────── vocabulary ─────────────────────────

export const SHOT_SIZES = ["EWS", "WS", "FS", "MS", "MCU", "CU", "ECU"] as const;
export type ShotSize = (typeof SHOT_SIZES)[number];
export const SIZE_LABEL: Record<ShotSize, string> = { EWS: "익스트림 롱", WS: "롱", FS: "풀", MS: "미디엄", MCU: "바스트", CU: "클로즈업", ECU: "익스트림 클로즈업" };
export const SIZE_EN: Record<ShotSize, string> = { EWS: "extreme wide shot", WS: "wide shot", FS: "full shot", MS: "medium shot", MCU: "medium close-up", CU: "close-up", ECU: "extreme close-up" };
/** how many frame heights a standing adult fills, and the height (of 1.7 m) the camera aims at */
const SIZE_FRAME: Record<ShotSize, { h: number; y: number }> = {
  EWS: { h: 0.18, y: 0.9 },
  WS: { h: 0.42, y: 0.9 },
  FS: { h: 0.85, y: 0.9 },
  MS: { h: 1.5, y: 1.15 },
  MCU: { h: 2.5, y: 1.38 },
  CU: { h: 4.2, y: 1.5 },
  ECU: { h: 7, y: 1.56 },
};

export const SHOT_ANGLES = ["eye", "low", "high", "top", "ots", "pov"] as const;
export type ShotAngle = (typeof SHOT_ANGLES)[number];
export const ANGLE_LABEL: Record<ShotAngle, string> = { eye: "눈높이", low: "로우 앵글", high: "하이 앵글", top: "부감(탑)", ots: "어깨 너머", pov: "시점(POV)" };
export const ANGLE_EN: Record<ShotAngle, string> = { eye: "eye level", low: "low angle", high: "high angle", top: "top-down view", ots: "over-the-shoulder", pov: "point-of-view shot" };

export const SHOT_MOVES = ["static", "push_in", "pull_out", "pan", "tilt", "tracking", "orbit", "crane", "handheld"] as const;
export type ShotMove = (typeof SHOT_MOVES)[number];
export const MOVE_LABEL: Record<ShotMove, string> = { static: "고정", push_in: "푸시 인", pull_out: "풀 아웃", pan: "팬", tilt: "틸트", tracking: "트래킹(따라가기)", orbit: "오빗(돌기)", crane: "크레인", handheld: "핸드헬드" };
export const MOVE_EN: Record<ShotMove, string> = {
  static: "locked-off static camera",
  push_in: "slow push-in",
  pull_out: "slow pull-out",
  pan: "pan",
  tilt: "tilt",
  tracking: "tracking shot following the subject",
  orbit: "slow orbit around the subject",
  crane: "crane move",
  handheld: "handheld camera",
};

export const LENSES = [18, 24, 35, 50, 85] as const;
export const nearestLens = (mm: number) => LENSES.reduce((a, b) => (Math.abs(b - mm) < Math.abs(a - mm) ? b : a), 35 as number);
/** vertical field of view of a lens (the frame is 24 mm tall) */
export const mmToFov = (mm: number) => (2 * Math.atan(12 / mm)) / DEG;
export const fovToMm = (fov: number) => Math.round(12 / Math.tan((fov * DEG) / 2));

export const BODIES = {
  adult: { label: "성인", kind: "biped", s: 1, h: 1.7, r: 1, len: 0 },
  child: { label: "아이", kind: "biped", s: 0.62, h: 1.8, r: 1, len: 0 },
  giant: { label: "거구", kind: "biped", s: 1.45, h: 1.68, r: 1.4, len: 0 },
  quad: { label: "네발 동물", kind: "quad", s: 0.75, h: 1.05, r: 1.5, len: 1.5 },
  blob: { label: "작은 생물·덩어리", kind: "blob", s: 1, h: 1.02, r: 1.1, len: 0 },
} as const;
export type Body = keyof typeof BODIES;
export const BODY_KEYS = Object.keys(BODIES) as [Body, ...Body[]];

export const POSES = ["stand", "walk", "run", "sit", "crouch", "point", "raise", "lie"] as const;
export type Pose = (typeof POSES)[number];
export const POSE_LABEL: Record<Pose, string> = { stand: "서기", walk: "걷기", run: "달리기", sit: "앉기", crouch: "웅크리기", point: "가리키기", raise: "두 팔 들기", lie: "눕기·쓰러짐" };
const POSE_EN: Record<Pose, string> = { stand: "standing", walk: "walking", run: "running", sit: "sitting", crouch: "crouching", point: "pointing", raise: "arms raised", lie: "lying down" };

export const PROPS = {
  wall: { label: "벽", w: 4, h: 2.6, d: 0.15, c: "#C9CDD3" },
  door: { label: "문", w: 0.9, h: 2.1, d: 0.1, c: "#8C6F52" },
  window: { label: "창", w: 1.4, h: 1.2, d: 0.08, c: "#A9C7DB" },
  table: { label: "테이블", w: 1.4, h: 0.75, d: 0.8, c: "#A98C6B" },
  chair: { label: "의자", w: 0.45, h: 0.95, d: 0.45, c: "#8C7B6A" },
  sofa: { label: "소파", w: 1.9, h: 0.8, d: 0.85, c: "#9A8FA8" },
  bed: { label: "침대", w: 1.5, h: 0.55, d: 2, c: "#B9B2A4" },
  box: { label: "박스", w: 1, h: 1, d: 1, c: "#B8BEC6" },
  tree: { label: "나무", w: 1.6, h: 3.4, d: 1.6, c: "#6E9B62" },
  car: { label: "탈것", w: 1.8, h: 1.45, d: 4.2, c: "#7F93AD" },
} as const;
export type PropType = keyof typeof PROPS;
export const PROP_KEYS = Object.keys(PROPS) as [PropType, ...PropType[]];

export const DUMMY_COLORS = ["#D64533", "#2F6FD0", "#2E9E5B", "#E3A816", "#7A52C7", "#D9762B", "#2AA3A3", "#C2478F", "#5B6470"];

// ───────────────────────── stored shapes ─────────────────────────

export const FigSchema = z.object({
  /** a character's id — or, for an extra (행인, 군중), an id of its own */
  id: z.string().max(64),
  /** extras only: the label over the dummy */
  name: z.string().max(40).default(""),
  x: num(-30, 30, 0),
  z: num(-30, 30, 0),
  rot: num(-180, 180, 0),
  /** the head turned away from the body, degrees */
  head: num(-80, 80, 0),
  pose: z.enum(POSES).catch("stand").default("stand"),
  /** metres above the floor */
  fly: num(0, 30, 0),
});
export type Fig = z.infer<typeof FigSchema>;

export const PropSchema = z.object({
  id: z.string().max(64),
  type: z.enum(PROP_KEYS).catch("box"),
  /** what it stands for in this scene ("우물", "텐트") */
  label: z.string().max(30).default(""),
  x: num(-30, 30, 0),
  z: num(-30, 30, 0),
  rot: num(-180, 180, 0),
  s: num(0.3, 4, 1),
});
export type Prop = z.infer<typeof PropSchema>;

const V3 = z.tuple([num(-200, 200, 0), num(-200, 200, 0), num(-200, 200, 0)]);
export const CamSchema = z.object({ p: V3, t: V3, fov: num(5, 100, 37.8) });
export type Cam = z.infer<typeof CamSchema>;

export const BoardSchema = z.object({
  figs: z.array(FigSchema).max(12).default([]),
  cam: CamSchema,
});
export type Board = z.infer<typeof BoardSchema>;

/** How a character is drawn as a dummy (kept per episode; the AI's shot split proposes it). */
export const DummySchema = z.object({ body: z.enum(BODY_KEYS).catch("adult").default("adult"), scale: num(0.05, 30, 1) });
export type Dummy = z.infer<typeof DummySchema>;
export type Dummies = Record<string, Dummy>;

/** A figure with everything the drawing needs. */
export type Actor = Fig & { label: string; color: string; body: Body; scale: number; style: DummyStyle };

// ───────────────────────── figures ─────────────────────────

const bodyOf = (a: { body: Body }) => BODIES[a.body] ?? BODIES.adult;
export const scaleOf = (a: { body: Body; scale: number }) => bodyOf(a).s * a.scale;
export const standHeight = (a: { body: Body; scale: number }) => bodyOf(a).h * scaleOf(a);
export const footprint = (a: { body: Body; scale: number }) => Math.max(0.2, Math.min(4, 0.26 * scaleOf(a) * bodyOf(a).r));
/** poses a body can take (a dog does not point) */
export function posesOf(body: Body): readonly Pose[] {
  const k = BODIES[body].kind;
  return k === "quad" ? ["stand", "walk", "run", "sit", "lie"] : k === "blob" ? ["stand", "crouch", "raise", "lie"] : POSES;
}
export const poseOf = (a: { body: Body; pose: Pose }): Pose => (posesOf(a.body).includes(a.pose) ? a.pose : "stand");
export function topOf(a: Actor) {
  const p = poseOf(a);
  return a.fly + standHeight(a) * (p === "lie" ? 0.25 : p === "sit" || p === "crouch" ? 0.8 : 1);
}

/** A guess at the dummy from what the character sheet says (used until someone sets it). */
export function guessDummy(text: string): Dummy {
  const t = text.slice(0, 400);
  if (/(강아지|개\b|고양이|늑대|여우|말\b|사슴|곰|호랑이|사자|네발|토끼)/.test(t)) return { body: "quad", scale: /(강아지|고양이|토끼|새끼)/.test(t) ? 0.6 : 1 };
  if (/(요정|정령|슬라임|인형|양말|로봇 청소기|새\b|벌레|애벌레)/.test(t)) return { body: "blob", scale: 0.4 };
  if (/(아이|어린이|소년|소녀|꼬마|[3-9]살|1[0-2]살|유치원|초등)/.test(t)) return { body: "child", scale: 1 };
  if (/(거구|거인|덩치)/.test(t)) return { body: "giant", scale: 1 };
  return { body: "adult", scale: 1 };
}

/**
 * Tight sizes are named after a person's body in a wide frame (바스트 = head and chest). Past a full shot the frame
 * closes in more slowly on a dog or a sock puppet (no chest to cut at: its "close-up" is the creature filling the
 * frame, not a wall of fur) and in a vertical frame (too narrow for a head at the same height).
 */
const slow = (a: { body: Body }, aspect: number) => (bodyOf(a).kind === "biped" ? 1 : 0.25) * (aspect < 1 ? 0.55 : 1);
const tight = (a: { body: Body }, h: number, aspect: number) => (h <= 0.85 ? h : 0.85 + (h - 0.85) * slow(a, aspect));
const loose = (a: { body: Body }, h: number, aspect: number) => (h <= 0.85 ? h : 0.85 + (h - 0.85) / slow(a, aspect));

/** `text` tells the body (소개·외형); `wears` (기본 의상) is only drawn — a rabbit-eared hat makes no rabbit. */
/** `cm`: the height set in the 크기 비교표 — the dummy stands exactly that tall, whatever its scale says. */
export type CastEntry = { id: string; name: string; text?: string; wears?: string; cm?: number };
/** Figures of a board, ready to draw: names and colours from the cast, bodies from the episode's dummies. */
export function actorsOf(figs: Fig[], cast: CastEntry[], dummies: Dummies): Actor[] {
  return figs.map((f, i) => {
    const at = cast.findIndex((c) => c.id === f.id);
    const c = cast[at];
    const dm = dummies[f.id] ?? (c ? guessDummy(`${c.name} ${c.text ?? ""}`) : { body: "adult" as Body, scale: 1 });
    const scale = c?.cm ? c.cm / 100 / (bodyOf(dm).h * bodyOf(dm).s) : dm.scale;
    const color = c ? DUMMY_COLORS[at % (DUMMY_COLORS.length - 1)] : DUMMY_COLORS[DUMMY_COLORS.length - 1];
    const style = dummyStyle(c?.name || f.name, c ? `${c.text ?? ""}. ${c.wears ?? ""}` : "", bodyOf(dm).kind, color);
    return { ...f, label: c?.name || f.name || "엑스트라", color, style, body: dm.body, scale, pose: poseOf({ body: dm.body, pose: f.pose }), id: f.id || `x${i}` };
  });
}

// ───────────────────────── camera ─────────────────────────

export const aspectOf = (ratio: string) => (ratio === "9:16" ? 9 / 16 : 16 / 9);

export type CamPlan = { size: ShotSize; angle: ShotAngle; lens: number; /** who the shot is about (figure ids); empty = everyone */ focus: string[]; bearing: number };

/** Where the camera stands to give this size and angle of these figures. */
export function planCam(actors: Actor[], plan: CamPlan, aspect: number): Cam {
  let fs = actors.filter((a) => plan.focus.includes(a.id));
  if (!fs.length) fs = actors;
  const fov = mmToFov(plan.lens);
  if (!fs.length) return { p: [0, 1.5, 6], t: [0, 1, 0], fov };
  const sz = SIZE_FRAME[plan.size];
  const tv = Math.tan((fov * DEG) / 2);
  const b = plan.bearing * DEG;
  const n = fs.length;
  let cx = 0, cz = 0, ty = 0, hm = 0;
  for (const a of fs) {
    cx += a.x;
    cz += a.z;
    ty += a.fly + (topOf(a) - a.fly) * (sz.y / 1.7);
    hm = Math.max(hm, standHeight(a), bodyOf(a).len * scaleOf(a) * 0.62);
  }
  cx /= n;
  cz /= n;
  ty = Math.max(0.08, ty / n);
  const lead = fs.reduce((m, a) => (standHeight(a) > standHeight(m) ? a : m));
  let d = hm / (2 * tight(lead, sz.h, aspect) * tv);
  // several people: far enough that all of them fit across the frame
  const rx = Math.cos(b), rz = -Math.sin(b);
  let spread = 0;
  for (const a of fs) spread = Math.max(spread, Math.abs((a.x - cx) * rx + (a.z - cz) * rz));
  if (n > 1) d = Math.max(d, (spread + 0.32 * hm) / (tv * aspect));
  const others = actors.filter((a) => !fs.includes(a));
  if ((plan.angle === "ots" || plan.angle === "pov") && others.length) {
    // from the nearest other figure: over its shoulder, or through its eyes
    const o = others.reduce((m, a) => (Math.hypot(a.x - cx, a.z - cz) < Math.hypot(m.x - cx, m.z - cz) ? a : m));
    const dx = cx - o.x, dz = cz - o.z, len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const eye = topOf(o) - 0.09 * standHeight(o);
    if (plan.angle === "pov") return { p: [r3(o.x + ux * 0.15), r3(eye), r3(o.z + uz * 0.15)], t: [r3(cx), r3(ty), r3(cz)], fov };
    const back = Math.max(0.6, standHeight(o) * 0.75);
    // the shoulder on the camera's side of the line (the side the scene's camera works from: +z)
    const side = ux >= 0 ? 1 : -1;
    const sxv = -uz * side, szv = ux * side;
    const k = 0.3 * scaleOf(o) * bodyOf(o).r * (aspect < 1 ? 0.6 : 1);
    // looking a little past the far person, so the near shoulder stays on the frame's edge
    return { p: [r3(o.x - ux * back + sxv * k), r3(eye + 0.02), r3(o.z - uz * back + szv * k)], t: [r3(cx + sxv * k * 0.6), r3(ty), r3(cz + szv * k * 0.6)], fov };
  }
  const h = plan.angle;
  const y = h === "low" ? Math.max(0.12, ty - Math.min(0.75 * Math.min(ty, 0.8 * hm), d * 0.4)) : h === "high" ? ty + d * 0.45 : h === "top" ? ty + d * 0.9 : ty;
  const hd = h === "top" ? d * 0.35 : h === "high" ? d * 0.9 : d;
  return { p: [r3(cx + Math.sin(b) * hd), r3(y), r3(cz + Math.cos(b) * hd)], t: [r3(cx), r3(ty), r3(cz)], fov };
}

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A point as the camera sees it: x and y from −1 to 1 across the frame, `depth` in front of the lens. */
export function project(cam: Cam, aspect: number, v: V) {
  const f = norm(sub(cam.t, cam.p));
  let r = cross(f, [0, 1, 0]);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-4) r = [1, 0, 0];
  r = norm(r);
  const u = cross(r, f);
  const d = sub(v, cam.p);
  const depth = dot(d, f);
  const tv = Math.tan((cam.fov * DEG) / 2);
  const k = Math.max(1e-3, Math.abs(depth));
  return { x: dot(d, r) / (k * tv * aspect), y: dot(d, u) / (k * tv), depth };
}

export type Seen = { id: string; name: string; visible: boolean; sx: number; h: number; dir: number; bearing: number; pose: Pose };
export type Analysis = { figs: Seen[]; subject: string | null; size: ShotSize | null; angle: ShotAngle; lens: number };

const sizeFromH = (h: number): ShotSize => (h < 0.25 ? "EWS" : h < 0.6 ? "WS" : h < 1.2 ? "FS" : h < 1.9 ? "MS" : h < 3.2 ? "MCU" : h < 5.2 ? "CU" : "ECU");

/** What a camera really shows: who is in frame, where on screen, and the shot size and angle that come out. */
export function analyze(cam: Cam, actors: Actor[], aspect: number): Analysis {
  const tv = Math.tan((cam.fov * DEG) / 2);
  let best = 0;
  let subject: string | null = null;
  let lead: Actor | null = null as Actor | null;
  const figs = actors.map((a): Seen => {
    const H = standHeight(a), top = topOf(a), hy = top - 0.09 * H;
    const head = project(cam, aspect, [a.x, hy, a.z]);
    const pt = project(cam, aspect, [a.x, top, a.z]);
    const pf = project(cam, aspect, [a.x, a.fly, a.z]);
    const visible = head.depth > 0.05 && Math.abs(head.x) < 1.08 && Math.abs(head.y) < 1.15;
    const st = 0.35 * Math.max(H, 0.3);
    const ahead = project(cam, aspect, [a.x + Math.sin(a.rot * DEG) * st, hy, a.z + Math.cos(a.rot * DEG) * st]);
    const h = Math.abs(a.pose === "lie" ? H / (2 * Math.max(0.1, head.depth) * tv) : (pt.y - pf.y) / 2);
    if (visible && h > best) {
      best = h;
      subject = a.id;
      lead = a;
    }
    return { id: a.id, name: a.label, visible, sx: head.x, h, dir: ahead.x - head.x, bearing: Math.atan2(cam.p[0] - a.x, cam.p[2] - a.z) / DEG, pose: a.pose };
  });
  const pitch = Math.atan2(cam.p[1] - cam.t[1], Math.hypot(cam.p[0] - cam.t[0], cam.p[2] - cam.t[2])) / DEG;
  const angle: ShotAngle = pitch > 55 ? "top" : pitch > 14 ? "high" : pitch < -9 || (pitch < -2 && cam.p[1] < 0.5 * cam.t[1]) ? "low" : "eye";
  return { figs, subject, size: subject && lead ? sizeFromH(loose(lead, best, aspect)) : null, angle, lens: nearestLens(fovToMm(cam.fov)) };
}

const angDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** What goes wrong when shot B is cut after shot A (same scene): the line, the direction of travel, a jump cut. */
export function checkCut(A: Analysis, B: Analysis): string[] {
  const w: string[] = [];
  const b = new Map(B.figs.map((f) => [f.id, f]));
  const both = A.figs.filter((f) => f.visible && b.get(f.id)?.visible);
  for (let i = 0; i < both.length; i++)
    for (let j = i + 1; j < both.length; j++) {
      const d1 = both[i].sx - both[j].sx;
      const d2 = b.get(both[i].id)!.sx - b.get(both[j].id)!.sx;
      if (Math.abs(d1) > 0.06 && Math.abs(d2) > 0.06 && d1 * d2 < 0) w.push(`180도 선을 넘었습니다: ${both[i].name}와(과) ${both[j].name}의 좌우가 앞 쇼트와 뒤바뀝니다.`);
    }
  const moving = (p: Pose) => p === "walk" || p === "run";
  for (const x of both) {
    const y = b.get(x.id)!;
    if (moving(x.pose) && moving(y.pose) && Math.abs(x.dir) > 0.01 && Math.abs(y.dir) > 0.01 && x.dir * y.dir < 0) w.push(`${x.name}의 진행 방향이 화면에서 반대로 바뀝니다.`);
  }
  if (A.subject && A.subject === B.subject) {
    const x = A.figs.find((f) => f.id === A.subject)!, y = b.get(A.subject)!;
    const ang = angDiff(x.bearing, y.bearing), r = y.h / Math.max(x.h, 0.001);
    if (ang < 30 && r > 0.62 && r < 1.6) w.push(`점프컷 위험: 같은 인물(${x.name})을 앞 쇼트와 거의 같은 크기·방향(${Math.round(ang)}° 차이)으로 잡습니다. 30° 이상 돌리거나 사이즈를 두 단계 바꾸세요.`);
  }
  return w;
}

// ───────────────────────── a board from the text settings ─────────────────────────

export type ShotLike = { size: ShotSize; angle: ShotAngle; lens: number; characterIds: string[]; board: Board | null };

/** Standing places for people nobody has placed yet: a loose row facing the camera, turned a little to each other. */
function place(ids: string[], have: Fig[]): Fig[] {
  const out = [...have];
  const fresh = ids.filter((id) => !out.some((f) => f.id === id));
  const total = out.length + fresh.length;
  fresh.forEach((id) => {
    const i = out.length;
    const x = (i - (total - 1) / 2) * 1.1;
    out.push({ id, name: "", x: r3(x), z: 0, rot: r3(Math.max(-70, Math.min(70, -x * 40))), head: 0, pose: "stand", fly: 0 });
  });
  return out;
}

/**
 * The board of every shot of a scene. A shot with a saved board shows it; the others are drawn from their text
 * settings: people stay where the shot before left them, new ones join the row, and the camera works from one
 * side of the room (so the drafts never cross the line), a little to the side of whoever the shot is about.
 */
export function sceneBoards(shots: ShotLike[], cast: CastEntry[], dummies: Dummies, aspect: number): { board: Board; auto: boolean }[] {
  // everyone who appears in the scene stands in it from the first shot (a wide shot shows them all)
  const everyone = [...new Set(shots.flatMap((s) => s.characterIds))];
  let figs: Fig[] = place(everyone, []);
  return shots.map((s) => {
    if (s.board) {
      // people this saved board leaves out keep their old place for the shots after it
      const saved = s.board.figs;
      figs = [...saved, ...figs.filter((f) => !saved.some((k) => k.id === f.id))];
      return { board: s.board, auto: false };
    }
    figs = place(s.characterIds, figs);
    const wide = s.size === "EWS" || s.size === "WS" || s.size === "FS";
    const shown = wide || !s.characterIds.length ? figs : figs.filter((f) => s.characterIds.includes(f.id) || s.angle === "ots" || s.angle === "pov");
    const actors = actorsOf(shown, cast, dummies);
    const focus = s.characterIds.length && !wide ? (s.angle === "ots" || s.angle === "pov" ? s.characterIds.slice(0, 1) : s.characterIds) : [];
    const one = focus.length === 1 ? actors.find((a) => a.id === focus[0]) : undefined;
    const bearing = one ? Math.max(-55, Math.min(55, one.rot * 0.8)) : 0;
    return { board: { figs: shown, cam: planCam(actors, { size: s.size, angle: s.angle, lens: s.lens, focus, bearing }, aspect) }, auto: true };
  });
}

/** The camera of a saved board moved to the shot's text settings (the people stay). */
export function reframe(board: Board, s: ShotLike, cast: CastEntry[], dummies: Dummies, aspect: number): Board {
  const actors = actorsOf(board.figs, cast, dummies);
  const a = analyze(board.cam, actors, aspect);
  const focus = s.characterIds.filter((id) => board.figs.some((f) => f.id === id));
  const subject = actors.find((x) => x.id === (focus[0] ?? a.subject));
  const bearing = subject ? Math.atan2(board.cam.p[0] - subject.x, board.cam.p[2] - subject.z) / DEG : 0;
  return { ...board, cam: planCam(actors, { size: s.size, angle: s.angle, lens: s.lens, focus: s.size === "EWS" || s.size === "WS" ? [] : focus, bearing }, aspect) };
}

// ───────────────────────── the sentence for the video prompt ─────────────────────────

/** "Layout: …" — who stands where in the frame, in English, for the video model. */
export function layoutLine(board: Board, cast: CastEntry[], dummies: Dummies, aspect: number): string {
  const actors = actorsOf(board.figs, cast, dummies);
  const a = analyze(board.cam, actors, aspect);
  const seen = a.figs.filter((f) => f.visible).sort((x, y) => x.sx - y.sx);
  if (!seen.length) return "";
  // several people close together in a wide frame are all "centre" by position: their order says more
  const where = (x: number, i: number) =>
    x < -0.33 ? "screen left" : x > 0.33 ? "screen right" : seen.length > 1 && i === 0 && seen.at(-1)!.sx - x > 0.08 ? "left of centre" : seen.length > 1 && i === seen.length - 1 && x - seen[0].sx > 0.08 ? "right of centre" : "centre";
  const facing = (f: Seen) => {
    const act = actors.find((k) => k.id === f.id)!;
    const toCam = angDiff(act.rot + act.head, f.bearing);
    return toCam < 35 ? "facing the camera" : toCam > 145 ? "back to the camera" : f.dir < 0 ? "facing screen left" : "facing screen right";
  };
  const near = Math.max(...seen.map((f) => f.h));
  const parts = seen.map((f, i) => `${f.name} at ${where(f.sx, i)}${seen.length > 1 && f.h < near * 0.6 ? " in the background" : ""}, ${POSE_EN[f.pose]}, ${facing(f)}`);
  return `${parts.join("; ")}.`;
}
