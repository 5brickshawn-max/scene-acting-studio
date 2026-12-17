/**
 * Drawing the 콘티: block dummies and set pieces as three.js meshes. Browser only (loaded on demand).
 * One hidden renderer draws every thumbnail; the editor has its own.
 */
import * as THREE from "three";
import { BODIES, PROPS, scaleOf, standHeight, topOf, type Actor, type Cam, type Prop } from "@/lib/series/board";

const DEG = Math.PI / 180;
const INK = 0x2b2f36;
const SKIN = 0xf2ce92;

function box(w: number, h: number, d: number, c: THREE.ColorRepresentation) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: c }));
}

/** a name tag: the same size on screen however near the camera stands */
function label(text: string, k: number) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.font = "bold 34px system-ui, sans-serif";
  const w = Math.min(248, g.measureText(text).width + 28);
  g.fillStyle = "rgba(27,31,39,.86)";
  g.beginPath();
  g.roundRect((256 - w) / 2, 8, w, 48, 12);
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 128, 33, 236);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  sp.scale.set(0.2 * k, 0.05 * k, 1);
  sp.renderOrder = 10;
  return sp;
}

/** the face: a visor and a nose, so the eye reads which way a dummy looks */
function face(parent: THREE.Object3D, w: number, y: number, z: number) {
  const v = box(w, 0.06, 0.04, INK);
  v.position.set(0, y, z);
  const n = box(0.06, 0.06, 0.07, INK);
  n.position.set(0, y - 0.1, z + 0.025);
  parent.add(v, n);
}

const LIMBS: Record<string, { lL?: number; lR?: number; aL?: number; aR?: number; dy?: number; lean?: number }> = {
  stand: {},
  walk: { lL: -0.5, lR: 0.5, aL: 0.5, aR: -0.5 },
  run: { lL: -0.95, lR: 0.8, aL: 0.9, aR: -1.1, lean: 0.18 },
  sit: { lL: -1.5, lR: -1.5, aL: -0.3, aR: -0.3, dy: -0.33 },
  crouch: { lL: -1.3, lR: -1.3, dy: -0.36, lean: 0.35 },
  point: { aR: -1.5 },
  raise: { aL: -2.9, aR: -2.9 },
  lie: {},
};

function biped(a: Actor, g: THREE.Group, col: THREE.Color, dark: THREE.Color) {
  const p = LIMBS[a.pose] ?? {};
  const W = a.body === "giant" ? 1.4 : 1;
  const D = 1 + (W - 1) * 0.6;
  const headK = a.body === "child" ? 1.3 : a.body === "giant" ? 0.92 : 1;
  const body = new THREE.Group();
  g.add(body);
  const hips = box(0.42 * W, 0.14, 0.24 * D, dark);
  hips.position.y = 0.79;
  const torso = box(0.46 * W, 0.5, 0.26 * D, col);
  torso.position.y = 1.1;
  body.add(hips, torso);
  for (const [key, side] of [["lL", -1], ["lR", 1]] as const) {
    const l = new THREE.Group();
    l.position.set(side * 0.11 * W, 0.72, 0);
    const m = box(0.19 * W, 0.72, 0.24 * D, dark);
    m.position.y = -0.36;
    l.add(m);
    l.rotation.x = p[key] ?? 0;
    body.add(l);
  }
  for (const [key, side] of [["aL", -1], ["aR", 1]] as const) {
    const l = new THREE.Group();
    l.position.set(side * 0.3 * W, 1.31, 0);
    const m = box(0.13 * W, 0.46, 0.15 * D, col);
    m.position.y = -0.23;
    const h = box(0.14 * W, 0.12, 0.16 * D, SKIN);
    h.position.y = -0.52;
    l.add(m, h);
    l.rotation.x = p[key] ?? 0;
    body.add(l);
  }
  const head = new THREE.Group();
  head.position.y = 1.52;
  head.rotation.y = a.head * DEG;
  const hm = box(0.3 * headK, 0.32 * headK, 0.3 * headK, SKIN);
  hm.position.y = 0.02 * headK;
  const hair = box(0.32 * headK, 0.1 * headK, 0.32 * headK, dark);
  hair.position.y = 0.19 * headK;
  head.add(hm, hair);
  face(head, 0.24 * headK, 0.05 * headK, 0.15 * headK);
  body.add(head);
  body.position.y = p.dy ?? 0;
  body.rotation.x = p.lean ?? 0;
  if (a.pose === "lie") {
    body.rotation.x = -Math.PI / 2;
    body.position.set(0, 0.16, 0.85);
  }
}

function quad(a: Actor, g: THREE.Group, col: THREE.Color, dark: THREE.Color) {
  const lh = 0.5;
  const light = col.clone().lerp(new THREE.Color(0xffffff), 0.18);
  const tg = new THREE.Group();
  g.add(tg);
  const sw = ({ stand: [0, 0, 0, 0], walk: [-0.45, 0.45, 0.45, -0.45], run: [-0.95, -0.8, 0.9, 0.75], sit: [0.55, 0.55, -1.35, -1.35], lie: [-1.45, -1.45, -1.45, -1.45] } as Record<string, number[]>)[a.pose] ?? [0, 0, 0, 0];
  const torso = box(0.36, 0.34, 0.9, col);
  torso.position.y = lh + 0.17;
  tg.add(torso);
  [[-1, 0.33], [1, 0.33], [-1, -0.33], [1, -0.33]].forEach(([sx, z], i) => {
    const l = new THREE.Group();
    l.position.set(sx * 0.12, lh + 0.02, z);
    const m = box(0.13, lh + 0.02, 0.13, dark);
    m.position.y = -(lh + 0.02) / 2;
    l.add(m);
    l.rotation.x = sw[i];
    tg.add(l);
  });
  const head = new THREE.Group();
  head.position.set(0, lh + 0.44, 0.58);
  head.rotation.y = a.head * DEG;
  const hm = box(0.26, 0.24, 0.28, light);
  const sn = box(0.15, 0.13, 0.2, light);
  sn.position.set(0, -0.04, 0.22);
  const nz = box(0.07, 0.05, 0.04, INK);
  nz.position.set(0, 0, 0.33);
  head.add(hm, sn, nz);
  for (const q of [-1, 1]) {
    const e = box(0.04, 0.05, 0.04, INK);
    e.position.set(q * 0.07, 0.05, 0.145);
    const ear = box(0.07, 0.12, 0.05, dark);
    ear.position.set(q * 0.09, 0.17, -0.05);
    head.add(e, ear);
  }
  const tail = box(0.07, 0.07, 0.34, dark);
  tail.position.set(0, lh + 0.3, -0.58);
  tail.rotation.x = 0.6;
  tg.add(head, tail);
  if (a.pose === "sit") tg.rotation.x = -0.35;
  if (a.pose === "lie") tg.position.y = -lh + 0.12;
}

function blob(a: Actor, g: THREE.Group, col: THREE.Color, dark: THREE.Color) {
  const squash = a.pose === "crouch" || a.pose === "lie" ? 0.6 : 1;
  const base = box(0.62, 0.5 * squash, 0.56, dark);
  base.position.y = 0.25 * squash;
  const top = new THREE.Group();
  top.position.y = 0.5 * squash + 0.24;
  top.rotation.y = a.head * DEG;
  const hm = box(0.5, 0.48, 0.46, col);
  top.add(hm);
  face(top, 0.36, 0.06, 0.23);
  g.add(base, top);
  if (a.pose === "raise")
    for (const q of [-1, 1]) {
      const arm = box(0.1, 0.4, 0.1, col);
      arm.position.set(q * 0.36, 0.5 * squash + 0.5, 0);
      arm.rotation.z = -q * 0.5;
      g.add(arm);
    }
}

export function buildFig(a: Actor, names: number): THREE.Group {
  const root = new THREE.Group();
  const lift = new THREE.Group();
  const g = new THREE.Group();
  root.add(lift);
  lift.add(g);
  const k = scaleOf(a);
  lift.scale.setScalar(k);
  lift.position.y = a.fly;
  const col = new THREE.Color(a.color);
  const dark = col.clone().multiplyScalar(0.55);
  const kind = BODIES[a.body].kind;
  (kind === "quad" ? quad : kind === "blob" ? blob : biped)(a, g, col, dark);
  if (a.fly > 0) {
    const sh = new THREE.Mesh(new THREE.CircleGeometry(0.3 * k * BODIES[a.body].r, 24), new THREE.MeshBasicMaterial({ color: 0x1b1f27, transparent: true, opacity: 0.22 }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.006;
    root.add(sh);
  }
  if (names) {
    const lb = label(a.label, names);
    lb.position.y = topOf(a) + 0.12 * Math.max(0.4, standHeight(a) / 1.7);
    root.add(lb);
  }
  root.position.set(a.x, 0, a.z);
  root.rotation.y = a.rot * DEG;
  root.traverse((o) => (o.userData.owner = { kind: "fig", id: a.id }));
  return root;
}

export function buildProp(p: Prop, names: number): THREE.Group {
  const d = PROPS[p.type];
  const g = new THREE.Group();
  const inner = new THREE.Group();
  g.add(inner);
  if (p.type === "chair") {
    const seat = box(0.45, 0.45, 0.45, d.c);
    seat.position.y = 0.225;
    const back = box(0.45, 0.5, 0.08, d.c);
    back.position.set(0, 0.7, -0.185);
    inner.add(seat, back);
  } else if (p.type === "tree") {
    const trunk = box(0.3, 1.5, 0.3, 0x7a5a3c);
    trunk.position.y = 0.75;
    const crown = box(1.6, 1.9, 1.6, d.c);
    crown.position.y = 2.45;
    inner.add(trunk, crown);
  } else if (p.type === "sofa") {
    const seat = box(d.w, 0.42, d.d, d.c);
    seat.position.y = 0.21;
    const back = box(d.w, 0.42, 0.2, d.c);
    back.position.set(0, 0.6, -d.d / 2 + 0.1);
    inner.add(seat, back);
  } else if (p.type === "car") {
    const low = box(d.w, 0.75, d.d, d.c);
    low.position.y = 0.55;
    const cab = box(d.w * 0.92, 0.62, d.d * 0.5, 0xaebccd);
    cab.position.set(0, 1.2, -0.2);
    inner.add(low, cab);
  } else if (p.type === "window") {
    const m = box(d.w, d.h, d.d, d.c);
    m.position.y = 0.9 + d.h / 2;
    inner.add(m);
  } else {
    const m = box(d.w, d.h, d.d, d.c);
    m.position.y = d.h / 2;
    inner.add(m);
  }
  if (p.type === "wall" || p.type === "door" || p.type === "window") inner.scale.x = p.s;
  else inner.scale.setScalar(p.s);
  if (names && p.label.trim()) {
    const lb = label(p.label.trim(), names);
    lb.position.y = d.h * (p.type === "wall" ? 1 : p.s) + 0.15;
    g.add(lb);
  }
  g.position.set(p.x, 0, p.z);
  g.rotation.y = p.rot * DEG;
  g.traverse((o) => (o.userData.owner = { kind: "prop", id: p.id }));
  return g;
}

export function dispose(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mat = m.material as (THREE.Material & { map?: THREE.Texture }) | undefined;
    mat?.map?.dispose();
    mat?.dispose?.();
  });
}

/** The empty stage: light, floor and grid. Figures and props go into `content`. */
export function makeStage() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe7e9ed);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa0aa, 2.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(4, 9, 6);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshLambertMaterial({ color: 0xd3d6dc }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.002;
  scene.add(floor);
  scene.add(new THREE.GridHelper(40, 40, 0x8e95a1, 0xbbc0c8));
  const content = new THREE.Group();
  scene.add(content);
  return { scene, content, floor };
}

export function fill(content: THREE.Group, actors: Actor[], props: Prop[], names = 1) {
  while (content.children.length) {
    const c = content.children[0];
    content.remove(c);
    dispose(c);
  }
  for (const p of props) content.add(buildProp(p, names));
  for (const a of actors) content.add(buildFig(a, names));
}

export function aim(camera: THREE.PerspectiveCamera, cam: Cam, aspect: number) {
  camera.fov = cam.fov;
  camera.aspect = aspect;
  camera.position.fromArray(cam.p);
  camera.lookAt(cam.t[0], cam.t[1], cam.t[2]);
  camera.updateProjectionMatrix();
}

let shared: { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; stage: ReturnType<typeof makeStage> } | null = null;

/** A board as a small picture (a JPEG data URL). */
export function thumbnail(actors: Actor[], props: Prop[], cam: Cam, aspect: number, height = 180): string {
  if (!shared) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    shared = { renderer, camera: new THREE.PerspectiveCamera(37.8, aspect, 0.1, 300), stage: makeStage() };
  }
  const { renderer, camera, stage } = shared;
  const w = Math.round(height * aspect);
  renderer.setPixelRatio(1);
  renderer.setSize(w * 2, height * 2, false);
  fill(stage.content, actors, props, 1.35);
  aim(camera, cam, aspect);
  renderer.render(stage.scene, camera);
  return renderer.domElement.toDataURL("image/jpeg", 0.8);
}

export { THREE };
