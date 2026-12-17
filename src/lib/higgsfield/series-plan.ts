/**
 * 비주얼 단계 (시리즈 제작): what is sent to the picture model for a series — the style sample and the character
 * pictures. Pure: the prompt and the reference pictures are built from the series document alone.
 *
 * Reference order is fixed and named in the prompt ("image reference N"): the picture models tell the references
 * apart only by their position.
 */
import { FORMAT_ASPECT, type SeriesData } from "@/lib/series/model";
import { IMAGE_MODELS, isImageModel, type ImageModelKey } from "./models";
import type { Plan } from "./gen";

export type SeriesSpec =
  /** 스타일 샘플: one key visual in the series' style */
  | { target: "sx_style"; model: string; count?: number }
  /** 캐릭터 그림: the 기준 그림 (one full-body picture), or with `sheet` the turnaround sheet drawn from it */
  | { target: "sx_character"; model: string; characterId: string; sheet?: boolean; count?: number };

export const isSeriesSpec = (spec: { target: string }): spec is SeriesSpec => spec.target === "sx_style" || spec.target === "sx_character";

export const DEFAULT_SERIES_MODEL: ImageModelKey = "nano_banana_2_1";
/** How many world reference pictures go along with a style sample (more would crowd out the style references). */
const WORLD_REFS_IN_SAMPLE = 3;

const one = (v: string) => v.replace(/\s+/g, " ").trim();
const range = (from: number, n: number) => (n === 1 ? `Image reference ${from}` : `Image references ${from}-${from + n - 1}`);
const NO_TEXT = "No text, no captions, no logos, no watermark, no borders.";

export function styleSamplePrompt(d: SeriesData): { prompt: string; references: string[]; aspect: string } {
  const st = d.style;
  if (!st.prompt.trim() && !st.description.trim()) throw new Error("먼저 화풍 설명이나 스타일 프롬프트를 적으세요(‘화풍 제안 받기’로 채울 수 있습니다).");
  const w = d.world;
  const lead = d.characters.find((c) => c.role === "lead" && c.name.trim()) ?? d.characters.find((c) => c.name.trim());
  const styleRefs = st.refAssetIds;
  const worldRefs = w.refAssetIds.slice(0, WORLD_REFS_IN_SAMPLE);
  const aspect = FORMAT_ASPECT[d.format];
  const lines = [
    `One finished key visual of an animated series, ${aspect} ${aspect === "9:16" ? "vertical" : "horizontal"} frame.`,
    `ART STYLE (the point of this picture — every later picture of the series copies it): ${one(st.prompt) || one(st.description)}`,
    st.prompt.trim() && st.description.trim() ? `Style notes from the team: ${one(st.description)}` : "",
    `SCENE: an everyday moment in this world. Setting: ${[one(w.era), one(w.place)].filter(Boolean).join(", ") || "the series' main location"}.${w.look.trim() ? ` What the world looks like: ${one(w.look)}` : ""}${w.tone.trim() ? ` Mood: ${one(w.tone)}` : ""}`,
    lead
      ? `In the scene: ${one(lead.name)}${lead.intro.trim() ? ` (${one(lead.intro)})` : ""}, mid-action, seen in a medium-wide shot so both the character and the background show the style.${lead.appearance.trim() ? ` Appearance: ${one(lead.appearance)}` : ""}${lead.costume.trim() ? ` Costume: ${one(lead.costume)}` : ""}`
      : "In the scene: one character of this world in the middle distance, so both character and background show the style.",
    styleRefs.length ? `${range(1, styleRefs.length)}: STYLE references. Take only how they are drawn — line, colour, shading, texture, proportions. Do not copy their characters, places or composition.` : "",
    worldRefs.length ? `${range(styleRefs.length + 1, worldRefs.length)}: design references for this world's costumes, architecture and props. Use what they show, redrawn in the art style above.` : "",
    w.taboos.length ? `Must not appear: ${w.taboos.map(one).join("; ")}.` : "",
    `A single illustration, not a collage or a sheet. ${NO_TEXT}`,
  ];
  return { prompt: lines.filter(Boolean).join("\n"), references: [...styleRefs, ...worldRefs], aspect };
}

export function characterPrompt(d: SeriesData, characterId: string, sheet: boolean): { prompt: string; references: string[]; aspect: string; name: string } {
  const c = d.characters.find((x) => x.id === characterId);
  if (!c) throw new Error("캐릭터를 찾을 수 없습니다.");
  const name = c.name.trim() || "이 캐릭터";
  const st = d.style;
  const style = one(st.prompt) || one(st.description);
  const sample = st.sampleAssetId;
  const who = `${one(c.name) || "the character"}${c.intro.trim() ? ` — ${one(c.intro)}` : ""}.${c.appearance.trim() ? ` Appearance: ${one(c.appearance)}` : ""}${c.costume.trim() ? ` Costume: ${one(c.costume)}` : ""}`;
  const world = [one(d.world.era), one(d.world.place)].filter(Boolean).join(", ");

  if (sheet) {
    if (!c.imageAssetId) throw new Error(`${name}: 먼저 기준 그림을 정하세요(그림을 생성하거나, 참고 그림을 기준 그림으로 고르세요).`);
    const lines = [
      "Character model sheet for an animated series, on one plain white sheet, 16:9.",
      "Image reference 1: the approved design of this character. Draw the SAME character — identical face, hair, body proportions, colours and costume — in every view below.",
      "Top row: full-body turnaround, standing straight, arms slightly away from the body — front view, three-quarter view, side view, back view. Same height in all four.",
      "Bottom row: four head-and-shoulders close-ups with clear expressions — neutral, happy, angry, surprised.",
      `Character: ${who}`,
      style ? `Art style: ${style}` : "",
      sample ? "Image reference 2: the series' style sample. Match its drawing style (line, colour, shading); do not copy its scene." : "",
      `Even flat lighting, no background, no cast shadows on the sheet, no props other than what the character always carries. ${NO_TEXT} No labels.`,
    ];
    return { prompt: lines.filter(Boolean).join("\n"), references: [c.imageAssetId, ...(sample ? [sample] : [])], aspect: "16:9", name };
  }

  if (!c.appearance.trim() && !c.refAssetIds.length) throw new Error(`${name}: 외형을 적거나 참고 그림을 올린 뒤 생성하세요.`);
  if (!style && !sample) throw new Error("먼저 스타일 단계에서 화풍을 정하세요. 작품의 모든 그림이 그 화풍으로 그려집니다.");
  const refs = c.refAssetIds;
  const lines = [
    "Character design picture for an animated series: ONE character, full body from head to feet, standing in a relaxed neutral pose, front three-quarter view, calm friendly expression.",
    `Character: ${who}`,
    world ? `World: ${world}.` : "",
    style ? `Art style: ${style}` : "",
    sample ? "Image reference 1: the series' style sample. Match its drawing style exactly (line, colour, shading, proportions). Do not copy the characters or the place in it." : "",
    refs.length
      ? `${range(sample ? 2 : 1, refs.length)}: this character's design references from the team. Keep the face, hair, body shape, colours and costume they show; where they disagree with the text above, the pictures win.${sample ? " Redraw in the style of image reference 1." : ""}`
      : "",
    `Plain light-grey background, even soft light, nothing else in the picture, no props other than what the character always carries. A single figure, not a sheet with several views. ${NO_TEXT}`,
  ];
  return { prompt: lines.filter(Boolean).join("\n"), references: [...(sample ? [sample] : []), ...refs], aspect: "3:4", name };
}

export function seriesPlan(spec: SeriesSpec, d: SeriesData): Plan {
  if (!isImageModel(spec.model)) throw new Error("지원하지 않는 이미지 모델입니다.");
  const m = IMAGE_MODELS[spec.model];
  const count = Math.max(1, Math.min(4, Math.round(spec.count ?? 1)));
  const sheet = spec.target === "sx_character" && Boolean(spec.sheet);
  const h = spec.target === "sx_style" ? { ...styleSamplePrompt(d), name: "" } : characterPrompt(d, spec.characterId, sheet);
  const label = spec.target === "sx_style" ? `스타일 샘플 · ${m.label}` : `${h.name} ${sheet ? "캐릭터 시트" : "기준 그림"} · ${m.label}`;
  const item = {
    params: { ...m.params, prompt: h.prompt, aspect_ratio: h.aspect },
    medias: h.references.map((assetId) => ({ assetId, role: "image_references" })),
    label,
    meta: { model: spec.model, aspect: h.aspect, ...(spec.target === "sx_character" ? { characterId: spec.characterId, sheet } : {}) },
  };
  return {
    kind: spec.target === "sx_style" ? "hf_sx_style" : "hf_sx_char",
    step: 0,
    tool: "generate_image_batch",
    single: "generate_image",
    items: Array.from({ length: count }, () => item),
  };
}
