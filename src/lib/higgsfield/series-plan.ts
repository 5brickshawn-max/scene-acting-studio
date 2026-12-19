/**
 * 비주얼 단계 (시리즈 제작): what is sent to the picture model for a series — the style sample and the character
 * pictures. Pure: the prompt and the reference pictures are built from the series document alone.
 *
 * Reference order is fixed and named in the prompt ("image reference N"): the picture models tell the references
 * apart only by their position.
 */
import { ASSET_KIND_LABEL, FORMAT_ASPECT, defaultVoiceLine, type SeriesData } from "@/lib/series/model";
import { IMAGE_MODELS, isImageModel, type ImageModelKey } from "./models";
import type { Plan } from "./gen";

export type SeriesSpec =
  /** 스타일 샘플: one key visual in the series' style */
  | { target: "sx_style"; model: string; count?: number }
  /** 캐릭터 그림: the 기준 그림 (one full-body picture), or with `sheet` the turnaround sheet drawn from it */
  | { target: "sx_character"; model: string; characterId: string; sheet?: boolean; count?: number; /** 의상 변형·변신 형태의 시트 */ lookId?: string }
  /** 애셋 그림: a place, a prop or a costume */
  | { target: "sx_asset"; model: string; itemId: string; count?: number }
  /** 목소리 샘플: the character's picked voice speaking the trial line */
  | { target: "sx_voice"; characterId: string };

export const isSeriesSpec = (spec: { target: string }): spec is SeriesSpec => spec.target.startsWith("sx_");

/** The speech model of the voice samples (voices come from the team's Higgsfield account: list_voices). */
export const VOICE_MODEL = "seed_audio";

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

/**
 * 의상 변형·변신 형태의 시트: the character in another outfit, or as another body. Drawn from the 기준 그림 so the
 * look stays this character's (an outfit keeps the face; a form keeps the colours and the features that say who it is).
 */
export function lookPrompt(d: SeriesData, characterId: string, lookId: string): { prompt: string; references: string[]; aspect: string; name: string } {
  const c = d.characters.find((x) => x.id === characterId);
  const look = c?.looks.find((l) => l.id === lookId);
  if (!c || !look) throw new Error("이 모습을 찾을 수 없습니다(지워졌을 수 있습니다).");
  const form = look.kind === "form";
  const name = `${c.name.trim() || "이 캐릭터"} · ${look.name.trim() || (form ? "변신 형태" : "의상 변형")}`;
  if (!look.description.trim() && !look.refAssetIds.length) throw new Error(`${name}: ${form ? "형태" : "의상"} 설명을 적거나 참고 그림을 올린 뒤 생성하세요.`);
  const base = c.imageAssetId || c.sheetAssetId;
  if (!base && !look.refAssetIds.length) throw new Error(`${name}: 먼저 이 캐릭터의 기준 그림을 정하세요. 같은 캐릭터로 보이도록 기준 그림에서 그립니다.`);
  const st = d.style;
  const style = one(st.prompt) || one(st.description);
  const sample = st.sampleAssetId;
  const who = `${one(c.name) || "the character"}${c.intro.trim() ? ` — ${one(c.intro)}` : ""}`;
  const references = [...(base ? [base] : []), ...(sample ? [sample] : []), ...look.refAssetIds];
  let n = 1;
  const refLines: string[] = [];
  if (base)
    refLines.push(
      form
        ? `Image reference ${n++}: the character's own design, before the transformation. The form must read at a glance as this same character transformed: keep the colour palette, the eyes and the way the face is drawn, and the marks that identify the character (patterns, tufts, accessories), carried onto the new body.`
        : `Image reference ${n++}: the approved design of this character. Draw the SAME character — identical face, body proportions and colours${/머리|헤어|hair/i.test(look.description) ? "" : ", identical hair"}. Only what the outfit description names changes.`,
    );
  if (sample) refLines.push(`Image reference ${n++}: the series' style sample. Match its drawing style (line, colour, shading); do not copy its scene.`);
  if (look.refAssetIds.length)
    refLines.push(`${range(n, look.refAssetIds.length)}: the team's design references for this ${form ? "form" : "outfit"}. Keep the shapes, colours and details they show${sample ? ", redrawn in the series style" : ""}; where they disagree with the text, the pictures win.`);
  const what = `${one(look.name)}${look.description.trim() ? ` — ${one(look.description)}` : ""}`;
  const lines = form
    ? [
        "Model sheet of a character's transformed form, for an animated series, on one plain white sheet, 16:9.",
        `Character: ${who}. In this form the character has turned into: ${what}`,
        ...refLines,
        "Top row: turnaround of the whole form — front view, three-quarter view, side view, back view. Same size in all four, the SAME form in every view.",
        "Bottom row: four close-ups of the form showing how it emotes — neutral, happy, angry, surprised (if the form has a face, the character's own eyes and mouth).",
        style ? `Art style: ${style}` : "",
        `Even flat lighting, no background, no cast shadows on the sheet, nothing else on the sheet. ${NO_TEXT} No labels.`,
      ]
    : [
        "Character model sheet for an animated series, on one plain white sheet, 16:9: the character in another outfit.",
        `Character: ${who}.${c.appearance.trim() ? ` Appearance: ${one(c.appearance)}` : ""}`,
        `Outfit of this sheet: ${what}`,
        ...refLines,
        "Top row: full-body turnaround in this outfit, standing straight, arms slightly away from the body — front view, three-quarter view, side view, back view. Same height in all four.",
        "Bottom row: four head-and-shoulders close-ups in this outfit with clear expressions — neutral, happy, angry, surprised.",
        style ? `Art style: ${style}` : "",
        `Even flat lighting, no background, no cast shadows on the sheet, no props other than what belongs to the outfit. ${NO_TEXT} No labels.`,
      ];
  return { prompt: lines.filter(Boolean).join("\n"), references, aspect: "16:9", name };
}

export function assetPrompt(d: SeriesData, itemId: string): { prompt: string; references: string[]; aspect: string; name: string } {
  const a = d.assets.find((x) => x.id === itemId);
  if (!a) throw new Error("애셋을 찾을 수 없습니다.");
  const name = a.name.trim() || ASSET_KIND_LABEL[a.kind];
  if (!a.description.trim() && !a.refAssetIds.length) throw new Error(`${name}: 모습을 적거나 참고 그림을 올린 뒤 생성하세요.`);
  const st = d.style;
  const style = one(st.prompt) || one(st.description);
  const sample = st.sampleAssetId;
  if (!style && !sample) throw new Error("먼저 스타일 단계에서 화풍을 정하세요. 작품의 모든 그림이 그 화풍으로 그려집니다.");
  const world = [one(d.world.era), one(d.world.place)].filter(Boolean).join(", ");
  const what = `${one(a.name)}${a.description.trim() ? ` — ${one(a.description)}` : ""}`;
  const owner = a.kind === "costume" ? d.characters.find((c) => c.id === a.characterId) : undefined;
  // order: [the wearer's 기준 그림] · [style sample] · [the asset's own references] · [the world's, for a place]
  const base = owner?.imageAssetId ?? "";
  const worldRefs = a.kind === "location" ? d.world.refAssetIds.slice(0, 2) : [];
  const references = [...(base ? [base] : []), ...(sample ? [sample] : []), ...a.refAssetIds, ...worldRefs];
  let n = 1;
  const refLines: string[] = [];
  if (base) refLines.push(`Image reference ${n++}: the character who wears it. Keep the face, hair and body exactly; change only the clothes.`);
  if (sample) refLines.push(`Image reference ${n++}: the series' style sample. Match its drawing style exactly (line, colour, shading). Do not copy its characters or its place.`);
  if (a.refAssetIds.length) {
    refLines.push(`${range(n, a.refAssetIds.length)}: the team's design references for this ${a.kind === "location" ? "place" : a.kind === "prop" ? "object" : a.kind === "art" ? "graphic element" : "costume"}. Keep the shapes, colours and materials they show${sample ? ", redrawn in the series style" : ""}.`);
    n += a.refAssetIds.length;
  }
  if (worldRefs.length) refLines.push(`${range(n, worldRefs.length)}: design references for this world's architecture and props.`);
  const taboo = d.world.taboos.length ? `Must not appear: ${d.world.taboos.map(one).join("; ")}.` : "";
  const aspect = a.kind === "location" ? FORMAT_ASPECT[d.format] : a.kind === "prop" || a.kind === "art" ? "1:1" : "3:4";
  const lines =
    a.kind === "location"
      ? [
          `Background art of a location for an animated series, ${aspect} ${aspect === "9:16" ? "vertical" : "horizontal"} frame: an establishing view that shows the whole space, eye-level camera, clear depth, readable layout.`,
          `Location: ${what}`,
          world ? `World: ${world}.${d.world.look.trim() ? ` ${one(d.world.look)}` : ""}` : "",
          style ? `Art style: ${style}` : "",
          ...refLines,
          `EMPTY set: no people, no characters, no animals. Neutral daylight unless the description says otherwise. ${taboo} ${NO_TEXT}`,
        ]
      : a.kind === "prop"
        ? [
            "Prop design picture for an animated series: ONE object, whole and centred, three-quarter view, on a plain light-grey background with a soft contact shadow.",
            `Object: ${what}`,
            world ? `World: ${world}.` : "",
            style ? `Art style: ${style}` : "",
            ...refLines,
            `Nothing else in the picture: no hands, no people, no scene. ${NO_TEXT}`,
          ]
        : a.kind === "art"
          ? [
              "Graphic element for an animated series — a drawn mark or effect that is laid over the picture (a thought balloon, an emotion mark, a sign, a magic effect): the element alone, whole and centred, flat front view, on a plain light-grey background.",
              `Element: ${what}`,
              style ? `Art style: ${style}` : "",
              ...refLines,
              `Nothing else in the picture: no people, no scene, no shadow on the ground. ${NO_TEXT}`,
            ]
          : [
            "Costume design picture for an animated series: ONE character, full body from head to feet, standing in a relaxed neutral pose, front three-quarter view.",
            owner ? `Character: ${one(owner.name)}${owner.appearance.trim() ? ` — ${one(owner.appearance)}` : ""}` : "",
            `Costume to wear: ${what}`,
            world ? `World: ${world}.` : "",
            style ? `Art style: ${style}` : "",
            ...refLines,
            `Plain light-grey background, even soft light, a single figure. ${NO_TEXT}`,
          ];
  return { prompt: lines.filter((l) => l.trim()).join("\n"), references, aspect, name };
}

/** 목소리 샘플: what is spoken, and in which voice. */
export function voiceRequest(d: SeriesData, characterId: string) {
  const c = d.characters.find((x) => x.id === characterId);
  if (!c) throw new Error("캐릭터를 찾을 수 없습니다.");
  const name = c.name.trim() || "이 캐릭터";
  if (!c.voiceId) throw new Error(`${name}: 먼저 목소리를 고르세요.`);
  const line = c.voiceLine.trim() || defaultVoiceLine(c);
  return { name, line, voiceId: c.voiceId, voiceType: c.voiceType === "element" ? "element" : "preset", voiceName: c.voiceName };
}

export function seriesPlan(spec: SeriesSpec, d: SeriesData): Plan {
  if (spec.target === "sx_voice") {
    const v = voiceRequest(d, spec.characterId);
    return {
      kind: "hf_sx_voice",
      step: 0,
      tool: "generate_audio_batch",
      single: "generate_audio",
      items: [
        {
          params: { model: VOICE_MODEL, prompt: v.line, voice_type: v.voiceType, voice_id: v.voiceId, format: "mp3" },
          medias: [],
          label: `${v.name} 목소리 샘플 · ${v.voiceName || "목소리"}`,
          meta: { model: VOICE_MODEL, characterId: spec.characterId, voiceId: v.voiceId },
        },
      ],
    };
  }
  if (!isImageModel(spec.model)) throw new Error("지원하지 않는 이미지 모델입니다.");
  const m = IMAGE_MODELS[spec.model];
  const count = Math.max(1, Math.min(4, Math.round(spec.count ?? 1)));
  const lookId = spec.target === "sx_character" ? spec.lookId ?? "" : "";
  const sheet = spec.target === "sx_character" && (Boolean(spec.sheet) || Boolean(lookId));
  const h = spec.target === "sx_style" ? { ...styleSamplePrompt(d), name: "" } : spec.target === "sx_asset" ? assetPrompt(d, spec.itemId) : lookId ? lookPrompt(d, spec.characterId, lookId) : characterPrompt(d, spec.characterId, sheet);
  const label = spec.target === "sx_style" ? `스타일 샘플 · ${m.label}` : spec.target === "sx_asset" ? `${h.name} 애셋 그림 · ${m.label}` : lookId ? `${h.name} 시트 · ${m.label}` : `${h.name} ${sheet ? "캐릭터 시트" : "기준 그림"} · ${m.label}`;
  const item = {
    params: { ...m.params, prompt: h.prompt, aspect_ratio: h.aspect },
    medias: h.references.map((assetId) => ({ assetId, role: "image_references" })),
    label,
    meta: { model: spec.model, aspect: h.aspect, ...(spec.target === "sx_character" ? { characterId: spec.characterId, sheet, ...(lookId ? { lookId } : {}) } : {}), ...(spec.target === "sx_asset" ? { itemId: spec.itemId } : {}) },
  };
  return {
    kind: spec.target === "sx_style" ? "hf_sx_style" : spec.target === "sx_asset" ? "hf_sx_asset" : "hf_sx_char",
    step: 0,
    tool: "generate_image_batch",
    single: "generate_image",
    items: Array.from({ length: count }, () => item),
  };
}
