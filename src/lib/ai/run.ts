import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabase/server";
import { readProjectData, dimensionEn, usesConti, castLabel, effectiveText, maxCastFor, MAX_EXPRESSIONS, MAX_PANELS_STORYBOARD, FACING_LABEL, FRAMING_CUT, FRAMING_LABEL, GAZE_LABEL, imageAspectFor, INTENSITY_LABEL, PITCH_LABEL, POSITION_LABEL, showsHands, TILT_LABEL, timelineOrder, type ProjectData } from "@/lib/domain/project";
import {
  ActingOut,
  CharacterOut,
  DialogueOut,
  ExpressionsOut,
  SceneComposeOut,
  StoryboardOut,
  type StoryboardOutT,
  EnglishOut,
  PromptCheckOut,
  SheetCheckOut,
  ActingCheckOut,
  consultSchemaFor,
  type EnglishOutT,
  type JobKind,
  type PromptCheckOutT,
} from "./schemas";
import { ACTION_ORDER_KO, HU_ITEMS_KO } from "@/lib/domain/principles";
import { ACTING_PRINCIPLES, BASE_SYSTEM, STEP_CONTEXT, projectContext, sceneDesignNote, sceneDialogueNote } from "./prompts";
import { buildVideoHandoff } from "@/lib/domain/handoff";
import { estimateScenario } from "@/lib/domain/scenario";
import { CUT_PRINCIPLES_KO, CUT_REVIEW_KO, cutWarnings, hasShotPlan, shotPlanText } from "@/lib/domain/cutting";
import { applyStoryboard } from "@/lib/domain/apply";
import { preRenderCheck } from "@/lib/domain/check";
import { resolveFix } from "@/lib/domain/fixes";
import { buildEnglishSheet } from "@/lib/domain/english";
import { cacheThroughLastImage, consultConversation } from "./cache";
import { aiErrorLog, aiErrorMessage, apiReason, refusedForFallback } from "./errors";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const client = new Anthropic();
/**
 * How long a job's Claude calls may take, all of them and their retries together: 20 s inside the AI route's 300 s
 * (the Vercel Hobby limit, 2026-12-17), so a slow job gets a message instead of being cut off and left "running".
 */
export const CLAUDE_BUDGET_MS = 280_000;

type ImageBlock = Anthropic.Beta.BetaImageBlockParam;
type TextBlock = Anthropic.Beta.BetaTextBlockParam;
type Content = Array<ImageBlock | TextBlock>;

type JobRow = {
  id: string;
  project_id: string;
  kind: JobKind;
  step: number;
  input: { message?: string; instruction?: string; characterId?: string };
  based_on_version: number;
};

/** A stored picture's file (the downscaled preview if present), or null when it is no picture or cannot be read. */
async function imageFile(assetId: string) {
  const sb = supabaseAdmin();
  const { data: asset } = await sb.from("assets").select("storage_path, mime, meta").eq("id", assetId).maybeSingle();
  if (!asset) return null;
  const meta = (asset.meta ?? {}) as { previewPath?: string; previewMime?: string };
  const path = meta.previewPath ?? asset.storage_path;
  const mime: string = meta.previewPath ? meta.previewMime ?? "image/jpeg" : asset.mime;
  if (!mime.startsWith("image/")) return null;
  const { data: file, error } = await sb.storage.from("assets").download(path);
  if (error || !file) return null;
  return { bytes: Buffer.from(await file.arrayBuffer()), mime };
}

/** A stored picture's pixels (RGBA), at most `side` long. */
export async function imagePixels(assetId: string, side: number) {
  const file = await imageFile(assetId);
  if (!file) return null;
  const { data, info } = await sharp(file.bytes).rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { px: new Uint8ClampedArray(data), w: info.width, h: info.height };
}

/** Load an asset image as a base64 block. */
async function imageBlock(assetId: string | null | undefined, label: string, maxSide = 1568): Promise<Content> {
  const file = assetId ? await imageFile(assetId) : null;
  if (!file) return [];
  let { bytes, mime }: { bytes: Buffer; mime: string } = file;
  // Claude takes images up to 5 MB in jpeg/png/webp/gif; an original with no preview (a big PNG, a format the
  // browser could not preview) is shrunk here to a 1568 px long side, which is all the model uses anyway
  // background/mood references are read at a smaller size (fewer image tokens: a faster answer); characters keep full detail
  const small = maxSide < 1568 ? await sharp(bytes).metadata().then((m) => Math.max(m.width ?? 0, m.height ?? 0) > maxSide).catch(() => false) : false;
  if (small || bytes.length > 3_500_000 || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime)) {
    try {
      bytes = await sharp(bytes).rotate().resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      mime = "image/jpeg";
    } catch {
      return [];
    }
  }
  return [
    { type: "text", text: label },
    { type: "image", source: { type: "base64", media_type: mime as "image/jpeg", data: bytes.toString("base64") } },
  ];
}

/** Several images at once, kept in the given order. */
export async function imageBlocks(items: { assetId: string | null | undefined; label: string }[], maxSide?: number): Promise<Content> {
  return (await Promise.all(items.map((x) => imageBlock(x.assetId, x.label, maxSide)))).flat();
}

/** The scene drawing (the whole cast together), labelled with who stands where. */
async function castImages(data: ProjectData): Promise<Content> {
  const multi = data.cast.length > 1;
  return imageBlock(
    data.baseAssetId,
    multi
      ? `[장면 기준 그림 — 출연진 ${data.cast.length}명이 함께 있음: ${data.cast.map((c, i) => `인물 ${i + 1} ${castLabel(data, c.id)}(화면 ${POSITION_LABEL[c.position]})`).join(", ")}]`
      : "[기본 그림 — 캐릭터의 기준]",
  );
}

/** Each character's own design sheet, labelled so the model ties the picture to the name. */
async function characterSheets(data: ProjectData): Promise<Content> {
  return imageBlocks(
    data.cast.map((c, i) => ({
      assetId: c.refAssetId,
      label: `[인물 ${i + 1} ${castLabel(data, c.id)}의 설정화 — 이 그림 속 인물이 ${c.name.trim() || `인물 ${i + 1}`}입니다. 머리·눈·피부·의상·장신구·체형의 기준]`,
    })),
  );
}

/** Each expression's own image, labelled with its number (falls back to the legacy single sheet). */
async function expressionImages(data: ProjectData): Promise<Content> {
  // 콘티 방식: the panels are the rough sketches
  if (usesConti(data))
    return imageBlocks(data.expressions.map((e, i) => ({ assetId: e.sketchAssetId, label: `[${i + 1}번 컷 러프 콘티 — ${e.emotion || "제목 없음"}]` })));
  const out = await imageBlocks(
    data.expressions.map((e, i) => ({
      assetId: e.imageAssetId,
      label: `[표정 ${i + 1} 그림 — ${data.cast.length > 1 ? `${castLabel(data, e.characterId)}: ` : ""}${e.emotion || "감정 미정"}]`,
    })),
  );
  if (!out.length && data.expressionSetup.sheetAssetId)
    return imageBlock(data.expressionSetup.sheetAssetId, "[표정 시트 — 칸은 왼쪽부터 표정 1, 2, …]");
  return out;
}

export async function callClaude<S extends z.ZodType>(
  schema: S,
  system: string,
  messages: Anthropic.Beta.BetaMessageParam[],
  effort: "low" | "medium" | "high" = "high",
  /** the job's deadline (epoch ms): every call of one job shares the route's time */
  deadline = Date.now() + CLAUDE_BUDGET_MS,
) {
  const left = () => Math.max(1000, deadline - Date.now());
  const send = (eff: "low" | "medium" | "high", maxTokens: number, withFallback: boolean) =>
    client.beta.messages.parse(
      {
        model: MODEL,
        // reasoning counts toward this: a 12-panel storyboard with continuity states needs room
        max_tokens: maxTokens,
        system,
        messages,
        output_config: { effort: eff, format: betaZodOutputFormat(schema) },
        // If a safety classifier declines, retry on Anthropic's recommended fallback model.
        ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      // an explicit timeout lets a non-streaming request use the larger budget; the signal also ends the SDK's own
      // retries at the deadline
      { timeout: left(), signal: AbortSignal.timeout(left()) },
    );
  const once = (eff: "low" | "medium" | "high", maxTokens: number) =>
    send(eff, maxTokens, true).catch((e: unknown) => {
      // the fallback is optional: when the API refuses its header or its field (a beta retired or not enabled for
      // the organization, a model without one), the same request goes once more without it
      if (!refusedForFallback(e)) throw e;
      console.warn(`[ai] the request was refused for its fallback (${apiReason(e as { message?: string })}); sent again without it`);
      return send(eff, maxTokens, false);
    });
  // An answer cut off at the budget comes back as unfinished JSON (the SDK fails to parse it, or reports max_tokens).
  const cutOff = (e: unknown) => e instanceof Error && /Failed to parse structured output|Unterminated string|Unexpected end of JSON/i.test(e.message);
  const TOO_LONG = "응답이 너무 길어 중간에 끊겼습니다. 컷 수를 줄이거나 시나리오를 나눠 다시 시도해주세요.";
  // the deadline passed: the request's own timeout, or the signal ending a retry
  const slow = (e: unknown) => e instanceof Anthropic.APIConnectionTimeoutError || e instanceof Anthropic.APIUserAbortError;
  const TOO_SLOW = "AI 답이 시간 안에 끝나지 않아 멈췄습니다. 컷 수를 줄이거나 시나리오를 나눠 다시 시도해주세요.";
  const named = (e: unknown) => (cutOff(e) ? new Error(TOO_LONG) : slow(e) ? new Error(TOO_SLOW) : e);
  let res: Awaited<ReturnType<typeof once>>;
  try {
    res = await once(effort, 40000);
    if (res.stop_reason === "max_tokens") throw new Error("Failed to parse structured output: max_tokens");
  } catch (e) {
    // one more try with less reasoning (more of the budget left for the answer), while a minute is left
    if (!cutOff(e) || deadline - Date.now() < 60_000) throw named(e);
    try {
      res = await once(effort === "high" ? "medium" : "low", 40000);
    } catch (e2) {
      throw named(e2);
    }
  }
  if (res.stop_reason === "refusal") {
    throw new Error("AI가 이 요청을 처리하지 않았습니다. 요청 내용을 바꿔 다시 시도해주세요.");
  }
  if (res.stop_reason === "max_tokens") throw new Error(TOO_LONG);
  if (!res.parsed_output) throw new Error("AI 응답 형식을 읽지 못했습니다. 다시 시도해주세요.");
  // input_tokens is only the part not served from the cache; keep the whole prompt size as "input".
  const cacheRead = res.usage.cache_read_input_tokens ?? 0;
  const cacheWrite = res.usage.cache_creation_input_tokens ?? 0;
  return {
    output: res.parsed_output as z.infer<S>,
    usage: { input: res.usage.input_tokens + cacheRead + cacheWrite, output: res.usage.output_tokens, cacheRead, cacheWrite, model: res.model },
  };
}

/** What the AI should do with arms and hands for the chosen shot size. */
/** The expressions are moments of ONE shot: consecutive ones must be reachable from each other. */
const CONTINUITY_NOTE =
  `표정들은 컷 없이 이어지는 하나의 쇼트 속 순간들입니다(표정 1 → 2 → 3 … 순서로 이어짐). 서 있는 위치·하체 자세·카메라 거리는 모든 표정에서 같게 두고, ` +
  `얼굴·몸 방향은 이웃한 표정끼리 한 단계씩만 바뀌도록(예: 정면 → 3/4, 3/4 → 옆) 설계하세요. ` +
  // Facial Acting Studio 2026-11-24: no symmetric there-and-back of the head across the expressions
  `방향을 두 값 사이에서 번갈아 두지 마세요(3/4 → 정면 → 3/4 → 정면, 기울임 오른쪽 → 왼쪽 → 오른쪽 같은 왕복): 한 번 옮긴 고개는 다음 표정에서 그 자리에 머물거나 같은 쪽으로 더 가고, 되돌아와야 하면 턱 높이나 기울임이 앞과 다른 자리로 갑니다. 앞 표정의 손 위치에서 몇 박자 안에 옮겨 갈 수 있는 동작으로 이어 주고, ` +
  `완전히 다른 전신 포즈로 갑자기 바뀌지 않게 하세요.`;

/**
 * The acting rules of Facial Acting Studio that hold in any mode (2026-11-25), for the storyboard design and
 * its acting plan: two speeds of a change of face, a calm head with the body carrying the size, no there-and-back
 * of eyes and head, the same hand carrying on. The face is not designed part by part in a storyboard.
 */
const STORY_ACTING_NOTE =
  `인물의 표정은 언제나 아주 천천히 바뀌게 쓰세요(얼굴이 한 부분씩 눈 → 눈썹·눈꺼풀 → 입 순서로, 2초쯤). 스냅(몇 프레임 만에 확 바뀜)은 쓰지 않습니다. 중간 속도로 스르르 바뀌면 얼굴이 녹듯 바뀝니다(모핑). 깨달음·충격·분노·결심처럼 급한 감정의 세기는 표정이 바뀐 뒤의 크고 분명한 몸 동작(어깨가 들림, 상체가 쏠림, 팔이 움직임)으로 내세요. ` +
  `고개와 머리카락은 차분하게 두고 연기의 크기는 어깨·상체·팔이 맡게 하세요(숨·깜빡임·시선만으로 컷을 채우지 않음). ` +
  `시선과 고개가 갔다가 같은 자리로 되돌아오는 왕복(렌즈 → 옆 → 렌즈, 왼쪽 → 오른쪽 → 왼쪽)은 쓰지 말고, 한 번 옮긴 시선·고개는 그 자리에 머물거나 다른 곳으로 더 나아가게 하세요. ` +
  `한 손이 하던 일은 다음 컷에서도 그 손이 이어 가고, 두 팔의 자세를 좌우로 맞바꾼 거울 자세는 쓰지 않습니다.`;

/** The field guide's per-beat rule for the character-by-character design. */
const PRINCIPLE_NOTE =
  `principles: 표정마다 그 순간에 가장 중요한 애니메이션 원칙 2~3개를 고르세요(8개를 한꺼번에 넣지 않음). 큰 동작 없이 감정이 바뀌는 표정은 보통 timing(읽을 시간)·staging(눈과 입이 보이게)·follow_through(눈 → 고개 → 몸이 시차를 두고 따라감). ` +
  `고른 원칙이 notes·gesture에 실제 움직임으로 드러나게 쓰세요(눈·고개·몸이 동시에 돌지 않게, 숨을 내쉬며 눈썹과 어깨가 풀림 같은 순서). '자연스럽게'처럼 모호한 말 대신 부위와 순서를 쓰세요.\n` +
  `구도(팀 규칙): 좌우가 거울처럼 같은 정면 얼굴과, 그 얼굴로 렌즈를 똑바로 보는 것은 쓰지 않습니다. facing을 front로 둘 때도 고개를 조금 돌리거나 기울여(tilt·pitch) 얼굴이 비대칭으로 읽히게 하고, 관객을 볼 때는 그 돌린 고개에서 보게 하세요.\n` +
  `진행 중인 행동(먹기·마시기·담배·소품 만지기)이 있으면 표정이 바뀌는 동안에도 이어 가게 notes·gesture에 쓰세요: 반응은 그 위에 겹쳐 일어나고(눈 → 눈썹 → 고개) 끝나면 다시 그 행동으로(예: '면을 씹던 채로 눈이 커짐').`;

/** Facial Acting Studio 2026-11-24: without its side, a one-sided feature flips when the head turns the other way. */
const ONE_SIDED_NOTE =
  `- 한쪽에만 있는 장식·마크·가르마·땋은 머리·문신·팔 장신구는 어느 쪽에 있는지 locks에 꼭 적으세요: 캐릭터 본인 기준과 그림의 화면 기준을 함께(예: '캐릭터 본인의 왼쪽 관자놀이(그림의 화면 오른쪽)'). 정면·3/4 그림에서 캐릭터 본인의 왼쪽은 화면 오른쪽입니다. 반대쪽에도 있는지 모르면 그것만 questions에 남기고, 보이는 쪽은 locks에 적습니다(쪽이 빠지면 고개를 반대로 돌린 그림이 좌우로 뒤집혀 나옵니다).\n`;

function gestureNote(data: ProjectData) {
  const f = data.expressionSetup.framing;
  const multi = data.cast.length > 1;
  const head =
    `표정 그림 구도: ${FRAMING_LABEL[f]} — ${FRAMING_CUT[f]}, ${imageAspectFor(data)}. ${CONTINUITY_NOTE}` +
    (multi ? ` 여러 인물 장면이라 인물마다 화면 위치가 고정됩니다. 연기하는 인물의 방향과 시선은 상대 인물이 있는 쪽을 기준으로 정하세요. gesture는 연기하는 인물의 동작입니다.` : "");
  if (!showsHands(f))
    return `${head} 팔·손은 화면에 보이지 않으니 gesture는 빈 문자열로 두고, 얼굴 근육·시선·고개로 감정을 표현하세요.\n${PRINCIPLE_NOTE}`;
  const where =
    f === "bust"
      ? `손은 가슴선 위 화면 안에 들어와야 보입니다. 얼굴·턱·입가·뺨·가슴·머리카락 근처의 동작이 좋습니다 (예: 손끝으로 입을 가림, 주먹을 턱 아래 쥠, 땋은 머리를 만지작거림, 손을 가슴에 얹음, 검지로 관객을 가리킴, 손바닥을 펴서 막는 시늉). 팔을 내미는 동작은 팔꿈치를 굽혀 손이 가슴 앞 화면 안에 머물게 하세요(팔을 쭉 뻗으면 그림이 허리까지 보이는 넓은 구도로 바뀝니다).`
      : `허리 위 상반신 전체로 읽히는 동작이 좋습니다 (예: 팔짱, 허리에 손, 어깨를 으쓱하며 두 손바닥을 펼침, 한 손으로 뒷머리를 긁음, 두 손을 앞에 모음, 자기 몸을 감싸 안음, 손가락으로 가리킴).`;
  return (
    `${head} gesture에는 이 표정의 감정이 몸으로도 읽히도록 팔·손·어깨 동작을 구체적으로 쓰세요 (어느 손이 어디에, 손 모양, 팔 위치, 어깨). ${where} ` +
    `표정마다 서로 다른 동작으로 하고, 팔을 그냥 내린 밋밋한 자세는 피하세요. 얼굴·몸 방향(facing, body)과 맞추고 의상·장신구와 어울리게 하며, 손가락이 복잡하게 얽히는 동작은 피하세요.\n${PRINCIPLE_NOTE}`
  );
}

/**
 * How the acting part of 영어 정리 is written in the character-by-character mode: Facial Acting Studio's
 * instructions as of 2026-11-25, with its `state` called `mood` here.
 */
const ACTING_ENGLISH_NOTE =
  `- 표정 사이는 사람의 관절을 따라 움직입니다: 고개는 목에서 돌고 어깨가 뒤따름, 팔은 어깨 → 팔꿈치 → 손목 차례로 한 길로 움직이고 손은 화면 안에 보인 채 이동. 손이 얼굴로 가거나 몸이 돌아서는 큰 변화는 0.5~1초쯤 걸립니다. 의상은 몸에 걸친 한 벌 그대로 따라옵니다. 관객을 가리키는 손은 팔 길이에서 몸과 같은 깊이에 둡니다.\n` +
  `- change는 이 구간으로 넘어오는 표정 변화의 속도이며 언제나 'slow'입니다(아주 천천히, 2초쯤 얼굴이 한 부분씩 눈 → 눈썹·눈꺼풀 → 입 순서로, 몸도 함께 흘러감). 스냅은 쓰지 않습니다(설계의 '다음 표정으로'에 스냅·빠르게라고 적혀 있어도 천천히로 씁니다). 중간 속도로 스르르 바뀌면 얼굴이 녹듯 바뀌는 모핑이 생깁니다. 영상의 첫 구간은 빈 문자열. action의 첫머리(넘어오는 동작)도 천천히 쓰세요('Slowly, over a long breath, …'). 깨달음·충격·분노·결심·말을 끊는 순간처럼 급한 감정은, 표정이 바뀐 뒤의 크고 분명한 몸 동작으로 세기를 냅니다(예: 'Slowly her brows draw down and her lids narrow; once the change lands, her shoulders jerk back and her fist closes'). 고개를 크게 휘두르거나 지나쳤다 되돌아오는 동작, 날리는 머리카락은 쓰지 마세요.\n` +
  `- 표정 사이의 연결은 팀의 애니메이션 8원칙을 따릅니다. action 첫머리의 넘어오는 동작에: ① 예고(안티시페이션): 눈이나 숨이 먼저 바뀔 것을 알림 ② 포즈 투 포즈: 앞 표정과 새 표정 사이의 연기를 부위별로 차례로('her brows release, she exhales, then the mouth corners rise') ③ 슬로우 인·아웃: 앞 표정에서 천천히 빠져나와 새 표정에 천천히 들어앉음 ④ 팔로우 스루: 큰 몸 동작 뒤에는 장신구·머리카락 끝이 한 번 흔들리고 멈춤(몸이나 머리카락 덩어리가 지나쳤다 되돌아오지 않음) ⑤ 타이밍: 바뀐 표정이 한 호흡 머물러 읽힌 뒤 다음 동작.\n` +
  `연기 쪽 항목(mood·signs·facework·change·trigger·action·hold·result와 scene·eyeline·frameZero·weight·heavy·light)은 감정을 주인공으로 씁니다(영상 연기 제작에서 효과가 확인된 방식).\n` +
  `- 표정마다 감정 상태 하나: mood는 상태 이름(영어 대문자 1~3단어), signs는 그 상태의 눈썹·이마·눈·몸의 표시. 상태가 바뀔 때마다 계기(trigger)가 있어야 합니다(원인 → 반응). 상황 설정과 대사 뜻에서 찾으세요.\n` +
  `- action은 그 구간의 연기를 순서대로 씁니다. 앞 상태에서 넘어오는 몸의 동작(숨, 깜빡임, 고개 돌림)으로 시작해 눈이 먼저, 그다음 고개, 그다음 몸. 감정이 바뀌는 순간의 동작은 분명하고 크게 씁니다(어깨가 들리고 상체가 기울고 팔이 움직임. 고개 각도와 머리카락은 차분하게 둡니다). 멈춤은 대사 사이나 감정 정점처럼 필요한 곳에만 두고, 손의 작은 일(엄지로 끈을 문지름 등)은 무빙 홀드나 긴 멈춤에서만 씁니다. 한 상태가 3초 이상 이어지는 구간은 그 안에서도 몸이 크게 한 번 움직이는 순간을 넣습니다(무너질 듯 흔들림, 고개가 떨어짐, 무게 중심이 옮겨감 등). 숨·깜빡임만으로 채우지 않습니다(감정 정점의 무빙 홀드는 예외). 첫 구간은 0초부터 이미 움직이는 중입니다. action은 220자 이내로, 핵심 동작만 씁니다(영상 프롬프트 길이 한도). 구간마다 action에 숨(대사 전 들이쉼, 말끝 내쉼, 숨에 오르내리는 어깨)과 깜빡임, 그리고 고개와 따로 움직이는 눈동자(고개는 그대로 두고 눈만 흘끗 봤다 돌아오기, 아래로 떨궜다 올리기)를 한 번 이상 넣습니다.\n` +
  `- 이런 디테일을 action에 글자로 쓰세요(일반적인 동작 설명 대신): 눈이 먼저 닿은 뒤 따라오는 몸('her eyes reach Sharhwina first; once they land, her chin rises'), 고개와 어깨가 시선을 차례로 따라감('her head, then her shoulders, follow the look to screen right'), 흔들리는 시선('her gaze wavers'), 이름·힘준 말 직후 걸리는 숨('right after "Mīka'el" her breath catches once'), 말이 끝난 뒤의 작은 반응('only after the last vowel of "-ma" has fully sounded does her lower lip tremble once'). 구간마다 이 중 둘 이상.\n` +
  `- facework는 이 구간의 얼굴 근육을 네 부분으로 따로 씁니다: 'brows: …; lids: …; eyes: …; cheeks: …'. 눈썹은 안쪽·꼬리·좌우 높이, 눈꺼풀은 위·아래와 좌우의 열림·힘, 눈동자는 어디를 보고 언제 옮기는지(고개와 따로), 볼은 올라감·굳음·떨림과 좌우. 언제 바뀌는지(on "원문 단어", after the line)와 크기(보이는 말)까지, 200자 이내. 얼굴 근육은 facework에만 쓰고 action에는 몸·고개·시선·숨의 순서를 씁니다(겹치지 않게). 예: 'brows: inner ends lift, screen-left higher; lids: lower lids tense, screen-right narrower; eyes: fixed low left, slide alone to the lens on "Ul"; cheeks: the near-jaw cheek firms, softens after the line'.\n` +
  `- action의 첫머리에 이 구간의 의도(상대에게 바라는 것)를 짧은 영어 구로 밝힙니다(예: 'To halt the story, …', 'Cutting him down, …'). 손짓·고갯짓에는 말없이 전하는 뜻을 짧게 붙입니다(as if to halt them, a rewind roll of the hand, a pointed nod: 'right there'). 동작에는 인물의 태도를 나타내는 말(calmly, lazily, unbothered, eagerly, hesitantly)을 붙이되 전체 속도는 바꾸지 않습니다.\n` +
  `- 대사가 있는 구간은 action의 핵심 동작(손짓, 시선 옮김, 고개 끄덕임, 눈 굴림, 눈썹)을 대사의 특정 단어에 묶으세요: on "단어" … 처럼, 대사 원문의 단어나 짧은 구를 글자 그대로 따옴표로(번역하지 않음). 한 구간에 1~3개, 대사 순서대로. 힘주어 말하는 단어가 있으면 그 단어에서 동작이 일어나게 하세요(예: on "wait, wait" both palms rise to halt; on "HER" her eyes and a nod go to screen left).\n` +
  `- 하던 동작(잔을 든 채, 먹던 중, 담배 등)은 감정이 바뀌는 동안에도 이어집니다: 'all while still holding the cup'처럼 쓰세요.\n` +
  `- 대사가 없는 구간에서 한숨·숨·짧은 웃음·콧소리처럼 말이 아닌 소리가 연기에 있으면 action에 그 소리를 쓰세요(말은 하지 않음).\n` +
  `- 대사나 연기가 바람·비·폭발·소리처럼 화면에 없는 것을 말하거나 흉내 내면, 그것이 실제로 일어나지 않는 모습을 보이는 결과로 쓰세요(예: 'her hair hangs still; the wind is only in her voice').\n` +
  `- delivery에는 소리 크기를 꼭 쓰세요(whisper, low, normal, raised 중 하나). 느낌표가 있어도 조용한 대사면 whisper·low로, 힘주는 단어가 있으면 stress on "원문 단어".\n` +
  `- 구도: 얼굴은 좌우 대칭인 정면이 되지 않습니다. action·hold·result·frameZero·eyeline·transition·trigger에서 관객(렌즈)을 보는 순간도 살짝 돌린 고개에서 보는 것으로 쓰세요(from a slightly turned head). 기울였던 고개가 돌아오는 순간도 돌린 채로 쓰세요(her head comes back up, still turned slightly to one side). 고개를 정면으로 바로 세우거나 렌즈 쪽으로 똑바로 돌리는 말(her head straightens, straightens her head, faces the viewer, squares up to the lens, stares straight into the lens)은 쓰지 마세요. 영상이 좌우 대칭 정면 자세로 바뀝니다.\n` +
  `- 왕관·보석·장신구가 빛나는 말(glint, gleam, glimmer, glow, shine, shimmer, sparkle, twinkle, catch the light)은 쓰지 마세요. 영상 모델이 빛 효과로 그립니다. 장신구는 흔들림·부딪힘·자리 잡음(swing, sway, tap, settle)으로만 씁니다.\n` +
  `- 양쪽 눈·눈썹은 거울처럼 같지 않습니다. face·signs·action에 좌우 차이를 화면 기준으로 쓰세요(예: the screen-left brow lifts while the screen-right brow presses down, the screen-right lids narrow). 한쪽이 앞서고 다른 쪽이 따라옵니다. 차이의 크기는 그 표정의 방향을 따릅니다: 방향이 '정면'이면 아주 조금만(the screen-left brow a touch higher), 3/4·옆 각도이거나 한쪽 감정(비웃음·경멸·의심)일 때만 분명하게. 정면에서 좌우가 크게 다르면 어색합니다. 눈은 눈꺼풀 모양으로 크게 뜨거나 좁히고, 두 눈은 같은 곳을 봅니다.\n` +
  `- 입도 거울처럼 같지 않게, 그러나 어색하지 않게: 눈썹·눈이 앞서는 쪽의 입꼬리와 볼만 조금(예: the screen-left mouth corner and cheek tighten). 대사 입 모양과 턱은 가운데 그대로. 비웃음·경멸·능청·의심 같은 한쪽 감정은 분명하게, 기쁨·놀람·두려움·크게 웃음은 아주 조금만. 얼굴의 긴장은 목·어깨까지 이어집니다(body·action에, 예: the screen-left shoulder rises a little).\n` +
  `- 고개는 차분히, 몸은 크게: 왕복을 빼더라도 구간을 숨·깜빡임·시선만으로 채우지 마세요. 구간마다 어깨·상체 기울임·팔의 크고 분명한 몸 동작을 하나 쓰세요(예: 'her shoulders drop and her torso leans in', 'she draws her shoulders back and her chest opens'). 고개 각도와 머리카락만 차분하게 둡니다.\n` +
  `- 어느 손인지는 설계의 '팔·손' 글이 정합니다. body·frameZero·action·hold·result의 손(screen-left hand / screen-right hand)은 설계에 적힌 화면 기준의 손 그대로 쓰세요. 표정 그림이 설계와 다른 손으로 그려져 있어도 설계의 손을 씁니다(그 그림은 다시 그립니다). 이웃한 구간에서 두 팔의 역할을 맞바꾸는 동작('her right hand sinks as the other rises to her heart')은 설계에 손을 바꾼다고 적혀 있을 때만 쓰고, 그 밖에는 같은 손이 이어서 움직입니다.\n` +
  `- 시선과 고개의 왕복을 쓰지 마세요: 'her eyes dip, rise', 'a glance away and back', 'she leans right and back', 'her head turns and returns'처럼 갔다가 같은 자리로 돌아오는 동작, 좌우로 번갈아 가는 동작, 구간마다 같은 눈 동작이 되풀이되는 것(action·facework·hold·eyeline 모두). 눈·고개가 옮겨 가면 그 자리에 머물거나 다른 곳으로 가고, 돌아와야 하면 다른 높이·기울임에 다른 박자로 닿게 쓰세요(예: 'her eyes drop to her hand and stay; on "me" they lift, slower, to just beside the lens'). 설계 글에 그런 왕복이 여러 번 적혀 있어도 영상 전체에서 한 번만 살리고 나머지는 머무는 시선·고개로 줄여 쓰세요.\n` +
  `- hold는 감정이 가장 높은 구간 하나에만: 포즈는 멈추고 숨·어깨·눈만 움직이는 무빙 홀드. result는 마지막 구간에만: 끝 자세와 시선.\n` +
  `- 눈은 자연스러운 크기로 둡니다. 놀람도 조금만 커집니다. 동작이 크면 크다고, 작으면 작다고 분명히 쓰세요.\n` +
  `- eyeline은 시선의 길과 양(오래 머무는 곳, 옮기는 순간, 고개와 따로 눈만 옮기는 순간)을 화면 기준(screen left/right)으로 한 문장에. 각 표정의 '시선' 값을 따르세요.\n` +
  `- 방향에 '팀이 직접 정함'이 붙은 표정은 그 방향(얼굴·고개 위아래·기울임·시선)이 설계 글의 고개·시선 문장보다 우선입니다. 설계 글과 다르면 action·hold·result·frameZero·eyeline을 방향 값대로 쓰세요(그 표정 그림도 이 방향으로 그려졌습니다).\n` +
  `- scene은 상황 설정을 2~3문장으로: 무슨 일인지, 이 숏에서 생겨나는 감정(무게감·속도는 앱이 정하니 쓰지 마세요). frameZero는 첫 프레임의 자세와 손 위치.\n` +
  `- weight는 몸의 무게를 동사로(어깨가 처진다, 손이 무겁게 내려앉는다). heavy·light는 몸 다음에 따라오는 이 캐릭터의 무거운 것(머리카락 덩어리, 땋은 머리, 망토)과 가벼운 것(귀걸이, 잔머리, 끈).\n` +
  `- "never", "no" 같은 금지 표현 대신 보이는 결과를 긍정문으로 쓰세요. 배율·초 같은 숫자는 쓰지 마세요. 금지 문장이 많을수록 연기가 작아집니다.\n` +
  `- 속도는 실제 그대로입니다. 설계에 없는 빠르기(quick, fast, rapid 등)를 더하지 마세요. 설계가 빠른 동작이라고 한 곳만 그대로 옮기세요(무게감은 앱이 제약사항에서 따로 정합니다).\n`;

function refGridNote(data: ProjectData) {
  const s = data.expressionSetup;
  return `표정 참고 시트는 가로 ${s.refColumns}칸 × 세로 ${s.refRows}줄 격자입니다. 칸 번호는 왼쪽→오른쪽, 위→아래 순서로 1부터 셉니다.`;
}

async function buildRequest(job: JobRow, data: ProjectData) {
  const ctx = projectContext(data, job.step);
  const extra = job.input.instruction?.trim() ? `\n\n추가 요청: ${job.input.instruction.trim()}` : "";
  // loaded only by the jobs that send it, in parallel with their other images
  const baseImage = () => castImages(data);
  const multi = data.cast.length > 1;

  switch (job.kind) {
    case "compose_scene": {
      // the scenario is the source; the scene picture, extra references and each character's material help when there
      const scenario = data.expressionSetup.scene.trim();
      if (!scenario && !data.baseAssetId) throw new Error("먼저 씬 시놉시스·시나리오를 쓰거나 장면 기준 그림을 올리세요.");
      const [base, refs, people] = await Promise.all([
        data.baseAssetId ? castImages(data) : Promise.resolve([] as Content),
        imageBlocks(data.designRefAssetIds.map((id) => ({ assetId: id, label: "[추가 참고 그림 — 배경·건축·소품·문양·분위기 참고]" })), 1024),
        characterSheets(data),
      ]);
      const pictured = data.cast.flatMap((c, i) => (c.refAssetId ? [`인물 ${i + 1} ${castLabel(data, c.id)}`] : []));
      // the team's answers to earlier confirmation questions are decisions: applied, never asked again
      const allQ = data.cast.flatMap((c) => c.questions);
      const answeredQ = allQ.filter((q) => q.answer.trim());
      const openQ = allQ.filter((q) => !q.answer.trim());
      const max = maxCastFor(data.mode);
      const notes = data.cast
        .map((c, i) =>
          [c.name, c.locks, c.appearance, c.outfit].some((x) => x.trim())
            ? `인물 ${i + 1} ${castLabel(data, c.id)} — 특징: ${c.locks || "(없음)"} / 외형: ${c.appearance || "(없음)"} / 의상: ${c.outfit || "(없음)"}`
            : "",
        )
        .filter(Boolean)
        .join("\n");
      return {
        schema: SceneComposeOut,
        content: [
          ...people,
          ...base,
          ...refs,
          {
            type: "text",
            text:
              `아래 씬 시놉시스·시나리오로 이 장면을 구성하세요. 결과는 그림·영상 생성의 기준이 됩니다.\n` +
              `- characters: 대사를 하거나 이름으로 불리는 주요 인물만, 최대 ${max}명(${data.mode === "storyboard" ? "스토리보드 방식" : "인물별 연기 방식"}). 그 밖의 사람들은 extras에 무리로 적으세요.\n` +
              `- 인물마다 그림 모델이 같은 인물을 계속 그릴 수 있게 locks(구별되는 식별 요소부터), appearance, outfit을 구체적으로.\n` +
              (pictured.length
                ? `- ${pictured.join(", ")}은(는) 위에 설정화(참고 그림)가 있습니다. 이 인물들의 locks·appearance·outfit은 반드시 그 그림에 보이는 그대로 쓰세요: 머리 색·길이·모양, 눈 색, 피부, 의상의 색·모양·장신구, 체형. 아래 '팀이 적어 둔 인물 메모'가 그림과 다르면(이전 AI 제안이 남아 있을 수 있음) 메모를 버리고 그림을 따르세요. 메모를 실제로 고친 경우에만 무엇을 고쳤는지 questions에 한 줄로 남기고, 메모가 비었거나 그림과 같아 고친 것이 없으면 그 내용은 questions에 쓰지 마세요. 시나리오가 요구하는 이 장면만의 소품·상태(예: 건네받는 숄, 모래 묻은 머리)는 그림의 의상 위에 덧붙이세요. 단, 팀의 확인 답변이 정한 의상·변장은 그 답을 따르세요.\n`
                : "") +
              ONE_SIDED_NOTE +
              `- 설정화가 없는 인물은 팀 메모를 따르고, 없는 부분은 시나리오의 시대·장소·분위기에 맞게 정하되 지어낸 핵심 결정은 questions에 '…로 정했습니다, 맞나요?'처럼 남기세요.\n` +
              `- style: ${data.baseAssetId || refs.length ? "참고 그림의 그림체를 따라" : `시나리오의 장르·분위기에 맞는 ${dimensionEn(data)} 애니메이션 그림체로`} 선·채색·명암·색감을 구체적으로.\n` +
              (data.dimension === "2d"
                ? `  이 장면은 2D 애니메이션입니다. 그림체는 반드시 '2D' 애니메이션으로 쓰세요(3D·2.5D라고 쓰지 마세요). 사실적인 실사는 아닙니다.\n`
                : `  그림체는 반드시 '3D & 2.5D' 애니메이션으로 쓰세요(2D라고 쓰지 마세요). 사실적인 실사는 아닙니다.\n`) +
              (data.mode === "storyboard"
                ? `- shots: 이 장면은 하나의 시퀀스입니다. 시퀀스를 쇼트(컷 분할)로 나누고, 쇼트마다 panels는 정확히 1개입니다(쇼트 하나 = 콘티 패널 1장). 쇼트 사이는 컷으로 끊깁니다. ` +
                  `쇼트는 시나리오의 줄이나 시간이 아니라 비트로 나눕니다: 인물의 목표·전략·알아차림·감정이 바뀌어 관객이 새로 알게 되는 것이 생기는 곳마다 한 쇼트. 한 동작의 중간 자세(준비 → 동작 → 접촉)를 여러 쇼트로 쪼개지 말고, 한 쇼트에서 읽히는 작은 동작은 그 쇼트에 묶으세요. ` +
                  `시나리오가 '클로즈업으로', '완전 부감으로', 장소·시점 이동처럼 화면을 바꾸면 새 쇼트로 나누고, 한 쇼트 안에서 카메라가 움직여 구도가 바뀌어도 패널을 늘리지 말고 그 이동을 쇼트 title에 '시작 구도 → 끝 구도'로 쓰세요. ` +
                  `쇼트 title에는 그 쇼트의 역할과 먼저 볼 대상이 드러나게 쓰고(예: '반응 — 대답 못 하는 샤리의 얼굴'), 패널 제목은 그 쇼트의 정보가 가장 분명한 대표 순간으로. 첫 쇼트와 새 인물이 들어오거나 관계·자세가 크게 바뀐 뒤에는 관계가 읽히는 넓은 쇼트를 두고, 같은 인물을 같은 크기로 잇따라 잡는 쇼트는 합치세요(점프). ` +
                  `쇼트는 2~${MAX_PANELS_STORYBOARD}개, 쇼트마다 그 동작과 대사를 보여 줄 시간이 있게(대개 2~6초) — 비트보다 쇼트가 많아지면 비슷한 순간을 한 쇼트로 묶으세요. seconds는 쇼트 길이, 합이 duration과 같게.\n`
                : `- shots: 인물별 연기 방식은 컷 없는 한 쇼트입니다. 쇼트 1개에 표정 비트(감정이 바뀌는 순간)를 패널로 2~${MAX_EXPRESSIONS}개 적으세요.\n`) +
              `- duration: 장면 길이(초). 시나리오에 타임코드(예: 02:02~02:18)가 있으면 그 길이로, 없으면 대사를 말하는 시간(한국어 1초에 약 4.5음절, '…'·'—'는 짧은 숨) + 동작·반응·정적의 시간으로${
                (() => {
                  const e = estimateScenario(scenario);
                  return e && !e.timecoded ? `(앱의 예상: 대사 ${e.lines}개 약 ${e.speech}초, 전체 약 ${e.duration}초)` : "";
                })()
              }. 30초를 넘기지 마세요(영상 모델 한도). 시나리오대로면 30초를 넘으면 30초 안에 들어가게 각색하고(동작·반응·정적을 줄이거나 합치고, 그래도 길면 대사를 뜻을 살려 줄이거나 덜 중요한 대사를 뺌 — 핵심 대사와 감정의 전환점은 남김, 새 사건·대사는 만들지 않음) 각색한 시나리오 전체를 scenario에 쓰고, summary에 시나리오대로면 몇 초였고 무엇을 줄였는지 적으세요.\n` +
              `- extras: 이름 없는 사람들(군중·행인·병사 등)만. 사람이 없으면 빈 문자열로 두고, 배경·풍경은 opening에 쓰세요.\n` +
              (data.mode === "storyboard"
                ? `- opening: 스토리보드는 장면 기준 그림을 쓰지 않으니 빈 문자열.\n\n`
                : `- opening: 이 장면의 첫 순간을 한 장의 그림으로 그릴 묘사. 모든 주요 인물이 얼굴이 보이게 화면에 들어가야 합니다(이 그림이 이후 모든 컷의 인물 기준이 됨). 장소·시간·빛·군중·소품 포함.\n\n`) +
              `씬 시놉시스·시나리오:\n${scenario || "(없음 — 그림만 보고 구성)"}\n` +
              (notes ? `\n팀이 적어 둔 인물 메모:\n${notes}\n` : "") +
              (data.extras.trim() ? `\n팀이 적어 둔 군중: ${data.extras}\n` : "") +
              (data.style.trim() ? `\n팀이 적어 둔 그림체: ${data.style}\n` : "") +
              (answeredQ.length
                ? `\n팀이 답한 확인 사항 — 결정된 내용입니다. 모든 결과(인물·의상·그림체·첫 장면·쇼트 구성)에 그대로 반영하고, 같은 질문을 questions에 다시 쓰지 마세요. 답이 시나리오를 고치라고 하면 scenario에 고친 시나리오 전체를 쓰고, 그 내용으로 구성하세요:\n${answeredQ.map((q) => `- ${q.question} → ${q.answer}`).join("\n")}\n`
                : "") +
              (openQ.length ? `\n아직 답이 없는 질문(다시 쓰지 말 것):\n${openQ.map((q) => `- ${q.question}`).join("\n")}\n` : "") +
              (answeredQ.length ? "" : `- scenario: 30초에 맞춰 각색하지 않았고 바꿀 필요도 없으면 빈 문자열.\n`) +
              extra,
          },
        ] as Content,
      };
    }
    case "analyze_character": {
      // one analysis of the scene drawing describes every cast member and the shared style
      const [base, refs, people] = await Promise.all([
        castImages(data),
        imageBlocks(data.designRefAssetIds.map((id) => ({ assetId: id, label: "[추가 참고 그림 — 배경·건축·소품·문양·분위기 참고]" })), 1024),
        characterSheets(data),
      ]);
      const sheetNote = data.cast.some((c) => c.refAssetId)
        ? `인물 설정화(참고 그림)가 있는 인물은 그 설정화가 외형·머리·의상의 기준입니다. 장면 기준 그림과 설정화를 함께 보고, 설정화에 보이는 머리 색·모양, 눈, 의상 색·모양·장신구를 그대로 쓰세요. 현재 입력값이 설정화와 다르면 설정화를 따르세요.\n`
        : "";
      return {
        schema: CharacterOut,
        content: [
          ...people,
          ...base,
          ...refs,
          {
            type: "text",
            text:
              (multi
                ? (data.baseAssetId
                    ? `장면 기준 그림에 출연진 ${data.cast.length}명이 함께 있습니다. 위 그림 설명의 이름과 화면 위치(설정화가 있으면 설정화)로 각 인물을 찾아, characters에 인물 번호(1~${data.cast.length})마다 하나씩 설명을 작성하세요. `
                    : `인물마다 위의 설정화를 보고, characters에 인물 번호(1~${data.cast.length})마다 하나씩 설명을 작성하세요. `) +
                  `인물마다 다른 인물과 구별해 주는 요소를 locks 앞쪽에 두고, 인물끼리의 키·체격 차이도 appearance에 적으세요. 위치나 이름으로 누가 누구인지 확신할 수 없으면 questions에 남기세요.\n`
                : `${data.baseAssetId ? "기본 그림" : "설정화"}${data.baseAssetId && data.cast[0]?.refAssetId ? "과 설정화" : ""}만 보고 캐릭터 설명을 작성하세요. characters에는 인물 1 하나만 씁니다.\n`) +
              `- locks: 표정이 바뀌어도 절대 변하면 안 되는 식별 요소를 번호 목록으로\n` +
              `- appearance: 얼굴 비율, 눈·코·입, 피부, 머리\n- outfit: 화면에 보이는 의상·장신구만\n- style: 장면 전체의 선, 채색, 명암, 색감 (그림체는 '3D & 2.5D' 애니메이션으로 표기, 2D라고 쓰지 말 것)\n` +
              sheetNote +
              ONE_SIDED_NOTE +
              `- 그림의 구도·얼굴 방향·시선·크롭(예: 정면, 시선 정면, 흉상 크롭)은 locks·appearance·outfit 어디에도 쓰지 마세요. 표정마다 따로 정하며, 섞이면 표정 그림이 그 방향으로 끌려갑니다.\n` +
              `보이지 않거나 확신할 수 없는 것은 지어내지 말고 questions에 확인 질문으로 남기세요.\n\n현재 입력값:\n${ctx}${extra}`,
          },
        ] as Content,
      };
    }
    case "design_expressions": {
      if (data.mode === "storyboard") {
        // storyboard: the scene as successive panels, each described as a whole (sketches the team drew are followed)
        const [base, sketches] = await Promise.all([
          baseImage(),
          imageBlocks(data.expressions.map((e, i) => ({ assetId: e.sketchAssetId, label: `[${i + 1}번 컷 러프 스케치 — 구도·자세·카메라]` }))),
        ]);
        const n = data.expressionSetup.count;
        // 컷 수·길이 자동: the shot count and the length follow the scenario (the app's estimate is a hint)
        const auto = data.expressionSetup.autoLength;
        const est = estimateScenario(data.expressionSetup.scene);
        return {
          schema: StoryboardOut,
          content: [
            ...base,
            ...sketches,
            {
              type: "text",
              text:
                (auto
                  ? `이 장면을 콘티처럼 컷(쇼트)으로 나눠 설계하세요. 컷 수와 영상 길이는 시나리오에 맞춰 정합니다(자동). ` +
                    `duration은 대사를 말하는 시간(한국어 1초에 약 4.5음절, 영어 1초에 약 2.7단어, 대사 안의 '…'·'—'는 짧은 숨) + 대사가 아닌 동작·반응·정적의 시간으로 정하고, 시나리오에 타임코드가 있으면 그 길이를 따르세요. ` +
                    `panels(쇼트) 수는 시간이 아니라 비트로 정합니다(아래 컷 분할 원칙 ①): 관객이 새로 알게 되는 정보·감정이 바뀌는 곳마다 한 쇼트, 2~${MAX_PANELS_STORYBOARD}개. 쇼트 길이는 그 쇼트의 동작과 대사에 맞게(대개 2~6초) 컷마다 seconds(모든 컷의 합 = duration)로 쓰세요. ` +
                    (est ? `앱이 시나리오 글로 잰 예상은 대사 ${est.lines}개 약 ${est.speech}초, 전체 약 ${est.duration}초·${est.shots}컷입니다(길이로 나눈 참고값${est.timecoded ? ", 시나리오의 타임코드 기준" : ""} — 컷 수는 비트로 정하세요). ` : "") +
                    `duration은 30초 이하입니다(영상 모델 한도). 시나리오대로면 30초를 넘을 때는 30초 안에 들어가게 각색하세요: ① 대사가 아닌 동작·반응·정적을 줄이거나 합치고 ② 비슷한 순간을 한 쇼트로 묶고 ③ 그래도 길면 대사를 뜻과 말투를 살려 짧게 줄이거나 덜 중요한 대사를 뺍니다. 장면의 핵심 대사와 감정의 전환점(계기)은 남기고, 새 사건이나 새 대사는 만들지 마세요. ` +
                    `각색했으면 scenario에 각색한 시나리오 전체를 원래 형식대로(제목·장소 줄, 대사는 '이름 : “…”') 쓰고 summary 첫머리에 '시나리오대로면 약 N초 → 30초에 맞춰 각색: 무엇을 줄였는지'를 적으세요. 각색하지 않았으면 scenario는 빈 문자열. ` +
                    (est?.over ? `(앱의 예상으로는 시나리오대로면 약 ${est.needed}초라 각색이 필요합니다.) ` : "") +
                    `컷 1이 장면의 처음, 마지막 컷이 끝입니다. 이 장면은`
                  : `이 장면을 콘티처럼 컷 ${n}개로 나눠 설계하세요. panels 배열 길이는 정확히 ${n}개이고, 컷 1이 장면의 처음, 컷 ${n}이 끝입니다. duration은 ${data.acting.duration}(정해진 길이), 컷마다 seconds는 그 쇼트에 알맞은 길이(합 = ${data.acting.duration})로 쓰세요. scenario는 빈 문자열. 이 장면은`) +
                ` 하나의 시퀀스이고, 컷(콘티 칸) 하나가 쇼트 하나입니다(쇼트당 패널 1장). 컷과 컷 사이는 모두 컷 분할(새 쇼트)이고 link는 모두 cut입니다. 한 쇼트 안에서 카메라가 움직이면 다음 컷으로 나누지 말고 그 컷의 camera에 '시작 구도 → 끝 구도'로 쓰세요. 컷마다 그 쇼트의 이유에 맞는 구도에서 시작합니다(앞 컷 카메라에서 이어지는 움직임으로 쓰지 않음).\n` +
                `${CUT_PRINCIPLES_KO}\n` +
                `- ★ 컷마다 먼저 컷 설계(role·reason·focus·join·bridge)를 정하고, 그 설계에 맞게 title·action·camera·state를 쓴 뒤, camera의 핵심 구도를 size·view·subject로 요약하세요:\n` +
                `  · role: 쇼트의 역할(공간 소개·접촉·깨달음·반응·원인 인서트·결과·관계 변화·여운 등). reason: 이 컷에서 관객이 새로 알게 되는 것 한 문장 — 쓸 수 없으면 앞 컷과 합치세요. focus: 먼저 볼 대상 하나 — camera의 크기·각도·높이와 action의 배치를 그 대상이 가리지 않고 읽히게 정하세요.\n` +
                `  · join: 첫 컷은 open. action(동작 연결)이면 앞 컷 action이 도달한 단계에서 이어 가고 bridge에 접점(어느 손이 무엇에 닿는 순간)을, eyeline(시선 연결)이면 앞 컷 인물이 보는 방향·높이에 맞는 위치의 대상을, reaction이면 말·사건을 받는 사람을 보여 주고 대사가 화면 밖에서 이어지면 action에 '(화면 밖) 누구의 대사'로, insert(원인 인서트) 다음 컷은 대개 result(그 결과), 관계·자세가 크게 바뀐 뒤에는 reestablish(넓게 다시). time·place·jump는 시나리오에 근거가 있을 때만 쓰고 그 근거를 reason에.\n` +
                `  · bridge: 앞 컷에서 이어 받는 단서(같은 손·소품·지지 부위, 시선의 방향과 높이, 진행 방향, 이어지는 소리·대사) — state의 '시작'과 같은 내용이어야 합니다.\n` +
                `  · size·view·subject: camera의 핵심 구도(움직이면 끝 구도) 그대로 — 글과 다르게 쓰지 마세요(예: camera가 '바스트 투샷으로 끝남'이면 size는 medium_close, subject는 -1). 쓰기 전에 앞 컷의 끝 구도와 비교하세요: 같은 사람(투샷이면 그중 누구라도)을 같은 view에서 size 한 단계 이내로 다시 잡으면 점프입니다 — 새로 보일 것이 없으면 두 컷을 한 쇼트로 합치고, 있으면 view(정면 3/4·어깨 너머·리버스·측면·인물 시점)를 바꾸거나 size를 두 단계 이상 바꾸세요. 같은 view·비슷한 크기가 세 컷 넘게 이어지지 않게, 대사마다 화자 얼굴로 자동 교대하지 않게. 먼저 볼 대상이 둘이면(예: 맞닿는 이마와 아래쪽 주먹) 한 컷에 함께 작게 넣지 말고 하나를 고르거나 인서트로 나누세요.\n` +
                `- 반드시 시나리오 전체(처음부터 끝까지, 모든 기초 대사 포함${auto ? " — 30초에 맞춰 각색했으면 각색한 시나리오 전체" : ""})를 ${auto ? "이 컷들" : `이 컷 ${n}개·${data.acting.duration}초`} 안에 담으세요. 컷 수가 시나리오의 장면 전환보다 적으면 비슷한 순간을 합치고, 시나리오 뒷부분을 빼지 마세요.\n` +
                (job.input.instruction?.includes("[처음부터 다시]")
                  ? `- 지금 있는 컷 제목·장면 묘사·연결은 무시하고 처음부터 다시 나누세요.\n`
                  : `- 현재 입력값의 컷 제목이 시나리오 전체를 담는 구성이면 따르고 내용만 채우세요(예전 설계의 [이어짐]은 무시하고 컷마다 새 쇼트로 쓰세요. 앞 컷에서 이어지는 카메라 움직임으로 쓰인 camera는 그 쇼트만의 구도와 움직임으로 고치세요). 시나리오 일부만 담고 있으면(예: 컷 수를 줄인 뒤 뒤쪽 컷이 잘림) 무시하고 다시 나누세요.\n`) +
                `- 장면 묘사·카메라에 '약 3초'처럼 초 단위 시간을 쓰지 마세요. 시간은 4단계 타임라인이 정합니다.\n` +
                `- action: 그 순간 화면 전체에서 일어나는 일을 2~3문장(250자 안팎)으로. 주요 인물은 이름으로, 군중·배경 인물은 무리로(예: "뒤쪽 군중이 놀라 물러선다"). 컷마다 핵심 행동은 하나로 정하고, 그 행동을 '${ACTION_ORDER_KO}' 순서로 관찰할 수 있는 몸의 움직임으로 쓰세요(예: "목표를 본다 → 무릎을 굽힌다 → 바닥을 밀어 뛴다 → 발부터 닿는다 → 무릎으로 충격을 받고 멈춘다"). 시선·얼굴·몸의 방향은 따로 적고, 좌우에는 기준을 붙이세요(화면 기준 '화면 왼쪽', 몸 기준 '인물의 오른손'). '자연스럽게', '생동감 있게', '역동적으로' 같은 모호한 말 대신 어느 부위가 어떻게 움직이는지 쓰세요. 시간이 짧은 컷은 행동 수를 줄이세요. 무게감은 숫자('중력 2배')가 아니라 눈에 보이는 결과로 쓰세요: 쿵쿵 내딛는 발, 바닥에 박히는 발, 짧은 체공과 빠른 낙하, 착지 때 무릎·몸통이 눌리는 충격, 힘겹게 일어남, 빨리 떨어지는 머리카락·옷. 넘어짐·낙하는 아주 짧은 순간(0.5초 안팎)으로 쓰고 같은 컷의 나머지는 다른 동작으로 채우세요. 슬로모션처럼 늘어지는 묘사는 쓰지 마세요.\n` +
                `- camera: 고정이거나 한 가지 분명한 이동(팬·틸트·트랙(이동 촬영)·줌·오빗 중 하나)만, 시작 구도와 끝 구도(샷 크기·높이·바라보는 방향)를 한 문장으로. 여러 이동을 섞지 마세요(예: '돌며 트랙인하고 틸트업' 금지). 인물 손끝의 호와 카메라 오빗을 한 문장에 섞지 마세요. 카메라가 잡는 인물(초점)을 밝히고, 다른 인물이 화면에 걸리면 어디에 어떻게 걸리는지도 쓰세요(예: '레이나 어깨 너머, 전경의 레이나는 흐리게, 가운데 미라에 초점'). 컷마다 새 쇼트이므로 앞 컷 카메라에서 이어지는 움직임으로 쓰지 말고, 이 쇼트의 시작 구도부터 쓰세요. 샷 크기는 size와 같게, 구도는 focus가 먼저 읽히게(크기·높이·얼굴의 면·전경과 후경). 카메라를 다양하게 보이려는 이유만으로 바꾸지 마세요.\n` +
                `- ★ 감정이 주인공입니다(팀 시댄스 시험 SH04_3): 장면 전체를 감정 상태 3~5개의 흐름으로 설계하고, 상태가 바뀌는 컷에는 그 계기(무엇을 보거나 듣거나 손에 쥐는 순간)를 action에 쓰세요. 계기 없이 감정이 바뀌지 않게. 상태마다 눈썹·이마·눈·몸의 보이는 표시를 쓰고, 바뀔 때는 눈이 먼저 → 고개 → 몸 순서로. 감정의 정점은 '무빙 홀드'(자세는 멈추고 숨·어깨·눈물만 움직임)로 시간을 주고, 동작은 실제 속도로 무게 있게(슬로모션처럼 늘이지 않기). 멈춘 순간에도 손이 작은 연기(소품을 문지름 등)를 하게 하세요.\n` +
                `- ${STORY_ACTING_NOTE}\n` +
                `- 화면에 있는 주요 인물은 말하지 않아도 컷마다 각자 구체적인 반응 하나를 action에 적으세요(예: '제로는 잔을 홀짝이며 입꼬리만 올린다', '전경의 레이나는 고개를 살짝 돌려 듣는다') — 아무도 얼어 있지 않게.\n` +
                `- 진행 중인 행동(먹기·마시기·담배·소품 만지기)은 반응하는 동안에도 이어 가게 쓰세요. 반응은 그 위에 겹쳐 일어나고(눈 → 눈썹 → 고개) 끝나면 다시 그 행동으로 돌아갑니다(예: '면을 씹던 채로 눈이 커지며 쓰러진 괴물을 보고, 씹기를 멈추지 않은 채 다시 먹는다').\n` +
                `- 시선은 방향과 양을 정해(오래 가만히 봄 → 감음 → 먼 곳으로 천천히) 두리번거리지 않게.\n` +
                `- 구도(팀 규칙): 좌우 대칭(수평 대칭) 구도에서 얼굴 정면 금지, 좌우 대칭 구도에서 렌즈 응시 금지. 얼굴을 돌리거나 구도를 대칭선에서 비켜 두세요.\n` +
                `- action의 마지막에 그 컷의 핵심 소리를 구체적으로(예: 나무 장난감이 가슴에 부딪히는 둔탁한 소리, 입안 가득 면을 문 작은 '음… 와' 소리) 짧게 붙이세요. 말이 아닌 숨·웃음·신음 같은 소리도 여기에.\n` +
                `- 오해되기 쉬운 물리 상태는 실제로 어떤지 분명히 쓰세요(예: 바람 소리를 흉내 낼 뿐 실제 바람은 없어 머리카락은 아래로 늘어진 채, 괴물은 날지 않고 네 발로 달리고 도약만 함, 소품은 손바닥만 함).\n` +
                `- principles: 이 컷에서 가장 중요한 애니메이션 원칙 2~3개(8개를 한꺼번에 넣지 않음). 고른 원칙은 action에 실제 움직임으로 드러나게 쓰세요(예: anticipation이면 준비 동작, follow_through면 몸통이 먼저 멈추고 머리카락·천이 늦게 정착).\n` +
                `★ 이 설계의 핵심은 컷과 컷, 쇼트와 쇼트 사이의 **연결성**입니다. 먼저 continuity(장면 전체의 연결 규칙, 항목마다 한두 문장으로 짧게)를 정하고, 모든 컷이 그것을 지키게 설계하세요:\n` +
                `  · 180도 축: 주요 인물의 화면 좌우와 서로 보는 방향을 장면 내내 유지(축을 넘는 컷은 쓰지 말고, 꼭 넘어야 하면 카메라가 화면 안에서 축을 건너가는 움직임을 보여 주는 컷을 두세요). 축을 넘는 쇼트를 쓰면 인물의 좌우가 바뀐다는 것을 state에 정확히 적으세요. 축을 지키는 것은 카메라를 한 자리(같은 측면)에 묶는 것이 아닙니다 — 축의 같은 쪽에서 찍는 리버스(맞은편 인물의 어깨 너머로 다른 인물의 정면 3/4)는 인물의 화면 좌우가 그대로이니 자유롭게 쓰고, continuity에 '카메라는 늘 측면' 같은 고정 규칙은 쓰지 마세요.\n` +
                `  · 지리(위에서 본 공간 배치): 문·벽·출구·해·큰 소품의 세계 속 위치와 각 인물의 바닥 위치를 한 번 정하면 모든 컷에서 유지(카메라가 바뀌면 화면 좌우는 달라져도 세계 속 위치는 같음). 지나간 배경 물체가 이유 없이 다시 나오지 않게. 같은 공간을 반대편에서 찍는 쇼트(리버스)의 배경은 같은 방의 반대쪽 벽입니다 — 어느 쪽 벽이 보이는지 적으세요.\n` +
                `  · 크기와 움직임 방식: 인물의 키 순서와 대략의 키(예: 165cm), 큰 소품·탈것·생물의 크기(예: 5m 기계, 2m 괴물)와 움직이는 방식(걷기·네 발 질주·도약 등)을 한 번 정해 모든 컷에서 유지.\n` +
                `  · 의상·소품: 인물의 의상은 설정 그대로, 바뀌는 소품(건네는 물건, 벗는 옷 등)은 바뀌는 컷과 그 뒤 상태를 정하고 그 뒤 컷에서 계속 유지.\n` +
                `  · 동선: 인물이 어디서 어디로 움직이는지 컷마다 이어서(앞 컷 끝 위치 = 다음 컷 시작 위치). 컷 분할 뒤에도 같은 순간이 이어지면 같은 자세·같은 위치에서 시작합니다(동작 연결 컷).\n` +
                `  · 시선 연결: A가 화면 오른쪽 위를 올려다보면 다음 컷의 B는 화면 왼쪽 아래를 내려다보는 식으로 시선 방향을 맞추세요.\n` +
                `- state: 컷마다 연결 상태(HU, 훅업)를 '시작: … / 끝: …'으로, 각각 한두 문장(합쳐 200자 안팎)으로 짧게. 기록할 것(바뀌는 것 위주로): ${HU_ITEMS_KO}, 빛 방향. 각 컷의 '시작'은 바로 앞 컷의 '끝'과 같아야 합니다. 의상이 장면 안에서 바뀌는 인물(변장, 후드·베일·복면, 벗거나 입는 옷)은 컷마다 시작 부분에 지금 입은 차림을 짧게 적으세요(예: '바헬: 밤 변장 — 남색 로브·베일·복면'). 움직이는 중에 컷이 바뀌면 뒤 컷은 같은 동작의 다음 단계부터 이어 가고(준비 자세부터 다시 시작하거나 같은 동작을 두 번 보여 주지 않음), 멈춘 상태에서 바뀌면 같은 자세를 새 카메라 시점으로 다시 보여 주세요. 소품을 든 손(몸 기준)은 바꾸는 행동이 없으면 그대로.\n` +
                `  피할 연결 오류: 진행 방향 반전, 대화축 무단 횡단(좌우 교환), 인물 순간 이동, 시선 높이 불일치(아이를 보는데 눈은 위), 포즈 리셋, 잡은 손 바뀜, 동작 중복, 접촉 단계 누락(손이 닿기 전에 물건이 움직임), 소품 상태 복구(건넨 물건이 다시 원래 사람에게), 감정 리셋, 빛·바람 방향 반전, 같은 거리인데 인물이 커지거나 키 순서가 바뀜.\n` +
                `- speaker: 이 컷에서 대사를 말하는 주요 인물 번호(1~${data.cast.length}), 대사가 없으면 0. 반응 컷처럼 화면이 듣는 사람(subject)을 보여 줘도 speaker는 대사를 말하는 인물입니다.\n` +
                `- link: 항상 cut(쇼트당 패널 1장). camera는 이 쇼트의 구도와, 쇼트 안에서 카메라가 움직이면 그 한 가지 이동(시작 구도 → 끝 구도)으로 쓰세요.\n` +
                (sketches.length ? `팀이 올린 러프 스케치가 있는 컷은 그 구도·자세·카메라를 따르고 action에 그대로 풀어 쓰세요. 그림의 손 모양(편 손/주먹)·자세(엎드림/무릎/서 있음/걸음)·소품 상태를 그림과 다르게 쓰지 마세요.\n` : "") +
                `- ★ 한 컷의 글은 한 장면만 가리켜야 합니다(러프 콘티는 이 글로 그리고, 영상은 그림과 글을 함께 받습니다): 제목(title)·action의 마지막 동작·state의 '끝'이 모두 같은 최종 자세를 말하게 쓰세요. 예: 제목이 '일어나 한 걸음'이면 action도 '…한 걸음 내딛는다'로 끝나고 state 끝도 '서서 한 걸음 내딛은 자세'. action이 무릎 꿇기에서 끝나면 제목·끝 상태도 무릎 꿇기. 손 모양·소품 상태도 세 곳이 같게.\n` +
                (data.expressionSetup.scene.trim()
                  ? `'상황 설정·기초 대사'의 흐름을 따르고, 기초 대사마다 그 대사를 말하는 컷을 배정하세요.\n\n상황 설정·기초 대사:\n${data.expressionSetup.scene.trim()}\n`
                  : "") +
                `\n현재 입력값:\n${ctx}${extra}`,
            },
          ] as Content,
        };
      }
      const [base, ref] = await Promise.all([
        baseImage(),
        imageBlock(data.expressionSetup.refAssetId, "[표정 참고 시트 — 연기(표정·방향)만 참고, 그림체는 참고하지 않음]"),
      ]);
      return {
        schema: ExpressionsOut,
        content: [
          ...base,
          ...ref,
          {
            type: "text",
            text:
              (multi
                ? `이 장면(출연진 ${data.cast.length}명)의 표정(비트) ${data.expressionSetup.count}개를 장면 순서대로 설계하세요. expressions 배열 길이는 정확히 ${data.expressionSetup.count}개여야 합니다. ` +
                  `표정마다 character에 중심 인물(대사가 있으면 말하는 인물) 번호(1~${data.cast.length})를 적고, 중심 인물의 연기는 표정 필드에, 같은 순간 나머지 인물 각각의 연기는 reactions에 인물마다 하나씩 적으세요(감정·강도·눈썹·눈·입·팔손·방향). ` +
                  `말하지 않는 인물은 입을 다물고 시선·눈썹·숨·고개·손으로 반응합니다. 인물들의 시선과 몸 방향은 화면 위치를 기준으로 서로를 향하게 정하세요.\n`
                : `이 캐릭터의 표정 ${data.expressionSetup.count}개를 설계하세요. expressions 배열 길이는 정확히 ${data.expressionSetup.count}개여야 합니다. character는 1, reactions는 빈 배열로 두세요.\n`) +
              (ref.length
                ? `${refGridNote(data)}\n참고 시트의 각 칸을 하나씩 따로 관찰해 감정, 얼굴 근육, 머리 방향, 시선, 몸 방향을 기록하세요. ` +
                  `칸마다 방향이 반대로 바뀔 수 있으니 이전 칸의 값을 복사하지 마세요. directionEvidence에 판단 근거를 쓰세요.\n` +
                  `참고 시트의 그림체가 기본 그림과 크게 다르면 styleWarning에 적으세요.\n`
                : data.expressionSetup.scene.trim()
                  ? `참고 시트가 없으니 panel은 null로 두세요.\n`
                  : `참고 시트가 없으니 캐릭터 성격에 맞게 서로 구분되는 표정을 제안하고, panel은 null로 두세요.\n`) +
              `${gestureNote(data)}\n` +
              // the acting principles of Facial Acting Studio (2026-11-25), for every cast member
              `${ACTING_PRINCIPLES}\n이 원칙대로 brows·eyes·mouth는 좌우를 나눠(화면 기준) 주도하는 쪽부터 쓰고(방향이 정면인 표정은 좌우 차이를 아주 조금만), notes에는 반응 대상과 의도(상대에게 바라는 것), 주도 요소, 이 상태의 눈썹·이마의 모양과 시선의 방향·양을, gesture에는 얼굴과 같은 감정의 분명한 손·팔·어깨 동작과 그 동작이 말없이 전하는 뜻을 쓰세요(손의 작은 일은 무빙 홀드 표정에서만).` +
              (multi ? ` reactions의 인물도 같은 원칙으로 쓰되 짧게: 누구(무엇)에 반응하는지, 주도 요소, 그리고 분명한 몸 동작 하나.` : "") +
              `\n` +
              // the team's scene (상황 설정·기초 대사) decides the emotional arc and the order
              (data.expressionSetup.scene.trim() ? `\n${sceneDesignNote(data, ref.length > 0)}\n` : "") +
              `\n현재 입력값:\n${ctx}${extra}`,
          },
        ] as Content,
      };
    }
    case "check_sheet": {
      const [base, sheet] = await Promise.all([baseImage(), expressionImages(data)]);
      if (!sheet.length) throw new Error("검사할 표정 그림이 없습니다. 먼저 표정 그림을 생성하거나 올려주세요.");
      if (data.mode === "storyboard")
        return {
          schema: SheetCheckOut,
          content: [
            ...base,
            ...sheet,
            {
              type: "text",
              text:
                (usesConti(data)
                  ? `러프 콘티들(컷마다 한 장, 흑백 선 그림 — 그림체·색은 검사하지 말 것)을 컷 설계(장면 묘사·카메라·연결 상태)에 비교해 구도·인물 배치·포즈·카메라·연결성을 검사하세요. ` +
                    `러프 콘티는 영상의 구도·동선 안내일 뿐이고 디테일은 캐릭터 시트와 장면 그림이 정합니다. 그래서 문제로 적는 것은 영상이 그대로 따라 하면 틀어지는 큰 것만: ` +
                    `인물이 빠지거나 더 있음, 화면 좌우·보는 방향이 반대, 자세·손에 든 것이 글과 다름, 숏 크기·카메라 방향이 다름, 의상 실루엣이 바뀜(모자 있음/없음, 소매 있음/없음), 몸 형태가 다른 종류(하트 → 콩 모양, 다리 없는 인물에 다리). ` +
                    `이런 것은 severity high. 장식 모양·소품 디테일·배경 단순화·바닥 선·낙서 같은 작은 차이는 적지 않거나, 꼭 적어야 하면 low로만(다시 그리지 않아도 되는 것). 같은 지적을 컷마다 되풀이하지 마세요.\n`
                  : "") +
                `컷 그림들(컷마다 한 장)을 장면 기준 그림과 컷 설계(장면 묘사·카메라)에 비교해 검사하세요. panel은 컷 번호입니다. 그림이 없는 컷은 검사하지 말고 panelCountMatches는 true로 두세요. ` +
                `각 그림이 장면 묘사대로인지, 주요 인물의 정체성(얼굴·머리·의상)이 기준 그림과 같고 서로 섞이지 않았는지, 그림체·조명·세계가 컷끼리 이어지는지, 비율이 ${imageAspectFor(data)}인지 확인하세요. ` +
                `가장 중요한 것은 이웃한 컷끼리, 곧 컷 분할 앞뒤 쇼트끼리의 **연결성**입니다(쇼트당 패널 1장 — 컷마다 새 쇼트). 컷 순서대로 바로 앞 컷과 비교해 확인하세요: ` +
                `① 의상·소품(같은 옷·장신구, 건넨 물건의 상태가 설계대로 이어지는지) ② 화면 좌우와 보는 방향(180도 축을 넘어 인물 좌우가 뒤바뀌지 않았는지, 시선이 서로 맞는지) ③ 위치와 동선(앞 컷 끝 위치에서 이어지는지) ④ 장소 지리(문·벽·해의 위치가 같은 쪽인지) ⑤ 빛 방향·시간 ⑥ 같은 쇼트 안에서 카메라가 앞 구도에서 이어질 수 있는지. ` +
                `장면 연결 규칙과 컷마다의 연결 상태(HU 시작/끝)가 설계에 있으면 그것과도 비교하세요. 어긋난 곳은 어느 컷과 어느 컷 사이인지, 무엇이 어긋났는지 구체적으로 적으세요.\n` +
                `검토 순서는 큰 공간 오류부터: 방향과 위치 → 시선(좌우와 높이) → 접촉과 행동 단계 → 형태(얼굴 구조·키 순서·몸 기준 좌우의 흉터·장신구·소품을 든 손). 화면 좌우가 바뀐 것만으로 오류라고 하지 말고(카메라가 반대편이면 정상일 수 있음), 같은 세계 속 위치와 사건으로 설명되는지로 판단하세요. 숏 크기 변화로 커진 것은 정상입니다.\n` +
                `${CUT_REVIEW_KO}\n` +
                `컷 설계(역할·컷 이유·먼저 볼 것·연결·크기)가 있는 컷은 그것과도 비교하세요: 먼저 볼 대상이 그림에서 실제로 읽히는지(B), 연결(동작·시선·반응·인서트→결과)이 두 그림 사이에서 성립하는지(C), 같은 인물을 같은 크기로 조금만 다른 각도에서 잇따라 잡아 점프로 보이는지(D). A·B·C는 severity high, D는 low로 적고 message 첫머리에 [A]·[B]·[C]·[D]를 붙이세요.\n` +
                `글자·말풍선·칸 테두리가 들어가지 않았는지, 손과 얼굴이 무너지지 않았는지도 확인하세요. 문제가 없으면 issues를 비워두세요.\n` +
                `**글과 그림 맞추기 (textFixes)**: 영상은 그림과 글을 함께 받는데, 둘이 다르면 영상이 한쪽을 무시합니다. 컷마다 그림의 손 모양(편 손/주먹), 자세(엎드림/무릎/서 있음/걸음), 소품 상태, 카메라(숏 크기·앵글)를 그 컷의 장면 묘사·카메라·연결 상태 글과 비교하세요. ` +
                `그림이 장면 흐름과 연결 규칙에 맞는데 글만 다르면(예: 글은 '손가락을 편 채 떨림'인데 그림은 모래를 움켜쥔 주먹, 글은 '무릎을 꿇음'에서 끝나는데 그림은 일어서서 한 걸음 내딛음), 그 칸의 글을 그림에 맞춘 새 전체 내용을 textFixes에 넣으세요. ` +
                `기존 글의 나머지 내용·형식(연결 상태는 '시작: … / 끝: …')은 그대로 살리고 다른 부분만 고치세요. 한 컷의 끝 상태를 고치면 다음 컷의 연결 상태 '시작'도 이어지게 함께 고치세요. ` +
                `그림이 장면이나 연결 규칙을 깨뜨리는 경우(인물·의상이 틀림, 축을 넘음 등)는 글을 고치지 말고 issues에 적어 그 컷의 러프 콘티를 다시 그리도록 하세요. 글과 그림이 같으면 textFixes를 비워두세요.\n\n${data.expressionSetup.continuity.trim() ? `장면 연결 규칙:\n${data.expressionSetup.continuity.trim()}\n\n` : ""}${ctx}`,
            },
          ] as Content,
        };
      const perImage = data.expressions.some((e) => e.imageAssetId);
      return {
        schema: SheetCheckOut,
        content: [
          ...base,
          ...sheet,
          {
            type: "text",
            text:
              (perImage
                ? `표정 그림들(표정마다 한 장)을 기본 그림과 표정 설계에 비교해 검사하세요. panel은 표정 번호입니다. 그림이 없는 표정은 검사하지 말고 panelCountMatches는 true로 두세요. `
                : `생성된 표정 시트를 기본 그림과 표정 설계에 비교해 검사하세요. 칸 수가 ${data.expressions.length}개인지 확인하세요. `) +
              `각 그림의 감정·얼굴 방향·시선이 설계와 같은지, 고정 특징(locks)이 유지되었는지, 그림체가 바뀌지 않았는지 확인하세요. ` +
              `구도가 ${FRAMING_LABEL[data.expressionSetup.framing]}(${FRAMING_CUT[data.expressionSetup.framing]})이고 비율이 ${imageAspectFor(data)}인지, 머리나 머리 장식이 위쪽에서 잘리지 않았는지 확인하세요. ` +
              `그림들이 컷 없는 한 쇼트의 순간들처럼 이어지는지(카메라 거리·인물 크기·위치·조명이 같은지), 이웃한 표정끼리 자세가 자연스럽게 이어질 수 있는지 확인하세요. ` +
              (showsHands(data.expressionSetup.framing)
                ? `팔·손 동작이 설계(gesture)와 감정에 맞는지, 표정마다 동작이 단조롭게 반복되지 않는지, 손이 자연스럽게 그려졌는지(손가락 5개, 붙거나 늘어난 손가락 없음) 확인하세요. `
                : "") +
              (multi
                ? `모든 그림에 출연진 ${data.cast.length}명이 정해진 화면 위치에 모두 나오는지, 인물이 빠지거나 더 있거나 서로 특징이 섞이지 않았는지, 연기하는 인물이 설계대로 연기하고 나머지는 반응(입 다묾)하는지 확인하세요. 그림이 여러 칸으로 나뉘면 문제로 적으세요. `
                : `한 그림에 캐릭터가 여러 명이거나 여러 칸으로 나뉘면 문제로 적으세요. `) +
              `문제가 없으면 issues를 비워두세요. textFixes는 빈 배열로 두세요.\n\n${ctx}`,
          },
        ] as Content,
      };
    }
    case "write_dialogue":
      return {
        schema: DialogueOut,
        content: [
          ...(await baseImage()),
          {
            type: "text",
            text:
              `각 표정(panel 번호 = 표정 순서, 1부터)에 맞는 짧은 대사와 의미, 말투를 작성하고 대사가 있는 인물마다 목소리 설정(voices, character = 인물 번호)을 정하세요. ` +
              (multi
                ? `대사는 그 표정을 연기하는 인물이 말합니다(위 '표정 N: 인물 · …'). 인물마다 목소리가 서로 분명히 구별되게(나이·음높이·음색·속도) 쓰세요. 이미 적힌 목소리가 있으면 살리세요. `
                : "") +
              `대사 언어: ${data.dialogue.language}. 영상 전체 길이는 ${data.acting.duration}초로 고정입니다. ` +
              `각 대사는 그 표정에 배정된 시간(위 '구간') 안에 여유 있게 말할 수 있어야 합니다. 한국어는 1초에 약 4음절, 영어는 1초에 약 2.5단어를 넘기지 말고, ` +
              `표정만 보여주는 순간이 필요하면 대사를 비워도 됩니다(line은 빈 문자열).\n` +
              `말투(delivery)는 짧게, 세 가지를 분명히: ① 크기(속삭임·작게·보통·크게 — 느낌표·물음표는 문장 부호일 뿐 크기가 아니므로 크기는 말로 적기) ② 강세를 줄 단어 하나 ③ 대사의 특정 단어에 맞춰 일어나는 동작이나 시선(예: "'HER'에서 고개를 오른쪽으로 돌려 하루를 보고 끄덕임", "'wait, wait'에서 두 손바닥을 들어 멈추게 함"). 감정이 바뀌는 대사면 어디서 바뀌는지(예: 짜증 → 놀림)도.\n` +
              (data.mode === "storyboard"
                ? `컷들은 시나리오 전체를 담습니다. 말투(delivery)에는 '약 8.2초에' 같은 절대 시각을 쓰지 말고 '컷이 시작되자마자', '낙하음 뒤 짧은 정적 다음'처럼 컷 안의 상대적인 순간으로 쓰세요(타임라인이 바뀌어도 맞도록).\n`
                : "") +
              (data.expressionSetup.scene.trim() ? `${sceneDialogueNote(data)}\n` : "") +
              `\n${ctx}${extra}`,
          },
        ] as Content,
      };
    case "plan_acting":
      return {
        schema: ActingOut,
        content: [
          {
            type: "text",
            text:
              `영상 전체 길이는 ${data.acting.duration}초로 고정입니다(2단계에서 정함). 이 시간 안에서 표정 순서와 시간 분배만 설계하세요. ` +
              `duration은 반드시 ${data.acting.duration}으로 두고, 구간은 0초에서 시작해 빈틈없이 이어져 ${data.acting.duration}초에서 끝나야 합니다. 모든 표정을 한 번씩 쓰세요. ` +
              `대사를 말할 시간이 충분하도록 하고(한국어 기준 1초에 약 4~5음절), transition에는 다음 표정으로 넘어가는 연기를 짧게 적으세요. 진행 중인 행동(먹기·마시기·담배·소품)이 있으면 넘어가는 동안에도 이어 가게 하세요. 넘어짐·낙하·충돌처럼 빠른 동작만 있는 구간은 짧게 주어(0.5초 안팎) 영상 모델이 슬로모션으로 늘이지 않게 하세요.` +
              (data.mode === "storyboard"
                ? ` 스토리보드 방식이라 컷 순서는 2단계 순서(컷 1, 2, 3 …) 그대로 두고 시간만 나누세요 — 순서를 바꾸면 컷 사이 연결이 깨집니다. transition은 다음 컷으로 넘어가는 방식입니다: 컷 하나가 쇼트 하나이므로 무엇에서 끊기는지(예: 숨이 끝나는 순간 컷, 손이 닿는 순간 컷)를 쓰세요. 다음 컷의 컷 설계 '연결'에 맞추세요: 동작 연결이면 동작의 접점 직전·직후에서 끊어 다음 컷이 그 단계부터 이어 가게, 시선 연결이면 무언가를 보는 순간에 끊고, 반응이면 대사가 끝나기 전에 끊어 대사가 듣는 사람 위로 이어지게(J/L 컷), 인서트 다음의 결과 컷은 원인이 보인 직후에. 초 단위 시각은 쓰지 마세요. transition은 이 컷의 장면 묘사·연결 상태 '끝'의 자세에서 출발해 다음 컷 '시작'의 자세로 이어져야 합니다 — 설계(그리고 그것으로 그린 러프 콘티)에 없는 새 자세·손 모양·동작을 만들지 마세요. 컷 길이는 그 컷 action의 동작을 모두 보여 줄 수 있게 주세요(동작이 많은 컷을 너무 짧게 주지 않기). 동작은 실제 속도로 무게 있게 하고, 남는 시간은 감정의 정점의 무빙 홀드(자세는 멈추고 숨·어깨·눈물만 움직임)와 동작 사이 멈춤에 주세요 — 동작을 느리게 늘이지 마세요. ${STORY_ACTING_NOTE}`
                : ` transition에서 고개가 돌아가는 동안에도 정면 대칭 얼굴로 렌즈를 똑바로 보는 순간을 만들지 마세요 — 고개를 조금 돌리거나 기울인 채로 넘어가게 하세요. ` +
                  // a change at a medium speed melts the face (Facial Acting Studio 2026-11-24); the snap is gone: always very slow
                  `transition은 언제나 '아주 천천히'로 씁니다(2초쯤, 얼굴이 한 부분씩 눈 → 눈썹·눈꺼풀 → 입, 몸도 함께 흘러감). 스냅은 쓰지 않습니다. 중간 속도로 바뀌면 얼굴이 녹듯 바뀝니다(모핑). 깨달음·충격·분노·결심처럼 급한 감정의 세기는 표정이 바뀐 뒤의 크고 분명한 몸 동작으로 내세요. transition 첫머리에 '아주 천천히'를 밝히세요. ` +
                  `둘째 구간부터는 구간마다 앞부분 2초쯤이 표정 전환입니다. 그래서 그 구간에는 '전환 2초 + 대사를 말하는 시간 + 바뀐 표정이 읽히는 한 호흡'을 주세요(대사가 없어도 4초 안팎). 그만큼 시간이 없으면 표정 수를 줄이거나 영상을 늘리라고 summary에 알리세요. ` +
                  `표정 사이의 연기는 부위별로 차례로 적고(눈썹이 풀림 → 숨을 내쉼 → 입꼬리가 올라감), 고개를 반대쪽으로 숙이거나 지나쳤다 되돌아오는 동작은 쓰지 않으며, 바뀐 표정은 한 호흡 머문 뒤 다음 동작으로 씁니다. ` +
                  `transition은 계기(무엇 때문에 바뀌는지)와, 그 변화를 실어 나르는 몸의 동작을 눈 → 고개 → 몸 순서로 씁니다(예: "그녀가 발을 내딛자 숨을 들이켜며 눈이 먼저 화면 오른쪽으로, 이어 고개가, 마지막에 손이 가슴 앞으로"). 감정이 가장 높은 구간에는 무빙 홀드를 둘 시간을 조금 더 주세요.\n${ACTING_PRINCIPLES}\n`) +
              (data.expressionSetup.scene.trim() ? ` '상황 설정·기초 대사'의 흐름(순서와 템포, 숨을 고르는 순간)을 따르세요.` : "") +
              `\n\n${ctx}${extra}`,
          },
        ] as Content,
      };
    case "check_acting": {
      // 콘티 그림 · 컷 설계 글 · 액팅(시간·전환): the three must tell the same scene
      const [base, pics] = await Promise.all([baseImage(), expressionImages(data)]);
      const story = data.mode === "storyboard";
      const unit = story ? "컷" : "표정";
      return {
        schema: ActingCheckOut,
        content: [
          ...base,
          ...pics,
          {
            type: "text",
            text:
              `4단계(액팅) 자동 점검입니다. 세 가지가 서로 같은 장면을 말하는지 ${unit}마다 비교하세요: ` +
              `① ${pics.length ? `${unit} 그림(${usesConti(data) ? "러프 콘티 — 흑백 선 그림이라 그림체·색은 보지 않음" : "완성 그림"})` : "그림(없음 — 글과 액팅만 비교)"} ` +
              `② ${unit} 설계 글(장면 묘사·카메라·연결 상태 '시작/끝') ③ 액팅(구간 길이와 '다음으로 넘어가는 연기' transition, 대사 길이).\n` +
              `찾을 충돌: 그림의 손 모양·자세·소품 상태·숏 크기가 글과 다름 / 글의 마지막 동작과 연결 상태 '끝'이 다름 / transition이 이 ${unit}의 끝 자세나 다음 ${unit}의 시작 자세와 맞지 않거나 설계에 없는 동작을 만듦 / ` +
              `구간이 그 ${unit}의 동작이나 대사를 보여 주기에 너무 짧거나(대사는 한국어 1초 약 4음절, 영어 1초 약 2.5단어), 넘어짐·충돌처럼 빠른 순간이 너무 길어 슬로모션이 될 구간 / ` +
              `${story ? "이어짐 컷 사이에서 앞 컷 끝 자세와 다음 컷 시작 자세가 다름." : "이웃 표정 사이 자세가 이어질 수 없음."}\n` +
              `issues에는 무엇과 무엇이(그림/설계 글/액팅) 어떻게 다른지 ${unit} 번호와 함께 구체적으로 적으세요(심각하면 high).\n` +
              `fixes에는 충돌을 없애는 수정을 넣으세요. 고칠 쪽 정하기: 그림이 장면 흐름·연결 규칙에 맞으면 글과 액팅을 그림에 맞추고(그림은 다시 그리려면 비용이 들고, 영상은 그림을 따라가므로), ` +
              `그림이 장면을 깨뜨리면 글은 두고 issues에 '그 ${unit} 콘티를 다시 그리기'를 적으세요. field: action/camera/continuity(설계 글, text에 새 전체 내용 — 나머지 내용과 '시작: … / 끝: …' 형식은 살림), ` +
              `transition(액팅의 넘어가는 연기, 새 전체 내용; 마지막 ${unit}에는 쓰지 않음), length(이 ${unit}의 새 길이를 seconds에, text는 빈 문자열 — 전체 ${data.acting.duration}초는 고정이므로 늘린 만큼 다른 구간이 줄어듦을 감안해 꼭 필요한 것만). ` +
              `한 ${unit}의 끝 상태를 고치면 다음 ${unit} 연결 상태의 '시작'도 함께 고치세요. 글은 지금 글과 같은 언어로 쓰세요. 충돌이 없으면 issues와 fixes를 비워 두세요.\n\n${ctx}`,
          },
        ] as Content,
      };
    }
    case "check_prompt": {
      // the exact prompt generation will send (same source as gen.ts)
      const h = buildVideoHandoff(data, data.video.startFrameAssetId ? "start_frame" : "references");
      const handled = [
        ...h.overrides.map((o) => `- 추가 연출 우선: ${o}`),
        ...h.adjustments.map((a) => `- ${a.where}: ${a.rule}`),
        ...data.video.promptFixes.map((f) => `- 이미 고친 문구(영상 프롬프트에만): ${f.note || f.target}`),
      ].join("\n");
      const warns = preRenderCheck(data, h)
        .filter((i) => i.level === "warn")
        .map((i) => `- ${i.area}: ${i.text}`)
        .join("\n");
      return {
        schema: PromptCheckOut,
        content: [
          {
            type: "text",
            text:
              `아래는 영상 모델(Kling·Seedance·Gemini Omni·MiniMax)에 보낼 최종 영상 프롬프트입니다. 렌더 전에, 서로 부딪히는 지시를 찾고 고칠 글까지 써 주세요.\n` +
              `우선순위: ① DIRECTOR'S DIRECTION(감독의 추가 연출) ② 맨 끝의 스튜디오 제약사항 ③ 앱이 만든 일반 문장·구간 설명.\n` +
              `찾을 것:\n` +
              `- 프롬프트 안의 문장끼리 부딪히는 곳 (카메라·장비·각도·구도·배경·조명·속도·소리·컷 여부 등)\n` +
              `- 구간 설명(표정·팔손 동작·전환·대사 말투)이 감독 지시나 제약사항과 맞지 않는 곳\n` +
              `- 추가 연출의 카메라 시간(예: 0–3s)이 영상 길이나 구간과 맞지 않는 곳, 시간 안에 할 수 없는 동작·대사, 한 쇼트에서 동시에 할 수 없는 지시, 영상 모델이 헷갈릴 만한 모호한 표현\n` +
              `- 아래 '자동 점검의 확인할 점' 중 글을 고쳐 풀 수 있는 것 (예: 프롬프트가 길면 추가 연출에서 앱 문장이나 제약사항과 겹치는 문장을 덜어 낸 안)\n` +              `- 애니메이션 원칙과 연속성 관점(팀 가이드): 한 쇼트에 핵심 행동이 여러 개라 시간 안에 읽히지 않는 곳, 준비 없이 갑자기 일어나는 주동작, 포즈가 녹아 바뀌게 하는 표현, 카메라 이동을 여러 개 섞은 곳(고정 또는 한 가지 이동 권장), 인물 손끝의 호와 카메라 오빗을 한 문장에 섞은 곳, 컷 분할 앞뒤로 같은 동작을 다시 시작하거나 좌우·소품·시선이 이어지지 않는 곳, '자연스럽게' 같은 모호한 말\n` +
              `앱이 이미 자동으로 조율한 아래 항목은 다시 지적하지 마세요:\n${handled || "- 없음"}\n` +
              `자동 점검의 확인할 점:\n${warns || "- 없음"}\n\n` +
              `고칠 글(fix) 쓰는 법:\n` +
              `- 글 한 칸을 바꿔 풀리는 문제에만 fix를 채우세요. 그림·시간 배분·영상 길이처럼 글로 못 고치는 문제는 fix를 null로 두고 step에 고칠 단계를 적으세요.\n` +
              (data.video.extraDirection.trim()
                ? `- direction(예전에 적어 둔 추가 연출)은 감독이 직접 쓴 글입니다. 고칠 곳만 바꾸고 나머지는 줄바꿈·제목·언어까지 그대로 둔 전체 글을 text에 쓰세요. 감독이 정한 장비·경로·속도·구도는 바꾸지 마세요.\n`
                : `- direction(추가 연출) 칸은 없어졌습니다. direction을 고치는 fix는 만들지 말고, 카메라·연출 문제는 해당 컷의 글(transition·gesture·notes)이나 step 안내로 풀어 주세요.\n`) +
              `- transition·gesture·notes·delivery는 설계 문서의 '표정 N' 번호로 고칠 표정을 정하고, voice는 expression에 인물 번호(1부터)를 적고 그 인물의 목소리 설명 전체를 고칩니다. 이 수정은 영상 프롬프트에만 쓰이고, 승인된 단계의 글은 그대로 남습니다.\n` +
              (multi ? `- 여러 인물 장면에서는 대사마다 말하는 인물이 분명한지, 두 인물의 목소리가 구별되는지, 듣는 인물이 입을 움직이라는 지시가 없는지도 확인하세요.\n` : "") +
              `- 같은 칸은 한 번만 고치세요. 같은 칸을 고쳐야 하는 문제가 여럿이면 첫 문제의 fix에 모두 반영하고, 나머지는 fix를 null로 두고 suggestion에 '위 수정에 포함'이라고 적으세요.\n` +
              `문제가 없으면 conflicts를 비우세요. suggestion에는 사람이 어느 칸을 어떻게 고치면 되는지 짧게 적으세요.\n\n` +
              `최종 영상 프롬프트 (${h.prompt.length}자):\n"""\n${h.prompt}\n"""\n\n설계 문서:\n${ctx}`,
          },
        ] as Content,
      };
    }
    case "write_english": {
      const fx = (t: "notes" | "gesture" | "transition" | "delivery" | "voice", id: string | null, s: string) => effectiveText(data, t, id, s);
      const framing = data.expressionSetup.framing;
      const storyboard = data.mode === "storyboard";
      // character-by-character: in the order of the video (the timeline), each with its expression number and time
      const dirKo = (x: { direction: (typeof data.expressions)[number]["direction"]; directionStatus?: string }) =>
        `얼굴 ${FACING_LABEL[x.direction.facing]}, ${PITCH_LABEL[x.direction.pitch]}, ${TILT_LABEL[x.direction.tilt]}, 시선 ${GAZE_LABEL[x.direction.gaze]}, 몸 ${FACING_LABEL[x.direction.body]}${
          x.directionStatus === "manual" ? " (팀이 직접 정함: 설계 글의 고개·시선 문장보다 우선)" : ""
        }`;
      const beats = (storyboard ? data.expressions : timelineOrder(data))
        .map((e) => {
          const i = data.expressions.findIndex((x) => x.id === e.id);
          const seg = data.acting.segments.find((s) => s.expressionId === e.id);
          const line = data.dialogue.lines.find((l) => l.expressionId === e.id);
          if (storyboard)
            return [
              `컷 ${i + 1}: ${e.emotion || "(제목 없음)"}`,
              `  장면 묘사: ${e.action}`,
              `  카메라: ${e.camera}`,
              `  연결 상태: ${e.continuity}`,
              ...(hasShotPlan(e.shotPlan) ? [`  컷 설계: ${shotPlanText(e.shotPlan, (id) => castLabel(data, id))}`] : []),
              `  다음 컷으로: ${seg ? fx("transition", e.id, seg.transition) : ""}`,
              line?.line
                ? `  대사(${castLabel(data, e.characterId)}): "${line.line}" (뜻: ${line.meaning}) · 말투: ${fx("delivery", e.id, line.delivery)}`
                : "  대사: 없음",
            ].join("\n");
          return [
            `표정 ${i + 1}${seg ? ` (영상 ${seg.start}~${seg.end}초)` : ""}: ${multi ? `${castLabel(data, e.characterId)} · ` : ""}${e.emotion || "(감정 미정)"} · 강도 ${INTENSITY_LABEL[e.intensity]}`,
            `  눈썹: ${e.brows}`,
            `  눈: ${e.eyes}`,
            `  입: ${e.mouth}`,
            `  메모: ${fx("notes", e.id, e.notes)}`,
            showsHands(framing) ? `  팔·손: ${fx("gesture", e.id, e.gesture)}` : "  팔·손: (손이 화면에 안 보이는 구도)",
            `  방향: ${dirKo(e)}`,
            ...(multi
              ? e.reactions.map(
                  (r) =>
                    `  같은 순간 인물 ${data.cast.findIndex((c) => c.id === r.characterId) + 1} ${castLabel(data, r.characterId)}: ${r.emotion || "(감정 미정)"} · 강도 ${INTENSITY_LABEL[r.intensity]} · 눈썹 ${r.brows} · 눈 ${r.eyes} · 입 ${r.mouth}${showsHands(framing) ? ` · 팔·손 ${r.gesture}` : ""}`,
                )
              : []),
            `  다음 표정으로: ${seg ? fx("transition", e.id, seg.transition) : ""}`,
            line?.line ? `  대사: "${line.line}" (뜻: ${line.meaning}) · 말투: ${fx("delivery", e.id, line.delivery)}` : "  대사: 없음",
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n");
      const cast = data.cast
        .map((c, i) =>
          [
            `인물 ${i + 1} (${castLabel(data, c.id)}, 화면 ${POSITION_LABEL[c.position]})`,
            `유지할 특징:\n${c.locks}`,
            `외형: ${c.appearance}`,
            `의상: ${c.outfit}`,
            `목소리: ${fx("voice", c.id, c.voice)}`,
          ].join("\n"),
        )
        .join("\n\n");
      return {
        schema: EnglishOut,
        content: [
          {
            type: "text",
            text:
              `아래 설계를 그림·영상 생성 모델에 넣을 짧은 영어로 정리하세요. 번역문을 늘어놓지 말고, 생성 모델이 바로 따를 수 있게 보이는 것과 움직임만 압축하세요. 설계에 없는 내용은 더하지 마세요.\n` +
              `- language: 대사 언어의 영어 이름\n` +
              (data.dimension === "2d"
                ? `- style: 장면 그림체를 영어 한 문장 ('2D animation'으로 표기, 3D·2.5D라고 쓰지 말 것)\n`
                : `- style: 장면 그림체를 영어 한 문장 ('3D & 2.5D animation'으로 표기, 2D라고 쓰지 말 것)\n`) +
              `- cast: 인물마다 하나씩(character = 인물 번호). look은 '유지할 특징'과 '외형'에서 그림에 보이는 식별 요소를 색·모양·위치까지 구체적인 영어 명사구로, 중요한 순서로 최대 8개${
                multi ? " (다른 인물과 구별되는 요소를 앞에)" : ""
              }. 한쪽에만 있는 장식·마크·가르마·땋은 머리·문신·팔 장신구는 캐릭터 본인 기준의 쪽을 꼭 넣으세요(예: 'temple ornament on her own left temple'). 화면 기준(screen-left)으로는 쓰지 마세요: 고개가 돌면 화면의 쪽이 바뀝니다. outfit, voice는 각각 영어 한 문장\n` +
              (storyboard
                ? `- beats: 컷마다 하나씩(panel = 컷 번호). 이 장면은 스토리보드 방식이라 필드를 이렇게 씁니다: emotion = 컷 제목(영어 2~6단어), face = 장면 묘사(누가 무엇을 하는지, 군중 포함, 대사하는 인물의 동작까지 끝까지, 영어 1~2문장, 350자 이내), body = 카메라(시작 구도와 움직임까지, 영어 한 문장, 220자 이내), delivery = 대사 말투(크기·강세 단어·단어에 맞춘 동작이나 시선을 살려 on \"word\" — action 형태로), others = 빈 배열, state = 연결 상태(화면 위치·보는 방향·이동·의상/소품 상태·빛을 빠짐없이), focus = 컷 설계의 '먼저 볼 것'(영어 명사구), bridge = 컷 설계의 '단서'(앞 컷에서 이어 받는 손·소품·시선·진행 방향·소리, 영어 한 구절 — 첫 컷은 빈 문자열). 컷 설계가 없는 컷은 focus·bridge를 빈 문자열로. continuity에는 장면의 연결 규칙을 영어로\n`
                : `- beats: 표정마다 하나씩(panel = 표정 번호). face는 중심 인물의 얼굴 연기, body는 팔·손·몸 연기, delivery는 대사 말투(크기·강세 단어·단어에 맞춘 동작이나 시선을 살려 on \"word\" — action 형태로)${
                    multi ? ". others에는 '같은 순간' 나머지 인물마다 하나씩(character = 인물 번호) emotion·face·body" : ""
                  }. 아래 표정은 영상에 나오는 순서대로 적혀 있습니다(panel은 영상 순서가 아니라 '표정 N'의 N). mood·signs·facework·change·trigger·action·hold·result는 중심 인물의 연기 흐름이고, 맨 아래 '연기 흐름' 규칙대로 씁니다${
                    multi ? "(나머지 인물은 others에 짧게: 누구에게 반응하는지와 분명한 몸 동작 하나)" : ""
                  }\n`) +
              `- arc: 장면 전체의 감정 흐름(EMOTIONAL ARC) — 영상 프롬프트의 주인공입니다. ${storyboard ? "컷들" : "표정들"}을 따라 중심 인물의 감정 상태 3~5개를 순서대로 대문자 이름으로 쓰고(예: SPENT, STRUCK, GRIEF, WILL), 상태마다 괄호 안에 눈썹·이마·눈·몸의 보이는 표시를, 상태 사이에는 그 감정을 바꾸는 계기(무엇을 보거나 듣거나 손에 쥐는 순간)를 '→ 계기 →'로 넣으세요. 계기 없이 바뀌는 상태는 쓰지 마세요. 설계에 있는 감정과 사건만 쓰고, 미소가 설계에 없으면 미소 표시는 넣지 마세요\n` +
              `- transition은 얼굴이 녹듯 바뀌는 모핑을 막는 핵심입니다. 다음 표정으로 넘어가는 변화를 실어 나르는 몸의 동작 하나로 쓰세요(눈을 깜빡이는 사이, 숨을 들이쉬며, 고개를 돌리며, 손이 얼굴 앞을 지나가며 등). 설계의 '다음 표정으로'가 있으면 그 동작을 살리세요. 마지막 표정은 빈 문자열\n` +
              (storyboard
                ? `- 초 단위 시간, 발음 설명, 얼굴·몸·시선 방향(정면·3/4·화면 왼쪽 등)은 쓰지 마세요. 방향은 앱이 확인된 값으로 따로 넣습니다. 대사 원문은 옮기지 마세요.\n` +
                  `- 스토리보드 방식이라 mood·signs·facework·change·trigger·action·hold·result와 scene·eyeline·frameZero·weight·heavy·light는 모두 빈 문자열로 두세요.\n\n`
                : `- 초 단위 시간, 발음 설명은 쓰지 마세요. emotion·face·body·transition에는 얼굴·몸 방향(정면·3/4)을 쓰지 말고(앱이 확인된 값으로 따로 넣습니다), 시선의 길은 eyeline과 action에 화면 기준으로 쓰세요. 대사 전체는 옮기지 마세요(영상 프롬프트에 따로 들어갑니다).\n\n` +
                  `연기 흐름 (인물별 연기 방식)\n${ACTING_ENGLISH_NOTE}\n`) +
              `출연진\n${cast}\n\n${storyboard && data.extras.trim() ? `군중·배경 인물: ${data.extras}\n\n` : ""}${storyboard && data.expressionSetup.continuity.trim() ? `연결 규칙: ${data.expressionSetup.continuity}\n\n` : ""}그림체(장면 공통): ${data.style}\n\n` +
              (storyboard ? "" : `상황 설정:\n${data.expressionSetup.scene.trim() || "(없음)"}\n\n`) +
              `대사 언어: ${data.dialogue.language}\n표정 그림 구도: ${FRAMING_LABEL[framing]} (${FRAMING_CUT[framing]})\n\n${beats}`,
          },
        ] as Content,
      };
    }
    case "consult":
      return null;
  }
}

/** What "AI와 상의" looks at: the base drawing, and on step 2 also the reference sheet and the expression images. */
async function consultImages(job: JobRow, data: ProjectData): Promise<Content> {
  if (job.step !== 1) return castImages(data);
  const [cast, ref, expressions] = await Promise.all([
    castImages(data),
    imageBlock(data.expressionSetup.refAssetId, "[표정 참고 시트 — 연기만 참고]"),
    expressionImages(data),
  ]);
  return [...cast, ...ref, ...expressions];
}

async function consultMessages(job: JobRow, data: ProjectData): Promise<Anthropic.Beta.BetaMessageParam[]> {
  const sb = supabaseAdmin();
  const [{ data: prior }, images] = await Promise.all([
    sb
      .from("ai_jobs")
      .select("input, output")
      .eq("project_id", job.project_id)
      .eq("kind", "consult")
      .eq("step", job.step)
      .eq("status", "done")
      .lt("created_at", new Date().toISOString())
      .neq("id", job.id)
      // the latest 10 exchanges (put back in order below)
      .order("created_at", { ascending: false })
      .limit(10),
    consultImages(job, data),
  ]);
  const earlier = (prior ?? [])
    .reverse()
    .map((p) => ({
      message: (p.input as { message?: string })?.message ?? "",
      reply: (p.output as { reply?: string })?.reply ?? "",
    }))
    .filter((t) => t.message && t.reply);
  const current =
    (data.mode !== "storyboard" && (job.step === 1 || job.step === 3) ? `${ACTING_PRINCIPLES}\n\n` : "") +
    `지금 단계: ${STEP_CONTEXT[job.step] ?? ""}\n현재 입력값:\n${projectContext(data, job.step)}\n\n` +
    `요청: ${job.input.message ?? ""}\n\n` +
    (earlier.length && images.length ? `(그림은 대화 맨 앞에 있으며, 지금 상태의 그림입니다.)\n` : "") +
    `질문에 답만 하면 proposal은 null. 내용을 바꾸자는 요청이면 이 단계 전체를 수정한 결과를 proposal에 넣고, reply에 무엇을 바꿨는지 짧게 설명하세요.`;
  return consultConversation(images, earlier, current);
}

/** Execute one queued job. Never throws — failures are written to the row. */
/** What the jump check finds in a proposed storyboard (as it would be once applied). */
const storyboardJumps = (data: ProjectData, out: StoryboardOutT) => cutWarnings(applyStoryboard(data, out)).filter((w) => w.kind !== "reason");

/**
 * One more pass when the design shows the same picture twice across a cut (the same people from the same direction,
 * a size one step apart) or a run of alike shots: the AI gets the app's findings and fixes those cuts. The revision
 * is kept only when it has fewer jumps; a failed revision keeps the first design.
 */
type ClaudeResult = Awaited<ReturnType<typeof callClaude>>;
async function reviseJumps(
  data: ProjectData,
  schema: z.ZodType,
  first: Anthropic.Beta.BetaMessageParam,
  result: ClaudeResult,
  deadline: number,
): Promise<ClaudeResult> {
  const found = storyboardJumps(data, result.output as StoryboardOutT);
  if (!found.some((w) => w.kind === "jump")) return result;
  const auto = data.expressionSetup.autoLength;
  try {
    const again = await callClaude(
      schema,
      BASE_SYSTEM,
      [
        first,
        { role: "assistant", content: JSON.stringify(result.output) },
        {
          role: "user",
          content:
            `앱의 점프 검사가 이 설계에서 컷이 바뀌어도 같은 그림이 튀어 보이는 곳을 찾았습니다(컷 설계의 size·view·subject 기준):\n${found.map((w) => `- ${w.message}`).join("\n")}\n\n` +
            `컷 분할 원칙 ③·⑤대로 이 곳들을 고친 설계 전체를 다시 주세요. 컷마다 '새로 읽는 것'을 다시 보고: 새로 보일 것이 없으면 ${
              auto ? "두 컷을 한 쇼트로 합치고(컷 수와 seconds도 다시 맞춤)" : "컷 수가 정해져 있으니(직접 정함) 합치지 말고 한 컷의 역할을 반응·인서트·관계 쪽으로 바꾸고"
            }, 있으면 카메라 방향을 바꾸세요 — 축의 같은 쪽 안에서 말하는 사람 어깨 너머로 듣는 사람의 정면 3/4, 그 리버스, 손·접촉 인서트, 또는 크기를 두 단계 이상. ` +
            `camera 글과 size·view·subject를 함께 고치고, 바뀐 컷의 state '시작'·'끝'과 이웃 컷의 연결이 이어지게 하세요. 문제없는 컷은 그대로 두고, summary 끝에 무엇을 고쳤는지 한 줄로 덧붙이세요.`,
        },
      ],
      "medium",
      deadline,
    );
    const left = storyboardJumps(data, again.output as StoryboardOutT).filter((w) => w.kind === "jump").length;
    const before = found.filter((w) => w.kind === "jump").length;
    console.info(`[ai] storyboard jump check: ${before} → ${left} after one revision`);
    if (left >= before) return result;
    return {
      output: again.output,
      usage: {
        ...again.usage,
        input: result.usage.input + again.usage.input,
        output: result.usage.output + again.usage.output,
        cacheRead: result.usage.cacheRead + again.usage.cacheRead,
        cacheWrite: result.usage.cacheWrite + again.usage.cacheWrite,
      },
    };
  } catch (e) {
    console.warn(`[ai] storyboard jump revision failed, the first design is kept: ${e instanceof Error ? e.message : e}`);
    return result;
  }
}

export async function runJob(jobId: string) {
  const sb = supabaseAdmin();
  const { data: job } = await sb.from("ai_jobs").select("*").eq("id", jobId).maybeSingle<JobRow>();
  if (!job) return;
  await sb.from("ai_jobs").update({ status: "running" }).eq("id", jobId);
  const deadline = Date.now() + CLAUDE_BUDGET_MS;
  try {
    const { data: ver } = await sb
      .from("project_versions")
      .select("data")
      .eq("project_id", job.project_id)
      .eq("version", job.based_on_version)
      .maybeSingle();
    const read = readProjectData(ver?.data);
    if (read.recovered) throw new Error("저장된 내용을 읽지 못했습니다. ‘기록’에서 이전 버전으로 되돌린 뒤 다시 시도하세요.");
    const data = read.data;

    let result: Awaited<ReturnType<typeof callClaude>>;
    if (job.kind === "consult") {
      const messages = await consultMessages(job, data);
      result = await callClaude(consultSchemaFor(job.step, data.mode === "storyboard"), BASE_SYSTEM, messages, "medium", deadline);
    } else {
      const req = await buildRequest(job, data);
      if (!req) throw new Error("알 수 없는 작업입니다.");
      // Text-only planning jobs do not need the deepest reasoning; image analysis keeps "high".
      // (Effort stays fixed per kind: changing it would also miss the prompt cache.)
      const effort =
        job.kind === "write_dialogue" || job.kind === "plan_acting" || job.kind === "check_prompt" || job.kind === "check_acting" || job.kind === "write_english" ? "medium" : "high";
      const first: Anthropic.Beta.BetaMessageParam = { role: "user", content: cacheThroughLastImage(req.content) };
      result = await callClaude(req.schema, BASE_SYSTEM, [first], effort, deadline);
      // 컷 분할 (Shot-X): the app's own jump check reads the storyboard design; what it finds goes back once to be fixed,
      // while two minutes of the job's time are left (one that runs out keeps the first design)
      if (job.kind === "design_expressions" && data.mode === "storyboard" && deadline - Date.now() > 120_000)
        result = await reviseJumps(data, req.schema, first, result, deadline);
    }
    const u = result.usage;
    // the model that answered (a server-side fallback can answer with another model than asked)
    console.info(`[ai] ${job.kind} (${u.model}): input ${u.input} (cache read ${u.cacheRead}, cache write ${u.cacheWrite}), output ${u.output}`);
    // the English, tied to the Korean of this version (the client applies it as it arrives)
    if (job.kind === "write_english") result.output = { sheet: buildEnglishSheet(data, result.output as EnglishOutT) };
    // tie each text fix to the exact text it replaces, so the team applies it only while that text is unchanged
    if (job.kind === "check_prompt") {
      const out = result.output as PromptCheckOutT;
      result.output = {
        ...out,
        conflicts: out.conflicts.map((c) => ({ ...c, fix: c.fix ? resolveFix(data, c.fix) : null })),
      };
    }

    await sb
      .from("ai_jobs")
      .update({
        status: "done",
        output: result.output as object,
        input_tokens: result.usage.input,
        output_tokens: result.usage.output,
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
  } catch (e) {
    // the API's own reason goes to the team and to the server log (a bare "400" left nothing to act on)
    const message = aiErrorMessage(e);
    console.error(aiErrorLog(job.kind, e));
    await sb
      .from("ai_jobs")
      .update({ status: "failed", error: message, finished_at: new Date().toISOString() })
      .eq("id", jobId);
  }
}
