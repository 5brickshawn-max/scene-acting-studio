/**
 * 연기와 영상 프롬프트 (2026-12-17). The acting know-how of the team's Facial Acting Studio (캐릭터 액팅 스튜디오),
 * carried into the series pipeline: the AI designs each shot's acting by the same principles (the emotion is the
 * protagonist, every change has a trigger, eyes → head → body, two speeds of change, moving holds, gestures on the
 * words of the line), and the prompt ends with the same fixed lines (breath and blinks, moving holds, stepped
 * motion). What differs: no pose pictures. A sequence is drawn from the character sheets, the place, the props
 * and this text alone, so what a pose picture showed (where the hands are, which way the head is turned) is said
 * in words, shot by shot.
 *
 * A sequence is a run of consecutive shots of one scene sent to the video model as one clip (hard cuts inside).
 */
import { FORMAT_ASPECT, LOOK_KIND_LABEL, SEQ_MAX_SECONDS, SEQ_MAX_SHOTS, blockSeconds, shotLooks, speakersOf, type Character, type EpisodeData, type Look, type Scene, type SeriesData, type Shot } from "./model";
import { heightOf, lineupOf, lineupRefLine, sizesIn, sizesLine, type SizeItem } from "./sizes";
export { SEQ_MAX_SECONDS, SEQ_MAX_SHOTS };
import { ANGLE_EN, MOVE_EN, SIZE_EN, aspectOf, layoutLine, type CastEntry } from "./board";

// ───────────────────────── sequences ─────────────────────────

/** One clip: what the video models take well in one go. */

export type Sequence = { id: string; first: number; shots: Shot[]; seconds: number };

/**
 * A scene's shots in sequences: a new one starts where the team cut (`seqBreak`), and where one more shot would
 * pass the length a clip holds. A sequence is known by its first shot.
 */
export function sequencesOf(sc: Scene): Sequence[] {
  const out: Sequence[] = [];
  sc.shots.forEach((sh, i) => {
    const cur = out.at(-1);
    if (!cur || sh.seqBreak || cur.shots.length >= SEQ_MAX_SHOTS || cur.seconds + sh.seconds > SEQ_MAX_SECONDS + 0.001) out.push({ id: sh.id, first: i, shots: [sh], seconds: sh.seconds });
    else {
      cur.shots.push(sh);
      cur.seconds += sh.seconds;
    }
  });
  return out;
}

// ───────────────────────── speech time ─────────────────────────

/** Pauses as the video model plays them (measured in the acting studio): an ellipsis mid-line, a sentence end mid-line. */
const PAUSE_ELLIPSIS = 0.7;
const PAUSE_SENTENCE = 0.4;
/** the breath before a line */
export const LINE_LEAD = 0.5;

/** How long a spoken line takes, pauses included (Korean ≈ 4.5 syllables a second, other writing ≈ 2.7 words). */
export function speechSeconds(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  const hangul = (t.match(/[가-힣]/g) ?? []).length;
  const words = (t.replace(/[가-힣]/g, " ").match(/[\p{L}\p{N}'’]+/gu) ?? []).length;
  let pause = 0;
  for (const m of t.matchAll(/[.!?…。！？]+/g)) {
    const end = (m.index ?? 0) + m[0].length;
    if (!/[\p{L}\p{N}]/u.test(t.slice(end))) continue;
    pause += /…|\.{2,}/.test(m[0]) ? PAUSE_ELLIPSIS : PAUSE_SENTENCE;
  }
  return Math.round((hangul / 4.5 + words / 2.7 + pause) * 10) / 10;
}

/** The dialogue a shot plays, in order. */
export function shotLines(sc: Scene, sh: Shot) {
  const ids = new Set(sh.blockIds);
  return sc.blocks.filter((b) => ids.has(b.id) && b.kind === "dialogue" && b.text.trim());
}
/** What a shot's lines need: each line with the breath before it. 0 without dialogue. */
export const shotSpeechSeconds = (sc: Scene, sh: Shot) => Math.round(shotLines(sc, sh).reduce((t, b) => t + LINE_LEAD + speechSeconds(b.text), 0) * 10) / 10;

// ───────────────────────── what the AI is told ─────────────────────────

/**
 * The acting principles, as the acting studio gives them to its director (2026-11 to 2026-12, each line earned by
 * a take that went wrong), re-cut for shots of every size and for more than one person in the frame.
 */
export const SERIES_ACTING_PRINCIPLES = [
  "연기 원칙 (팀의 캐릭터 액팅 스튜디오에서 영상으로 효과가 확인된 방식):",
  "- 감정이 주인공입니다. 쇼트마다 인물의 감정 상태 하나를 정하고(state), 그 상태가 눈썹·이마·눈·몸에 어떻게 보이는지 씁니다(signs). 한 얼굴로 굳지 않고 계속 살아 있는 연기입니다.",
  "- 대사의 겉뜻보다 속마음(서브텍스트)을 연기합니다. 쇼트마다 의도를 정합니다: 이 순간 인물이 상대(또는 자신)에게 바라는 것을 동사로(말을 멈추게 하려고, 기를 꺾으려고, 붙잡으려고). 손짓·고개·말투가 그 의도를 실행합니다.",
  "- 상태가 바뀔 때마다 계기가 있습니다(원인 → 반응: 상대의 말, 눈에 들어온 것, 깊은 숨). 계기 없이 표정이 바뀌지 않습니다.",
  "- 바뀔 때는 눈이 먼저, 그다음 고개, 그다음 몸이 차례로 움직입니다. 한꺼번에 움직이지 않습니다. 눈동자가 먼저 대상에 가 닿고, 시선이 닿은 뒤에 턱이 올라오거나 고개·어깨가 따라갑니다.",
  "- 표정이 바뀌는 속도는 둘 중 하나입니다(change): slow — 아주 천천히, 2초쯤 얼굴이 한 부분씩(눈 → 눈썹·눈꺼풀 → 입), 몸도 함께 흘러감. snap — 숨을 들이쉬고 깜빡이는 짧은 준비 뒤 얼굴이 몇 프레임 만에 바뀌고 고개 각도는 그대로. 중간 속도로 스르르 바뀌면 얼굴이 녹듯 바뀝니다(모핑). 깨달음·충격·분노·결심·끊는 말은 snap, 차오르는 슬픔·그리움·풀어짐·체념은 slow. 쇼트 안에서 감정이 바뀌지 않으면 비웁니다.",
  "- 연기의 크기는 몸이 맡습니다. 쇼트마다 어깨가 들리거나 떨어지고, 상체가 기울거나 물러나고, 팔이 움직이는 크고 분명한 몸 동작을 한 번 넣습니다. 숨·깜빡임·시선만으로 쇼트를 채우지 않습니다. 고개와 머리카락은 차분하게 둡니다.",
  "- 동작은 실제 속도 그대로, 무게가 실린 결과로 보여 줍니다(전체를 빠르게 하지 않음). 몸은 관절을 따라 움직입니다: 고개는 목에서 돌고 어깨가 뒤따르며, 팔은 어깨 → 팔꿈치 → 손목 차례로 한 길로 움직이고 손은 화면 안에 보인 채 이동합니다.",
  "- 감정이 가장 높은 순간은 큰 자세를 그대로 두고 숨·어깨·눈과 상체의 작은 움직임이 이어지는 무빙 홀드로 시간을 줍니다(hold, 시퀀스에서 한두 쇼트만). 손의 작은 일(끈·머리카락·소품 만지작거림)은 무빙 홀드나 긴 멈춤에서만 씁니다.",
  "- 대사가 있으면 손짓·시선·고개 동작을 대사의 특정 단어에 맞춥니다(on \"원문 단어\": '잠깐'에서 손바닥을 들고, '처음부터'에서 손바닥을 펼침). 힘주어 말하는 단어에서 동작이 일어납니다. 말하기 전에 숨을 들이쉬고, 이름이나 힘준 말 직후 숨이 한 번 걸리며, 말이 끝난 뒤의 작은 반응(아랫입술이 한 번 떨림)을 둡니다.",
  "- 손짓·고갯짓은 말없이 전하는 뜻까지 정합니다(멈추라는 듯 두 손바닥을 듦, '바로 저기' 하고 턱으로 가리킴, '됐어' 하며 눈을 굴림). 같은 동작도 인물의 태도로 결이 달라집니다(여유: 서두르지 않는 최소한의 동작, 다급함: 앞으로 쏠리는 몸, 망설임: 멈칫하는 손). 캐릭터의 성격과 말투를 따르고, 장면이 코믹하면 애니메이션식 과장(눈 굴림, 볼 부풀림, 과장된 으쓱)도 씁니다.",
  "- 하던 동작(걷기, 씹기, 물건 들기)은 반응하는 동안에도 이어 가고, 말이 아닌 소리(한숨, 짧은 웃음, 콧소리)도 연기로 적습니다.",
  "- 시선과 고개는 시계추처럼 왔다 갔다 하지 않습니다. 한 번 옮긴 시선·고개는 그 자리에 머물거나 다른 곳으로 더 나아가고, 돌아와야 하면 처음과 다른 높이·기울임에 다른 박자로 닿습니다. 눈동자는 고개와 따로 자주 움직입니다(고개는 그대로 두고 눈만 흘끗, 아래로 떨구기).",
  "- 얼굴은 좌우 대칭으로 두지 않습니다. 눈썹의 높이·기울기, 눈꺼풀이 열린 정도, 입꼬리를 좌우 다르게(화면 기준: screen-left / screen-right). 정면에 가까운 얼굴은 차이를 아주 조금만, 3/4·옆 각도나 한쪽 감정(비웃음·의심·능청)은 분명하게. 눈은 자연스러운 크기를 지키고 놀람도 조금만 커집니다.",
  "- 크기는 mm 같은 수치 대신 눈에 보이는 말로 씁니다(분명히 들림, 크게 우묵해짐, 살짝 처짐).",
  "- 장신구·보석이 반짝이거나 빛난다는 말은 쓰지 않습니다(영상에서 빛 효과가 됩니다). 흔들림·부딪힘·자리 잡음으로 씁니다.",
  "",
  "쇼트 사이즈에 따라 연기를 싣는 곳이 다릅니다:",
  "- EWS·WS·FS(넓은 쇼트): 얼굴은 작게 보입니다. 실루엣으로 읽히는 몸 전체의 연기 — 자세, 무게 중심, 걸음, 큰 팔 동작, 인물 사이의 거리와 방향. face는 비웁니다.",
  "- MS(미디엄): 상체와 팔·손이 주인공. 어느 손인지 화면 기준으로(screen-left hand). face는 한 구절만.",
  "- MCU·CU·ECU(가까운 쇼트): 얼굴 근육을 네 부분으로 따로 정합니다(face): 'brows: …; lids: …; eyes: …; cheeks: …' — 눈썹(안쪽·꼬리·좌우 높이), 눈꺼풀(위·아래, 좌우), 눈동자(어디를 보고 언제 옮기는지), 볼 근육(올라감·굳음·떨림). 몸의 크기는 화면에 보이는 목·어깨·윗가슴이 맡습니다(어깨가 들리거나 떨어짐, 가슴이 차오르고 꺼짐). 팔·손은 화면에 들어올 때만 씁니다.",
  "",
  "여러 쇼트, 여러 인물:",
  "- 참고 그림은 캐릭터 시트·장소·소품뿐입니다. 포즈 그림이 없으니 쇼트가 시작할 때 인물이 어떤 자세인지, 손이 어디 있는지를 action의 첫머리에 말로 적습니다.",
  "- 컷을 넘어 이어집니다: 앞 쇼트에서 들고 있던 것, 올린 손, 앉은 자세, 젖은 머리는 다음 쇼트에서도 그대로입니다. 손을 바꾸거나 자세를 바꾸면 그 동작을 따로 씁니다. 화면에서의 좌우와 진행 방향은 쇼트의 배치를 따릅니다.",
  "- 말하지 않는 인물도 연기합니다: 듣는 동안 무엇에 반응하는지(리액션)를 적습니다. 화면에 있는 인물마다 cast 항목 하나씩. 두 인물이 같은 동작을 거울처럼 하지 않습니다.",
  "- 한 쇼트에 동작 하나. 영상 모델은 짧은 쇼트에서 여러 동작을 다 하지 못합니다: 2~3초 쇼트는 계기 → 반응 하나, 4초 이상이면 반응 뒤에 이어지는 동작 하나까지.",
].join("\n");

export const SPEECH_RULE = `대사 시간은 말만이 아니라 쉼까지 셉니다(실제 영상에서 잰 값): 한국어는 1초에 약 4.5음절, 그 밖의 언어는 1초에 약 2.7단어, 대사 안의 말줄임표(…)마다 약 ${PAUSE_ELLIPSIS}초, 문장이 끝나고 다음 문장이 이어지는 자리마다 약 ${PAUSE_SENTENCE}초, 대사 앞의 숨 약 ${LINE_LEAD}초. 대사가 쇼트 길이를 넘으면 연기를 줄이지 말고 summary에 알려 주세요.`;

// ───────────────────────── the fixed lines of every prompt (the acting studio's, as written) ─────────────────────────

export const BREATH_BLINK =
  "BREATH, BLINKS AND EYES, the whole time: chest and shoulders rise and fall with each breath, a breath in before each line; natural blinks every few seconds; the eyes often move on their own while the head stays still, and the gaze wavers when the feeling does. Eyes and head move unevenly, like a person: each look or turn lands somewhere new, in its own time; one that comes back settles at a different height or tilt than where it left.";
export const MOVING_HOLDS =
  "MOVING HOLDS: every held pose stays alive, through each line and each pause: the breath, the shoulders and the eyes keep moving, and the stressed words land with a small move of the shoulders or upper body.";
export const ORDER_LINE = "Every change has a cause and travels in order: the eyes first, then the head, then the body; the body carries the size of the acting, at real speed with real weight.";
export const CHANGE_DEF = {
  slow: "SLOW CHANGE: about two seconds, eyes first, then brows and lids, then mouth, stepping through in-between poses into the next expression.",
  snap: "SNAP CHANGE: a breath in and a blink, then the face changes in a few frames, the head keeping its angle, while the shoulders and torso act the change at full size; accessories and hair ends sway once and rest.",
} as const;
const CHANGE_MARK = { slow: "SLOW CHANGE.", snap: "SNAP CHANGE." } as const;
export const NO_MUSIC = "Audio: the voices and natural sound only, music silent.";
export const STUDIO_CONSTRAINTS = [
  "Ones at 24fps with 2.5D & 3D Animation-Style, every character, creature and moving object inside the frame stepping pose to pose. NO morphing. Never gliding. NO smooth interpolation.",
  "SECONDARY ACTION on ones: whichever loose elements are present (hair, clothing, fabric, straps, accessories, fur) swinging, streaming and settling with follow-through.",
].join("\n\n");

/** Video models follow a prompt of about this length well; each shot past three brings its own room. */
export const PROMPT_TARGET = 6000;
export const PROMPT_PER_SHOT = 700;

// ───────────────────────── assembling a sequence's prompt ─────────────────────────

export type PromptRef = {
  n: number;
  kind: "key" | "character" | "location" | "prop" | "costume" | "size";
  name: string;
  assetId: string;
  /** a character's sheet: whose, and of which look (null: the base design) */
  characterId?: string;
  look?: Look | null;
};
export type VoiceRef = { n: number; name: string; assetId: string };
export type SequencePrompt = {
  /** voice samples sent as audio references, in the order the prompt names them */
  voices: VoiceRef[];
  prompt: string;
  refs: PromptRef[];
  /** what is missing or will not fit, for the team (Korean) */
  warnings: string[];
  target: number;
  /** every shot has its acting written */
  designed: boolean;
  /** everyone in it with their height, if set (empty when sizes are not sent) */
  sizes: SizeItem[];
};

const norm = (v: string) => v.replace(/\s+/g, "").toLowerCase();
const sentence = (t: string) => {
  const c = t.replace(/\s+/g, " ").trim();
  return !c || /[.!?…。]["”]?$/.test(c) ? c : `${c}.`;
};
const lensWord = (mm: number) => (mm <= 24 ? "wide lens" : mm >= 70 ? "telephoto lens" : mm >= 45 ? "portrait lens" : "normal lens");
const t1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const LANG_EN: Record<string, string> = { 한국어: "Korean", 영어: "English", 일본어: "Japanese", 중국어: "Chinese", 스페인어: "Spanish", 프랑스어: "French" };

// ───────────────────────── 모습: outfits and forms ─────────────────────────

const lookLabel = (l: Look | null) => (l === null ? "the base design" : `the ${l.kind === "form" ? "form" : "outfit"} "${l.name.trim() || (l.kind === "form" ? "transformed" : "changed")}"`);
const lookRefName = (name: string, l: Look | null | undefined) => (l ? `${name} — ${l.name.trim() || LOOK_KIND_LABEL[l.kind]}` : name);
/** Who appears in a shot (framed, or acting in it). */
const inShot = (sh: Shot, id: string) => sh.characterIds.includes(id) || sh.acting.cast.some((a) => a.characterId === id);
/** The looks of one character a run of shots shows, in the order they appear (null: the base design). */
function looksShown(c: Character, shots: Shot[]): (Look | null)[] {
  const out: (Look | null)[] = [];
  for (const sh of shots) {
    if (!inShot(sh, c.id)) continue;
    const { look, from } = shotLooks(c, sh);
    for (const l of [from, look]) if (l !== undefined && !out.includes(l)) out.push(l);
  }
  return out.length ? out : [null];
}
/** The reference line of a sheet of a character who shows more than the base design (`frame`: for one picture, not a list of shots). */
function variedRefLine(r: PromptRef, name: string, frame = false): string {
  const tail = `the sheet's layout and blank background are not part of the ${frame ? "picture" : "scene"}.`;
  const l = r.look ?? null;
  if (l === null)
    return `- Image ${r.n}: ${name}, character design sheet — the base design. ${name}'s face, proportions and hair come from this sheet whatever ${name} wears; ${frame ? "the costume too, unless another outfit is named below" : 'in the shots that say "base design", the costume too'}. T${tail.slice(1)}`;
  if (l.kind === "outfit") return `- Image ${r.n}: ${name} in ${lookLabel(l)}, design sheet: the same character in other clothes. ${frame ? "Draw this face, hair and this outfit exactly" : `Keep this face, hair and this outfit exactly in the shots that say ${name} wears it`}; ${tail}`;
  return `- Image ${r.n}: ${name} transformed into ${lookLabel(l)}, design sheet of that form. ${frame ? "In this frame" : `In the shots that say ${name} is in this form,`} ${name} looks exactly like this — body shape, colours, face; ${tail}`;
}

/** What a shot's list says about the look of one character ("" when the character only ever shows the base design). */
function lookLine(c: Character, sh: Shot, refs: PromptRef[], withImages: boolean): string {
  const name = c.name.trim();
  const { look, from } = shotLooks(c, sh);
  const img = (l: Look | null) => {
    const r = withImages ? refs.find((x) => x.kind === "character" && x.characterId === c.id && (x.look ?? null) === l) : undefined;
    // a look without a sheet goes by its description
    return r ? ` (Image ${r.n})` : l?.description.trim() ? ` (${l.description.replace(/\s+/g, " ").trim().replace(/[.]+$/, "")})` : "";
  };
  if (from !== undefined) return `${name} begins in ${lookLabel(from)}${img(from)} and changes on screen into ${lookLabel(look)}${img(look)}: the change happens inside this shot, in one continuous motion, and ${name} ends the shot fully in ${lookLabel(look)}.`;
  return look === null ? `${name} is in ${lookLabel(null)}${img(null)}.` : look.kind === "form" ? `${name} is in ${lookLabel(look)}${img(look)}.` : `${name} wears ${lookLabel(look)}${img(look)}.`;
}

/** The place's picture: the 장소 asset named like the scene's place. */
export function locationOf(series: SeriesData, sc: Scene) {
  const place = norm(sc.place);
  if (!place) return undefined;
  const locs = series.assets.filter((a) => a.kind === "location" && a.name.trim());
  return locs.find((a) => norm(a.name) === place) ?? locs.find((a) => place.includes(norm(a.name)) || norm(a.name).includes(place));
}

/**
 * The text and the reference pictures one sequence is generated from. References, in the order they are attached:
 * the characters in the sequence (their sheet, else their 기준 그림), the place, then the props and costumes its
 * shots name. The acting comes from each shot's design; a shot without one goes with its description alone.
 */
export function sequencePrompt(series: SeriesData, ep: EpisodeData, sc: Scene, seq: Sequence, opts: { voices?: boolean; key?: "ref" | "start"; /** the size chart sent along (its picture's id) */ lineup?: string } = {}): SequencePrompt {
  const warnings: string[] = [];
  const aspectText = FORMAT_ASPECT[series.format];
  const aspect = aspectOf(aspectText);
  const cast: CastEntry[] = series.characters.map((c) => ({ id: c.id, name: c.name.trim(), cm: heightOf(series, c.id) }));
  const byId = new Map(series.characters.map((c) => [c.id, c]));
  const meta = sc.seqs[seq.id];

  // who and what is in it
  const people: Character[] = [];
  for (const sh of seq.shots)
    for (const id of [...sh.characterIds, ...sh.acting.cast.map((a) => a.characterId)]) {
      const c = byId.get(id);
      if (c && c.name.trim() && !people.includes(c)) people.push(c);
    }
  const refs: PromptRef[] = [];
  const add = (kind: PromptRef["kind"], name: string, assetId: string, of?: { characterId: string; look: Look | null }) => refs.push({ n: refs.length + 1, kind, name, assetId, ...of });
  // 키프레임: the picture the video opens on goes first
  const keyId = opts.key ? sc.clips[seq.id]?.key : "";
  if (keyId) add("key", "첫 프레임", keyId);
  // 모습: a character who shows another look than the base design gets one sheet per look, and every shot names the look
  const varied = new Set<string>();
  for (const c of people) {
    const shown = looksShown(c, seq.shots);
    if (shown.length > 1 || shown[0] !== null) varied.add(c.id);
    // an outfit without its own sheet is drawn from the base design and its description
    const needBase = shown.includes(null) || shown.some((l) => l && l.kind === "outfit" && !l.sheetAssetId);
    const pic = c.sheetAssetId || c.imageAssetId;
    if (needBase) {
      if (pic) add("character", c.name.trim(), pic, { characterId: c.id, look: null });
      else warnings.push(`${c.name}: 캐릭터 시트나 기준 그림이 없습니다(작품의 캐릭터 단계에서 만드세요). 글만으로는 얼굴이 쇼트마다 달라집니다.`);
    }
    for (const l of shown) {
      if (!l) continue;
      if (l.sheetAssetId) add("character", lookRefName(c.name.trim(), l), l.sheetAssetId, { characterId: c.id, look: l });
      else warnings.push(`${c.name} · ${l.name || LOOK_KIND_LABEL[l.kind]}: 이 ${l.kind === "form" ? "변신 형태" : "의상 변형"}의 시트가 없습니다(캐릭터 단계에서 만드세요). 설명 글만으로 보내서 쇼트마다 모습이 달라질 수 있습니다.`);
    }
  }
  for (const sh of seq.shots)
    for (const c of people) {
      const gone = [sh.looks[c.id], sh.lookFrom[c.id]].filter((id) => id && id !== "base" && !c.looks.some((l) => l.id === id));
      if (gone.length && inShot(sh, c.id) && !warnings.some((w) => w.startsWith(`${c.name}: 쇼트에 고른`))) warnings.push(`${c.name}: 쇼트에 고른 모습이 캐릭터 설정에서 지워졌습니다. 기본 모습으로 보냅니다(쇼트 분할에서 다시 고르세요).`);
    }
  const loc = locationOf(series, sc);
  if (loc?.imageAssetId) add("location", loc.name.trim(), loc.imageAssetId);
  else warnings.push(`장소 ‘${sc.place || "미정"}’의 그림이 없습니다(작품의 애셋에서 같은 이름의 장소를 만들고 그림을 그리세요).`);
  const things = [...new Set(seq.shots.flatMap((sh) => sh.assetIds))].map((id) => series.assets.find((a) => a.id === id)).filter((a) => a && a.kind !== "location");
  for (const a of things) {
    if (a!.imageAssetId) add(a!.kind === "costume" ? "costume" : "prop", a!.name.trim(), a!.imageAssetId);
    else warnings.push(`${a!.name}: 애셋 그림이 없습니다.`);
  }
  // 크기: how tall those in it are next to each other — in words, and as a picture when one is sent (last, so the others keep their numbers)
  const sizes = ep.sendSizes ? sizesIn(series, people, (c) => looksShown(c, seq.shots)) : [];
  const chart = lineupOf(sizes);
  if (opts.lineup && chart.length) add("size", "크기 비교표", opts.lineup);
  const refLine = (r: PromptRef) =>
    r.kind === "size"
      ? lineupRefLine(r.n, chart)
      : r.kind === "key"
      ? `- Image ${r.n}: the first frame of the video. Open on exactly this picture — its framing, poses, costumes and light — then the action begins.`
      : r.kind === "character" && r.characterId && varied.has(r.characterId)
      ? variedRefLine(r, byId.get(r.characterId)?.name.trim() ?? r.name)
      : r.kind === "character"
      ? `- Image ${r.n}: ${r.name}, character design sheet. Keep this face, proportions, hair and costume exactly, in every shot; the sheet's layout and blank background are not part of the scene.`
      : r.kind === "location"
        ? `- Image ${r.n}: the place (${r.name}). Keep its architecture, layout, colours and light; the camera finds new angles inside it.`
        : r.kind === "costume"
          ? `- Image ${r.n}: costume (${r.name}), worn as shown.`
          : `- Image ${r.n}: prop (${r.name}). Keep its shape, colour and size.`;

  // 목소리 샘플: one per character who speaks in this sequence (only where the video model takes audio)
  const voices: VoiceRef[] = [];
  const castNames = series.characters.map((c) => c.name.trim()).filter(Boolean);
  if (opts.voices) {
    const speakers = new Set(seq.shots.flatMap((sh) => shotLines(sc, sh).flatMap((b) => speakersOf(b.character, castNames))));
    for (const c of series.characters)
      if (speakers.has(c.name.trim()) && c.voiceSampleAssetId) voices.push({ n: voices.length + 1, name: c.name.trim(), assetId: c.voiceSampleAssetId });
    const without = [...speakers].filter((n) => n && !voices.some((v) => v.name === n));
    if (without.length) warnings.push(`목소리 샘플이 없는 인물이 말합니다: ${without.join(", ")}. 이 인물의 목소리는 영상마다 달라질 수 있습니다(작품의 캐릭터 단계에서 목소리 샘플을 만드세요).`);
  }
  const total = seq.shots.reduce((t, sh) => t + sh.seconds, 0);
  const language = series.world.language.trim() || "한국어";
  const head = `${aspectText} animated sequence, ${seq.shots.length} ${seq.shots.length === 1 ? "shot" : "shots"}, ${t1(total)} seconds in all. ${
    seq.shots.length > 1 ? "Hard cut exactly at each listed time; cuts are the only transitions. " : "One continuous shot, no cuts. "
  }${varied.size ? "The place stays the same from shot to shot. Each character appears in the look their shot names (base design, outfit or form) and keeps it until a shot names another." : "The characters, their costumes and the place stay the same from shot to shot."}`;
  // a model that takes the first frame as its only picture gets no reference list
  const startOnly = Boolean(keyId) && opts.key === "start";

  let at = 0;
  const usedChange = new Set<"slow" | "snap">();
  let designed = true;
  const shots = seq.shots.map((sh, k) => {
    const from = at;
    at += sh.seconds;
    const a = sh.acting;
    if (!a.cast.length && !a.en.trim()) designed = false;
    const lines: string[] = [];
    lines.push(`[${t1(from)}–${t1(at)}s] Shot ${k + 1}: ${SIZE_EN[sh.size]}, ${ANGLE_EN[sh.angle]}, ${MOVE_EN[sh.move]}, ${lensWord(sh.lens)}. ${sentence(a.en.trim() || sh.description.trim())}`);
    const inFrame = sh.characterIds.map((id) => byId.get(id)?.name.trim()).filter(Boolean);
    lines.push(inFrame.length ? `In frame: ${inFrame.join(", ")}${people.length > inFrame.length ? " (only)" : ""}.` : "Nobody in frame.");
    for (const c of people) if (varied.has(c.id) && inShot(sh, c.id)) lines.push(lookLine(c, sh, refs, !startOnly));
    if (k > 0 && !sh.seqBreak) lines.push("Same place and moment as the shot before, another angle; poses, hands and props carry over the cut.");
    if (sh.board) {
      const layout = layoutLine(sh.board, cast, ep.dummies, aspect);
      if (layout) lines.push(`Layout: ${layout}`);
    }
    for (const p of a.cast) {
      const name = byId.get(p.characterId)?.name.trim();
      if (!name) continue;
      if (p.change) usedChange.add(p.change);
      const state = p.state.trim() ? `${p.state.trim().toUpperCase()}${p.signs.trim() ? ` (${p.signs.trim().replace(/[.]+$/, "")})` : ""}. ` : "";
      const face = p.face.trim() ? ` Face: ${sentence(p.face)}` : "";
      lines.push(`${name}: ${state}${p.change ? `${CHANGE_MARK[p.change]} ` : ""}${sentence(p.action)}${face}`.trim());
    }
    if (a.hold.trim()) lines.push(`Moving hold: ${sentence(a.hold)}`);
    const said = shotLines(sc, sh);
    for (const b of said) {
      const names = speakersOf(b.character, castNames);
      const who = names.map((n) => series.characters.find((c) => c.name.trim() === n)?.id);
      const delivery = a.cast.find((p) => who.includes(p.characterId) && p.delivery.trim())?.delivery.trim();
      lines.push(`${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} say together` : `${names[0] ?? "Voice"} says`}${delivery ? ` (${delivery.replace(/[.]+$/, "")})` : ""}: "${b.text.trim()}"`);
    }
    const need = said.reduce((t, b) => t + LINE_LEAD + speechSeconds(b.text), 0);
    if (need > sh.seconds + 0.3) warnings.push(`쇼트 ${k + 1}: 대사에 약 ${t1(need)}초가 필요한데 쇼트는 ${t1(sh.seconds)}초입니다. 말이 잘리거나 다음 쇼트로 밀립니다.`);
    if (!said.length) lines.push("No one speaks.");
    return lines.join("\n");
  });
  if (!designed) warnings.push("연기 설계가 없는 쇼트가 있습니다. 쇼트 설명만으로 보냅니다.");
  if (total > SEQ_MAX_SECONDS + 0.001) warnings.push(`시퀀스가 ${t1(total)}초입니다. 한 번에 만드는 길이(${SEQ_MAX_SECONDS}초)를 넘으니 쇼트를 나누거나 길이를 줄이세요.`);

  const hasSpeech = seq.shots.some((sh) => shotLines(sc, sh).length);
  const blocks = [
    head,
    startOnly
      ? "The start image is the first frame of the video: open on it exactly, then the action begins. The characters, their costumes, the place and the drawing style stay as the start image shows them, in every shot."
      : refs.length
        ? `Reference images:\n${refs.map(refLine).join("\n")}`
        : "",
    voices.length
      ? `Voice references:\n${voices.map((v) => `- Audio ${v.n}: the voice of ${v.name}. Every line ${v.name} says is spoken in this voice — its timbre, age and pitch. The words, the pace and the emotion come from this prompt, not from the recording.`).join("\n")}`
      : "",
    meta?.setting.trim() ? `SETTING: ${sentence(meta.setting)}` : "",
    meta?.scene.trim() ? `THE SCENE: ${sentence(meta.scene)}` : "",
    meta?.start.trim() ? `FIRST FRAME: ${sentence(meta.start)}` : "",
    sizesLine(sizes),
    `SHOTS:\n${shots.join("\n\n")}`,
    sc.clips[seq.id]?.fix.trim() ? `CORRECTIONS (an earlier take got these wrong; get them right this time): ${sentence(sc.clips[seq.id].fix)}` : "",
    [`FACE AND BODY: ${ORDER_LINE}`, BREATH_BLINK, MOVING_HOLDS, ...[...usedChange].sort().map((c) => CHANGE_DEF[c])].join("\n"),
    `${hasSpeech ? `The lines are spoken exactly as written, in ${LANG_EN[language.replace(/\s+/g, "")] ?? language}, by the character named, lips in sync; nobody else's mouth moves. ` : "No dialogue. "}${NO_MUSIC}`,
    "No on-screen text, captions, subtitles, logos or watermarks.",
    series.style.prompt.trim() ? `STYLE: ${sentence(series.style.prompt)}` : "",
    STUDIO_CONSTRAINTS,
  ].filter(Boolean);
  if (!series.style.prompt.trim()) warnings.push("스타일 프롬프트가 없습니다(작품의 스타일 단계).");
  const prompt = blocks.join("\n\n");
  const target = PROMPT_TARGET + PROMPT_PER_SHOT * Math.max(0, seq.shots.length - 3);
  if (prompt.length > target) warnings.push(`프롬프트가 ${prompt.length.toLocaleString()}자입니다. ${target.toLocaleString()}자를 넘으면 영상 모델이 뒤쪽 지시를 흘리기 쉽습니다: 시퀀스를 나누거나 연기 글을 줄이세요.`);
  return { prompt, refs: startOnly ? refs.filter((r) => r.kind === "key") : refs, voices, warnings, target, designed, sizes };
}

/**
 * 키프레임(선택): the picture of a sequence's first frame, drawn by the picture model from the same references the
 * video gets. With `layout`, the 콘티 of the first shot goes along as the last reference, for the composition only.
 */
export function keyframePrompt(series: SeriesData, ep: EpisodeData, sc: Scene, seq: Sequence, opts: { layout?: boolean; lineup?: string } = {}): { prompt: string; refs: PromptRef[]; aspect: string; warnings: string[]; sizes: SizeItem[] } {
  const base = sequencePrompt(series, ep, sc, seq);
  const sh = seq.shots[0];
  // 모습: the first frame shows each character as the first shot begins — the other looks of the sequence stay out
  const firstLook = (c: Character) => {
    const { look, from } = shotLooks(c, sh);
    return from !== undefined ? from : look;
  };
  const people = new Map(series.characters.map((c) => [c.id, c]));
  const variedIds = new Set(
    series.characters
      .filter((c) => {
        const shown = looksShown(c, seq.shots);
        return shown.length > 1 || shown[0] !== null;
      })
      .map((c) => c.id),
  );
  const refs = base.refs
    .filter((r) => {
      const c = r.kind === "character" && r.characterId ? people.get(r.characterId) : undefined;
      if (!c || !variedIds.has(c.id) || !inShot(sh, c.id)) return true;
      const l = firstLook(c);
      // an outfit without a sheet is drawn from the base sheet
      return (r.look ?? null) === l || ((r.look ?? null) === null && l !== null && l.kind === "outfit" && !l.sheetAssetId);
    })
    .map((r, i) => ({ ...r, n: i + 1 }));
  const sizes = ep.sendSizes ? sizesIn(series, series.characters.filter((c) => c.name.trim() && inShot(sh, c.id)), (c) => [firstLook(c)]) : [];
  const chart = lineupOf(sizes);
  if (opts.lineup && chart.length) refs.push({ n: refs.length + 1, kind: "size", name: "크기 비교표", assetId: opts.lineup });
  const aspectText = FORMAT_ASPECT[series.format];
  const byId = new Map(series.characters.map((c) => [c.id, c]));
  const meta = sc.seqs[seq.id];
  const names = sh.characterIds.map((id) => byId.get(id)?.name.trim()).filter(Boolean);
  const cast: CastEntry[] = series.characters.map((c) => ({ id: c.id, name: c.name.trim(), cm: heightOf(series, c.id) }));
  const layout = sh.board ? layoutLine(sh.board, cast, ep.dummies, aspectOf(aspectText)) : "";
  const refLine = (r: PromptRef) =>
    r.kind === "size"
      ? lineupRefLine(r.n, chart, true)
      : r.kind === "character" && r.characterId && variedIds.has(r.characterId)
      ? variedRefLine(r, people.get(r.characterId)?.name.trim() ?? r.name, true)
      : r.kind === "character"
      ? `- Image ${r.n}: ${r.name}, character design sheet. Draw this same character — face, hair, proportions, costume. The sheet's layout and blank background are not part of the picture.`
      : r.kind === "location"
        ? `- Image ${r.n}: the place (${r.name}). Same architecture, colours and light, seen from this shot's camera.`
        : r.kind === "costume"
          ? `- Image ${r.n}: costume (${r.name}), worn as shown.`
          : `- Image ${r.n}: prop (${r.name}). Same shape, colour and size.`;
  const poses = sh.acting.cast
    .map((p) => {
      const name = byId.get(p.characterId)?.name.trim();
      return name && (p.state.trim() || p.signs.trim()) ? `${name}: ${[p.state.trim().toLowerCase(), p.signs.trim().replace(/[.]+$/, "")].filter(Boolean).join(" — ")}.` : "";
    })
    .filter(Boolean);
  const lines = [
    `One frame of an animated series, ${aspectText} ${aspectText === "9:16" ? "vertical" : "horizontal"}: the very first frame of a shot, a finished film frame (not a sheet, not a collage).`,
    refs.length || opts.layout
      ? `Reference images:\n${[
          ...refs.map(refLine),
          ...(opts.layout ? [`- Image ${refs.length + 1}: a rough layout built from block dummies. Take from it only the camera angle, the framing and where each figure stands and faces (the name tags say who is who). The dummies, their block shapes, faces, clothes and colours, the grid floor and the tags must not appear in the picture.`] : []),
        ].join("\n")}`
      : "",
    meta?.setting.trim() ? `SETTING: ${sentence(meta.setting)}` : `SETTING: ${sc.intExt === "EXT" ? "Exterior" : "Interior"}, ${sc.place.trim()}${sc.time.trim() ? `, ${sc.time.trim()}` : ""}.`,
    `SHOT: ${SIZE_EN[sh.size]}, ${ANGLE_EN[sh.angle]}, ${lensWord(sh.lens)}. ${sentence(sh.acting.en.trim() || sh.description.trim())}`,
    names.length ? `In frame: ${names.join(", ")}${refs.filter((r) => r.kind === "character").length > names.length ? " (nobody else)" : ""}.` : "Nobody in frame.",
    layout ? `Layout: ${layout}` : "",
    sizesLine(sizes).replace("; keep them in every shot", ""),
    ...series.characters.filter((c) => variedIds.has(c.id) && inShot(sh, c.id)).map((c) => lookLine(c, { ...sh, looks: { ...sh.looks, [c.id]: firstLook(c)?.id ?? "" }, lookFrom: {} }, refs, true)),
    meta?.start.trim() ? `THE MOMENT: ${sentence(meta.start)} The action has not begun yet.` : "THE MOMENT: the instant before the action of the shot begins; everyone in their starting pose.",
    ...poses,
    series.style.prompt.trim() ? `STYLE: ${sentence(series.style.prompt)}` : "",
    "No text, captions, subtitles, logos, watermarks or borders.",
  ];
  return { prompt: lines.filter(Boolean).join("\n"), refs, aspect: aspectText, warnings: base.warnings.filter((w) => !w.includes("프롬프트가") && !w.includes("대사에")), sizes };
}

/**
 * AI 검수: where stills are taken from a clip — two per shot (early and late in it), one per shot when the sequence
 * has many. `shot` is the shot's number in the scene.
 */
export function reviewTimes(seq: Sequence, clipSeconds: number): { shot: number; at: number }[] {
  const out: { shot: number; at: number }[] = [];
  const end = Math.max(0.2, (clipSeconds || seq.seconds) - 0.1);
  const marks = seq.shots.length > 5 ? [0.6] : [0.3, 0.85];
  let from = 0;
  seq.shots.forEach((sh, k) => {
    for (const m of marks) out.push({ shot: seq.first + k + 1, at: Math.round(Math.min(end, from + sh.seconds * m) * 100) / 100 });
    from += sh.seconds;
  });
  return out.slice(0, 12);
}

/** A scene's script time against its shots, for the AI's request. */
export const sceneSeconds = (sc: Scene) => sc.blocks.reduce((t, b) => t + blockSeconds(b), 0);
