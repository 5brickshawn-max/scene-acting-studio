/**
 * Drawing the 콘티: block dummies and set pieces as three.js meshes. Browser only (loaded on demand).
 * A dummy wears what its character is said to wear, and an animal looks like its kind (lib/series/dummy-look.ts).
 * One hidden renderer draws every thumbnail; the editor has its own.
 */
import * as THREE from "three";
import { BODIES, PROPS, scaleOf, standHeight, topOf, type Actor, type Cam, type Prop } from "@/lib/series/board";

const DEG = Math.PI / 180;
const INK = 0x2b2f36;

function box(w: number, h: number, d: number, c: THREE.ColorRepresentation) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: c }));
}

/** a name tag: the same size on screen however near the camera stands */
function label(text: string, k: number, marker = "") {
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
  if (marker) {
    // the colour this figure has on the floor plan
    g.fillStyle = marker;
    g.beginPath();
    g.roundRect((256 - w) / 2 + 6, 49, w - 12, 6, 3);
    g.fill();
  }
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

type C = THREE.ColorRepresentation;
/** a box put in its place */
function put(parent: THREE.Object3D, w: number, h: number, d: number, c: C, x: number, y: number, z: number, rx = 0, rz = 0) {
  const m = box(w, h, d, c);
  m.position.set(x, y, z);
  m.rotation.set(rx, 0, rz);
  parent.add(m);
  return m;
}
/** a joint: what hangs from it turns around this point */
function joint(parent: THREE.Object3D, x: number, y: number, z: number, rx = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.x = rx;
  parent.add(g);
  return g;
}
const shade = (c: C, k: number) => (k < 1 ? new THREE.Color(c).multiplyScalar(k) : new THREE.Color(c).lerp(new THREE.Color(0xffffff), k - 1));
const WHITE = 0xfbfaf6;

/** Two eyes with their whites: which way a dummy looks reads from across the stage. `z` = the front of the face. */
function eyes(parent: THREE.Object3D, gap: number, y: number, z: number, k: number, lid: C | null) {
  for (const q of [-1, 1]) {
    put(parent, 0.075 * k, 0.07 * k, 0.012 * k, WHITE, q * gap, y, z + 0.004 * k);
    put(parent, 0.042 * k, 0.062 * k, 0.012 * k, INK, q * gap * 0.9, y, z + 0.011 * k);
    if (lid !== null) put(parent, 0.088 * k, 0.02 * k, 0.02 * k, lid, q * gap, y + 0.06 * k, z + 0.008 * k);
  }
}

/** Joints per pose (radians): thighs, knees, shoulders, elbows — left then right. Negative swings forward. */
type Limb = [number, number];
const POSE: Record<string, { hip?: Limb; knee?: Limb; arm?: Limb; elbow?: Limb; dy?: number; lean?: number }> = {
  stand: { elbow: [-0.12, -0.12] },
  walk: { hip: [-0.5, 0.4], knee: [0.12, 0.45], arm: [0.45, -0.45], elbow: [-0.3, -0.3] },
  run: { hip: [-1.1, 0.55], knee: [1.0, 1.05], arm: [0.85, -0.8], elbow: [-1.4, -1.4], lean: 0.2 },
  sit: { hip: [-1.5, -1.5], knee: [1.5, 1.5], arm: [-0.5, -0.5], elbow: [-0.6, -0.6], dy: -0.33 },
  crouch: { hip: [-1.75, -1.75], knee: [2.05, 2.05], arm: [-0.8, -0.8], elbow: [-0.7, -0.7], dy: -0.42, lean: 0.4 },
  point: { arm: [0, -1.5], elbow: [-0.12, 0] },
  raise: { arm: [-2.9, -2.9], elbow: [-0.15, -0.15] },
  lie: {},
};

/** ears, muzzle and nose of an animal's head: `s` = the head's width, `front` = its face, `top` = its crown */
function animalHead(head: THREE.Object3D, kind: string, s: number, y: number, front: number, top: number, fur: THREE.Color) {
  const pale = shade(fur, 1.45);
  const dark = shade(fur, 0.6);
  const inner = 0xe6a7a0;
  const ear = (w: number, h: number, x: number, c: C, rz = 0, lining = true) => {
    for (const q of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(q * x * s, top - 0.02 * s, -0.12 * s);
      g.rotation.z = -q * rz;
      put(g, w * s, h * s, 0.16 * s, c, 0, (h * s) / 2, 0);
      if (lining) put(g, w * s * 0.5, h * s * 0.7, 0.02 * s, inner, 0, (h * s) / 2, 0.085 * s);
      head.add(g);
    }
  };
  const muzzle = (w: number, h: number, d: number, c: C, nose: C, nw = 0.22) => {
    put(head, w * s, h * s, d * s, c, 0, y - 0.2 * s, front + (d * s) / 2);
    put(head, nw * s, 0.12 * s, 0.06 * s, nose, 0, y - 0.2 * s + (h * s) / 2 - 0.06 * s, front + d * s + 0.01 * s);
  };
  const horns = (c: C, x: number, h: number) => {
    for (const q of [-1, 1]) {
      put(head, 0.24 * s, 0.11 * s, 0.11 * s, c, q * (x + 0.08) * s, top - 0.06 * s, 0);
      put(head, 0.1 * s, h * s, 0.1 * s, c, q * (x + 0.19) * s, top + (h * s) / 2 - 0.08 * s, 0);
    }
  };
  if (kind === "rabbit") {
    ear(0.22, 0.95, 0.22, fur, 0.1);
    muzzle(0.44, 0.26, 0.12, pale, 0xd98084, 0.14);
  } else if (kind === "cat") {
    ear(0.3, 0.34, 0.32, fur);
    muzzle(0.44, 0.26, 0.14, pale, 0xd98084, 0.14);
    for (const q of [-1, 1]) put(head, 0.36 * s, 0.025 * s, 0.02 * s, WHITE, q * 0.4 * s, y - 0.2 * s, front + 0.06 * s, 0, q * 0.12);
  } else if (kind === "fox") {
    ear(0.3, 0.42, 0.32, dark);
    muzzle(0.36, 0.26, 0.5, WHITE, INK, 0.16);
  } else if (kind === "wolf") {
    ear(0.26, 0.38, 0.32, dark);
    muzzle(0.44, 0.32, 0.56, pale, INK);
  } else if (kind === "bear") {
    ear(0.26, 0.22, 0.38, fur);
    muzzle(0.52, 0.36, 0.3, pale, INK, 0.24);
  } else if (kind === "tiger") {
    ear(0.24, 0.2, 0.36, fur);
    muzzle(0.54, 0.34, 0.26, WHITE, 0xc9706c, 0.22);
    for (const x of [-0.24, 0, 0.24]) put(head, 0.08 * s, 0.24 * s, 0.03 * s, INK, x * s, top - 0.13 * s, front);
  } else if (kind === "cow") {
    horns(0xe9dfc8, 0.44, 0.3);
    for (const q of [-1, 1]) put(head, 0.34 * s, 0.16 * s, 0.1 * s, dark, q * 0.66 * s, y + 0.18 * s, -0.1 * s, 0, q * -0.25);
    muzzle(0.8, 0.4, 0.34, 0xeab6a6, 0x9b5f55, 0.5);
  } else if (kind === "pig") {
    for (const q of [-1, 1]) put(head, 0.28 * s, 0.24 * s, 0.1 * s, dark, q * 0.34 * s, top - 0.02 * s, front - 0.06 * s, 0.5);
    put(head, 0.5 * s, 0.34 * s, 0.24 * s, shade(fur, 0.85), 0, y - 0.18 * s, front + 0.12 * s);
    for (const q of [-1, 1]) put(head, 0.09 * s, 0.14 * s, 0.03 * s, dark, q * 0.12 * s, y - 0.18 * s, front + 0.25 * s);
  } else if (kind === "sheep") {
    for (const q of [-1, 1]) put(head, 0.34 * s, 0.14 * s, 0.12 * s, 0xcdb09a, q * 0.62 * s, y + 0.08 * s, -0.05 * s, 0, q * -0.35);
    muzzle(0.46, 0.34, 0.26, 0xd8bda7, INK, 0.16);
    put(head, 1.08 * s, 0.3 * s, 0.9 * s, fur, 0, top, -0.1 * s);
  } else if (kind === "horse") {
    ear(0.16, 0.34, 0.28, fur);
    muzzle(0.52, 0.46, 0.75, fur, dark, 0.42);
    put(head, 0.2 * s, 0.5 * s, 0.24 * s, dark, 0, top - 0.02 * s, front - 0.12 * s);
  } else if (kind === "deer") {
    ear(0.2, 0.3, 0.42, fur, 0.7);
    muzzle(0.4, 0.3, 0.42, pale, INK);
    for (const q of [-1, 1]) {
      put(head, 0.08 * s, 0.75 * s, 0.08 * s, 0x8a6a48, q * 0.24 * s, top + 0.34 * s, -0.1 * s, 0, q * -0.3);
      put(head, 0.08 * s, 0.34 * s, 0.08 * s, 0x8a6a48, q * 0.46 * s, top + 0.44 * s, -0.1 * s, 0, q * -0.95);
    }
  } else if (kind === "bird") {
    put(head, 0.34 * s, 0.18 * s, 0.34 * s, 0xf0a030, 0, y - 0.12 * s, front + 0.16 * s);
    put(head, 0.14 * s, 0.18 * s, 0.4 * s, dark, 0, top + 0.07 * s, -0.05 * s);
  } else if (kind === "frog") {
    put(head, 0.72 * s, 0.04 * s, 0.02 * s, dark, 0, y - 0.24 * s, front + 0.005);
  } else {
    // a dog: ears that hang
    for (const q of [-1, 1]) put(head, 0.14 * s, 0.52 * s, 0.34 * s, dark, q * 0.54 * s, y + 0.12 * s, -0.08 * s);
    muzzle(0.5, 0.34, 0.4, pale, INK);
  }
}
const FUR: Record<string, number> = { "": 0, dog: 0xc99a63, cat: 0x9a948c, fox: 0xd9742f, wolf: 0x8b9099, rabbit: 0xe9e3d8, bear: 0x80573a, tiger: 0xe59a3b, cow: 0xf0ede6, pig: 0xefadb0, sheep: 0xf1ecdf, horse: 0x8f5f3c, deer: 0xb98152, bird: 0xf3dc7a, frog: 0x67a84f, robot: 0xaab3be };

function biped(a: Actor, g: THREE.Group, col: THREE.Color, dark: THREE.Color) {
  const st = a.style;
  const pose = POSE[a.pose] ?? {};
  const W = a.body === "giant" ? 1.4 : 1;
  const D = 1 + (W - 1) * 0.6;
  const K = a.body === "child" ? 1.2 : a.body === "giant" ? 0.92 : 1;
  const beast = Boolean(st.species) && st.species !== "robot";
  const robot = st.species === "robot";
  const skin = new THREE.Color(beast || robot ? st.fur || FUR[st.species] : st.skin);
  const top = new THREE.Color(st.top);
  const over = new THREE.Color(st.over);
  const pants = st.bottom ? new THREE.Color(st.bottom) : dark;
  const sleeve = st.outfit === "jacket" ? over : top;
  const dress = st.outfit === "dress";
  const cloth = dress ? over : pants;

  const body = new THREE.Group();
  g.add(body);
  const hipH = 0.72;

  // legs: thigh, shin, shoe
  ([-1, 1] as const).forEach((side, i) => {
    const thigh = joint(body, side * 0.11 * W, hipH, 0, pose.hip?.[i] ?? 0);
    put(thigh, 0.19 * W, 0.37, 0.22 * D, st.legs === "skirt" ? skin : pants, 0, -0.18, 0);
    const shin = joint(thigh, 0, -0.36, 0, pose.knee?.[i] ?? 0);
    put(shin, 0.17 * W, 0.28, 0.19 * D, st.legs === "long" ? shade(pants, 0.9) : skin, 0, -0.14, 0);
    put(shin, 0.2 * W, 0.1, 0.32 * D, st.shoes, 0, -0.31, 0.045);
    put(shin, 0.205 * W, 0.025, 0.33 * D, shade(st.shoes, 0.6), 0, -0.3475, 0.045);
  });
  put(body, 0.42 * W, 0.16, 0.24 * D, st.legs === "skirt" ? cloth : pants, 0, 0.78, 0);
  if (st.legs === "skirt") {
    // seated, the skirt lies on the lap
    const down = (pose.hip?.[0] ?? 0) < -1.2 && (pose.hip?.[1] ?? 0) < -1.2;
    const sk = joint(body, 0, 0.8, 0, down ? -1.2 : 0);
    put(sk, 0.48 * W, 0.2, 0.3 * D, cloth, 0, -0.1, 0);
    put(sk, 0.56 * W, 0.2, 0.38 * D, shade(cloth, 0.9), 0, -0.28, 0);
  }

  // everything above the hips leans together
  const up = joint(body, 0, 0.8, 0, pose.lean ?? 0);
  const Y = (y: number) => y - 0.8;
  const tz = 0.13 * D;
  put(up, 0.46 * W, 0.5, 0.26 * D, top, 0, Y(1.1), 0);
  put(up, 0.16, 0.08, 0.15, shade(skin, 0.88), 0, Y(1.37), 0);
  if (robot) {
    put(up, 0.26 * W, 0.2, 0.02, INK, 0, Y(1.14), tz + 0.01);
    [0xe3553f, 0xf0c63c, 0x59b36a].forEach((c, i) => put(up, 0.045, 0.045, 0.02, c, (i - 1) * 0.075, Y(1.14), tz + 0.025));
  } else if (st.outfit === "vest" || st.outfit === "jacket") {
    put(up, 0.485 * W, 0.51, 0.07, over, 0, Y(1.1), -tz + 0.015);
    for (const q of [-1, 1]) {
      put(up, 0.15 * W, st.outfit === "jacket" ? 0.56 : 0.5, 0.29 * D, over, q * 0.166 * W, Y(st.outfit === "jacket" ? 1.07 : 1.1), 0.008);
      put(up, 0.09 * W, 0.075, 0.015, shade(over, 0.8), q * 0.166 * W, Y(1.0), tz + 0.024);
    }
  } else if (st.outfit === "overalls") {
    put(up, 0.3 * W, 0.28, 0.03, over, 0, Y(1.02), tz + 0.01);
    put(up, 0.475 * W, 0.14, 0.275 * D, over, 0, Y(0.92), 0);
    put(up, 0.12 * W, 0.08, 0.012, shade(over, 0.78), 0, Y(1.06), tz + 0.03);
    for (const q of [-1, 1]) {
      put(up, 0.055, 0.22, 0.275 * D, over, q * 0.13 * W, Y(1.25), 0.002);
      put(up, 0.035, 0.035, 0.012, 0xe6be55, q * 0.12 * W, Y(1.13), tz + 0.03);
    }
  } else if (dress) {
    put(up, 0.47 * W, 0.47, 0.27 * D, over, 0, Y(1.08), 0);
    put(up, 0.48 * W, 0.05, 0.28 * D, shade(over, 0.7), 0, Y(0.9), 0);
  } else {
    // a shirt: collar, placket, belt
    for (const q of [-1, 1]) put(up, 0.1, 0.05, 0.03, shade(top, 1.35), q * 0.06, Y(1.325), tz + 0.005, 0, q * 0.35);
    put(up, 0.025, 0.36, 0.012, shade(top, 0.75), 0, Y(1.12), tz + 0.004);
  }
  if (!robot && !dress && st.outfit !== "overalls" && st.outfit !== "jacket") {
    put(up, 0.475 * W, 0.05, 0.272 * D, 0x4b382b, 0, Y(0.87), 0);
    put(up, 0.07, 0.055, 0.015, 0xd8b75a, 0, Y(0.87), tz + 0.01);
  }
  if (st.scarf) {
    put(up, 0.27, 0.1, 0.27, st.scarf, 0, Y(1.36), 0);
    put(up, 0.09, 0.26, 0.04, shade(st.scarf, 0.85), 0.08, Y(1.22), tz + 0.02);
  }
  if (st.cape) {
    put(up, 0.54 * W, 0.86, 0.04, st.cape, 0, Y(0.94), -tz - 0.06, 0.08);
    put(up, 0.5 * W, 0.06, 0.3 * D, st.cape, 0, Y(1.345), 0);
  } else if (st.bag) {
    put(up, 0.34, 0.38, 0.17, st.bag, 0, Y(1.12), -tz - 0.09);
    put(up, 0.26, 0.15, 0.05, shade(st.bag, 0.8), 0, Y(1.02), -tz - 0.19);
    for (const q of [-1, 1]) put(up, 0.05, 0.36, 0.29 * D, shade(st.bag, 0.8), q * 0.17 * W, Y(1.17), 0.01);
  }

  // arms: upper arm, forearm, hand with a thumb
  ([-1, 1] as const).forEach((side, i) => {
    const arm = joint(up, side * 0.3 * W, Y(1.33), 0, pose.arm?.[i] ?? 0);
    put(arm, 0.14 * W, 0.28, 0.16 * D, sleeve, 0, -0.13, 0);
    const fore = joint(arm, 0, -0.27, 0, pose.elbow?.[i] ?? 0);
    const bare = st.shortSleeves && st.outfit !== "jacket";
    put(fore, (bare ? 0.115 : 0.13) * W, 0.23, (bare ? 0.13 : 0.15) * D, bare ? skin : sleeve, 0, -0.105, 0);
    if (!bare) put(fore, 0.14 * W, 0.035, 0.16 * D, shade(sleeve, 0.75), 0, -0.21, 0);
    put(fore, 0.12 * W, 0.11, 0.135 * D, skin, 0, -0.275, 0);
    put(fore, 0.035, 0.07, 0.045, shade(skin, 0.92), -side * 0.07 * W, -0.26, 0.035);
  });

  // head
  const head = joint(up, 0, Y(1.52 + 0.16 * (K - 1)), 0);
  head.rotation.y = a.head * DEG;
  const s = 0.32 * K;
  const cy = 0.02 * K;
  const front = s / 2;
  const crown = cy + 0.16 * K;
  put(head, s, 0.32 * K, s, skin, 0, cy, 0);
  const hair = new THREE.Color(st.hair);
  const brow = st.hairStyle === "bald" && !st.beard ? shade(skin, 0.5) : shade(hair, 0.8);
  eyes(head, 0.078 * K, 0.045 * K, front, K, beast || robot ? null : brow);
  if (beast) animalHead(head, st.species, s, 0.03 * K, front, crown, skin);
  else if (robot) {
    put(head, 0.16 * K, 0.03 * K, 0.012, INK, 0, -0.07 * K, front + 0.004);
    put(head, 0.03, 0.12 * K, 0.03, 0x6b7480, 0, crown + 0.05 * K, 0);
    put(head, 0.06, 0.06, 0.06, col, 0, crown + 0.12 * K, 0);
    for (const q of [-1, 1]) put(head, 0.04, 0.12 * K, 0.12 * K, 0x6b7480, q * (s / 2 + 0.02), cy, 0);
  } else {
    put(head, 0.045 * K, 0.055 * K, 0.045 * K, shade(skin, 0.86), 0, -0.012 * K, front + 0.02 * K);
    for (const q of [-1, 1]) put(head, 0.035 * K, 0.075 * K, 0.065 * K, shade(skin, 0.92), q * (s / 2 + 0.014 * K), 0.02 * K, 0);
    if (st.beard === "full") {
      put(head, s * 1.05, 0.12 * K, 0.17 * K, hair, 0, -0.105 * K, front - 0.055 * K);
      put(head, s * 0.66, 0.09 * K, 0.1 * K, shade(hair, 0.92), 0, -0.19 * K, front - 0.03 * K);
      for (const q of [-1, 1]) put(head, 0.03 * K, 0.15 * K, 0.1 * K, hair, q * (s / 2 + 0.005), -0.02 * K, front - 0.09 * K);
    }
    if (st.beard) put(head, 0.17 * K, 0.035 * K, 0.035 * K, shade(hair, 0.85), 0, -0.058 * K, front + 0.018 * K);
    put(head, 0.09 * K, 0.018 * K, 0.012 * K, 0x8c3f3a, 0, -0.092 * K, front + (st.beard === "full" ? 0.034 : 0.004) * K);
    if (st.glasses) {
      for (const q of [-1, 1]) {
        const x = q * 0.08 * K;
        for (const [w, h, dx, dy] of [[0.125, 0.014, 0, 0.05], [0.125, 0.014, 0, -0.05], [0.014, 0.1, 0.056, 0], [0.014, 0.1, -0.056, 0]]) put(head, w * K, h * K, 0.016 * K, INK, x + dx * K, (0.045 + dy) * K, front + 0.028 * K);
        put(head, 0.014 * K, 0.02 * K, s * 0.6, INK, q * (s / 2 + 0.008), 0.06 * K, front - s * 0.27);
      }
      put(head, 0.04 * K, 0.014 * K, 0.016 * K, INK, 0, 0.055 * K, front + 0.028 * K);
    }
    if (st.hairStyle !== "bald") hairOn(head, st.hairStyle, hair, s, K, crown, front, Boolean(st.hat));
  }
  if (st.hat && !robot) hatOn(head, st.hat, new THREE.Color(st.hatColor), s, K, crown, front);

  body.position.y = pose.dy ?? 0;
  if (a.pose === "lie") {
    body.rotation.x = -Math.PI / 2;
    body.position.set(0, 0.16, 0.85);
  }
}

function hairOn(head: THREE.Object3D, style: string, hair: THREE.Color, s: number, K: number, crown: number, front: number, hat: boolean) {
  const lock = shade(hair, 0.85);
  const w = s * 1.08;
  if (!hat) put(head, w, 0.08 * K, w, hair, 0, crown + 0.015 * K, 0);
  // the back and the temples
  const back = { short: 0.18, spiky: 0.18, bob: 0.3, curly: 0.28, long: 0.52, pigtails: 0.22, ponytail: 0.2, bun: 0.2 }[style] ?? 0.18;
  put(head, w, back * K, 0.06 * K, hair, 0, crown - (back / 2 - 0.02) * K, -s / 2 - 0.01 * K);
  const side = { bob: 0.26, curly: 0.24, long: 0.38 }[style] ?? 0.1;
  for (const q of [-1, 1]) put(head, 0.035 * K, side * K, s * 0.62, hair, q * (s / 2 + 0.01 * K), crown - (side / 2 - 0.02) * K, -s * 0.2);
  // the fringe, parted
  if (!hat) {
    put(head, s * 0.6, 0.06 * K, 0.035 * K, hair, -s * 0.22, crown - 0.03 * K, front + 0.008 * K);
    put(head, s * 0.42, 0.04 * K, 0.035 * K, lock, s * 0.31, crown - 0.02 * K, front + 0.008 * K);
  }
  if (style === "pigtails")
    for (const q of [-1, 1]) {
      put(head, 0.05 * K, 0.06 * K, 0.06 * K, 0xf3efe6, q * (s / 2 + 0.03 * K), 0.09 * K, -0.03 * K);
      put(head, 0.13 * K, 0.15 * K, 0.14 * K, hair, q * (s / 2 + 0.11 * K), 0.09 * K, -0.03 * K);
      put(head, 0.1 * K, 0.11 * K, 0.11 * K, lock, q * (s / 2 + 0.13 * K), -0.03 * K, -0.03 * K);
    }
  else if (style === "ponytail") {
    put(head, 0.07 * K, 0.07 * K, 0.06 * K, 0xf3efe6, 0, 0.12 * K, -s / 2 - 0.06 * K);
    put(head, 0.13 * K, 0.32 * K, 0.1 * K, lock, 0, -0.03 * K, -s / 2 - 0.12 * K, 0.18);
  } else if (style === "bun") put(head, 0.15 * K, 0.13 * K, 0.15 * K, lock, 0, crown + 0.08 * K, -0.08 * K);
  else if (style === "curly")
    for (const [x, y, z] of hat ? [[-0.5, -0.1, 0.1], [0.5, -0.1, 0.1], [-0.5, -0.14, -0.4], [0.5, -0.14, -0.4]] : [[-0.42, 0.05, 0.36], [0.02, 0.07, 0.42], [0.42, 0.05, 0.34], [-0.52, -0.06, 0], [0.52, -0.06, 0], [-0.3, 0.09, -0.1], [0.28, 0.1, -0.12], [-0.4, -0.02, -0.5], [0.38, -0.02, -0.5]])
      put(head, 0.12 * K, 0.11 * K, 0.12 * K, (x + z) % 0.2 > 0 ? hair : lock, x * s, crown + y * K, z * s);
  else if (style === "spiky" && !hat)
    for (const [x, z, r] of [[-0.34, 0.25, 0.3], [0, 0.3, 0], [0.34, 0.22, -0.3], [-0.2, -0.22, 0.2], [0.22, -0.25, -0.2]]) put(head, 0.075 * K, 0.13 * K, 0.075 * K, lock, x * s, crown + 0.08 * K, z * s, 0, r);
}

function hatOn(head: THREE.Object3D, hat: string, c: THREE.Color, s: number, K: number, crown: number, front: number) {
  const band = shade(c, 0.7);
  if (hat === "cap") {
    put(head, s * 1.12, 0.12 * K, s * 1.12, c, 0, crown + 0.02 * K, 0);
    put(head, s * 0.9, 0.025 * K, 0.17 * K, band, 0, crown - 0.03 * K, front + 0.1 * K);
    put(head, 0.04 * K, 0.025 * K, 0.04 * K, band, 0, crown + 0.09 * K, 0);
  } else if (hat === "brim") {
    put(head, s * 1.8, 0.03 * K, s * 1.8, c, 0, crown - 0.02 * K, 0);
    put(head, s * 1.08, 0.13 * K, s * 1.08, c, 0, crown + 0.055 * K, 0);
    put(head, s * 1.11, 0.04 * K, s * 1.11, band, 0, crown + 0.015 * K, 0);
  } else {
    put(head, s * 1.12, 0.13 * K, s * 1.12, c, 0, crown + 0.02 * K, 0);
    put(head, s * 1.16, 0.05 * K, s * 1.16, band, 0, crown - 0.03 * K, 0);
    put(head, 0.09 * K, 0.08 * K, 0.09 * K, WHITE, 0, crown + 0.12 * K, 0);
  }
}

/** Trunk and legs by kind: [width, height, length, leg thickness, leg height] (a dog's when the kind is unknown). */
const TRUNK: Record<string, [number, number, number, number, number]> = {
  cow: [0.52, 0.5, 1.0, 0.15, 0.42],
  pig: [0.5, 0.46, 0.86, 0.15, 0.3],
  sheep: [0.56, 0.52, 0.88, 0.12, 0.36],
  horse: [0.42, 0.42, 0.98, 0.13, 0.56],
  deer: [0.32, 0.34, 0.86, 0.09, 0.56],
  bear: [0.58, 0.54, 0.96, 0.19, 0.36],
  tiger: [0.42, 0.4, 1.0, 0.15, 0.42],
  rabbit: [0.4, 0.42, 0.66, 0.13, 0.28],
  cat: [0.3, 0.3, 0.82, 0.1, 0.44],
};

function quad(a: Actor, g: THREE.Group, col: THREE.Color) {
  const kind = a.style.species;
  const [w, h, len, lt, lh] = TRUNK[kind] ?? [0.36, 0.36, 0.88, 0.13, 0.48];
  const fur = new THREE.Color(a.style.fur || (kind ? FUR[kind] : col));
  const dark = shade(fur, 0.6);
  const pale = shade(fur, 1.45);
  const tg = new THREE.Group();
  g.add(tg);
  const sw = ({ stand: [0, 0, 0, 0], walk: [-0.45, 0.45, 0.45, -0.45], run: [-0.95, -0.8, 0.9, 0.75], sit: [0.6, 0.6, -0.9, -0.9], lie: [-1.45, -1.45, -1.45, -1.45] } as Record<string, number[]>)[a.pose] ?? [0, 0, 0, 0];
  const y = lh + h / 2;
  put(tg, w, h, len, fur, 0, y, 0);
  put(tg, w * 0.8, 0.05, len * 0.86, pale, 0, lh - 0.005, 0);
  // shoulders and haunches a little wider than the trunk
  for (const z of [0.3, -0.3]) put(tg, w * 1.08, h * 0.78, len * 0.28, fur, 0, y - h * 0.06, z * len);
  // the marker colour: a collar, so the dummy still matches its tag and the floor plan
  const nz = len / 2;
  const headY = Math.max(lh + h * 0.72, kind === "horse" || kind === "deer" ? 0.98 : 0.8);
  const neckH = headY - y;
  put(tg, w * 0.62, Math.max(0.24, neckH + 0.18), 0.22, fur, 0, y + neckH / 2, nz + 0.02, 0.35);
  put(tg, w * 0.68, 0.06, 0.28, col, 0, y + neckH * 0.62, nz + 0.05, 0.35);
  [[-1, 0.36], [1, 0.36], [-1, -0.36], [1, -0.36]].forEach(([sx, z], i) => {
    const l = joint(tg, sx * (w / 2 - lt / 2), lh + 0.02, z * len, sw[i]);
    put(l, lt, lh * 0.62, lt * 1.1, fur, 0, -lh * 0.29, 0);
    put(l, lt * 0.88, lh * 0.36, lt * 0.95, kind === "sheep" ? 0xcdb09a : kind === "fox" || kind === "tiger" ? fur : shade(fur, 0.85), 0, -lh * 0.72, 0);
    const hoof = kind === "cow" || kind === "horse" || kind === "deer" || kind === "pig" || kind === "sheep";
    put(l, lt * 1.08, lh * 0.15, lt * (hoof ? 1.1 : 1.5), hoof ? 0x4a3b33 : kind === "fox" ? INK : pale, 0, -lh * 0.945, hoof ? 0 : lt * 0.2);
  });
  // coat
  if (kind === "cow") for (const [x, py, z, ph, pl] of [[1, 0.08, 0.2, 0.28, 0.26], [1, -0.02, -0.26, 0.24, 0.3], [-1, 0.06, 0.02, 0.3, 0.34], [-1, -0.06, -0.36, 0.2, 0.18]]) put(tg, 0.02, ph, pl, 0x4a3a33, x * (w * 0.54 + 0.008), y + py, z * len);
  if (kind === "cow") put(tg, w * 0.7, 0.02, 0.34, 0x4a3a33, 0, lh + h + 0.006, -0.05);
  if (kind === "tiger") for (const z of [0.4, 0.22, 0.04, -0.14, -0.32]) put(tg, w * 1.1, h * 0.62, 0.05, INK, 0, y + h * 0.2, z * len);
  if (kind === "sheep") for (const [x, z] of [[-0.3, 0.3], [0.3, 0.12], [-0.28, -0.1], [0.3, -0.32], [0, 0.36], [0, -0.2]]) put(tg, 0.24, 0.1, 0.24, pale, x * w, lh + h + 0.03, z * len);
  if (kind === "horse") put(tg, 0.08, Math.max(0.3, neckH + 0.26), 0.14, dark, 0, y + neckH / 2 + 0.08, nz - 0.1, 0.35);
  // head
  const s = { cow: 0.32, pig: 0.36, sheep: 0.28, horse: 0.25, deer: 0.24, bear: 0.4, tiger: 0.36, rabbit: 0.34, cat: 0.31 }[kind as string] ?? 0.3;
  const head = joint(tg, 0, headY + 0.06, nz + 0.12 + s * 0.2);
  head.rotation.y = a.head * DEG;
  put(head, s, s * 0.92, s * 0.95, kind === "sheep" ? 0xd8bda7 : fur, 0, 0, 0);
  eyes(head, s * 0.27, s * 0.12, s * 0.475, s / 0.36, null);
  animalHead(head, kind, s, 0, s * 0.475, s * 0.46, kind === "sheep" ? fur : fur);
  // tail
  const tail = joint(tg, 0, lh + h * 0.8, -len / 2);
  if (kind === "rabbit" || kind === "bear" || kind === "deer" || kind === "sheep") put(tail, 0.14, 0.13, 0.1, pale, 0, 0, -0.05);
  else if (kind === "pig") put(tail, 0.05, 0.12, 0.05, dark, 0, 0.02, -0.03, 0, 0.6);
  else if (kind === "cow" || kind === "horse") {
    put(tail, 0.06, 0.34, 0.06, kind === "horse" ? dark : fur, 0, -0.16, -0.05, 0.12);
    put(tail, 0.1, kind === "horse" ? 0.26 : 0.13, 0.1, dark, 0, -0.36, -0.08);
  } else if (kind === "fox" || kind === "wolf") {
    put(tail, 0.17, 0.17, 0.36, fur, 0, -0.06, -0.18, -0.35);
    put(tail, 0.13, 0.13, 0.12, kind === "fox" ? WHITE : dark, 0, -0.14, -0.4, -0.35);
  } else {
    put(tail, 0.07, 0.07, 0.34, fur, 0, 0.09, -0.14, 0.6);
    put(tail, 0.065, 0.065, 0.14, dark, 0, 0.23, -0.3, 1.0);
  }
  if (a.pose === "sit") {
    // the haunches on the floor, the forelegs straight, the head level
    tg.rotation.x = -0.6;
    tg.position.y = -0.2 * lh;
    head.rotation.x = 0.5;
  }
  if (a.pose === "lie") tg.position.y = -lh + 0.12;
}

function blob(a: Actor, g: THREE.Group, col: THREE.Color, dark: THREE.Color) {
  const kind = a.style.species;
  const low = a.pose === "crouch" || a.pose === "lie";
  const fur = new THREE.Color(a.style.fur || (kind ? FUR[kind] : col));
  if (kind === "bird") {
    const by = low ? 0.24 : 0.44;
    for (const q of [-1, 1]) {
      if (!low) put(g, 0.05, 0.24, 0.05, 0xf0a030, q * 0.12, 0.13, 0);
      put(g, 0.14, 0.03, 0.2, 0xf0a030, q * 0.12, 0.015, 0.05);
      const wing = joint(g, q * 0.25, by + 0.12, 0);
      wing.rotation.z = a.pose === "raise" ? q * 1.9 : q * 0.08;
      put(wing, 0.06, 0.3, 0.38, shade(fur, 0.82), 0, -0.13, -0.02);
      put(wing, 0.062, 0.09, 0.2, shade(fur, 0.65), 0, -0.27, -0.12);
    }
    put(g, 0.44, 0.38, 0.54, fur, 0, by, 0);
    put(g, 0.34, 0.26, 0.04, shade(fur, 1.5), 0, by - 0.02, 0.28);
    put(g, 0.26, 0.07, 0.24, shade(fur, 0.7), 0, by + 0.14, -0.34, 0.5);
    put(g, 0.3, 0.05, 0.3, col, 0, by + 0.21, 0.12);
    const head = joint(g, 0, by + 0.38, 0.14);
    head.rotation.y = a.head * DEG;
    put(head, 0.34, 0.32, 0.32, fur, 0, 0, 0);
    eyes(head, 0.095, 0.05, 0.16, 1, null);
    animalHead(head, "bird", 0.34, 0, 0.16, 0.16, fur);
    return;
  }
  if (kind === "frog") {
    const up = low ? 0.04 : 0.14;
    for (const q of [-1, 1]) {
      put(g, 0.18, 0.24, 0.42, shade(fur, 0.85), q * 0.36, 0.16, -0.16);
      put(g, 0.24, 0.05, 0.34, shade(fur, 0.7), q * 0.38, 0.025, 0.02);
      const arm = joint(g, q * 0.27, up + 0.22, 0.26);
      if (a.pose === "raise") arm.rotation.z = q * 2.4;
      put(arm, 0.1, up + 0.2, 0.1, shade(fur, 0.9), 0, -(up + 0.2) / 2, 0);
      put(arm, 0.18, 0.04, 0.18, shade(fur, 0.7), 0, -(up + 0.2), 0.05);
    }
    put(g, 0.58, 0.32, 0.66, fur, 0, up + 0.24, -0.02, -0.12);
    put(g, 0.46, 0.2, 0.05, shade(fur, 1.6), 0, up + 0.2, 0.32);
    put(g, 0.6, 0.05, 0.4, col, 0, up + 0.4, -0.08);
    const head = joint(g, 0, up + 0.56, 0.14);
    head.rotation.y = a.head * DEG;
    put(head, 0.56, 0.26, 0.44, fur, 0, 0, 0);
    for (const q of [-1, 1]) {
      put(head, 0.18, 0.17, 0.18, fur, q * 0.17, 0.19, 0.1);
      put(head, 0.13, 0.11, 0.02, 0xf3e08a, q * 0.17, 0.2, 0.196);
      put(head, 0.09, 0.05, 0.02, INK, q * 0.17, 0.2, 0.206);
    }
    animalHead(head, "frog", 0.56, 0.1, 0.22, 0.13, fur);
    return;
  }
  // a doll, a spirit, a lump: a head with small arms on a round foot
  const q1 = low ? 0.6 : 1;
  put(g, 0.6, 0.46 * q1, 0.52, dark, 0, 0.23 * q1, 0);
  put(g, 0.52, 0.07, 0.46, shade(fur, 0.8), 0, 0.48 * q1, 0);
  for (const q of [-1, 1]) {
    put(g, 0.2, 0.09, 0.2, shade(dark, 0.75), q * 0.16, 0.045, 0.2);
    const arm = joint(g, q * 0.31, 0.42 * q1, 0.02);
    arm.rotation.z = a.pose === "raise" ? q * 2.6 : q * 0.3;
    put(arm, 0.12, 0.3, 0.14, fur, 0, -0.13, 0);
    put(arm, 0.13, 0.08, 0.15, shade(fur, 1.4), 0, -0.29, 0);
  }
  const top = joint(g, 0, 0.5 * q1 + 0.25, 0);
  top.rotation.y = a.head * DEG;
  put(top, 0.52, 0.48, 0.46, fur, 0, 0, 0);
  put(top, 0.4, 0.05, 0.36, shade(fur, 1.25), 0, 0.26, 0);
  eyes(top, 0.12, 0.06, 0.23, 1.5, shade(fur, 0.55));
  put(top, 0.18, 0.03, 0.02, 0x8c3f3a, 0, -0.1, 0.235);
  for (const q of [-1, 1]) put(top, 0.08, 0.05, 0.015, 0xe99a8e, q * 0.19, -0.05, 0.232);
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
    const lb = label(a.label, names, a.color);
    // over the hat, the ears or the antlers, not across the face
    (lb as THREE.Sprite).center.set(0.5, 0);
    const tall = a.style.hat ? 0.1 : a.style.species === "rabbit" || a.style.species === "deer" ? 0.17 : a.style.species ? 0.1 : 0.05;
    lb.position.y = topOf(a) + (tall + 0.02) * standHeight(a);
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
