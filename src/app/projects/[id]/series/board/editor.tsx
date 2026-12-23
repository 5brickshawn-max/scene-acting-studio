"use client";
/**
 * 콘티 편집기: one shot's dummies on the floor, seen through its camera. Left, the frame (drag a dummy to move it,
 * drag the empty floor to turn the camera, wheel to move in); right, the floor plan (drag dummies, the camera and
 * what it looks at). The set belongs to the scene; the people's places belong to this shot.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ANGLE_LABEL,
  BODIES,
  BODY_KEYS,
  LENSES,
  POSE_LABEL,
  PROPS,
  PROP_KEYS,
  SHOT_ANGLES,
  SHOT_SIZES,
  SIZE_LABEL,
  actorsOf,
  analyze,
  checkCut,
  footprint,
  fovToMm,
  guessDummy,
  layoutLine,
  nearestLens,
  planCam,
  posesOf,
  type Analysis,
  type Board,
  type Cam,
  type CastEntry,
  type Dummies,
  type Fig,
  type Pose,
  type Prop,
  type PropType,
  type ShotAngle,
  type ShotSize,
} from "@/lib/series/board";
import { newId } from "@/lib/series/model";

const DEG = Math.PI / 180;
type Sel = { kind: "fig" | "prop"; id: string } | null;
export type BoardResult = { board: Board; set: Prop[]; dummies: Dummies; size: ShotSize; angle: ShotAngle; lens: number; characterIds: string[] };

export function BoardEditor(props: {
  title: string;
  description: string;
  initial: Board;
  set: Prop[];
  cast: CastEntry[];
  dummies: Dummies;
  aspect: number;
  /** the shot's settings as they stand */
  shot: { size: ShotSize; angle: ShotAngle; lens: number; characterIds: string[] };
  /** what the shot before shows (for the cut checks) */
  before: Analysis | null;
  canEdit: boolean;
  onSave: (r: BoardResult) => void;
  onClose: () => void;
}) {
  const { cast, aspect, canEdit } = props;
  const [figs, setFigs] = useState<Fig[]>(props.initial.figs);
  const [set, setSet] = useState<Prop[]>(props.set);
  const [dummies, setDummies] = useState<Dummies>(props.dummies);
  const [cam, setCamState] = useState<Cam>(props.initial.cam);
  const [sel, setSel] = useState<Sel>(null);
  const [angleMode, setAngleMode] = useState<ShotAngle>(props.shot.angle);
  const [failed, setFailed] = useState(false);

  const actors = useMemo(() => actorsOf(figs, cast, dummies), [figs, cast, dummies]);
  const seen = useMemo(() => analyze(cam, actors, aspect), [cam, actors, aspect]);
  const warnings = useMemo(() => (props.before ? checkCut(props.before, seen) : []), [props.before, seen]);
  // over the shoulder and POV: the near person is meant to be at the edge or out of the frame
  const must = props.shot.angle === "ots" || props.shot.angle === "pov" ? props.shot.characterIds.slice(0, 1) : props.shot.characterIds;
  const hidden = seen.figs.filter((f) => !f.visible && must.includes(f.id));

  // ── three ──
  const holder = useRef<HTMLDivElement>(null);
  const three = useRef<{ setCam: (c: Cam) => void; refill: (a: typeof actors, p: Prop[]) => void } | null>(null);
  const live = useRef({ figs, set, canEdit });
  live.current = { figs, set, canEdit };

  useEffect(() => {
    let dead = false;
    let cleanup = () => {};
    void (async () => {
      try {
        const [{ THREE, makeStage, fill }, { OrbitControls }] = await Promise.all([import("./draw"), import("three/examples/jsm/controls/OrbitControls.js")]);
        const el = holder.current;
        if (dead || !el) return;
        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        el.appendChild(renderer.domElement);
        renderer.domElement.style.cssText = "width:100%;height:100%;display:block;touch-action:none";
        const stage = makeStage();
        const camera = new THREE.PerspectiveCamera(props.initial.cam.fov, aspect, 0.1, 300);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.maxPolarAngle = Math.PI / 2 - 0.01;
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.012;
        ring.visible = false;
        stage.scene.add(ring);
        const setCam = (c: Cam) => {
          camera.position.fromArray(c.p);
          controls.target.fromArray(c.t);
          camera.fov = c.fov;
          camera.updateProjectionMatrix();
          controls.update();
        };
        setCam(props.initial.cam);
        const r3 = (n: number) => Math.round(n * 1000) / 1000;
        let raf = 0;
        controls.addEventListener("change", () => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(() => setCamState({ p: camera.position.toArray().map(r3) as Cam["p"], t: controls.target.toArray().map(r3) as Cam["t"], fov: camera.fov }));
        });
        const size = () => {
          const w = el.clientWidth, h = el.clientHeight;
          if (!w || !h) return;
          renderer.setSize(w, h, false);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        };
        const ro = new ResizeObserver(size);
        ro.observe(el);
        size();
        let run = 0;
        const loop = () => {
          renderer.render(stage.scene, camera);
          run = requestAnimationFrame(loop);
        };
        loop();

        // dragging a dummy or a set piece along the floor
        const ray = new THREE.Raycaster();
        const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        let drag: { kind: "fig" | "prop"; id: string; dx: number; dz: number } | null = null;
        const at = (e: PointerEvent) => {
          const r = renderer.domElement.getBoundingClientRect();
          ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
          return ray;
        };
        const down = (e: PointerEvent) => {
          const hit = at(e).intersectObjects(stage.content.children, true).find((h) => h.object.userData.owner);
          const owner = hit?.object.userData.owner as { kind: "fig" | "prop"; id: string } | undefined;
          setSel(owner ?? null);
          if (!owner || !live.current.canEdit) return;
          const o = owner.kind === "fig" ? live.current.figs.find((f) => f.id === owner.id) : live.current.set.find((p) => p.id === owner.id);
          const p = new THREE.Vector3();
          if (!o || !ray.ray.intersectPlane(floorPlane, p)) return;
          drag = { ...owner, dx: o.x - p.x, dz: o.z - p.z };
          controls.enabled = false;
          renderer.domElement.setPointerCapture(e.pointerId);
        };
        const moveTo = (e: PointerEvent) => {
          if (!drag) return;
          const p = new THREE.Vector3();
          if (!at(e).ray.intersectPlane(floorPlane, p)) return;
          const x = r3(Math.max(-28, Math.min(28, p.x + drag.dx))), z = r3(Math.max(-28, Math.min(28, p.z + drag.dz)));
          const id = drag.id;
          if (drag.kind === "fig") setFigs((fs) => fs.map((f) => (f.id === id ? { ...f, x, z } : f)));
          else setSet((ps) => ps.map((q) => (q.id === id ? { ...q, x, z } : q)));
        };
        const up = () => {
          drag = null;
          controls.enabled = true;
        };
        renderer.domElement.addEventListener("pointerdown", down);
        renderer.domElement.addEventListener("pointermove", moveTo);
        renderer.domElement.addEventListener("pointerup", up);
        renderer.domElement.addEventListener("pointercancel", up);

        three.current = {
          setCam,
          refill: (a, p) => fill(stage.content, a, p),
        };
        (three.current as unknown as { ring: typeof ring }).ring = ring;
        three.current.refill(actorsOf(live.current.figs, cast, dummies), live.current.set);
        cleanup = () => {
          cancelAnimationFrame(run);
          cancelAnimationFrame(raf);
          ro.disconnect();
          controls.dispose();
          renderer.dispose();
          renderer.domElement.remove();
          three.current = null;
        };
      } catch {
        setFailed(true);
      }
    })();
    return () => {
      dead = true;
      cleanup();
    };
    // the stage is built once; what it shows follows the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    three.current?.refill(actors, set);
  }, [actors, set]);
  useEffect(() => {
    const ring = (three.current as unknown as { ring?: { visible: boolean; position: { set: (x: number, y: number, z: number) => void }; scale: { setScalar: (k: number) => void } } } | null)?.ring;
    if (!ring) return;
    const a = sel?.kind === "fig" ? actors.find((x) => x.id === sel.id) : undefined;
    const p = sel?.kind === "prop" ? set.find((x) => x.id === sel.id) : undefined;
    ring.visible = Boolean(a || p);
    if (a) {
      ring.position.set(a.x, 0.012, a.z);
      ring.scale.setScalar(Math.max(0.7, footprint(a) * 2.6));
    } else if (p) {
      ring.position.set(p.x, 0.012, p.z);
      ring.scale.setScalar(Math.max(1.2, (Math.max(PROPS[p.type].w, PROPS[p.type].d) * p.s) / 0.9));
    }
  }, [sel, actors, set]);

  const moveCam = useCallback((c: Cam) => {
    setCamState(c);
    three.current?.setCam(c);
  }, []);
  /** the angle the shot is filed under: the one chosen, until the camera is turned by hand to another */
  const base = useRef(seen.angle);
  const angle: ShotAngle = angleMode === "ots" || angleMode === "pov" || seen.angle === base.current ? angleMode : seen.angle;

  /** the camera put where a size, an angle or a lens asks — about the selected dummy, or the shot's people */
  const frame = (p: { size?: ShotSize; angle?: ShotAngle; lens?: number }) => {
    const size = p.size ?? seen.size ?? props.shot.size;
    const angle = p.angle ?? (angleMode === "ots" || angleMode === "pov" ? "eye" : seen.angle === base.current ? angleMode : seen.angle);
    const picked = sel?.kind === "fig" ? [sel.id] : props.shot.characterIds.filter((id) => figs.some((f) => f.id === id));
    const focus = size === "EWS" || size === "WS" ? [] : angle === "ots" || angle === "pov" ? picked.slice(0, 1) : picked;
    const subject = actors.find((a) => a.id === (focus[0] ?? seen.subject)) ?? actors[0];
    const bearing = subject ? Math.atan2(cam.p[0] - subject.x, cam.p[2] - subject.z) / DEG : 0;
    const next = planCam(actors, { size, angle, lens: p.lens ?? nearestLens(fovToMm(cam.fov)), focus, bearing }, aspect);
    if (p.angle) {
      setAngleMode(p.angle);
      base.current = analyze(next, actors, aspect).angle;
    }
    moveCam(next);
  };

  const patchFig = (id: string, p: Partial<Fig>) => setFigs((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : f)));
  const patchProp = (id: string, p: Partial<Prop>) => setSet((ps) => ps.map((q) => (q.id === id ? { ...q, ...p } : q)));
  const addFig = (id: string, name = "") => {
    const x = figs.length ? Math.max(...figs.map((f) => f.x)) + 1.1 : 0;
    setFigs((fs) => [...fs, { id, name, x, z: 0, rot: 0, head: 0, pose: "stand", fly: 0 }]);
    setSel({ kind: "fig", id });
  };
  const addProp = (type: PropType) => {
    const id = newId();
    setSet((ps) => [...ps, { id, type, label: "", x: cam.t[0], z: cam.t[2] - 1.5, rot: 0, s: 1 }]);
    setSel({ kind: "prop", id });
  };
  const selFig = sel?.kind === "fig" ? figs.find((f) => f.id === sel.id) : undefined;
  const selActor = selFig ? actors.find((a) => a.id === selFig.id) : undefined;
  const selProp = sel?.kind === "prop" ? set.find((p) => p.id === sel.id) : undefined;
  const dummyOf = (id: string) => dummies[id] ?? (selActor ? { body: selActor.body, scale: selActor.scale } : guessDummy(""));

  const save = () => {
    const visibleCast = seen.figs.filter((f) => f.visible && cast.some((c) => c.id === f.id)).map((f) => f.id);
    props.onSave({
      board: { figs, cam },
      set,
      dummies,
      size: seen.size ?? props.shot.size,
      angle,
      lens: seen.lens,
      characterIds: visibleCast.length ? visibleCast : props.shot.characterIds,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label={`${props.title} 콘티`}>
      <div className="bg-paper rounded-2xl w-full max-w-[1280px] max-h-full overflow-auto shadow-xl">
        <header className="flex flex-wrap items-center gap-3 p-3 border-b border-line">
          <h2 className="font-bold text-lg">{props.title} 콘티</h2>
          <p className="text-sm text-muted flex-1 min-w-[200px] line-clamp-2">{props.description}</p>
          <button className="btn btn-sm" onClick={props.onClose}>{canEdit ? "취소" : "닫기"}</button>
          {canEdit && <button className="btn btn-sm btn-primary" onClick={save}>이 콘티 적용</button>}
        </header>
        <div className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
          <div className="space-y-2 min-w-0">
            <div className="mx-auto relative rounded-lg overflow-hidden border border-line bg-[#e7e9ed]" style={{ aspectRatio: String(aspect), maxHeight: "62vh", maxWidth: aspect < 1 ? `calc(62vh * ${aspect})` : undefined }}>
              <div ref={holder} className="absolute inset-0" />
              {failed && <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm">이 브라우저에서 3D 화면을 열 수 없습니다(WebGL). 오른쪽 평면도로는 계속 배치할 수 있습니다.</p>}
              <span className="absolute left-2 top-2 pill">
                {seen.size ? SIZE_LABEL[seen.size] : "빈 화면"} · {ANGLE_LABEL[angle]} · {seen.lens}mm
              </span>
            </div>
            <p className="text-[13px] text-muted">인물·세트를 끌어 옮기고, 빈 곳을 끌어 카메라를 돌립니다(휠: 다가가기 · 오른쪽 버튼 끌기: 옆으로 이동). 인물을 고른 뒤 사이즈를 누르면 그 인물을 기준으로 잡습니다.</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="seg" role="group" aria-label="사이즈로 잡기">
                {SHOT_SIZES.map((s) => (
                  <button key={s} type="button" aria-pressed={seen.size === s} title={SIZE_LABEL[s]} onClick={() => frame({ size: s })}>{s}</button>
                ))}
              </div>
              <div className="seg" role="group" aria-label="렌즈">
                {LENSES.map((mm) => (
                  <button key={mm} type="button" aria-pressed={seen.lens === mm} onClick={() => frame({ lens: mm })}>{mm}mm</button>
                ))}
              </div>
              <div className="seg" role="group" aria-label="앵글">
                {SHOT_ANGLES.map((a) => (
                  <button key={a} type="button" aria-pressed={angle === a} onClick={() => frame({ angle: a })}>{ANGLE_LABEL[a]}</button>
                ))}
              </div>
            </div>
            {hidden.length > 0 && <p className="notice notice-warn">이 쇼트의 인물이 화면 밖에 있습니다: {hidden.map((f) => f.name).join(", ")}</p>}
            {warnings.map((w) => (
              <p key={w} className="notice notice-warn">앞 쇼트와의 연결: {w}</p>
            ))}
            <p className="text-[13px] text-muted">
              영상 프롬프트에 들어갈 배치 문장: <span className="text-ink">{layoutLine({ figs, cam }, cast, dummies, aspect) || "(화면에 인물 없음)"}</span>
            </p>
          </div>

          <div className="space-y-3 min-w-0">
            <PlanView actors={actors} set={set} cam={cam} aspect={aspect} sel={sel} canEdit={canEdit} onSelect={setSel} onFig={patchFig} onProp={patchProp} onCam={moveCam} />
            <section className="card p-3 space-y-2">
              <h3 className="font-semibold">인물</h3>
              <div className="flex flex-wrap gap-1.5">
                {cast.map((c) => {
                  const inShot = figs.some((f) => f.id === c.id);
                  return (
                    <button key={c.id} type="button" className={`btn btn-sm ${sel?.id === c.id ? "btn-dark" : ""}`} disabled={!canEdit && !inShot} onClick={() => (inShot ? setSel({ kind: "fig", id: c.id }) : addFig(c.id))}>
                      {inShot ? "" : "+ "}
                      {c.name}
                    </button>
                  );
                })}
                {figs.filter((f) => !cast.some((c) => c.id === f.id)).map((f) => (
                  <button key={f.id} type="button" className={`btn btn-sm ${sel?.id === f.id ? "btn-dark" : ""}`} onClick={() => setSel({ kind: "fig", id: f.id })}>{f.name || "엑스트라"}</button>
                ))}
                {canEdit && figs.length < 12 && <button type="button" className="btn btn-sm" onClick={() => addFig(`x-${newId().slice(0, 8)}`, "엑스트라")}>+ 엑스트라</button>}
              </div>
              {selFig && selActor && (
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <label>
                    <span className="field-label">포즈</span>
                    <select className="select" value={selActor.pose} disabled={!canEdit} onChange={(e) => patchFig(selFig.id, { pose: e.target.value as Pose })}>
                      {posesOf(selActor.body).map((p) => (
                        <option key={p} value={p}>{POSE_LABEL[p]}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">체형 (이 회차 전체)</span>
                    <select className="select" value={selActor.body} disabled={!canEdit} onChange={(e) => setDummies((d) => ({ ...d, [selFig.id]: { ...dummyOf(selFig.id), body: e.target.value as (typeof BODY_KEYS)[number] } }))}>
                      {BODY_KEYS.map((b) => (
                        <option key={b} value={b}>{BODIES[b].label}</option>
                      ))}
                    </select>
                  </label>
                  <Slider label={`몸 방향 ${Math.round(selFig.rot)}°`} min={-180} max={180} value={selFig.rot} disabled={!canEdit} onChange={(v) => patchFig(selFig.id, { rot: v })} />
                  <Slider label={`고개 ${Math.round(selFig.head)}°`} min={-80} max={80} value={selFig.head} disabled={!canEdit} onChange={(v) => patchFig(selFig.id, { head: v })} />
                  {cast.find((c) => c.id === selFig.id)?.cm ? (
                    <p className="text-[13px] text-muted self-center">키 {cast.find((c) => c.id === selFig.id)!.cm}cm — 캐릭터 단계의 크기 비교표를 따릅니다.</p>
                  ) : (
                    <Slider label={`크기 ×${selActor.scale.toFixed(2)}`} min={0.1} max={4} step={0.05} value={selActor.scale} disabled={!canEdit} onChange={(v) => setDummies((d) => ({ ...d, [selFig.id]: { ...dummyOf(selFig.id), scale: v } }))} />
                  )}
                  <Slider label={`떠 있는 높이 ${selFig.fly.toFixed(1)}m`} min={0} max={6} step={0.1} value={selFig.fly} disabled={!canEdit} onChange={(v) => patchFig(selFig.id, { fly: v })} />
                  {!cast.some((c) => c.id === selFig.id) && (
                    <label className="col-span-2">
                      <span className="field-label">이름표</span>
                      <input className="input" value={selFig.name} disabled={!canEdit} maxLength={40} onChange={(e) => patchFig(selFig.id, { name: e.target.value })} />
                    </label>
                  )}
                  {canEdit && (
                    <div className="col-span-2 flex flex-wrap gap-2">
                      <button type="button" className="btn btn-sm" onClick={() => { const t = seen.figs.find((f) => f.id === selFig.id); if (t) patchFig(selFig.id, { rot: Math.round(t.bearing) }); }}>카메라를 보게</button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => { setFigs((fs) => fs.filter((f) => f.id !== selFig.id)); setSel(null); }}>이 쇼트에서 빼기</button>
                    </div>
                  )}
                </div>
              )}
            </section>
            <section className="card p-3 space-y-2">
              <h3 className="font-semibold">세트 <span className="font-normal text-[13px] text-muted">— 이 씬의 모든 쇼트가 함께 씁니다</span></h3>
              {canEdit && (
                <div className="flex flex-wrap gap-1.5">
                  {PROP_KEYS.map((t) => (
                    <button key={t} type="button" className="btn btn-sm" disabled={set.length >= 30} onClick={() => addProp(t)}>+ {PROPS[t].label}</button>
                  ))}
                </div>
              )}
              {selProp && (
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <label className="col-span-2">
                    <span className="field-label">{PROPS[selProp.type].label}의 이름표 (선택)</span>
                    <input className="input" value={selProp.label} disabled={!canEdit} maxLength={30} placeholder="예: 텐트, 우물" onChange={(e) => patchProp(selProp.id, { label: e.target.value })} />
                  </label>
                  <Slider label={`방향 ${Math.round(selProp.rot)}°`} min={-180} max={180} value={selProp.rot} disabled={!canEdit} onChange={(v) => patchProp(selProp.id, { rot: v })} />
                  <Slider label={`크기 ×${selProp.s.toFixed(1)}`} min={0.3} max={4} step={0.1} value={selProp.s} disabled={!canEdit} onChange={(v) => patchProp(selProp.id, { s: v })} />
                  {canEdit && <button type="button" className="btn btn-sm btn-danger col-span-2 justify-self-start" onClick={() => { setSet((ps) => ps.filter((p) => p.id !== selProp.id)); setSel(null); }}>세트에서 지우기</button>}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Slider(props: { label: string; min: number; max: number; step?: number; value: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label>
      <span className="field-label">{props.label}</span>
      <input type="range" className="w-full" min={props.min} max={props.max} step={props.step ?? 1} value={props.value} disabled={props.disabled} onChange={(e) => props.onChange(Number(e.target.value))} />
    </label>
  );
}

/** 평면도: the floor from above. +z (towards the viewer) is down, so the camera usually sits at the bottom. */
function PlanView(props: {
  actors: ReturnType<typeof actorsOf>;
  set: Prop[];
  cam: Cam;
  aspect: number;
  sel: Sel;
  canEdit: boolean;
  onSelect: (s: Sel) => void;
  onFig: (id: string, p: Partial<Fig>) => void;
  onProp: (id: string, p: Partial<Prop>) => void;
  onCam: (c: Cam) => void;
}) {
  const { actors, set, cam, canEdit } = props;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ what: "fig" | "prop" | "cam" | "target"; id: string; dx: number; dz: number } | null>(null);
  const frozen = useRef<[number, number, number, number] | null>(null);
  const fit = useMemo((): [number, number, number, number] => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    const add = (x: number, z: number, m = 0) => {
      a = Math.min(a, x - m);
      b = Math.max(b, x + m);
      c = Math.min(c, z - m);
      d = Math.max(d, z + m);
    };
    actors.forEach((f) => add(f.x, f.z, 0.5));
    set.forEach((p) => add(p.x, p.z, (Math.max(PROPS[p.type].w, PROPS[p.type].d) * p.s) / 2));
    add(cam.p[0], cam.p[2], 0.6);
    add(cam.t[0], cam.t[2], 0.3);
    const w = Math.max(6, b - a + 2), h = Math.max(6, d - c + 2);
    return [(a + b) / 2 - w / 2, (c + d) / 2 - h / 2, w, h];
  }, [actors, set, cam]);
  const vb = frozen.current ?? fit;
  const pt = (e: React.PointerEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, z: p.y };
  };
  const start = (e: React.PointerEvent, what: "fig" | "prop" | "cam" | "target", id: string, ox: number, oz: number) => {
    e.stopPropagation();
    if (what === "fig" || what === "prop") props.onSelect({ kind: what, id });
    if (!canEdit) return;
    const p = pt(e);
    drag.current = { what, id, dx: ox - p.x, dz: oz - p.z };
    frozen.current = fit;
    svg.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const p = pt(e);
    const x = Math.round((p.x + g.dx) * 100) / 100, z = Math.round((p.z + g.dz) * 100) / 100;
    if (g.what === "fig") props.onFig(g.id, { x, z });
    else if (g.what === "prop") props.onProp(g.id, { x, z });
    else if (g.what === "cam") props.onCam({ ...cam, p: [x, cam.p[1], z] });
    else props.onCam({ ...cam, t: [x, cam.t[1], z] });
  };
  const end = () => {
    drag.current = null;
    frozen.current = null;
  };
  // the camera's field of view on the floor
  const yaw = Math.atan2(cam.t[0] - cam.p[0], cam.t[2] - cam.p[2]);
  const half = Math.atan(Math.tan((cam.fov * DEG) / 2) * props.aspect);
  const reach = Math.max(3, Math.hypot(cam.t[0] - cam.p[0], cam.t[2] - cam.p[2]) * 1.6);
  const edge = (a: number) => `${cam.p[0] + Math.sin(yaw + a) * reach},${cam.p[2] + Math.cos(yaw + a) * reach}`;
  const k = vb[2] / 60;
  const lines: number[] = [];
  for (let v = Math.ceil(Math.min(vb[0], vb[1])); v <= Math.max(vb[0] + vb[2], vb[1] + vb[3]); v++) lines.push(v);
  return (
    <svg ref={svg} viewBox={vb.join(" ")} className="w-full rounded-lg border border-line bg-white touch-none select-none" style={{ aspectRatio: `${vb[2]} / ${vb[3]}`, maxHeight: "38vh" }} role="img" aria-label="평면도" onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerDown={() => props.onSelect(null)}>
      {lines.map((v) => (
        <g key={v} stroke="#e6e8ec" strokeWidth={k * 0.25}>
          <line x1={v} y1={vb[1]} x2={v} y2={vb[1] + vb[3]} />
          <line x1={vb[0]} y1={v} x2={vb[0] + vb[2]} y2={v} />
        </g>
      ))}
      <polygon points={`${cam.p[0]},${cam.p[2]} ${edge(-half)} ${edge(half)}`} fill="#f97316" opacity={0.13} />
      {set.map((p) => {
        const d = PROPS[p.type];
        const w = d.w * p.s, h = p.type === "wall" || p.type === "door" || p.type === "window" ? Math.max(d.d, 0.14) : d.d * p.s;
        const on = props.sel?.id === p.id;
        return (
          <g key={p.id} transform={`translate(${p.x} ${p.z}) rotate(${-p.rot})`} onPointerDown={(e) => start(e, "prop", p.id, p.x, p.z)} style={{ cursor: canEdit ? "grab" : "default" }}>
            <rect x={-w / 2} y={-h / 2} width={w} height={h} fill={d.c} stroke={on ? "#f97316" : "#6b7280"} strokeWidth={k * (on ? 0.7 : 0.3)} />
            {p.label && <text y={k * 1.1} fontSize={k * 2.4} textAnchor="middle" fill="#374151" transform={`rotate(${p.rot})`}>{p.label}</text>}
          </g>
        );
      })}
      {actors.map((a) => {
        const r = footprint(a);
        const on = props.sel?.id === a.id;
        return (
          <g key={a.id} transform={`translate(${a.x} ${a.z})`} onPointerDown={(e) => start(e, "fig", a.id, a.x, a.z)} style={{ cursor: canEdit ? "grab" : "default" }}>
            <g transform={`rotate(${-a.rot})`}>
              <polygon points={`${-r * 0.55},${r * 0.7} ${r * 0.55},${r * 0.7} 0,${r * 1.75}`} fill={a.color} />
              <circle r={r} fill={a.color} stroke={on ? "#f97316" : "#1b1f27"} strokeWidth={k * (on ? 0.8 : 0.3)} />
            </g>
            <text y={-r - k * 0.8} fontSize={k * 2.6} fontWeight={600} textAnchor="middle" fill="#1b1f27">{a.label}</text>
          </g>
        );
      })}
      <line x1={cam.p[0]} y1={cam.p[2]} x2={cam.t[0]} y2={cam.t[2]} stroke="#f97316" strokeWidth={k * 0.3} strokeDasharray={`${k} ${k}`} />
      <circle cx={cam.t[0]} cy={cam.t[2]} r={k * 1.3} fill="#fff" stroke="#f97316" strokeWidth={k * 0.5} onPointerDown={(e) => start(e, "target", "", cam.t[0], cam.t[2])} style={{ cursor: canEdit ? "grab" : "default" }}>
        <title>카메라가 보는 곳</title>
      </circle>
      <g transform={`translate(${cam.p[0]} ${cam.p[2]}) rotate(${-yaw / DEG})`} onPointerDown={(e) => start(e, "cam", "", cam.p[0], cam.p[2])} style={{ cursor: canEdit ? "grab" : "default" }}>
        <rect x={-k * 1.6} y={-k * 2.4} width={k * 3.2} height={k * 2.4} rx={k * 0.4} fill="#1b1f27" />
        <polygon points={`${-k * 1.1},${k * 1.3} ${k * 1.1},${k * 1.3} ${k * 0.5},0 ${-k * 0.5},0`} fill="#f97316" />
        <title>카메라</title>
      </g>
    </svg>
  );
}
