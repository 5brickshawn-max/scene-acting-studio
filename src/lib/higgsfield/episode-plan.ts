/**
 * 영상 생성 (시리즈 제작): what is sent to the video model for a sequence of an episode — the prompt assembled from
 * the shots and their acting (lib/series/acting.ts) and the reference pictures it names, in the same order.
 * Pure: built from the series and the episode documents alone.
 */
import { FORMAT_ASPECT, shotCode, textMark, type EpisodeData, type Scene, type SeriesData } from "@/lib/series/model";
import { keyframePrompt, sequencePrompt, sequencesOf, type Sequence } from "@/lib/series/acting";
import { lineupOf } from "@/lib/series/sizes";
import { IMAGE_MODELS, VIDEO_MODELS, isImageModel, type ImageModelKey, type VideoModel } from "./models";
import type { Plan } from "./gen";
import type { VideoAspect } from "./pad";

/** 키프레임(선택): the picture of a sequence's first frame; `layoutAssetId` is the 콘티 of its first shot, sent for the composition */
export type KeySpec = { target: "sx_key"; model: string; sceneId: string; seqId: string; count?: number; layoutAssetId?: string; /** 크기 비교표 of those in the first shot */ lineupAssetId?: string };
export type EpisodeSpec = VideoSpec | KeySpec;
export type VideoSpec = {
  target: "sx_video";
  model: string;
  resolution: string;
  sceneId: string;
  /** the sequences to generate (each is known by its first shot's id) */
  seqIds: string[];
  /** takes per sequence */
  count?: number;
  /** 크기 비교표 per sequence (id → picture), drawn in the browser right before generating */
  lineups?: Record<string, string>;
};
export const isEpisodeSpec = (spec: { target: string }): spec is EpisodeSpec => spec.target === "sx_video" || spec.target === "sx_key";
/**
 * How a sequence's keyframe goes to the video model: Happy Wan and MAGI take it as the first reference picture next
 * to the others (Happy Wan refuses them beside a start frame); Kling takes a start image alone (its other pictures would be read as middle frames).
 */
export const keyMode = (model: string): "ref" | "start" => (model === "kling4_0" ? "start" : "ref");

/** The video models a sequence can be made with: all take reference pictures and a prompt, and speak the lines. The first is the default. */
export const SERIES_VIDEO_MODELS = ["happy_wan", "kling4_0", "magi_2_5"] as const;
export type SeriesVideoModel = (typeof SERIES_VIDEO_MODELS)[number];
export const DEFAULT_SERIES_VIDEO: SeriesVideoModel = "happy_wan";
/** How many reference pictures each takes. The catalog gives no number for MAGI-2.5: MAGI-2's is used. */
export const MAX_VIDEO_REFS: Record<SeriesVideoModel, number> = { happy_wan: 50, kling4_0: 10, magi_2_5: 10 };
export const isSeriesVideoModel = (k: string): k is SeriesVideoModel => (SERIES_VIDEO_MODELS as readonly string[]).includes(k);
export const seriesVideoModel = (k: string): SeriesVideoModel => (isSeriesVideoModel(k) ? k : DEFAULT_SERIES_VIDEO);
/** The resolutions offered for a sequence (the draft mode repeats frames and is left out). */
export const seriesResolutions = (m: VideoModel) => m.resolutions.filter((r) => r.key !== "draft");
export const seriesResolution = (m: VideoModel, key: string) => (seriesResolutions(m).find((r) => r.key === key) ?? seriesResolutions(m).find((r) => r.key === "720p") ?? seriesResolutions(m)[0]).key;
/** The model and resolution an episode is set to; one set to a model no longer offered goes to the default, at 720p. */
export function seriesVideoChoice(ep: Pick<EpisodeData, "videoModel" | "videoRes">) {
  const model = seriesVideoModel(ep.videoModel);
  return { model, resolution: seriesResolution(VIDEO_MODELS[model], ep.videoModel === model ? ep.videoRes : "") };
}
/** Voice samples go along only to the models that take audio references, and only when the team turned it on. */
export const takesVoices = (model: string) => model === "happy_wan" || model === "magi_2_5";
export const sendsVoices = (ep: EpisodeData, model: string) => ep.videoVoices && takesVoices(model);
/** The mode for a sequence that has no reference picture at all. */
const NO_REFERENCES: Record<SeriesVideoModel, Record<string, unknown>> = { happy_wan: { mode: "generate" }, kling4_0: { mode: "text-to-video" }, magi_2_5: { mode: "t2v" } };
/** One sequence at a time costs real credits: a request makes at most this many clips. */
export const MAX_VIDEO_BATCH = 8;

/** The clip length the model is asked for: whole seconds, inside what the model makes. */
export const clipSeconds = (m: VideoModel, seconds: number) => Math.min(m.maxDuration, Math.max(m.minDuration, Math.ceil(seconds - 0.001)));

/** Stands in for the size chart's picture where it is not drawn yet (previews): the prompt reads the same. */
export const LINEUP_PENDING = "lineup";
/** How many reference pictures each picture model takes (from the Higgsfield catalog). */
export const MAX_IMAGE_REFS: Record<ImageModelKey, number> = { nano_banana_2_1: 14, gpt_image_2_6: 16, gpt_image_2_6_flare: 16, seedream_v5_pro: 10 };

/**
 * What a sequence is sent with. The size chart goes along when two or more in it have a height and a figure and the
 * model still has room for a picture; the heights in words go either way. `chart`: who stands in it (empty = none).
 */
export function videoRequest(series: SeriesData, ep: EpisodeData, sc: Scene, seq: Sequence, model: SeriesVideoModel, lineup: string | undefined = LINEUP_PENDING) {
  const key = sc.clips[seq.id]?.key ? keyMode(model) : undefined;
  const opts = { voices: sendsVoices(ep, model), key };
  const plain = sequencePrompt(series, ep, sc, seq, opts);
  const chart = key !== "start" && plain.refs.length < MAX_VIDEO_REFS[model] ? lineupOf(plain.sizes) : [];
  return { built: chart.length && lineup ? sequencePrompt(series, ep, sc, seq, { ...opts, lineup }) : plain, chart, key };
}
export function keyRequest(series: SeriesData, ep: EpisodeData, sc: Scene, seq: Sequence, model: ImageModelKey, layout: boolean, lineup: string | undefined = LINEUP_PENDING) {
  const plain = keyframePrompt(series, ep, sc, seq, { layout });
  const chart = plain.refs.length + (layout ? 1 : 0) < MAX_IMAGE_REFS[model] ? lineupOf(plain.sizes) : [];
  return { built: chart.length && lineup ? keyframePrompt(series, ep, sc, seq, { layout, lineup }) : plain, chart };
}

function keyPlan(spec: KeySpec, series: SeriesData, ep: EpisodeData): Plan {
  if (!isImageModel(spec.model)) throw new Error("지원하지 않는 이미지 모델입니다.");
  const m = IMAGE_MODELS[spec.model];
  const sceneIndex = ep.scenes.findIndex((sc) => sc.id === spec.sceneId);
  const sc = ep.scenes[sceneIndex];
  const seq = sc ? sequencesOf(sc).find((q) => q.id === spec.seqId) : undefined;
  if (!sc || !seq) throw new Error("시퀀스가 바뀌었습니다(쇼트가 다시 나뉘었습니다). 화면을 새로 고친 뒤 다시 시도하세요.");
  const { built } = keyRequest(series, ep, sc, seq, spec.model, Boolean(spec.layoutAssetId), spec.lineupAssetId ?? "");
  const code = shotCode(sceneIndex, seq.first);
  const count = Math.max(1, Math.min(4, Math.round(spec.count ?? 1)));
  const item = {
    params: { ...m.params, prompt: built.prompt, aspect_ratio: built.aspect },
    medias: [...built.refs.map((r) => r.assetId), ...(spec.layoutAssetId ? [spec.layoutAssetId] : [])].map((assetId) => ({ assetId, role: "image_references" })),
    label: `${ep.number}화 ${code} 첫 프레임 · ${m.label}`,
    meta: { model: spec.model, aspect: built.aspect, sceneId: sc.id, seqId: seq.id, code },
  };
  return { kind: "hf_sx_key", step: 4, tool: "generate_image_batch", single: "generate_image", items: Array.from({ length: count }, () => item) };
}

export function episodeVideoPlan(spec: EpisodeSpec, series: SeriesData, ep: EpisodeData): Plan {
  if (spec.target === "sx_key") return keyPlan(spec, series, ep);
  if (!isSeriesVideoModel(spec.model)) throw new Error("지원하지 않는 영상 모델입니다.");
  const vm = VIDEO_MODELS[spec.model];
  const res = seriesResolutions(vm).find((r) => r.key === spec.resolution);
  if (!res) throw new Error("이 모델에서 지원하지 않는 해상도입니다.");
  const sceneIndex = ep.scenes.findIndex((sc) => sc.id === spec.sceneId);
  const sc = ep.scenes[sceneIndex];
  if (!sc) throw new Error("씬을 찾을 수 없습니다. 화면을 새로 고친 뒤 다시 시도하세요.");
  const seqs = sequencesOf(sc);
  const count = Math.max(1, Math.min(4, Math.round(spec.count ?? 1)));
  const wanted = [...new Set(spec.seqIds)];
  if (!wanted.length) throw new Error("생성할 시퀀스가 없습니다.");
  if (wanted.length * count > MAX_VIDEO_BATCH) throw new Error(`한 번에 ${MAX_VIDEO_BATCH}개까지 생성할 수 있습니다.`);
  const aspect = FORMAT_ASPECT[series.format] as VideoAspect;
  const items = wanted.flatMap((id) => {
    const seq = seqs.find((q) => q.id === id);
    if (!seq) throw new Error("시퀀스가 바뀌었습니다(쇼트가 다시 나뉘었습니다). 화면을 새로 고친 뒤 다시 시도하세요.");
    const code = `${shotCode(sceneIndex, seq.first)}${seq.shots.length > 1 ? `–C${String(seq.first + seq.shots.length).padStart(2, "0")}` : ""}`;
    const { built, key } = videoRequest(series, ep, sc, seq, spec.model as SeriesVideoModel, spec.lineups?.[seq.id] ?? "");
    const start = key === "start";
    if (built.refs.length > MAX_VIDEO_REFS[spec.model as SeriesVideoModel])
      throw new Error(`${code}: 참고 그림이 ${built.refs.length}장입니다. ${vm.label}은(는) ${MAX_VIDEO_REFS[spec.model as SeriesVideoModel]}장까지 받습니다. 시퀀스를 나누거나 쇼트의 소품을 줄이세요.`);
    const duration = clipSeconds(vm, seq.seconds);
    const item = {
      params: { model: vm.model, prompt: built.prompt, aspect_ratio: aspect, duration, ...res.params, ...(start ? vm.withStartFrame : built.refs.length ? vm.withReferences : NO_REFERENCES[vm.model as SeriesVideoModel]) },
      medias: [...built.refs.map((r) => ({ assetId: r.assetId, role: start && r.kind === "key" ? vm.startRole : "image_references" })), ...built.voices.map((v) => ({ assetId: v.assetId, role: "audio_references" }))],
      label: `${ep.number}화 ${code} · ${vm.label} · ${res.label} · ${duration}초`,
      meta: { model: spec.model, resolution: res.key, duration, sceneId: sc.id, seqId: seq.id, code, mark: textMark(built.prompt), prompt: built.prompt, ...(key ? { keyAssetId: sc.clips[seq.id].key } : {}) },
    };
    return Array.from({ length: count }, () => item);
  });
  return { kind: "hf_sx_video", step: 4, tool: "generate_video_batch", single: "generate_video", padTo: aspect, items };
}
