/**
 * 시리즈 애니메이션 제작 (2026-12-17): one work is a series — idea or scenario → logline → world → synopsis and
 * episode plan → characters — and every episode is its own document (scene cards → script; storyboard and video
 * follow). The reference is Shot-X's pipeline: the AI drafts, people pick, fix and approve, and a stage approved
 * before something earlier changed asks to be looked at again.
 *
 * Storage: each document is one row of `projects` (versions, saving and AI jobs as before). `schema` tells them
 * apart: "series" (the planning document), "episode" (one episode, pointing at its series) and "source" (the
 * uploaded scenario text, written once — kept out of the series so every save does not copy it).
 */
import { z } from "zod";
import { SizesSchema } from "./sizes";
import { BoardSchema, DummySchema, PropSchema, SHOT_ANGLES, SHOT_MOVES, SHOT_SIZES } from "./board";

export const FORMATS = ["shorts", "series"] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_LABEL: Record<Format, string> = { shorts: "쇼츠 시리즈 (세로 9:16)", series: "OTT·TV 시리즈 (가로 16:9)" };
export const FORMAT_HELP: Record<Format, string> = {
  shorts: "세로 화면 1~3분 회차를 여러 편 잇는 숏폼 애니메이션. 회차마다 첫 3초의 훅과 끝의 다음 화 당김이 중요합니다.",
  series: "가로 화면 5~30분 회차의 시리즈 애니메이션. 회차마다 기승전결이 닫히고, 시즌 전체의 흐름이 이어집니다.",
};
export const FORMAT_ASPECT: Record<Format, string> = { shorts: "9:16", series: "16:9" };
export const FORMAT_DEFAULTS: Record<Format, { episodeCount: number; episodeSeconds: number }> = {
  shorts: { episodeCount: 10, episodeSeconds: 90 },
  series: { episodeCount: 6, episodeSeconds: 420 },
};
export const MAX_EPISODES = 60;
export const MAX_EPISODE_SECONDS = 30 * 60;
/** The scenario text a series starts from (its own document). */
export const MAX_SOURCE_CHARS = 300_000;

export function newId() {
  return globalThis.crypto.randomUUID();
}

const s = (max = 4000) => z.string().max(max).default("");

/** 비주얼 (2026-12-17): how many pictures each place holds. Candidates are the generated pictures to pick from. */
export const MAX_WORLD_REFS = 12;
export const MAX_STYLE_REFS = 6;
export const MAX_CHARACTER_REFS = 6;
export const MAX_CANDIDATES = 16;
const ids = (max: number) => z.array(z.string().max(64)).max(max).default([]);

// ───────────────────────── Series (planning) ─────────────────────────

export const IdeaSchema = z.object({
  id: z.string(),
  title: s(200),
  pitch: s(1200),
  hook: s(600),
  target: s(300),
  tags: z.array(z.string().max(40)).max(8).default([]),
});
export type Idea = z.infer<typeof IdeaSchema>;

export const LoglineSchema = z.object({
  id: z.string(),
  text: s(400),
  protagonist: s(300),
  goal: s(300),
  obstacle: s(300),
  stakes: s(300),
});
export type Logline = z.infer<typeof LoglineSchema>;

export const WorldSchema = z.object({
  /** 한 문단: 이 세계가 어떤 곳인가 */
  summary: s(2000),
  era: s(300),
  place: s(300),
  language: s(60),
  /** 사회·생활, 기술·마법 수준 */
  life: s(1200),
  /** 의상·건축·거리·소품의 모습 (그림에 들어갈 것) */
  look: s(1200),
  /** 이 세계의 규칙 (마법의 한계, 약속) */
  rules: z.array(z.string().max(300)).max(12).default([]),
  /** 나오면 안 되는 것 (시대착오, 연령 기준) */
  taboos: z.array(z.string().max(120)).max(16).default([]),
  tone: s(600),
  /** 참고 그림 (의상·건축·거리·소품): read by the AI into `look`, and shown to the picture models with the style */
  refAssetIds: z.array(z.string().max(64)).max(MAX_WORLD_REFS).default([]),
});
export type World = z.infer<typeof WorldSchema>;

export const ROLES = ["lead", "support", "minor"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = { lead: "주인공", support: "조연", minor: "단역" };

/**
 * 모습: what a character looks like besides the base design — another outfit (의상 변형), or another body
 * altogether (변신 형태: an eagle, an umbrella). Each has its own sheet; a shot says which one it shows.
 */
export const LOOK_KINDS = ["outfit", "form"] as const;
export type LookKind = (typeof LOOK_KINDS)[number];
export const LOOK_KIND_LABEL: Record<LookKind, string> = { outfit: "의상", form: "변신" };
export const MAX_LOOKS = 24;
export const MAX_LOOK_REFS = 4;
export const LookSchema = z.object({
  id: z.string(),
  kind: z.enum(LOOK_KINDS).default("outfit"),
  name: s(60),
  /** outfit: the clothes and hair that differ from the base · form: what the form looks like */
  description: s(600),
  /** where in the story it appears (a note for the team; the AI fills it when it lists the looks) */
  where: s(200),
  refAssetIds: ids(MAX_LOOK_REFS),
  /** the sheet of this look: what the pictures and videos of the shots that show it are drawn from */
  sheetAssetId: s(64),
  images: ids(MAX_CANDIDATES),
});
export type Look = z.infer<typeof LookSchema>;

export const CharacterSchema = z.object({
  id: z.string(),
  name: s(60),
  role: z.enum(ROLES).default("support"),
  /** 나이·직업·한 줄 소개 */
  intro: s(300),
  personality: s(800),
  /** 원하는 것과 두려워하는 것 */
  want: s(600),
  appearance: s(800),
  costume: s(600),
  /** 목소리와 말투 */
  voice: s(600),
  /** 참고 그림: the team's own drawings or photos of this character */
  refAssetIds: ids(MAX_CHARACTER_REFS),
  /** 기준 그림: the one picture every later picture and video of this character is drawn from */
  imageAssetId: s(64),
  /** 캐릭터 시트: turnaround and expressions on one sheet, drawn from the 기준 그림 */
  sheetAssetId: s(64),
  /** generated pictures to pick from (newest first) */
  images: ids(MAX_CANDIDATES),
  /** 목소리: the voice picked for this character (a voice of the team's Higgsfield account) and a line to try it with */
  voiceId: s(80),
  voiceType: s(16),
  voiceName: s(80),
  voiceLine: s(300),
  /** the latest sample spoken in that voice (an audio asset) */
  voiceSampleAssetId: s(64),
  /** the voice the sample was made with (a sample of another voice is marked as old) */
  voiceSampleOf: s(80),
  /** 의상 변형·변신 형태 (the base design above is the look of every shot that names no other) */
  looks: z.array(LookSchema).max(MAX_LOOKS).default([]),
});

/**
 * 애셋: the places, props and costumes the episodes use — each with its own picture, drawn once and reused. 미술(art) is
 * a drawn element laid over the picture: a thought balloon, an emotion mark, a screen sign.
 */
export const ASSET_KINDS = ["location", "prop", "costume", "art"] as const;
export type AssetKindSx = (typeof ASSET_KINDS)[number];
export const ASSET_KIND_LABEL: Record<AssetKindSx, string> = { location: "장소", prop: "소품", costume: "의상", art: "미술" };
export const MAX_ASSET_ITEMS = 80;
export const MAX_ASSET_REFS = 4;
export const AssetItemSchema = z.object({
  id: z.string(),
  kind: z.enum(ASSET_KINDS).default("location"),
  /** as the scripts call it (a place's name is the scene heading's place) */
  name: s(80),
  /** what it looks like — what the picture is drawn from */
  description: s(800),
  /** costume: whose it is */
  characterId: s(64),
  refAssetIds: ids(MAX_ASSET_REFS),
  imageAssetId: s(64),
  images: ids(MAX_CANDIDATES),
});
export type AssetItem = z.infer<typeof AssetItemSchema>;
export type Character = z.infer<typeof CharacterSchema>;

export const EpisodePlanSchema = z.object({
  id: z.string(),
  title: s(200),
  summary: s(1500),
  /** 첫 장면의 훅, 또는 다음 화로 당기는 끝 */
  hook: s(600),
  /** the episode's own document (created when the episode is first opened) */
  projectId: s(64),
});
export type EpisodePlan = z.infer<typeof EpisodePlanSchema>;

/** 화풍: one style for the whole series — every picture and video is drawn in it. */
export const StyleSchema = z.object({
  /** 한국어 설명: what the team reads and edits */
  description: s(1200),
  /** the English prompt the picture models get */
  prompt: s(1200),
  /** 화풍 참고 그림: only the drawing style is taken from these, not what they show */
  refAssetIds: ids(MAX_STYLE_REFS),
  /** 스타일 샘플: the adopted sample picture — sent with every later picture as the style to match */
  sampleAssetId: s(64),
  candidates: ids(MAX_CANDIDATES),
  /** the picture model the series is drawn with (one model keeps the look together) */
  model: s(64),
});
export type Style = z.infer<typeof StyleSchema>;

export const STAGES = ["idea", "logline", "world", "plan", "style", "characters"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  idea: "아이디어",
  logline: "로그라인",
  world: "세계관·배경",
  plan: "시놉시스",
  style: "스타일",
  characters: "캐릭터",
};

const ApprovedSchema = z.object(Object.fromEntries(STAGES.map((k) => [k, s(40)])) as Record<Stage, ReturnType<typeof s>>);

export const SeriesSchema = z.object({
  schema: z.literal("series"),
  title: s(200),
  /** read by save_project (the list's progress): the first stage not approved yet, and the last approved one */
  currentStep: z.number().int().default(0),
  approvedThrough: z.number().int().default(-1),
  format: z.enum(FORMATS).default("shorts"),
  episodeCount: z.number().int().min(1).max(MAX_EPISODES).default(10),
  episodeSeconds: z.number().int().min(15).max(MAX_EPISODE_SECONDS).default(90),
  genre: s(200),
  audience: s(200),
  /** what the idea cards are made from: keywords, a situation, a wish */
  brief: s(2000),
  /** the scenario this series starts from, if any */
  source: z.object({ projectId: s(64), fileName: s(200), chars: z.number().int().default(0) }).default({ projectId: "", fileName: "", chars: 0 }),
  ideas: z.array(IdeaSchema).max(40).default([]),
  ideaId: s(64),
  loglines: z.array(LoglineSchema).max(24).default([]),
  loglineId: s(64),
  world: WorldSchema.default(() => WorldSchema.parse({})),
  synopsis: s(6000),
  style: StyleSchema.default(() => StyleSchema.parse({})),
  /**
   * 회차 (2026-12-19): one document is one episode with everything of its own — planning, style, characters, assets
   * and its production. Episodes of the same work are tied only by this: the project id of the work's first episode
   * ("" = this is the first) and the episode's number. Written when the document is made, never changed.
   */
  /** the cast was asked for once, when the world was approved with a manuscript attached (not asked again) */
  autoCast: z.boolean().default(false),
  work: z.object({ id: s(64), number: z.number().int().min(1).max(999).default(1) }).default({ id: "", number: 1 }),
  episodes: z.array(EpisodePlanSchema).max(MAX_EPISODES).default([]),
  characters: z.array(CharacterSchema).max(40).default([]),
  /** 애셋 (not a stage: a library that grows with the scripts) */
  assets: z.array(AssetItemSchema).max(MAX_ASSET_ITEMS).default([]),
  /** 크기 비교: heights and full figures (tuned at any time: no stage is built on it) */
  sizes: SizesSchema.default({ of: {}, lineupAssetId: "" }),
  /** per stage: the fingerprint of everything before it at the moment it was approved ("" = not approved) */
  approved: ApprovedSchema.default(() => ApprovedSchema.parse({})),
});
export type SeriesData = z.infer<typeof SeriesSchema>;

export function createSeries(title: string, format: Format, opts: { episodeCount?: number; episodeSeconds?: number } = {}): SeriesData {
  const d = FORMAT_DEFAULTS[format];
  return SeriesSchema.parse({
    schema: "series",
    title,
    format,
    episodeCount: opts.episodeCount ?? d.episodeCount,
    episodeSeconds: opts.episodeSeconds ?? d.episodeSeconds,
  });
}

/** One document per episode (the way works are made now); several episodes in one document is the earlier way. */
export const isSingle = (d: SeriesData) => d.episodeCount === 1;
/** The episode's number in its work. `index` is its place in an earlier, many-episode document. */
export const episodeNumber = (d: SeriesData, index = 0) => (isSingle(d) ? d.work.number : index + 1);
/**
 * 회차 추가: the next episode of a work — empty, or starting from a copy of this episode's world, style, characters
 * and assets (a copy: later changes on either side stay there). The idea, logline and synopsis start empty.
 */
export function nextEpisode(from: SeriesData, rootId: string, number: number, copy: boolean): SeriesData {
  // the story is this episode's own; what a work's episodes have in common is what the copy carries
  const base = { schema: "series", title: from.title, format: from.format, genre: from.genre, audience: from.audience, ...(copy ? { world: from.world, style: from.style, characters: from.characters, assets: from.assets, sizes: from.sizes } : {}) };
  return SeriesSchema.parse({ ...base, episodeCount: 1, episodeSeconds: from.episodeSeconds, work: { id: rootId, number } });
}

export const adoptedIdea = (d: SeriesData) => d.ideas.find((i) => i.id === d.ideaId) ?? null;
export const adoptedLogline = (d: SeriesData) => d.loglines.find((l) => l.id === d.loglineId) ?? null;

function hash(v: unknown) {
  const str = JSON.stringify(v);
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + str.length.toString(36);
}

/** What a stage decides (what later stages are built on). */
function stageContent(d: SeriesData, stage: Stage): unknown {
  switch (stage) {
    case "idea":
      // how many episodes and how long is a setting, free to change at any time: no stage is built on it
      return [d.format, d.genre, d.audience, d.source.projectId, adoptedIdea(d)];
    case "logline":
      return adoptedLogline(d);
    case "world":
      return d.world;
    case "plan":
      return d.synopsis;
    case "style":
      // what is decided: the style itself and the adopted sample — not the candidates or the model picked to draw them
      return [d.style.description, d.style.prompt, d.style.refAssetIds, d.style.sampleAssetId];
    case "characters":
      // the candidates to pick from are not a decision
      // (nor is the voice: it is tried and changed freely, and no later text is written from it)
      // a character without other looks reads as it did before looks existed, so earlier approvals stand
      return d.characters.map((c) => ({ ...c, images: [], looks: c.looks.length ? c.looks.map((l) => ({ ...l, images: [], where: "" })) : undefined, voiceId: "", voiceType: "", voiceName: "", voiceLine: "", voiceSampleAssetId: "", voiceSampleOf: "" }));
  }
}

/** The fingerprint of everything a stage is built on (the stages before it). */
export function basisOf(d: SeriesData, stage: Stage) {
  return hash(STAGES.slice(0, STAGES.indexOf(stage)).map((k) => stageContent(d, k)));
}

/** Everything an episode is built on: the whole plan. */
export function seriesBasis(d: SeriesData) {
  return hash(STAGES.map((k) => stageContent(d, k)));
}

export type StageStatus = "empty" | "draft" | "approved" | "recheck";
export const STATUS_LABEL: Record<StageStatus, string> = { empty: "시작 전", draft: "작업 중", approved: "승인됨", recheck: "다시 확인 필요" };

export function stageFilled(d: SeriesData, stage: Stage): boolean {
  switch (stage) {
    case "idea":
      return Boolean(adoptedIdea(d));
    case "logline":
      return Boolean(adoptedLogline(d)?.text.trim());
    case "world":
      return Boolean(d.world.summary.trim() || d.world.era.trim() || d.world.place.trim());
    case "plan":
      return Boolean(d.synopsis.trim());
    case "style":
      return Boolean(d.style.description.trim() || d.style.prompt.trim());
    case "characters":
      return d.characters.some((c) => c.name.trim());
  }
}

function stageStarted(d: SeriesData, stage: Stage): boolean {
  if (stageFilled(d, stage)) return true;
  switch (stage) {
    case "idea":
      return d.ideas.length > 0;
    case "logline":
      return d.loglines.length > 0;
    case "style":
      return d.style.refAssetIds.length > 0 || d.style.candidates.length > 0;
    default:
      return false;
  }
}

export function stageStatus(d: SeriesData, stage: Stage): StageStatus {
  const mark = d.approved[stage];
  if (mark) return mark === basisOf(d, stage) ? "approved" : "recheck";
  return stageStarted(d, stage) ? "draft" : "empty";
}

/** What keeps a stage from being approved (empty = it can be). */
export function stageIssues(d: SeriesData, stage: Stage): string[] {
  const out: string[] = [];
  switch (stage) {
    case "idea":
      if (!adoptedIdea(d)) out.push("아이디어를 하나 채택하세요.");
      break;
    case "logline": {
      const l = adoptedLogline(d);
      if (!l) out.push("로그라인을 하나 채택하세요.");
      else if (!l.text.trim()) out.push("채택한 로그라인의 문장이 비어 있습니다.");
      break;
    }
    case "world":
      if (!d.world.summary.trim()) out.push("세계관 요약을 적으세요.");
      if (!d.world.era.trim() || !d.world.place.trim()) out.push("시대와 장소를 적으세요.");
      break;
    case "plan":
      if (!d.synopsis.trim()) out.push("시놉시스를 적으세요.");
      break;
    case "style":
      if (!d.style.description.trim()) out.push("화풍 설명을 적으세요.");
      if (!d.style.prompt.trim()) out.push("그림 모델에 보낼 스타일 프롬프트(영어)를 적거나 ‘화풍 제안 받기’로 채우세요.");
      break;
    case "characters": {
      const named = d.characters.filter((c) => c.name.trim());
      if (!named.length) out.push("인물을 한 명 이상 만드세요.");
      if (!named.some((c) => c.role === "lead")) out.push("주인공이 한 명은 있어야 합니다.");
      const names = named.map((c) => c.name.trim());
      const dup = names.find((n, i) => names.indexOf(n) !== i);
      if (dup) out.push(`이름이 겹칩니다: ${dup}. 이름은 대본과 그림에서 인물을 가리는 열쇠입니다.`);
      named.forEach((c) => {
        if (!c.appearance.trim()) out.push(`${c.name}: 외형을 적으세요(그림의 기준이 됩니다).`);
      });
      break;
    }
  }
  const before = STAGES.slice(0, STAGES.indexOf(stage)).filter((k) => stageStatus(d, k) !== "approved");
  if (before.length) out.push(`먼저 앞 단계를 승인하세요: ${before.map((k) => STAGE_LABEL[k]).join(", ")}.`);
  return out;
}

function withProgress(d: SeriesData): SeriesData {
  const lead = STAGES.findIndex((k) => stageStatus(d, k) !== "approved");
  const approvedThrough = (lead < 0 ? STAGES.length : lead) - 1;
  return { ...d, approvedThrough, currentStep: Math.min(STAGES.length - 1, approvedThrough + 1) };
}

export function approveStage(d: SeriesData, stage: Stage): SeriesData {
  return withProgress({ ...d, approved: { ...d.approved, [stage]: basisOf(d, stage) } });
}

/**
 * An edit to a stage: its own approval ends (it is being changed). Later stages keep theirs, and show
 * "다시 확인 필요" when what they were built on is no longer the same.
 */
export function editStage(d: SeriesData, stage: Stage, fn: (d: SeriesData) => SeriesData): SeriesData {
  const next = fn(d);
  return withProgress(next.approved[stage] ? { ...next, approved: { ...next.approved, [stage]: "" } } : next);
}

export function readSeries(raw: unknown): { data: SeriesData; recovered: boolean } {
  const r = SeriesSchema.safeParse(raw);
  if (r.success) return { data: r.data, recovered: false };
  return { data: createSeries("", "shorts"), recovered: true };
}
export const parseSeries = (raw: unknown) => readSeries(raw).data;

/**
 * The episode slots (2026-12-17: the episodes are only a number — no titles or outlines in the plan). A slot
 * remembers its episode's document. Slots are never dropped: with a smaller episode count the later episodes are
 * just not shown, and come back when the count grows again.
 */
export function episodeSlots(d: SeriesData, count = d.episodeCount): EpisodePlan[] {
  const out = [...d.episodes];
  while (out.length < count) out.push({ id: newId(), title: "", summary: "", hook: "", projectId: "" });
  return out;
}

// ───────────────────────── Source (the uploaded scenario) ─────────────────────────

export const SourceSchema = z.object({
  schema: z.literal("source"),
  title: s(200),
  seriesId: s(64),
  fileName: s(200),
  text: z.string().max(MAX_SOURCE_CHARS).default(""),
});
export type SourceData = z.infer<typeof SourceSchema>;

// ───────────────────────── Episode ─────────────────────────

export const INT_EXT = ["INT", "EXT"] as const;
export const TIMES = ["낮", "밤", "새벽", "해질녘"] as const;

export const BlockSchema = z.object({
  id: z.string(),
  kind: z.enum(["action", "dialogue"]),
  /** dialogue: who speaks (a character's name, as in the series) */
  character: s(60),
  /** dialogue: how it is said — (속삭이며), (화면 밖에서) */
  paren: s(120),
  text: s(1200),
});
export type Block = z.infer<typeof BlockSchema>;

/** 쇼트 분할 (2026-12-17): how many shots a scene and props a set hold. */
export const MAX_SHOTS = 60;
export const MAX_SET_PROPS = 30;

/**
 * A shot: first of all text and settings (what the video prompt is built from). The 콘티 (`board`) is optional:
 * without one the shot is drawn from these settings, and a board saved by hand reports its size and angle back here.
 */
/**
 * 연기 설계 (2026-12-17): one shot's acting, written for the video prompt (English, as the video model reads it)
 * with a Korean summary for the team. One entry per person in the frame.
 */
export const ShotActingSchema = z.object({
  /** what the frame shows, in English (the shot's description, for the prompt) */
  en: s(500),
  /** the acting in the team's language */
  ko: s(800),
  cast: z
    .array(
      z.object({
        characterId: z.string().max(64),
        /** the emotional state, one to three words */
        state: s(60),
        /** how the state shows: brows, eyes, body */
        signs: s(240),
        /** how this shot's state arrives, when it changes inside the shot */
        change: z.enum(["", "slow", "snap"]).catch("").default(""),
        /** the acting in order: start pose, trigger, eyes → head → body, gestures on the words of the line */
        action: s(600),
        /** close shots: brows; lids; eyes; cheeks */
        face: s(320),
        /** how the line is said */
        delivery: s(160),
      }),
    )
    .max(6)
    .default([]),
  /** the moving hold, on the shots where the feeling peaks */
  hold: s(240),
});
export type ShotActing = z.infer<typeof ShotActingSchema>;
export const NO_ACTING: ShotActing = { en: "", ko: "", cast: [], hold: "" };

/** What the video prompt says once for a whole sequence (English). Kept under the id of the sequence's first shot. */
export const SeqMetaSchema = z.object({
  /** place, time of day, light, weather */
  setting: s(400),
  /** the situation and the feeling born in this sequence */
  scene: s(500),
  /** the first frame: poses, hands, already breathing */
  start: s(300),
});
export type SeqMeta = z.infer<typeof SeqMetaSchema>;

export const ShotSchema = z.object({
  id: z.string(),
  size: z.enum(SHOT_SIZES).catch("MS").default("MS"),
  angle: z.enum(SHOT_ANGLES).catch("eye").default("eye"),
  move: z.enum(SHOT_MOVES).catch("static").default("static"),
  /** lens in mm */
  lens: z.number().min(10).max(200).default(35),
  seconds: z.number().min(0.5).max(60).default(3),
  /** what the frame shows and what happens in it */
  description: s(800),
  /** who is in the frame (series character ids) */
  characterIds: z.array(z.string().max(64)).max(12).default([]),
  /** 모습: the look each character has in this shot (character id → look id; none = the base design) */
  looks: z.record(z.string().max(64), z.string().max(64)).default({}),
  /** a change seen on screen: the look the character has when the shot begins (character id → look id, "base") */
  lookFrom: z.record(z.string().max(64), z.string().max(64)).default({}),
  /** props and costumes that matter in this shot (series asset ids; the place comes from the scene) */
  assetIds: z.array(z.string().max(64)).max(12).default([]),
  /** the script blocks this shot plays (their ids) */
  blockIds: z.array(z.string().max(64)).max(40).default([]),
  board: BoardSchema.nullable().default(null),
  /** a new sequence (one video clip) starts with this shot */
  seqBreak: z.boolean().default(false),
  acting: ShotActingSchema.default(NO_ACTING),
});
export type Shot = z.infer<typeof ShotSchema>;

/** 테이크: one generated clip of a sequence. `mark` is the fingerprint of the prompt it was made from. */
export const MAX_TAKES = 12;
export const MAX_KEYS = 8;
export const TakeSchema = z.object({
  assetId: s(64),
  model: s(60),
  resolution: s(20),
  seconds: z.number().min(0).max(120).default(0),
  mark: s(40),
  at: s(40),
  /** 검수 메모 */
  note: s(300),
  /** AI 검수: what the AI saw in stills of this take, against the shot list and the reference pictures */
  review: z
    .object({
      verdict: z.enum(["", "ok", "fix", "redo"]).default(""),
      summary: s(600),
      shots: z.array(z.object({ shot: z.number().int(), ok: z.boolean(), note: s(400) })).max(12).default([]),
      /** English: what to add to the prompt of the next take */
      fix: s(600),
    })
    .default({ verdict: "", summary: "", shots: [], fix: "" }),
});
export const REVIEW_LABEL = { "": "", ok: "AI 검수: 좋음", fix: "AI 검수: 작은 문제", redo: "AI 검수: 다시 만들기 권함" } as const;
export type Take = z.infer<typeof TakeSchema>;
export const ClipSchema = z.object({
  takes: z.array(TakeSchema).max(MAX_TAKES).default([]),
  /** 채택한 테이크 (asset id) */
  pick: s(64),
  /** English: corrections added to the prompt of the next take (from a review, or the team's own) */
  fix: s(800),
  /** 키프레임(선택): pictures of the sequence's first frame, and the one the video starts from ("" = none) */
  keys: z.array(s(64)).max(MAX_KEYS).default([]),
  key: s(64),
});
export type Clip = z.infer<typeof ClipSchema>;
export const NO_CLIP: Clip = { takes: [], pick: "", fix: "", keys: [], key: "" };

export const SceneSchema = z.object({
  id: z.string(),
  intExt: z.enum(INT_EXT).default("INT"),
  place: s(120),
  time: s(20),
  /** 씬 카드: what happens and what changes */
  summary: s(1200),
  /** planned length */
  seconds: z.number().min(0).max(MAX_EPISODE_SECONDS).default(0),
  blocks: z.array(BlockSchema).max(200).default([]),
  shots: z.array(ShotSchema).max(MAX_SHOTS).default([]),
  /** 콘티의 세트: walls and furniture, shared by every shot of the scene */
  set: z.array(PropSchema).max(MAX_SET_PROPS).default([]),
  seqs: z.record(z.string().max(64), SeqMetaSchema).default({}),
  /** 영상: the takes of each sequence, by the sequence's id (its first shot's id) */
  clips: z.record(z.string().max(64), ClipSchema).default({}),
});
export type Scene = z.infer<typeof SceneSchema>;

/** 편집: how the picked takes are cut together. Times are seconds inside the clip. */
export const TRANSITIONS = ["cut", "dissolve", "dip"] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const TRANSITION_LABEL: Record<Transition, string> = { cut: "바로 넘기기 (컷)", dissolve: "겹쳐 넘기기 (디졸브)", dip: "어두워졌다 밝아지기" };
export const CutSchema = z.object({
  in: z.number().min(0).max(120).default(0),
  /** 0 = to the clip's end */
  out: z.number().min(0).max(120).default(0),
  volume: z.number().min(0).max(2).default(1),
  /** how the film gets from the clip before into this one: a hard cut, a dissolve (the two overlap) or through black */
  tr: z.enum(TRANSITIONS).default("cut"),
  trSec: z.number().min(0.2).max(3).default(0.6),
});
export type Cut = z.infer<typeof CutSchema>;
export const NO_CUT: Cut = { in: 0, out: 0, volume: 1, tr: "cut", trSec: 0.6 };
/** 자막 한 줄 (by the dialogue block's id): empty text = the line as written, at < 0 and dur 0 = timed from the shot list */
export const SubSchema = z.object({ text: s(200), at: z.number().min(-1).max(120).default(-1), dur: z.number().min(0).max(30).default(0), hide: z.boolean().default(false) });
export type Sub = z.infer<typeof SubSchema>;
export const NO_SUB: Sub = { text: "", at: -1, dur: 0, hide: false };
export const EditSchema = z.object({
  cuts: z.record(z.string().max(64), CutSchema).default({}),
  subs: z.record(z.string().max(64), SubSchema).default({}),
  /** 자막을 영상에 넣기 */
  subsOn: z.boolean().default(true),
  music: z.object({ assetId: s(64), name: s(200), volume: z.number().min(0).max(1).default(0.25), duck: z.boolean().default(true) }).default({ assetId: "", name: "", volume: 0.25, duck: true }),
  /** seconds of fade to black and silence at the end */
  fadeOut: z.number().min(0).max(5).default(1),
  /** 클립 순서: sequence ids in the film's order (empty = the order of the shot list) */
  order: z.array(z.string().max(64)).max(600).default([]),
  /** seconds of fade from black at the start */
  fadeIn: z.number().min(0).max(5).default(0),
  /** 제목: on black before the film, or over its first seconds. Empty text = the series title; empty sub = the episode */
  title: z.object({ on: z.boolean().default(false), text: s(80), sub: s(80), seconds: z.number().min(1).max(10).default(3), over: z.boolean().default(false) }).default({ on: false, text: "", sub: "", seconds: 3, over: false }),
  /** 크레딧: lines on black after the film ("역할: 이름" is set as two columns) */
  credits: z.object({ on: z.boolean().default(false), text: s(1500), seconds: z.number().min(2).max(30).default(5) }).default({ on: false, text: "", seconds: 5 }),
});
export type EditData = z.infer<typeof EditSchema>;

export const EP_STAGES = ["scenes", "script", "shots", "acting", "video", "edit"] as const;
export type EpStage = (typeof EP_STAGES)[number];
export const EP_STAGE_LABEL: Record<EpStage, string> = { scenes: "씬 구성", script: "대본", shots: "쇼트 분할", acting: "연기·영상 프롬프트", video: "영상 생성", edit: "편집·내보내기" };

export const EpisodeSchema = z.object({
  schema: z.literal("episode"),
  title: s(200),
  currentStep: z.number().int().default(0),
  approvedThrough: z.number().int().default(-1),
  seriesId: z.string(),
  number: z.number().int().min(1).max(MAX_EPISODES),
  /** what this episode is about, in the team's words (optional: without it the AI takes this episode's share of the synopsis or the scenario) */
  brief: s(2000),
  scenes: z.array(SceneSchema).max(80).default([]),
  /** per stage: the fingerprint of the series plan (and, for the script, the scene cards) when it was approved */
  approved: z.object({ scenes: s(40), script: s(40), shots: s(40), acting: s(40), video: s(40), edit: s(40) }).default({ scenes: "", script: "", shots: "", acting: "", video: "", edit: "" }),
  edit: EditSchema.default(() => EditSchema.parse({})),
  /** the video model and resolution the team last chose for this episode */
  videoModel: s(40),
  videoRes: s(20),
  /** the picture model of the keyframes */
  keyModel: s(40),
  /** send each speaking character's voice sample along with the clip (models that take audio references) */
  videoVoices: z.boolean().default(false),
  /** send how tall the characters are next to each other (the chart and the sentence) with clips and first frames */
  sendSizes: z.boolean().default(true),
  /** how each character is drawn as a dummy in the 콘티 (by character id) */
  dummies: z.record(z.string().max(64), DummySchema).default({}),
});
export type EpisodeData = z.infer<typeof EpisodeSchema>;

export function createEpisode(seriesId: string, number: number, title: string): EpisodeData {
  return EpisodeSchema.parse({ schema: "episode", seriesId, number, title });
}
export function readEpisode(raw: unknown): { data: EpisodeData; recovered: boolean } {
  const r = EpisodeSchema.safeParse(raw);
  if (r.success) return { data: r.data, recovered: false };
  const o = (raw ?? {}) as { seriesId?: unknown; number?: unknown };
  return { data: createEpisode(typeof o.seriesId === "string" ? o.seriesId : "", typeof o.number === "number" ? o.number : 1, ""), recovered: true };
}
export const parseEpisode = (raw: unknown) => readEpisode(raw).data;

/** The episode's title as the list and the header show it. */
export const episodeTitle = (seriesTitle: string, number: number) => `${seriesTitle} · ${number}화`;

export const sceneHeading = (sc: Scene, i: number) => `S#${String(i + 1).padStart(2, "0")} ${sc.intExt}. ${sc.place.trim() || "장소 미정"}${sc.time.trim() ? ` - ${sc.time.trim()}` : ""}`;

/**
 * How long a scene's script plays, in seconds: a spoken line at about 5.5 Korean syllables a second with a breath
 * after it, an action line at reading pace (what it describes takes about as long as it takes to say).
 */
export function blockSeconds(b: Block) {
  // letters only: spaces and punctuation are not spoken. Writing with an alphabet is counted in words, not letters
  const words = (b.text.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}'’]*[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}][\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}'’]*/gu) ?? []).length;
  const n = b.text.replace(/[\s\p{P}\p{S}\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]+/gu, "").length;
  if (!n && !words) return 0;
  return b.kind === "dialogue" ? n / 5.5 + words / 2.7 + 0.6 : n / 9 + words / 4.5 + 0.5;
}

/**
 * Who says a line. A script gives a line to several people at once ("하나 / 몰리", "아빠, 하나"): each of them is a
 * speaker. A name the cast has as it stands is one person, whatever signs are in it; signs inside brackets do not part.
 */
export function speakersOf(character: string, castNames: string[]): string[] {
  const name = character.trim();
  if (!name) return [];
  if (castNames.includes(name)) return [name];
  return [...new Set(name.split(/[/／,、&+·](?![^(]*\))/).map((x) => x.trim()).filter(Boolean))];
}
export const sceneScriptSeconds = (sc: Scene) => sc.blocks.reduce((t, b) => t + blockSeconds(b), 0);
export const episodeScriptSeconds = (d: EpisodeData) => d.scenes.reduce((t, sc) => t + sceneScriptSeconds(sc), 0);
export const episodePlannedSeconds = (d: EpisodeData) => d.scenes.reduce((t, sc) => t + sc.seconds, 0);
export const sceneShotSeconds = (sc: Scene) => sc.shots.reduce((t, sh) => t + sh.seconds, 0);
export const episodeShotSeconds = (d: EpisodeData) => d.scenes.reduce((t, sc) => t + sceneShotSeconds(sc), 0);
export const episodeShotCount = (d: EpisodeData) => d.scenes.reduce((t, sc) => t + sc.shots.length, 0);
/** A shot whose acting is written. */
export const hasActing = (sh: Shot) => sh.acting.cast.length > 0 || sh.acting.en.trim().length > 0;
/** "S#03-C05" */
export const shotCode = (scene: number, shot: number) => `S#${String(scene + 1).padStart(2, "0")}-C${String(shot + 1).padStart(2, "0")}`;

export function fmtSeconds(sec: number) {
  const r = Math.round(sec);
  return r < 60 ? `${r}초` : `${Math.floor(r / 60)}분${r % 60 ? ` ${r % 60}초` : ""}`;
}

export function epBasis(d: EpisodeData, stage: EpStage, seriesMark: string) {
  if (stage === "scenes") return hash([seriesMark]);
  const cards = d.scenes.map((sc) => [sc.intExt, sc.place, sc.time, sc.summary, sc.seconds]);
  if (stage === "script") return hash([seriesMark, cards]);
  // the shots follow the script: its words, and who says them
  const script = d.scenes.map((sc) => sc.blocks.map((b) => [b.kind, b.character, b.paren, b.text]));
  if (stage === "shots") return hash([seriesMark, cards, script]);
  // the acting follows the shots: what each shows, how it is framed, who is in it and what they say
  const shots = d.scenes.map((sc) => sc.shots.map((sh) => [sh.size, sh.angle, sh.move, sh.seconds, sh.description, sh.characterIds, sh.blockIds, sh.seqBreak, ...(Object.keys(sh.looks).length || Object.keys(sh.lookFrom).length ? [sh.looks, sh.lookFrom] : [])]));
  if (stage === "acting") return hash([seriesMark, cards, script, shots]);
  // the video follows the acting (what the prompts are written from) and which take is picked
  const video = d.scenes.map((sc) => [sc.shots.map((sh) => [sh.id, sh.acting, sh.assetIds, sh.lens]), sc.seqs, Object.entries(sc.clips).filter(([, c]) => c.pick).map(([id, c]) => [id, c.pick]).sort()]);
  if (stage === "video") return hash([seriesMark, cards, script, shots, video]);
  // the edit follows the picked takes and its own settings
  return hash([seriesMark, cards, script, shots, video, d.edit]);
}
/** Fingerprint of a text (a prompt): tells a take made from an older prompt. */
export const textMark = (text: string) => hash(text);

export function epStageStatus(d: EpisodeData, stage: EpStage, seriesMark: string): StageStatus {
  const mark = d.approved[stage];
  if (mark) return mark === epBasis(d, stage, seriesMark) ? "approved" : "recheck";
  const started =
    stage === "scenes"
      ? d.scenes.length > 0
      : stage === "script"
        ? d.scenes.some((sc) => sc.blocks.length > 0)
        : stage === "shots"
          ? d.scenes.some((sc) => sc.shots.length > 0)
          : stage === "acting"
            ? d.scenes.some((sc) => sc.shots.some(hasActing))
            : stage === "edit"
              ? Object.keys(d.edit.cuts).length > 0 || Object.keys(d.edit.subs).length > 0 || Boolean(d.edit.music.assetId)
              : d.scenes.some((sc) => Object.values(sc.clips).some((c) => c.takes.length > 0));
  return started ? "draft" : "empty";
}

export function epStageIssues(d: EpisodeData, stage: EpStage, seriesMark: string, castNames: string[]): string[] {
  const out: string[] = [];
  if (stage === "scenes") {
    if (!d.scenes.length) out.push("씬을 하나 이상 만드세요.");
    d.scenes.forEach((sc, i) => {
      if (!sc.place.trim()) out.push(`S#${i + 1}: 장소를 적으세요.`);
      if (!sc.summary.trim()) out.push(`S#${i + 1}: 씬에서 일어나는 일을 적으세요.`);
    });
  } else if (stage === "edit") {
    if (epStageStatus(d, "video", seriesMark) !== "approved") out.push("먼저 영상 생성을 승인하세요.");
    if (!pickedClips(d).length) out.push("채택한 테이크가 없습니다.");
  } else if (stage === "video") {
    if (epStageStatus(d, "acting", seriesMark) !== "approved") out.push("먼저 연기·영상 프롬프트를 승인하세요.");
    d.scenes.forEach((sc, i) => {
      const open = sceneSeqIds(sc).filter((id) => !sc.clips[id]?.pick).length;
      if (open) out.push(`S#${i + 1}: 채택한 테이크가 없는 시퀀스가 ${open}개 있습니다.`);
    });
  } else if (stage === "acting") {
    if (epStageStatus(d, "shots", seriesMark) !== "approved") out.push("먼저 쇼트 분할을 승인하세요.");
    d.scenes.forEach((sc, i) => {
      const missing = sc.shots.filter((sh) => !hasActing(sh)).length;
      if (missing) out.push(`S#${i + 1}: 연기 설계가 없는 쇼트가 ${missing}개 있습니다.`);
    });
  } else if (stage === "shots") {
    if (epStageStatus(d, "script", seriesMark) !== "approved") out.push("먼저 대본을 승인하세요.");
    d.scenes.forEach((sc, i) => {
      if (!sc.shots.length) out.push(`S#${i + 1}: 쇼트가 없습니다.`);
      sc.shots.forEach((sh, k) => {
        if (!sh.description.trim()) out.push(`${shotCode(i, k)}: 쇼트 설명을 적으세요.`);
      });
    });
  } else {
    if (epStageStatus(d, "scenes", seriesMark) !== "approved") out.push("먼저 씬 구성을 승인하세요.");
    d.scenes.forEach((sc, i) => {
      if (!sc.blocks.some((b) => b.text.trim())) out.push(`S#${i + 1}: 대본이 비어 있습니다.`);
    });
    const unknown = [...new Set(d.scenes.flatMap((sc) => sc.blocks.filter((b) => b.kind === "dialogue").flatMap((b) => speakersOf(b.character, castNames)).filter((n) => !castNames.includes(n))))];
    if (unknown.length) out.push(`캐릭터에 없는 이름이 대사를 합니다: ${unknown.join(", ")}. 캐릭터 단계에 더하거나 이름을 맞추세요.`);
  }
  return out;
}

/** Worth knowing before approving, but no reason to hold the stage: a given script may run longer than the setting. */
export function epStageNotes(d: EpisodeData, stage: EpStage, target: number): string[] {
  const sec = stage === "scenes" ? episodePlannedSeconds(d) : stage === "script" ? episodeScriptSeconds(d) : stage === "shots" ? episodeShotSeconds(d) : 0;
  const what = stage === "scenes" ? "씬 길이의 합이" : stage === "script" ? "대본의 예상 길이가" : "쇼트 길이의 합이";
  if (!sec || !target || Math.abs(sec - target) <= target * 0.3) return [];
  return [`${what} ${fmtSeconds(sec)}로, 회차 길이 ${fmtSeconds(target)}와 30% 넘게 차이 납니다. 이대로 승인해도 됩니다.`];
}

function epProgress(d: EpisodeData): EpisodeData {
  const through = EP_STAGES.findIndex((st) => !d.approved[st]);
  const done = through < 0 ? EP_STAGES.length - 1 : through - 1;
  return { ...d, approvedThrough: done, currentStep: Math.min(EP_STAGES.length - 1, done + 1) };
}
export function approveEpStage(d: EpisodeData, stage: EpStage, seriesMark: string): EpisodeData {
  return epProgress({ ...d, approved: { ...d.approved, [stage]: epBasis(d, stage, seriesMark) } });
}
/** `board`: the 콘티 and its dummies — changing them re-opens nothing. */
export function editEpStage(d: EpisodeData, stage: EpStage | "board", fn: (d: EpisodeData) => EpisodeData): EpisodeData {
  const next = fn(d);
  if (stage === "board") return next;
  return epProgress(next.approved[stage] ? { ...next, approved: { ...next.approved, [stage]: "" } } : next);
}

/** A sequence is one generated clip: consecutive shots of a scene, at most this long and this many. */
export const SEQ_MAX_SECONDS = 15;
export const SEQ_MAX_SHOTS = 6;
/** The ids of a scene's sequences (each is its first shot's id) — the same grouping as acting.ts `sequencesOf`. */
export function sceneSeqIds(sc: Scene): string[] {
  const out: string[] = [];
  let n = 0;
  let sec = 0;
  for (const sh of sc.shots) {
    if (!out.length || sh.seqBreak || n >= SEQ_MAX_SHOTS || sec + sh.seconds > SEQ_MAX_SECONDS + 0.001) {
      out.push(sh.id);
      n = 1;
      sec = sh.seconds;
    } else {
      n++;
      sec += sh.seconds;
    }
  }
  return out;
}

/** 테이크 추가: a finished clip goes to its sequence; the first one is picked. */
export function addTake(d: EpisodeData, sceneId: string, seqId: string, made: z.input<typeof TakeSchema>): EpisodeData {
  const take = TakeSchema.parse(made);
  return {
    ...d,
    scenes: d.scenes.map((sc) => {
      if (sc.id !== sceneId) return sc;
      const c = sc.clips[seqId] ?? NO_CLIP;
      if (c.takes.some((t) => t.assetId === take.assetId)) return sc;
      const takes = [...c.takes, take].slice(-MAX_TAKES);
      return { ...sc, clips: { ...sc.clips, [seqId]: { ...c, takes, pick: takes.some((t) => t.assetId === c.pick) ? c.pick : take.assetId } } };
    }),
  };
}
/** 키프레임 추가: a first-frame picture goes to its sequence; the first one is used. */
export function addKey(d: EpisodeData, sceneId: string, seqId: string, assetId: string): EpisodeData {
  return {
    ...d,
    scenes: d.scenes.map((sc) => {
      if (sc.id !== sceneId) return sc;
      const c = sc.clips[seqId] ?? NO_CLIP;
      if (c.keys.includes(assetId)) return sc;
      const keys = [...c.keys, assetId].slice(-MAX_KEYS);
      return { ...sc, clips: { ...sc.clips, [seqId]: { ...c, keys, key: c.key && keys.includes(c.key) ? c.key : c.keys.length ? c.key : assetId } } };
    }),
  };
}

/** The picked clips of the episode, in order. */
export function pickedClips(d: EpisodeData): { sceneIndex: number; seqId: string; assetId: string }[] {
  return d.scenes.flatMap((sc, i) => sceneSeqIds(sc).flatMap((id) => (sc.clips[id]?.pick ? [{ sceneIndex: i, seqId: id, assetId: sc.clips[id].pick }] : [])));
}

/** Which kind of document a stored row is (older rows, the scene-acting ones, have no `schema`). */
export function docKind(raw: unknown): "series" | "episode" | "source" | "scene" {
  const k = (raw as { schema?: unknown } | null)?.schema;
  return k === "series" || k === "episode" || k === "source" ? k : "scene";
}

// ───────────────────────── 비주얼: pictures arriving from the picture model ─────────────────────────

const front = (list: string[], id: string, max: number) => [id, ...list.filter((x) => x !== id)].slice(0, max);

/** A style sample was drawn: it joins the candidates, and is adopted when no sample is adopted yet. */
export function addStyleSample(d: SeriesData, assetId: string): SeriesData {
  const candidates = front(d.style.candidates, assetId, MAX_CANDIDATES);
  if (d.style.sampleAssetId) return { ...d, style: { ...d.style, candidates } };
  return editStage(d, "style", (x) => ({ ...x, style: { ...x.style, candidates, sampleAssetId: assetId } }));
}

/**
 * A character picture was drawn (`sheet`: a turnaround sheet). It joins that character's candidates, and fills the
 * 기준 그림 (or the sheet) when that is still empty. A character deleted meanwhile: nothing changes.
 */
export function addCharacterPicture(d: SeriesData, characterId: string, assetId: string, sheet: boolean): SeriesData {
  const c = d.characters.find((x) => x.id === characterId);
  if (!c) return d;
  const images = front(c.images, assetId, MAX_CANDIDATES);
  const adopt = sheet ? !c.sheetAssetId : !c.imageAssetId;
  const put = (x: SeriesData, p: Partial<Character>) => ({ ...x, characters: x.characters.map((k) => (k.id === characterId ? { ...k, ...p } : k)) });
  if (!adopt) return put(d, { images });
  return editStage(d, "characters", (x) => put(x, { images, ...(sheet ? { sheetAssetId: assetId } : { imageAssetId: assetId }) }));
}

/** A look's sheet was drawn: a candidate of that look, and its sheet when it has none yet. */
export function addLookPicture(d: SeriesData, characterId: string, lookId: string, assetId: string): SeriesData {
  const look = d.characters.find((x) => x.id === characterId)?.looks.find((l) => l.id === lookId);
  if (!look) return d;
  const put = (x: SeriesData, p: Partial<Look>) => ({ ...x, characters: x.characters.map((c) => (c.id === characterId ? { ...c, looks: c.looks.map((l) => (l.id === lookId ? { ...l, ...p } : l)) } : c)) });
  const images = front(look.images, assetId, MAX_CANDIDATES);
  if (look.sheetAssetId) return put(d, { images });
  return editStage(d, "characters", (x) => put(x, { images, sheetAssetId: assetId }));
}

/** The looks a shot shows of one character: the one it has, and — when it changes on screen — the one it starts in. `null` is the base design. */
export function shotLooks(c: Character, sh: Pick<Shot, "looks" | "lookFrom">): { look: Look | null; from: Look | null | undefined } {
  const find = (id: string | undefined) => c.looks.find((l) => l.id === id) ?? null;
  const look = find(sh.looks[c.id]);
  const fromId = sh.lookFrom[c.id];
  const from = fromId ? find(fromId) : undefined;
  // "changes" from a look into the same look is no change
  return { look, from: from === undefined || from === look ? undefined : from };
}

/**
 * A shot's look of one character is set ("" = the base design). A look holds until it changes again, so the shots
 * after it in the scene that still showed the earlier look follow — up to the first one that shows another.
 */
export function setShotLook(shots: Shot[], shotId: string, characterId: string, lookId: string): Shot[] {
  const at = shots.findIndex((sh) => sh.id === shotId);
  if (at < 0) return shots;
  const was = shots[at].looks[characterId] ?? "";
  const put = (sh: Shot): Shot => {
    const looks = { ...sh.looks };
    if (lookId) looks[characterId] = lookId;
    else delete looks[characterId];
    const lookFrom = { ...sh.lookFrom };
    // "changes from X into X" is no change
    if ((lookFrom[characterId] === "base" ? "" : lookFrom[characterId]) === lookId) delete lookFrom[characterId];
    return { ...sh, looks, lookFrom };
  };
  let follow = true;
  return shots.map((sh, i) => {
    if (i < at) return sh;
    if (i === at) return put(sh);
    follow = follow && (sh.looks[characterId] ?? "") === was && !sh.lookFrom[characterId];
    return follow ? put(sh) : sh;
  });
}

/** An asset's picture was drawn: a candidate, and the asset's picture when it has none yet. */
export function addAssetPicture(d: SeriesData, itemId: string, assetId: string): SeriesData {
  if (!d.assets.some((a) => a.id === itemId)) return d;
  return { ...d, assets: d.assets.map((a) => (a.id === itemId ? { ...a, images: front(a.images, assetId, MAX_CANDIDATES), imageAssetId: a.imageAssetId || assetId } : a)) };
}

/** A voice sample was spoken: it replaces the character's earlier sample. */
export function setVoiceSample(d: SeriesData, characterId: string, assetId: string, voiceId: string): SeriesData {
  if (!d.characters.some((c) => c.id === characterId)) return d;
  return { ...d, characters: d.characters.map((c) => (c.id === characterId ? { ...c, voiceSampleAssetId: assetId, voiceSampleOf: voiceId } : c)) };
}

/** The line a voice is tried with when the team wrote none. */
export const defaultVoiceLine = (c: Character) => `안녕, 나는 ${c.name.trim() || "주인공"}. 오늘은 무슨 일이 일어날까?`;

/** Every picture and sound a series points at (to load them with the document). */
export function seriesAssetIds(d: SeriesData): string[] {
  return [
    ...new Set(
      [
        ...d.world.refAssetIds,
        ...d.style.refAssetIds,
        d.style.sampleAssetId,
        ...d.style.candidates,
        ...d.characters.flatMap((c) => [...c.refAssetIds, c.imageAssetId, c.sheetAssetId, ...c.images, c.voiceSampleAssetId, ...c.looks.flatMap((l) => [...l.refAssetIds, l.sheetAssetId, ...l.images])]),
        ...d.assets.flatMap((a) => [...a.refAssetIds, a.imageAssetId, ...a.images]),
        d.sizes.lineupAssetId,
        ...Object.values(d.sizes.of).map((x) => x.assetId),
      ].filter(Boolean),
    ),
  ];
}
