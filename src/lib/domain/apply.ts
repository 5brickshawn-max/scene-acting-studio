/** Pure functions that merge an AI proposal into project data. Applying is
 * always an explicit user action; fields can be picked individually. */
import { MAX_PRINCIPLES, principleOf } from "./principles";
import { VIDEO_LIMIT_SECONDS } from "./scenario";
import { GROUP_SUBJECT, JOIN_KINDS, SHOT_SIZES, SHOT_VIEWS, type JoinKind, type ShotPlan, type ShotSize, type ShotView } from "./cutting";
import type { ActingOutT, CharacterOutT, DialogueOutT, ExpressionsOutT, SceneComposeOutT, StoryboardOutT } from "@/lib/ai/schemas";
import {
  MAX_EXPRESSIONS,
  MAX_PANELS_STORYBOARD,
  MIN_EXPRESSIONS,
  round3,
  setExpressionCount,
  blankCastMember,
  defaultPositions,
  maxCastFor,
  withActors,
  blankExpression,
  withReactionsFor,
  type Performance,
  reopenFrom,
  weightedSegments,
  type Expression,
  type ProjectData,
  panelBasis,
  panelTitle,
} from "./project";

export type CharacterField = "locks" | "appearance" | "outfit" | "style" | "questions";

/**
 * Apply an analysis of the scene drawing. Picked fields apply to every character the AI described
 * (by cast number); "style" is the scene's shared style; questions go to the first character's list
 * (they are about the scene as a whole).
 */
export function applyCharacter(data: ProjectData, out: CharacterOutT, fields: CharacterField[]): ProjectData {
  const pick = new Set(fields);
  const cast = data.cast.map((member, i) => {
    const o = out.characters.find((x) => x.character === i + 1);
    const c = { ...member };
    if (o) for (const f of ["locks", "appearance", "outfit"] as const) if (pick.has(f)) c[f] = o[f];
    if (i === 0 && pick.has("questions")) {
      const existing = new Set(c.questions.map((q) => q.question));
      c.questions = [...c.questions, ...out.questions.filter((q) => !existing.has(q)).map((q) => ({ question: q, answer: "" }))];
    }
    return c;
  });
  return reopenFrom({ ...data, cast, style: pick.has("style") ? out.style : data.style }, 0);
}

export type ComposeField = "cast" | "style" | "extras" | "opening" | "questions" | "structure" | "scenario";

/** The proposed structure as the app can build it: at most 12 panels, at least 2, within 60 seconds. */
export function composeStructure(data: Pick<ProjectData, "mode">, out: Pick<SceneComposeOutT, "shots" | "duration">) {
  const story = data.mode === "storyboard";
  // storyboard: one sequence, one panel per shot (쇼트당 패널 1장) — a shot proposed with several panels keeps its
  // first one; character-by-character scenes are one continuous shot whose panels are the beats
  const shots = (
    story
      ? out.shots.map((s) => ({ ...s, panels: s.panels.length ? [s.panels[0]] : s.title.trim() ? [s.title] : [] }))
      : [{ title: "", seconds: out.duration, panels: out.shots.flatMap((s) => s.panels) }]
  ).filter((s) => s.panels.length);
  const panels: { title: string; shot: number; weight: number }[] = [];
  shots.forEach((s, k) => s.panels.forEach((t) => panels.push({ title: t, shot: story ? k : 0, weight: Math.max(0.2, s.seconds || 1) / s.panels.length })));
  const total = panels.length;
  const max = story ? MAX_PANELS_STORYBOARD : MAX_EXPRESSIONS;
  const kept = panels.slice(0, max);
  // at most what the video models take in one go (a longer scenario comes back adapted to it)
  const duration = round3(Math.min(VIDEO_LIMIT_SECONDS, Math.max(1, out.duration || kept.reduce((a, p) => a + p.weight, 0))));
  return { story, shots: new Set(kept.map((p) => p.shot)).size, panels: kept, total, clipped: total > max, max, tooFew: kept.length < MIN_EXPRESSIONS, duration };
}

/**
 * Apply a scene composition (씬 구성). "cast" replaces the named characters with the AI's list (up to the
 * mode's limit), keeping each existing member — its id, picture and voice — in order; beats are re-pointed.
 */
export function applyComposition(data: ProjectData, out: SceneComposeOutT, fields: ComposeField[]): ProjectData {
  const pick = new Set(fields);
  let cast = data.cast;
  if (pick.has("cast") && out.characters.length) {
    const list = out.characters.slice(0, maxCastFor(data.mode));
    const positions = defaultPositions(list.length);
    cast = list.map((o, i) => {
      const prev = data.cast[i] ?? blankCastMember();
      return {
        ...prev,
        name: o.name.trim() || prev.name,
        locks: o.locks,
        appearance: o.appearance,
        outfit: o.outfit,
        voice: prev.voice.trim() || o.voice,
        position: list.length === data.cast.length ? prev.position : positions[i],
      };
    });
  }
  if (pick.has("questions") && out.questions.length) {
    const first = { ...cast[0] };
    // questions already on any card (answered or not) are not added again
    const existing = new Set(cast.flatMap((c) => c.questions.map((q) => q.question)));
    first.questions = [...first.questions, ...out.questions.filter((q) => !existing.has(q)).map((q) => ({ question: q, answer: "" }))];
    cast = [first, ...cast.slice(1)];
  }
  let next: ProjectData = withActors({
    ...data,
    cast,
    style: pick.has("style") && out.style.trim() ? out.style : data.style,
    extras: pick.has("extras") ? out.extras : data.extras,
    opening: pick.has("opening") && out.opening.trim() ? out.opening : data.opening,
    // a scenario revised from the team's answers (e.g. "add torches to the garden")
    expressionSetup: pick.has("scenario") && out.scenario?.trim() ? { ...data.expressionSetup, scene: out.scenario.trim() } : data.expressionSetup,
  });
  // 쇼트 구성: panel count, cut links (storyboard), titles and the time split, all at once
  const st = composeStructure(data, out);
  if (pick.has("structure") && !st.tooFew) {
    next = setExpressionCount(next, st.panels.length);
    const expressions = next.expressions.map((e, i) => {
      const p = st.panels[i];
      return st.story
        ? { ...e, emotion: panelTitle(p.title), link: "cut" as const }
        : { ...e, notes: e.notes.trim() || p.title, link: "continuous" as const };
    });
    const ids = expressions.map((e) => e.id);
    next = {
      ...next,
      expressions,
      acting: { duration: st.duration, segments: weightedSegments(ids, st.panels.map((p) => p.weight), st.duration) },
    };
  }
  return reopenFrom(next, 0);
}

/** AI directions are marked "ai" so the step cannot be approved until a person confirms them. */
export function applyExpressions(data: ProjectData, out: ExpressionsOutT, indexes?: number[]): ProjectData {
  const count = data.expressionSetup.count;
  const pick = new Set(indexes ?? out.expressions.map((_, i) => i));
  const expressions: Expression[] = Array.from({ length: count }, (_, i) => {
    const prev = data.expressions[i] ?? blankExpression(i + 1, data.cast[i % data.cast.length].id);
    const o = out.expressions[i];
    if (!o || !pick.has(i)) return prev;
    // the AI names the lead by cast number (1-based); keep the current lead if it names none
    const actor = data.cast[(o.character ?? 0) - 1]?.id ?? prev.characterId;
    // every other character's acting at that moment (AI directions wait for a person's check, like the lead's)
    const reactions: Performance[] =
      data.cast.length > 1
        ? (o.reactions ?? []).flatMap((r) => {
            const id = data.cast[r.character - 1]?.id;
            if (!id || id === actor) return [];
            return [
              {
                characterId: id,
                emotion: r.emotion,
                intensity: r.intensity,
                brows: r.brows,
                eyes: r.eyes,
                mouth: r.mouth,
                gesture: r.gesture ?? "",
                direction: { facing: r.facing, pitch: r.pitch, tilt: r.tilt, gaze: r.gaze, body: r.body },
                directionStatus: "ai" as const,
              },
            ];
          })
        : [];
    return withReactionsFor(data.cast, {
      ...prev,
      characterId: actor,
      reactions: reactions.length ? reactions : prev.characterId === actor ? prev.reactions : [],
      panel: o.panel,
      emotion: o.emotion,
      intensity: o.intensity,
      brows: o.brows,
      eyes: o.eyes,
      mouth: o.mouth,
      notes: o.notes,
      // proposals made before gestures existed have no gesture: keep what is there
      gesture: o.gesture ?? prev.gesture,
      direction: { facing: o.facing, pitch: o.pitch, tilt: o.tilt, gaze: o.gaze, body: o.body },
      directionStatus: "ai",
      principles: validPrinciples(o.principles) ?? prev.principles,
    });
  });
  return reopenFrom(
    {
      ...data,
      expressions,
      expressionSetup: { ...data.expressionSetup, styleWarning: out.styleWarning },
    },
    1,
  );
}

/** Storyboard mode: the AI's panels (picked ones) become the beats; the speaker names who talks in that panel. */
/** The AI's principle keys that the app knows, at most MAX_PRINCIPLES (undefined when it gave none). */
function validPrinciples(list: string[] | undefined): string[] | undefined {
  const ok = (list ?? []).filter((k, i, a) => principleOf(k) && a.indexOf(k) === i).slice(0, MAX_PRINCIPLES);
  return ok.length ? ok : undefined;
}

export function applyStoryboard(data: ProjectData, out: StoryboardOutT, indexes?: number[]): ProjectData {
  // 컷 수·길이 자동: the AI's design sets the shot count (and, below, the length and each shot's time); a new count
  // takes every panel at once (a partial pick cannot map onto another count)
  const auto = storyboardAutoLength(data, out);
  if (auto && out.panels.length !== data.expressionSetup.count) {
    data = setExpressionCount(data, out.panels.length);
    indexes = undefined;
  }
  const count = data.expressionSetup.count;
  const pick = new Set(indexes ?? out.panels.map((_, i) => i));
  const expressions: Expression[] = Array.from({ length: count }, (_, i) => {
    const prev = data.expressions[i] ?? blankExpression(i + 1, data.cast[0].id);
    const o = out.panels[i];
    if (!o || !pick.has(i)) return prev;
    const speaker = data.cast[o.speaker - 1]?.id ?? prev.characterId;
    return withReactionsFor(data.cast, {
      ...prev,
      characterId: speaker,
      emotion: panelTitle(o.title),
      action: o.action,
      camera: o.camera,
      continuity: o.state ?? prev.continuity,
      principles: validPrinciples(o.principles) ?? prev.principles,
      // one panel per shot: every panel opens its own shot
      link: "cut",
      shotPlan: shotPlanOf(data, o, i) ?? prev.shotPlan,
    });
  });
  // the scene's continuity rules come with a full design (a partial pick keeps the team's rules)
  const whole = !indexes || out.panels.every((_, i) => i >= count || indexes.includes(i));
  const rules = whole && out.continuity?.trim() ? out.continuity.trim() : data.expressionSetup.continuity;
  let next: ProjectData = { ...data, expressions, expressionSetup: { ...data.expressionSetup, continuity: rules } };
  if (auto && whole) {
    // the length the scenario asks for, split by each shot's own seconds
    const duration = round3(Math.min(VIDEO_LIMIT_SECONDS, Math.max(1, out.duration || next.acting.duration)));
    const ids = expressions.map((e) => e.id);
    const transitions = Object.fromEntries(next.acting.segments.map((x) => [x.expressionId, x.transition]));
    next = { ...next, acting: { duration, segments: weightedSegments(ids, out.panels.slice(0, ids.length).map((p) => (p.seconds > 0 ? p.seconds : 1)), duration, transitions) } };
    // a scenario longer than 30 s comes back adapted to it: the scene's scenario becomes that text
    if (out.scenario?.trim()) next = { ...next, expressionSetup: { ...next.expressionSetup, scene: out.scenario.trim() } };
  }
  return reopenFrom(next, 1);
}

/** 컷 설계 (Shot-X) of one proposed panel; null for a proposal made before the plan existed. */
function shotPlanOf(data: ProjectData, o: StoryboardOutT["panels"][number], i: number): ShotPlan | null {
  const has = [o.role, o.reason, o.focus, o.bridge].some((x) => typeof x === "string" && x.trim()) || o.join || o.size || o.view;
  if (!has) return null;
  const join = (JOIN_KINDS as readonly string[]).includes(o.join ?? "") ? (o.join as JoinKind) : "";
  const size = (SHOT_SIZES as readonly string[]).includes(o.size ?? "") ? (o.size as ShotSize) : "";
  const view = (SHOT_VIEWS as readonly string[]).includes(o.view ?? "") ? (o.view as ShotView) : "";
  return {
    role: (o.role ?? "").trim(),
    reason: (o.reason ?? "").trim(),
    focus: (o.focus ?? "").trim(),
    // the first shot opens the sequence: nothing comes before it
    join: i === 0 ? "open" : join === "open" ? "" : join,
    bridge: i === 0 ? "" : (o.bridge ?? "").trim(),
    size,
    view,
    // -1: two or more people framed together
    subject: o.subject === -1 ? GROUP_SUBJECT : (o.subject && o.subject > 0 && data.cast[o.subject - 1]?.id) || "",
  };
}

/** The AI's storyboard sets the count and the length: the scene follows its scenario and the proposal is usable. */
export function storyboardAutoLength(data: ProjectData, out: Pick<StoryboardOutT, "panels">): boolean {
  return (
    data.mode === "storyboard" &&
    data.expressionSetup.autoLength &&
    out.panels.length >= MIN_EXPRESSIONS &&
    out.panels.length <= MAX_PANELS_STORYBOARD
  );
}

export function applyDialogue(data: ProjectData, out: DialogueOutT): ProjectData {
  const lines = data.expressions.map((e, i) => {
    const o = out.lines.find((l) => l.panel === i + 1);
    const prev = data.dialogue.lines.find((l) => l.expressionId === e.id);
    return o
      ? { expressionId: e.id, line: o.line, meaning: o.meaning, delivery: o.delivery, vo: o.vo ?? null }
      : prev ?? { expressionId: e.id, line: "", meaning: "", delivery: "" };
  });
  // voices are per cast member (by cast number); an empty voice keeps what is there
  const cast = data.cast.map((c, i) => {
    const v = out.voices.find((x) => x.character === i + 1)?.voice.trim();
    return v ? { ...c, voice: v } : c;
  });
  return reopenFrom({ ...data, cast, dialogue: { ...data.dialogue, lines } }, 2);
}

/** The total length is fixed (set in step 2): the AI's order and proportions are scaled to fit it. */
export function applyActing(data: ProjectData, out: ActingOutT): ProjectData {
  const duration = data.acting.duration;
  const segs = out.segments
    .map((s) => ({ ...s, id: data.expressions[s.panel - 1]?.id }))
    .filter((s): s is typeof s & { id: string } => Boolean(s.id))
    .filter((s, i, arr) => arr.findIndex((x) => x.id === s.id) === i)
    .sort((a, b) => a.start - b.start);
  // storyboard: the panel order is the design (cuts, continuity, the panel before each one) — only the times change
  if (data.mode === "storyboard") {
    const at = new Map(data.expressions.map((e, i) => [e.id, i]));
    segs.sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
  }
  if (!segs.length) return data;
  const ids = segs.map((s) => s.id);
  const weights = segs.map((s) => Math.max(0.1, s.end - s.start));
  // Every expression must appear: append any the AI left out with an average share.
  const avg = weights.reduce((a, b) => a + b, 0) / weights.length;
  for (const e of data.expressions) {
    if (ids.includes(e.id)) continue;
    ids.push(e.id);
    weights.push(avg);
  }
  const transitions = Object.fromEntries(segs.map((s) => [s.id, s.transition]));
  const segments = weightedSegments(ids, weights, duration, transitions);
  return reopenFrom({ ...data, acting: { duration, segments } }, 3);
}

/** A check's text correction: one field of one panel rewritten to match its picture (panel counts from 1). */
export type PanelTextFix = { panel: number; field: "action" | "camera" | "continuity"; text: string };

/** Applies the corrections that still point to an existing panel; the rest of the data stays as it is. */
export function applyTextFixes(data: ProjectData, fixes: PanelTextFix[]): ProjectData {
  const expressions = data.expressions.map((e, i) => {
    const mine = fixes.filter((f) => f.panel === i + 1 && f.text.trim());
    if (!mine.length) return e;
    const next = mine.reduce((x, f) => ({ ...x, [f.field]: f.text.trim() }), e);
    // the words now follow the picture: the sketch stands for the corrected text
    return next.sketchAssetId ? { ...next, sketchBasis: panelBasis(next) } : next;
  });
  return { ...data, expressions };
}

/** A 4단계 점검 correction: a panel's text, its transition (acting), or its length in seconds (panel counts from 1). */
export type ActingFix = { panel: number; field: "action" | "camera" | "continuity" | "transition" | "length"; text: string; seconds: number | null };

const MIN_SEGMENT = 0.3;

/**
 * Applies text, transition and length corrections. A new length is taken from (or given to) the other panels in
 * proportion to their lengths, so the timeline stays contiguous from 0 to the fixed duration.
 */
export function applyActingFixes(data: ProjectData, fixes: ActingFix[]): ProjectData {
  const exists = (f: ActingFix) => f.panel >= 1 && f.panel <= data.expressions.length;
  const texts = fixes.filter((f) => exists(f) && (f.field === "action" || f.field === "camera" || f.field === "continuity")) as PanelTextFix[];
  let next = applyTextFixes(data, texts);
  const idOf = (f: ActingFix) => data.expressions[f.panel - 1].id;
  const transitions = fixes.filter((f) => exists(f) && f.field === "transition" && f.text.trim());
  if (transitions.length)
    next = {
      ...next,
      acting: {
        ...next.acting,
        segments: next.acting.segments.map((s) => {
          const t = transitions.find((f) => idOf(f) === s.expressionId);
          return t ? { ...s, transition: t.text.trim() } : s;
        }),
      },
    };
  const lengths = fixes.filter((f) => exists(f) && f.field === "length" && f.seconds !== null && f.seconds > 0);
  const segs = next.acting.segments;
  const total = next.acting.duration;
  if (lengths.length && segs.length > 1) {
    const want = new Map<string, number>();
    for (const f of lengths) want.set(idOf(f), f.seconds!);
    const fixedSum = segs.reduce((a, s) => a + (want.has(s.expressionId) ? want.get(s.expressionId)! : 0), 0);
    const free = segs.filter((s) => !want.has(s.expressionId));
    const freeOld = free.reduce((a, s) => a + (s.end - s.start), 0);
    const room = total - fixedSum;
    // impossible asks (nothing left for the others) are skipped rather than squeezing panels to nothing
    if (free.length && room >= free.length * MIN_SEGMENT && freeOld > 0) {
      let t = 0;
      const out = segs.map((s, k) => {
        const len = want.get(s.expressionId) ?? Math.max(MIN_SEGMENT, ((s.end - s.start) / freeOld) * room);
        const seg = { ...s, start: round3(t), end: k === segs.length - 1 ? total : round3(t + len) };
        t = seg.end;
        return seg;
      });
      if (out.every((s) => s.end - s.start > 0.05)) next = { ...next, acting: { ...next.acting, segments: out } };
    }
  }
  return next;
}
