/**
 * Runs one AI job of the series pipeline (server only): reads the document the job was asked for, the series it
 * belongs to and the scenario it started from, asks Claude for the stage's draft and stores the answer on the job.
 * The browser applies it to the document (lib/series/jobs.ts).
 */
import { supabaseAdmin } from "@/lib/supabase/server";
import { callClaude, imageBlocks, imagePixels, CLAUDE_BUDGET_MS } from "@/lib/ai/run";
import { aiErrorLog, aiErrorMessage } from "@/lib/ai/errors";
import {
  FORMAT_ASPECT,
  FORMAT_LABEL,
  ROLE_LABEL,
  adoptedIdea,
  adoptedLogline,
  docKind,
  fmtSeconds,
  readEpisode,
  readSeries,
  sceneHeading,
  shotLooks,
  type EpisodeData,
  type SeriesData,
} from "./model";
import { PLAN_OUT, isPlanJob, type PlanInputT, type PlanJob, type PlanOut } from "./jobs";
import { snapBoxes } from "./figures";
import { sizeItems, type CropBox } from "./sizes";
import { SERIES_ACTING_PRINCIPLES, SPEECH_RULE, sequencePrompt, sequencesOf, shotLines, speechSeconds } from "./acting";
import { actingParts, mergeActing, settleAll, type ActingPart } from "./acting-parts";
import { SIZE_LABEL } from "./board";
import { changedLines, correctionRequest, sceneHeadings, scenesCorrection, type SceneHeading, type ScriptOut } from "./verbatim";
import { ANGLE_LABEL, MOVE_LABEL } from "./board";

export const SERIES_SYSTEM = `당신은 시리즈 애니메이션 스튜디오의 수석 작가이자 스토리 에디터입니다. 팀과 함께 아이디어 → 로그라인 → 세계관·배경 → 시놉시스·회차 구성 → 캐릭터 → 회차별 씬 구성 → 대본 → 쇼트 분할 → 연기 설계 순서로 작품을 개발합니다. 완성된 쇼트와 연기는 AI 영상 생성으로 넘어가 애니메이션이 됩니다.

원칙:
- 답은 한국어로 씁니다(작품의 대사 언어가 따로 정해져 있으면 대사만 그 언어로, 요청이 영어로 쓰라고 한 칸은 영어로).
- 팀이 이미 정한 것(채택한 아이디어·로그라인, 세계관, 인물, 회차 구성, 시나리오 원고)을 바꾸지 않고 그 위에 씁니다. 서로 어긋나는 점이 있으면 앞 단계에서 정한 쪽을 따릅니다.
- 시나리오 원고가 있으면 원고가 기준입니다. 원고에 있는 사건·인물·대사를 그대로 살리고, 원고에 없는 설정을 지어내어 덧붙이지 않습니다.
- 팀이 준 원고(또는 회차 내용)에 대사와 지문이 이미 쓰여 있으면 당신의 일은 쓰는 것이 아니라 옮기는 것입니다. 대사는 한 글자도 바꾸지 않고, 지문도 원문 그대로 옮깁니다. 줄이거나 합치거나 순서를 바꾸거나 새 대사·사건을 보태지 않습니다. 아래 ‘형식별 문법’과 ‘애니메이션 대본의 규칙’은 새로 쓰는 글에만 해당하며, 원고를 고치는 이유가 되지 않습니다. 분량 설정보다 원고가 우선입니다.
- 당신의 결과는 초안입니다. 사람이 고치고 승인합니다. 그러니 무난한 평균이 아니라 구체적이고 고를 만한 안을 냅니다.

형식별 문법:
- 쇼츠 시리즈(세로 9:16, 회차 1~3분): 회차는 첫 3초 안에 훅으로 시작하고, 한 회차에 사건 하나, 끝은 다음 화가 궁금해지는 지점에서 끊습니다. 인물은 화면에 1~3명, 장소는 회차당 1~3곳으로 좁힙니다.
- OTT·TV 시리즈(가로 16:9, 회차 5~30분): 회차마다 기승전결이 닫히고(문제 제기 → 시도와 꼬임 → 가장 어두운 순간 → 해결), 시즌 전체의 큰 흐름이 회차를 관통합니다.

애니메이션 대본의 규칙:
- 지문은 화면에 보이고 들리는 것만 씁니다. 속마음·설명·배경 지식은 행동, 표정, 소품, 대사로 바꿉니다.
- 대사는 짧게, 인물마다 말투가 다르게. 한 대사에 한 가지 뜻.
- 감정은 행동으로 보여 줍니다(겁이 난다 → 뒷걸음질하다 텐트 줄에 걸려 넘어진다).
- AI 영상이 자주 깨뜨리는 장면을 피해 쉽게 씁니다: 손으로 작은 소품을 정교하게 다루기, 셋 이상이 빠르게 주고받는 대화, 아주 빠른 격투·추격, 화면 속 글자. 꼭 필요하면 인서트 한 컷이나 반응 컷으로 나눠 쓸 수 있게 지문을 끊어 줍니다.`;

type JobRow = { id: string; project_id: string; kind: string; input: PlanInputT; based_on_version: number };

async function currentData(projectId: string): Promise<unknown> {
  const sb = supabaseAdmin();
  const { data: p } = await sb.from("projects").select("current_version").eq("id", projectId).maybeSingle();
  if (!p) return null;
  const { data: v } = await sb.from("project_versions").select("data").eq("project_id", projectId).eq("version", p.current_version).maybeSingle();
  return v?.data ?? null;
}

async function sourceText(d: SeriesData): Promise<string> {
  if (!d.source.projectId) return "";
  const raw = (await currentData(d.source.projectId)) as { text?: unknown } | null;
  return typeof raw?.text === "string" ? raw.text : "";
}

const list = (items: string[]) => items.filter((x) => x.trim()).map((x) => `- ${x}`).join("\n");

/** The series as later stages read it: only what is decided (adopted, written), stage by stage. */
export function seriesContext(d: SeriesData, upTo: "idea" | "logline" | "world" | "plan" | "style" | "characters" | "all" = "all"): string {
  const order = ["idea", "logline", "world", "plan", "style", "characters", "all"];
  const has = (k: string) => order.indexOf(upTo) >= order.indexOf(k);
  const out: string[] = [];
  out.push(
    `[작품 설정]\n제목: ${d.title || "(미정)"}\n형식: ${FORMAT_LABEL[d.format]} · 화면비 ${FORMAT_ASPECT[d.format]}\n분량: ${d.episodeCount === 1 ? `한 편 · ${fmtSeconds(d.episodeSeconds)}` : `${d.episodeCount}화 × 회차당 ${fmtSeconds(d.episodeSeconds)}`}${d.genre ? `\n장르: ${d.genre}` : ""}${d.audience ? `\n시청층: ${d.audience}` : ""}`,
  );
  const idea = adoptedIdea(d);
  if (has("idea") && idea) out.push(`[채택한 아이디어]\n${idea.title}\n${idea.pitch}\n훅: ${idea.hook}\n타깃: ${idea.target}${idea.tags.length ? `\n태그: ${idea.tags.join(", ")}` : ""}`);
  const l = adoptedLogline(d);
  if (has("logline") && l) out.push(`[채택한 로그라인]\n${l.text}\n주인공: ${l.protagonist}\n목표: ${l.goal}\n장애물: ${l.obstacle}\n대가: ${l.stakes}`);
  const w = d.world;
  if (has("world") && (w.summary || w.era || w.place))
    out.push(
      `[세계관·배경]\n${w.summary}\n시대: ${w.era}\n장소: ${w.place}\n대사 언어: ${w.language || "한국어"}${w.life ? `\n사회·생활: ${w.life}` : ""}${w.look ? `\n모습: ${w.look}` : ""}${w.tone ? `\n톤: ${w.tone}` : ""}${w.rules.length ? `\n규칙:\n${list(w.rules)}` : ""}${w.taboos.length ? `\n나오면 안 되는 것:\n${list(w.taboos)}` : ""}`,
    );
  if (has("plan") && d.synopsis.trim()) out.push(`[시놉시스]\n${d.synopsis}`);
  if (has("style") && (d.style.description.trim() || d.style.prompt.trim())) out.push(`[스타일(화풍)]\n${d.style.description}${d.style.prompt.trim() ? `\n스타일 프롬프트: ${d.style.prompt}` : ""}`);
  if (has("characters") && d.characters.some((c) => c.name.trim()))
    out.push(
      `[캐릭터]\n${d.characters
        .filter((c) => c.name.trim())
        .map((c) => `${c.name} (${ROLE_LABEL[c.role]}) — ${c.intro}\n  성격: ${c.personality}\n  원하는 것·두려움: ${c.want}\n  외형: ${c.appearance}\n  의상: ${c.costume}\n  목소리·말투: ${c.voice}${looksText(c)}`)
        .join("\n")}`,
    );
  return out.join("\n\n");
}

const sourceBlock = (text: string) => (text.trim() ? `[시나리오 원고 — 이 작품의 기준]\n${text}\n[원고 끝]\n\n` : "");
const note = (input: PlanInputT) => (input.instruction?.trim() ? `\n\n[팀의 요청]\n${input.instruction.trim()}` : "");

function seriesRequest(kind: PlanJob, d: SeriesData, src: string, input: PlanInputT): string {
  const n = input.count ?? 3;
  switch (kind) {
    case "sx_ideas":
      return `${seriesContext(d, "idea")}\n\n[소재·조건]\n${d.brief.trim() || "(따로 없음 — 형식과 시청층에 맞는 소재를 제안)"}${
        d.ideas.length ? `\n\n[이미 나온 아이디어 — 이것들과 겹치지 않게]\n${list(d.ideas.map((i) => `${i.title}: ${i.pitch}`))}` : ""
      }\n\n위 조건으로 시리즈 애니메이션 아이디어 ${n}개를 만드세요. 서로 방향이 뚜렷하게 달라야 합니다(주인공의 종류, 갈등의 종류, 톤). ${d.episodeCount === 1 ? `아이디어마다 이 길이(${fmtSeconds(d.episodeSeconds)}) 한 편 안에서 시작하고 끝나는 이야기여야 합니다.` : `아이디어마다 이 형식과 분량(${d.episodeCount}화)으로 계속 이어 갈 수 있는 엔진 — 회차마다 새 사건을 낳는 장치 — 이 있어야 합니다.`}${note(input)}`;
    case "sx_scenario":
      return `${seriesContext(d, "idea")}\n\n위 시나리오 원고를 읽고 기획 문서를 채우세요: 아이디어 카드(제목·피치·훅·타깃·태그), 로그라인(문장과 주인공·목표·장애물·대가), 세계관·배경, 시놉시스, 원고에 나오는 인물 전부, 장르와 시청층. 원고에 적힌 것을 옮기는 일입니다 — 원고에 없는 것은 지어내지 말고, 인물의 외형처럼 원고가 말하지 않는 칸은 원고에서 알 수 있는 만큼만 쓰세요.\n\n${LOOKS_WITH_CAST}${note(input)}`;
    case "sx_loglines":
      return `${seriesContext(d, "idea")}${
        d.loglines.length ? `\n\n[이미 나온 로그라인 — 이것들과 다르게]\n${list(d.loglines.map((l) => l.text))}` : ""
      }\n\n채택한 아이디어로 로그라인 후보 ${n}개를 만드세요. 후보마다 초점이 달라야 합니다(주인공의 결핍, 목표, 장애물 중 무엇을 앞세우는가). 문장은 120자 이내, 고유명사보다 인물의 처지가 보이게.${note(input)}`;
    case "sx_world":
      return `${seriesContext(d, "logline")}\n\n이 작품의 세계관·배경을 정하세요. 여기서 정한 시대·장소·모습이 대본의 말투부터 인물의 의상, 장소·소품 그림, 영상까지 모든 단계에 들어갑니다. 그림으로 그릴 수 있게 구체적으로 쓰고, 나오면 안 되는 것에는 시대착오와 시청 연령에 맞지 않는 것을 적으세요.${note(input)}`;
    case "sx_plan":
      return `${seriesContext(d, "world")}\n\n${d.episodeCount === 1 ? "이 한 편" : "작품 전체"}의 시놉시스를 쓰세요: 기승전결이 보이는 6~12문장. 전체 분량(${d.episodeCount === 1 ? fmtSeconds(d.episodeSeconds) : `${d.episodeCount}화 × 회차당 ${fmtSeconds(d.episodeSeconds)}`})에 담을 수 있는 만큼의 이야기여야 합니다. ${
        src.trim() ? "원고의 사건과 순서를 그대로 요약하세요." : "시작은 세계와 주인공을 사건 속에서 소개하고, 끝은 로그라인의 질문에 답합니다."
      }${note(input)}`;
    case "sx_characters":
      return `${seriesContext(d, "plan")}${
        d.characters.some((c) => c.name.trim()) ? `\n\n[지금 있는 캐릭터 — 다시 만드는 것이니 살릴 점은 살리고 고치세요]\n${list(d.characters.map((c) => `${c.name} (${ROLE_LABEL[c.role]}): ${c.intro}`))}` : ""
      }\n\n이 작품의 캐릭터를 만드세요: 주인공과 조연, 회차 구성에 필요한 단역까지. 외형과 의상은 그림의 기준이 되니 체형·얼굴·머리·색·옷을 그릴 수 있게 구체적으로 쓰고, 인물끼리 실루엣과 색이 한눈에 구별되게 하세요. 말투는 대본에서 바로 쓸 수 있게 예를 들어 쓰세요.${src.trim() ? " 맨 위의 시나리오 원고에 나오는 인물은 빠짐없이, 원고에 적힌 대로 냅니다." : ""}\n\n${LOOKS_WITH_CAST}${note(input)}`;
    case "sx_style":
      return `${seriesContext(d, "plan")}${d.style.description.trim() ? `\n\n[지금의 화풍 설명 — 다시 쓰는 것이니 살릴 점은 살리세요]\n${d.style.description}` : ""}\n\n이 작품의 화풍을 정하세요. 작품 전체의 모든 그림과 영상이 이 화풍 하나로 그려집니다. ${
        d.style.refAssetIds.length
          ? "위 화풍 참고 그림에서 그리는 방식만 읽어 옮기세요: 선의 굵기와 성격, 색과 채도, 명암을 넣는 법, 질감, 인물의 등신과 얼굴 그리는 법, 배경의 밀도. 그림에 나온 인물·장소·소재는 옮기지 않습니다."
          : "형식과 시청층, 세계관의 톤에 맞는 화풍을 제안하세요. AI 영상으로 움직일 때 무너지지 않게 형태가 단순하고 또렷한 쪽이 좋습니다."
      } 한국어 설명과, 그림 모델에 그대로 보낼 영어 스타일 프롬프트를 함께 쓰세요.${note(input)}`;
    case "sx_world_look":
      return `${seriesContext(d, "world")}\n\n위 참고 그림은 팀이 이 작품의 세계를 위해 모은 것입니다(의상·건축·거리·소품). 그림에 보이는 것을 읽어 세계관의 ‘모습’ 칸을 다시 쓰세요: 의상·머리, 건축·거리, 소품·탈것을 색·재질·모양까지. 지금의 ‘모습’에 적힌 것 가운데 그림과 어긋나지 않는 내용은 살리고, 그림과 다른 내용은 그림 쪽으로 고칩니다. 그림에 없는 것을 지어내지 마세요.${note(input)}`;
    case "sx_heights": {
      const all = sizeItems(d);
      if (!all.length) throw new Error("캐릭터가 없습니다. 먼저 캐릭터를 만드세요.");
      return `${seriesContext(d, "characters")}\n\n[키를 정할 대상]\n${list(all.map((i) => {
        const c = d.characters.find((k) => k.id === i.characterId)!;
        const form = c.looks.find((l) => l.id === i.formId);
        return `${c.name.trim()}${form ? ` / 변신 형태 ‘${form.name.trim()}’: ${form.description.trim()}` : ""}${i.cm ? ` — 이미 정함: ${i.cm}cm` : ""}`;
      }))}\n\n캐릭터마다, 그리고 변신 형태마다 키(cm)를 정하세요. 이 숫자로 크기 비교표를 만들고, 영상에서 인물끼리의 크기를 맞춥니다.\n- 원고나 외형 글에 키나 크기가 적혀 있으면 그대로 따릅니다.\n- 없으면 나이, 체형, 종족, 이야기 속 묘사로 짐작합니다. 인물끼리의 비율이 중요합니다.\n- 이미 정한 키는 바꾸지 말고, 나머지를 그 키에 어울리게 정합니다.\n- 위 대상 전부에 대해 하나씩 냅니다.${note(input)}`;
    }
    case "sx_lineup": {
      const all = sizeItems(d);
      if (!all.length) throw new Error("캐릭터가 없습니다. 먼저 캐릭터를 만드세요.");
      return `[비례도에서 찾을 대상 — 이름과 외형]\n${list(all.map((i) => {
        const c = d.characters.find((k) => k.id === i.characterId)!;
        const form = c.looks.find((l) => l.id === i.formId);
        return form
          ? `캐릭터 ‘${c.name.trim()}’의 변신 형태 ‘${form.name.trim()}’: ${form.description.trim().slice(0, 300) || "(설명 없음)"}${i.cm ? ` — 지금 키 ${i.cm}cm` : ""}`
          : `캐릭터 ‘${c.name.trim()}’ (${ROLE_LABEL[c.role]}): ${`${c.intro.trim()} ${c.appearance.trim()} ${c.costume.trim()}`.trim().slice(0, 400) || "(설명 없음)"}${i.cm ? ` — 지금 키 ${i.cm}cm` : ""}`;
      }))}\n\n맨 앞의 그림은 팀이 올린 비례도입니다: 인물들이 같은 축척으로 나란히 서 있습니다. 그 뒤의 그림들은 누가 누구인지 알아보라고 붙인 각 대상의 그림입니다.\n비례도에 선 인물 하나하나가 위 대상 가운데 누구인지 찾고, 몸이 차지하는 자리를 적으세요.\n- 비례도에 이름이 적혀 있으면 이름을 따르고, 없으면 대상의 그림과 외형으로 알아봅니다.\n- 자리는 머리끝(머리카락·귀 포함)부터 발끝까지, 몸 전체가 들어가게 잡습니다. 이름표, 숫자, 눈금선, 그림자는 넣지 않습니다.\n- 한 대상은 한 번만 적습니다. 비례도에 없는 대상은 적지 않습니다. 대상 목록에 없는 인물이나 누구인지 확실하지 않은 인물도 적지 않습니다.\n- 자리는 모두 맨 앞의 비례도 안에서의 위치입니다.${note(input)}`;
    }
    case "sx_char_look": {
      const c = d.characters.find((x) => x.id === input.characterId);
      return `${seriesContext(d, "plan")}\n\n[읽을 캐릭터]\n${c?.name} (${c ? ROLE_LABEL[c.role] : ""}) — ${c?.intro}\n지금의 외형: ${c?.appearance || "(없음)"}\n지금의 의상: ${c?.costume || "(없음)"}\n\n위 그림은 이 캐릭터의 참고 그림입니다. 그림에 보이는 대로 외형과 기본 의상을 쓰세요 — 다른 사람이 이 글만 읽고도 같은 인물을 그릴 수 있게 체형·등신, 얼굴, 머리 모양과 색, 피부색, 옷의 종류·색·무늬, 장신구를 구체적으로. 그림과 지금의 글이 다르면 그림이 기준입니다. 그림에 보이지 않는 것은 지금의 글에서 가져오되 지어내지 않습니다.${note(input)}`;
    }
    default:
      return "";
  }
}

/** What the asset list is drawn from: every written episode's scenes (headings, cards, script), within a size the request can carry. */
function episodesDigest(eps: { number: number; data: EpisodeData }[]): string {
  const out: string[] = [];
  let left = 60_000;
  for (const { number, data } of eps) {
    const text = `[${number}화]\n${data.scenes
      .map((sc, i) => `${sceneHeading(sc, i)}\n  ${sc.summary}${sc.blocks.length ? `\n${sc.blocks.map((b) => (b.kind === "dialogue" ? `  ${b.character}: ${b.text}` : `  ${b.text}`)).join("\n")}` : ""}`)
      .join("\n")}`;
    if (text.length > left) break;
    left -= text.length;
    out.push(text);
  }
  return out.join("\n\n");
}

/** How a character looks in a shot, when it is not the base design: " [변신 형태 ‘독수리’]". */
function lookNote(d: SeriesData, sh: EpisodeData["scenes"][number]["shots"][number], characterId: string) {
  const c = d.characters.find((x) => x.id === characterId);
  if (!c) return "";
  const { look, from } = shotLooks(c, sh);
  const word = (l: typeof look) => (l ? `${l.kind === "form" ? "변신 형태" : "의상"} ‘${l.name.trim()}’` : "기본 모습");
  return from !== undefined ? ` [이 쇼트 안에서 ${word(from)}에서 ${word(look)}(으)로 바뀜]` : look ? ` [${word(look)}]` : "";
}

/** A character's other looks, as the AI reads them (names are used as written). */
function looksText(c: SeriesData["characters"][number]) {
  const named = c.looks.filter((l) => l.name.trim());
  return named.length ? `\n  기본 모습 말고 나오는 모습: ${named.map((l) => `‘${l.name.trim()}’(${l.kind === "form" ? "변신 형태" : "의상 변형"}${l.description.trim() ? `: ${l.description.replace(/\s+/g, " ").trim().slice(0, 120)}` : ""})`).join(", ")}` : "";
}

/** What counts as another look of a character (shared by every request that lists looks). */
const LOOK_RULES =
  "- 의상 변형(outfit): 같은 인물이 기본 의상과 눈에 띄게 다른 옷을 입는 경우 — 갈아입음, 잠옷, 우비, 수영복, 변장, 흠뻑 젖거나 진흙투성이가 되어 한동안 그대로인 경우. 모자를 잠깐 벗거나 소매를 걷는 정도는 내지 않습니다.\n- 변신 형태(form): 몸 자체가 다른 것으로 바뀌는 경우 — 동물·사물로 변신, 크기가 크게 달라짐, 다른 존재가 됨. 한 인물이 여러 가지로 변하면 변한 것마다 하나씩 냅니다.\n- 이야기에 실제로 나오는 것만 냅니다. 나올 법한 것을 지어내지 않습니다. 같은 모습이 여러 번 나와도 한 번만 냅니다.";
const LOOKS_WITH_CAST = `인물마다 looks에, 그 인물이 이야기(원고·시놉시스)에서 ‘기본 모습’이 아닌 모습으로 화면에 나오는 경우를 빠짐없이 적으세요. 모습마다 캐릭터 시트를 따로 그려 두고 쇼트마다 골라 씁니다.\n${LOOK_RULES}\n- 기본 의상(costume 칸)은 looks에 넣지 않습니다. 해당하는 것이 없는 인물은 빈 배열입니다.`;

/** 의상·변신 뽑기: the story is read for every time a character wears something else or becomes something else. */
function looksRequest(d: SeriesData, eps: { number: number; data: EpisodeData }[], hasSource: boolean, input: PlanInputT): string {
  const digest = episodesDigest(eps.filter((e) => e.data.scenes.length));
  const briefs = eps.filter((e) => !e.data.scenes.length && e.data.brief.trim()).map((e) => `[${e.number}화의 내용]\n${e.data.brief.trim()}`).join("\n\n");
  if (!hasSource && !digest && !briefs && !d.synopsis.trim()) throw new Error("읽을 이야기가 없습니다. 원고를 올리거나 시놉시스·대본을 쓴 뒤 다시 시도하세요.");
  if (!d.characters.some((c) => c.name.trim())) throw new Error("캐릭터가 없습니다. 먼저 캐릭터를 만드세요.");
  return `${seriesContext(d, "all")}${briefs ? `\n\n${briefs}` : ""}${digest ? `\n\n[지금까지 쓴 씬과 대본]\n${digest}` : ""}\n\n${
    hasSource ? "맨 위의 시나리오 원고와 " : ""
  }위 내용을 처음부터 끝까지 읽고, 캐릭터가 ‘기본 모습’이 아닌 모습으로 화면에 나오는 경우를 빠짐없이 찾아 목록으로 내세요. 모습마다 캐릭터 시트를 따로 그려 두고, 쇼트마다 어느 모습인지 골라 영상을 만듭니다.\n${LOOK_RULES}\n- 캐릭터 목록의 ‘기본 의상’과 같은 것, ‘기본 모습 말고 나오는 모습’에 이미 있는 것은 다시 내지 않습니다.\n- 캐릭터 목록에 있는 인물만(이름 그대로). 해당하는 것이 하나도 없으면 빈 배열을 냅니다.${note(input)}`;
}

function assetsRequest(d: SeriesData, eps: { number: number; data: EpisodeData }[], input: PlanInputT): string {
  const digest = episodesDigest(eps.filter((e) => e.data.scenes.length));
  return `${seriesContext(d, "all")}${digest ? `\n\n[지금까지 쓴 회차의 씬과 대본]\n${digest}` : ""}${
    d.assets.length ? `\n\n[이미 있는 애셋 — 다시 내지 않음]\n${list(d.assets.map((a) => `${a.kind} ${a.name}`))}` : ""
  }\n\n이 작품에 필요한 애셋을 뽑으세요: 장소(location), 소품(prop), 의상(costume), 미술(art). 애셋마다 그림을 한 번 그려 두고 스토리보드와 영상에서 계속 다시 씁니다.\n- 장소: ${
    digest ? "씬 제목에 나온 장소를 빠짐없이, 이름은 씬 제목에 쓰인 그대로. 같은 장소가 실내·실외나 낮·밤으로 나뉘어도 하나로 냅니다(모습에 차이를 적음)." : "아직 쓴 회차가 없으니 시놉시스와 세계관에서 주 무대가 될 장소를 냅니다."
  }\n- 소품: 이야기에서 역할이 있고 두 번 이상 나오거나 클로즈업될 물건만(탈것 포함). 배경에 묻히는 물건은 내지 않습니다.\n- 의상: 캐릭터의 기본 의상과 캐릭터 목록의 ‘기본 모습 말고 나오는 모습’에 이미 있는 것은 내지 않습니다. 거기에 없는 갈아입는 옷(잠옷, 우비, 변장)만 냅니다.\n- 미술: 장소도 물건도 아닌, 화면에 얹는 그림 요소 — 상상·회상 풍선, 감정 표시(땀방울·하트·화난 표시), 화면에 뜨는 표지나 기호, 마법·빛 같은 효과 그림. 대본에 그렇게 적혀 있을 때만 내고, 없으면 내지 않습니다.\n모습은 세계관의 ‘모습’과 스타일에 어긋나지 않게, 그림으로 그릴 수 있게 구체적으로 쓰세요. 꼭 필요한 것만: 장소는 많아도 12곳, 소품은 12개 안쪽.${note(input)}`;
}

/** 비례도 읽기: the line-up, then a picture of everyone looked for on it. */
export function lineupPictures(d: SeriesData) {
  const row = d.sizes.lineupAssetId;
  if (!row) throw new Error("올린 비례도가 없습니다. 비례도를 올린 뒤 다시 시도하세요.");
  const people = sizeItems(d).flatMap((i) => {
    const c = d.characters.find((k) => k.id === i.characterId)!;
    const form = c.looks.find((l) => l.id === i.formId);
    const assetId = form ? form.sheetAssetId || form.images[0] || form.refAssetIds[0] : c.sheetAssetId || c.imageAssetId || c.refAssetIds[0];
    return assetId && assetId !== row ? [{ assetId, label: `[${form ? `‘${c.name.trim()}’의 변신 형태 ‘${form.name.trim()}’` : `‘${c.name.trim()}’`}의 그림 — 알아보는 데만 씀]` }] : [];
  });
  return { row: [{ assetId: row, label: "[비례도 — 자리를 적을 그림]" }], people: people.slice(0, 40) };
}

/** The pictures a job reads (labelled, in order). */
function seriesPictures(kind: PlanJob, d: SeriesData, input: PlanInputT) {
  if (kind === "sx_style") return { items: d.style.refAssetIds.map((id, i) => ({ assetId: id, label: `[화풍 참고 그림 ${i + 1} — 그리는 방식만 참고]` })), side: 1568 };
  if (kind === "sx_world_look") {
    if (!d.world.refAssetIds.length) throw new Error("세계관 참고 그림이 없습니다. 그림을 올린 뒤 다시 시도하세요.");
    return { items: d.world.refAssetIds.map((id, i) => ({ assetId: id, label: `[세계관 참고 그림 ${i + 1}]` })), side: 1024 };
  }
  if (kind === "sx_char_look") {
    const c = d.characters.find((x) => x.id === input.characterId);
    if (!c) throw new Error("캐릭터를 찾을 수 없습니다(지워졌을 수 있습니다).");
    const pics = [...(c.imageAssetId ? [{ assetId: c.imageAssetId, label: `[${c.name || "이 캐릭터"}의 기준 그림]` }] : []), ...c.refAssetIds.filter((id) => id !== c.imageAssetId).map((id, i) => ({ assetId: id, label: `[${c.name || "이 캐릭터"}의 참고 그림 ${i + 1}]` }))];
    if (!pics.length) throw new Error("이 캐릭터의 참고 그림이 없습니다. 그림을 올린 뒤 다시 시도하세요.");
    return { items: pics, side: 1568 };
  }
  return { items: [], side: 1568 };
}

/** `number`: where the episode stands in the plan now (the plan may have been reordered since the episode was made). */
/** Requests sent at once for the sequences of a scene (연기 설계), and the time one still needs to be worth starting. */
const ACTING_WIDTH = 5;
const ACTING_MIN_MS = 45_000;

/** `part`: the one sequence asked for (ep_acting); the rest of its scene is shown for context. */
export function episodeRequest(kind: PlanJob, ep: EpisodeData, number: number, d: SeriesData, src: string, input: PlanInputT, part?: ActingPart): string {
  const head = `${seriesContext(d, "all")}\n\n[지금 쓰는 회차]\n${d.episodeCount === 1 ? "이 작품 한 편" : `전체 ${d.episodeCount}화 가운데 ${number}화`} · 회차 길이 ${fmtSeconds(d.episodeSeconds)}\n${
    ep.brief.trim()
      ? `이 회차의 내용(팀이 정함):\n${ep.brief.trim()}`
      : d.episodeCount === 1
        ? "이 회차 하나가 작품 전체입니다: 시놉시스 전체를 이 회차에 담습니다."
        : `이 회차의 내용은 따로 정해지지 않았습니다. 시놉시스${src.trim() ? "와 원고" : ""}를 ${d.episodeCount}화로 고르게 나눴을 때 ${number}화가 맡을 부분을 쓰세요${src.trim() ? "(원고가 한 회차 분량뿐이면 원고 전체가 이 회차입니다)" : ""}.`
  }`;
  // a script the team gave: the uploaded manuscript, or the episode's own brief when it is long enough to be one
  const hasGiven = src.trim() ? "원고" : ep.brief.trim().length > 400 ? "위 ‘이 회차의 내용’" : "";
  // 대본 쓰기 / 대본 옮기기: the team picks — a given script is moved in as it is, unless they ask for a new one
  const fresh = kind === "ep_script" && Boolean(input.fresh);
  const given = fresh ? "" : hasGiven;
  if (kind === "ep_scenes")
    return `${head}\n\n이 회차를 씬으로 나누세요. 씬은 장소나 시간이 바뀌는 곳에서 나뉩니다. 씬마다 실내/실외, 장소 이름, 시간대, 씬 카드(누가 무엇을 하고 이 씬이 끝나면 무엇이 달라지는가), 길이(초)를 씁니다. ${
      given
        ? `같은 장소는 같은 이름으로 씁니다.\n\n${given}에 이 회차의 내용이 있으면 그것이 그대로 이 회차입니다:\n- 씬의 수, 순서, 장소, 시간대를 원문 그대로 따릅니다. 씬을 합치거나 빼거나 새로 만들지 않습니다(원문에 씬 구분이 없으면 장소·시간이 바뀌는 곳에서만 나눕니다).\n- 씬 카드는 그 씬에서 원문에 적힌 일을 요약한 것입니다. 원문에 없는 사건을 넣지 않습니다.\n- 씬 길이는 원문의 분량으로 어림합니다(대사는 1초에 다섯 글자쯤, 지문의 동작 하나에 2~4초). 회차 길이 설정(${fmtSeconds(d.episodeSeconds)})에 맞추려고 원문을 줄이거나 늘리지 않습니다 — 합이 설정과 달라도 됩니다.`
        : `씬 길이의 합은 ${d.episodeSeconds}초에 맞추세요. 같은 장소는 같은 이름으로 쓰고, 장소 수는 꼭 필요한 만큼만(장소마다 배경 그림을 만들어야 합니다).`
    }${note(input)}`;
  const ids = new Set(input.sceneIds ?? ep.scenes.map((sc) => sc.id));
  if (kind === "ep_acting") {
    const asked = ep.scenes.map((sc, i) => ({ sc, i })).filter(({ sc }) => (part ? sc.id === part.sceneId : ids.has(sc.id)) && sc.shots.length);
    if (!asked.length) throw new Error("연기를 설계할 쇼트가 없습니다. 먼저 쇼트를 나누세요.");
    const name = new Map(d.characters.map((c) => [c.id, c.name.trim()]));
    const text = asked
      .map(({ sc, i }) => {
        const seqs = sequencesOf(sc);
        return `${sceneHeading(sc, i)}\n  씬 카드: ${sc.summary}\n${seqs
          .map(
            (q, n) =>
              `  시퀀스 ${n + 1} (첫 쇼트 ${q.first + 1}, ${Math.round(q.seconds * 10) / 10}초 — 한 번에 생성되는 영상 하나)${part?.seqId === q.id ? " ← 이번에 설계할 시퀀스" : ""}\n${q.shots
                .map((sh, k) => {
                  const no = q.first + k + 1;
                  const said = shotLines(sc, sh);
                  const stage = sc.blocks.filter((b) => sh.blockIds.includes(b.id) && b.kind === "action").map((b) => b.text.trim());
                  return `    쇼트 ${no}: ${sh.size} · ${ANGLE_LABEL[sh.angle]} · ${MOVE_LABEL[sh.move]} · ${sh.seconds}초 · 화면에 ${sh.characterIds.map((id) => (name.get(id) ? `${name.get(id)}${lookNote(d, sh, id)}` : "")).filter(Boolean).join(", ") || "인물 없음"}\n      설명: ${sh.description}${stage.length ? `\n      지문: ${stage.join(" ")}` : ""}${said.map((b) => `\n      대사 ${b.character}${b.paren ? ` (${b.paren})` : ""}: ${b.text} [약 ${speechSeconds(b.text)}초]`).join("")}${part && part.seqId !== q.id && sh.acting.ko ? `\n      이미 설계한 연기: ${sh.acting.ko}` : ""}`;
                })
                .join("\n")}`,
          )
          .join("\n")}`;
      })
      .join("\n\n");
    return `${head}\n\n[연기를 설계할 씬 — 시퀀스와 쇼트]\n${text}\n\n당신은 이제 이 스튜디오의 액팅 디렉터입니다. ${
      part
        ? `위 씬 S#${part.scene}에서 시퀀스 ${part.no}(쇼트 ${part.shots.join(", ")})의 연기만 설계하세요. 다른 시퀀스는 앞뒤 흐름을 보라고 적은 것이니 답에 넣지 않습니다. 감정과 자세는 바로 앞 쇼트가 끝난 데서 이어지고 바로 뒤 쇼트로 넘어가게 합니다`
        : `위 씬 ${asked.map(({ i }) => `S#${i + 1}`).join(", ")}의 모든 쇼트에 연기를 설계하세요`
    }(답의 scene, first, shot에는 위에 적힌 번호를 그대로). 이 글은 영상 모델에 보낼 프롬프트에 그대로 들어갑니다. 영상은 캐릭터 시트, 장소 그림, 소품 그림과 이 글만으로 만들어집니다(포즈 그림 없음).\n\n${SERIES_ACTING_PRINCIPLES}\n\n${SPEECH_RULE}\n\n쓰는 법:\n- 프롬프트에 들어가는 칸(setting, scene, start, en, state, signs, action, face, hold, delivery)은 영어로, 짧고 구체적으로. 인물 이름과 대사에서 따온 말은 원문 그대로 둡니다. ko와 summary만 한국어입니다.\n- 대본의 지문·대사와 캐릭터의 성격·말투를 따릅니다. 대본에 없는 사건이나 대사를 지어내지 않습니다. 대사는 고치지 않습니다.\n- 카메라(사이즈·앵글·움직임)는 이미 정해져 있으니 다시 쓰지 않습니다. 외형·의상·그림체도 쓰지 않습니다(참고 그림이 보여 줍니다).\n- 금지를 늘어놓지 말고 일어나는 일을 씁니다.${note(input)}`;
  }
  if (kind === "ep_shots") {
    const asked = ep.scenes.map((sc, i) => ({ sc, i })).filter(({ sc }) => ids.has(sc.id) && sc.blocks.length);
    if (!asked.length) throw new Error("쇼트로 나눌 대본이 없습니다. 먼저 이 씬의 대본을 쓰세요.");
    const scripts = asked
      .map(({ sc, i }) => `${sceneHeading(sc, i)} (${fmtSeconds(sc.seconds)})\n  씬 카드: ${sc.summary}\n${sc.blocks.map((b, k) => `  [${k + 1}] ${b.kind === "dialogue" ? `${b.character}${b.paren ? ` (${b.paren})` : ""}: ${b.text}` : b.text}`).join("\n")}`)
      .join("\n\n");
    const props = d.assets.filter((a) => a.kind !== "location");
    return `${head}\n\n[쇼트로 나눌 씬의 대본 — 블록마다 번호]\n${scripts}${props.length ? `\n\n[애셋(소품·의상) — 이름 그대로 씀]\n${list(props.map((a) => `${a.name}: ${a.description.slice(0, 80)}`))}` : ""}\n\n씬 ${asked
      .map(({ i }) => `S#${i + 1}`)
      .join(", ")}을 쇼트로 나누세요(답의 scene에는 이 번호를 그대로). 쇼트는 영상 모델에 보낼 한 컷입니다.\n- 대본의 모든 블록이 어느 쇼트엔가 들어가야 합니다(blocks). 지문 한 블록이 대략 한 쇼트이고, 짧은 대사 여럿은 한 쇼트로 묶거나 말하는 사람과 듣는 사람의 쇼트로 나눕니다.\n- 씬의 첫 쇼트는 장소와 인물의 자리가 보이는 넓은 쇼트로 시작하는 것이 기본입니다. 같은 인물을 같은 크기·같은 방향으로 연달아 잡지 마세요(점프컷). 감정이 올라가면 가까이, 상황이 바뀌면 넓게.\n- 쇼트 길이는 2~8초, 씬의 쇼트 길이 합은 씬 길이에 맞춥니다. 영상 모델은 한 쇼트에서 여러 동작을 잘 못 하니 한 쇼트에 동작 하나.${
      d.characters.some((c) => c.looks.some((l) => l.name.trim()))
        ? "\n- 모습(looks): 캐릭터 목록에 ‘기본 모습 말고 나오는 모습’이 있는 인물이 그 의상을 입었거나 그 형태로 변신해 있는 쇼트마다 looks에 적습니다(look은 목록의 이름 그대로). 대본에서 갈아입거나 변신한 뒤에는 되돌아오기 전까지 뒤 쇼트에도 계속 적고, 기본 모습인 쇼트에는 적지 않습니다. 갈아입거나 변신하는 것이 그 쇼트의 화면에서 보이면 from에 바뀌기 전 모습의 이름(기본 모습이면 ‘기본’)을 적고, 컷이 바뀌면서 이미 바뀌어 있으면 from은 빈 문자열입니다. 화면에서 기본 모습으로 되돌아오는 쇼트는 look에 ‘기본’, from에 되돌아오기 전 모습의 이름을 적습니다. 변신은 쇼트 하나를 따로 주는 것이 좋습니다."
        : ""
    }\n- 화면비는 ${FORMAT_ASPECT[d.format]}입니다${d.format === "shorts" ? "(세로 화면: 인물 한두 명을 가까이 잡는 쇼트가 잘 맞고, 가로로 늘어선 여러 명은 담기 어렵습니다)" : ""}.\n\n[콘티 더미의 자리 — 좌표 규칙]\n단위는 미터. 바닥은 x(화면 오른쪽 +), z(카메라 쪽 +) 평면이고 무대는 x, z 모두 -6~6 안에 둡니다. rot은 바라보는 방향(도): 0은 +z(카메라 쪽), 90은 +x, -90은 -x, 180은 -z. 마주 보는 두 사람은 1~1.5m 떨어뜨려 서로를 향하게(예: 왼쪽 사람 x -0.7 rot 90, 오른쪽 사람 x 0.7 rot -90). 인물끼리, 인물과 세트가 겹치지 않게 하세요. bearing은 찍히는 인물에서 본 카메라의 방향입니다: 한 씬 안에서는 카메라가 늘 +z 쪽(-80~80)에 머물러 180도 선을 넘지 않게 하고, 말하는 사람을 잡을 때는 그 사람의 얼굴이 보이는 쪽으로 돌립니다.${note(input)}`;
  }
  const cards = ep.scenes
    .map((sc, i) => `${sceneHeading(sc, i)} (${fmtSeconds(sc.seconds)})${ids.has(sc.id) ? " ← 이번에 쓸 씬" : sc.blocks.length ? " (이미 씀)" : ""}\n  ${sc.summary}`)
    .join("\n");
  const written = ep.scenes
    .map((sc, i) => ({ sc, i }))
    .filter(({ sc }) => !ids.has(sc.id) && sc.blocks.length)
    .map(({ sc, i }) => `${sceneHeading(sc, i)}\n${sc.blocks.map((b) => (b.kind === "dialogue" ? `  ${b.character}${b.paren ? ` (${b.paren})` : ""}: ${b.text}` : `  ${b.text}`)).join("\n")}`)
    .join("\n\n");
  const numbers = ep.scenes.map((sc, i) => (ids.has(sc.id) ? i + 1 : 0)).filter(Boolean);
  return `${head}\n\n[씬 구성]\n${cards}${written ? `\n\n[이미 쓴 씬의 대본 — 이어서 쓰되 고치지 않음]\n${written}` : ""}\n\n씬 ${numbers.map((n) => `S#${n}`).join(", ")}의 대본을 쓰세요(답의 scene에는 이 번호를 그대로). 씬마다 지문(action)과 대사(dialogue)를 화면에 나오는 순서대로 적습니다. 대사의 인물 이름은 캐릭터 목록의 이름 그대로 쓰세요. 여러 인물이 함께 말하는 대사는 이름을 ‘ / ’로 이어 적습니다(예: 하나 / 아빠). ${
    given
      ? `\n\n${given}에 이 씬의 대사와 지문이 있으면 새로 쓰지 말고 그대로 옮기세요:\n- 대사는 원문과 한 글자도 다르지 않게, 원문의 순서대로, 하나도 빠뜨리지 않고 옮깁니다. 말투를 다듬거나 줄이거나 나누거나 합치지 않습니다. 원문에 없는 대사를 보태지 않습니다.\n- 지문도 원문의 문장 그대로 옮깁니다. 긴 지문은 문장이 끝나는 곳에서만 블록을 나눕니다(한 블록이 대략 한 컷) — 낱말은 바꾸지 않습니다. 원문에 없는 지문을 보태지 않습니다.\n- 괄호 속 연기 지시(예: (작게), (웃으며))는 paren에 원문 그대로 넣습니다.\n- 씬 길이에 맞추려고 원문을 줄이거나 늘리지 않습니다. 길이가 맞지 않아도 원문이 우선입니다.\n- 원문에 이 씬의 대사·지문이 없을 때에만 씬 카드에 따라 새로 씁니다.`
      : `${
          fresh && hasGiven
            ? `\n\n이번에는 팀이 ‘새로 쓰기’를 골랐습니다. ${hasGiven}을 그대로 옮기지 않습니다: 거기에 적힌 사건과 인물의 말투는 참고하되, 씬 카드에 맞춰 지문과 대사를 새로 씁니다(‘받은 대본은 옮겨 적는다’는 규칙은 이 요청에는 적용하지 않습니다).\n\n`
            : ""
        }지문은 한 블록에 한두 문장 — 한 블록이 대략 한 컷이 됩니다. 씬마다 정해진 길이에 맞추세요: 대사는 1초에 다섯 글자쯤, 지문 한 블록은 2~4초쯤입니다.`
  }${note(input)}`;
}

/**
 * AI 검수: stills of a generated take against what was asked for. The pictures go first — the references the clip
 * was made from, then the stills in order — and the text lists what each shot should show.
 */
export function reviewRequest(ep: EpisodeData, series: SeriesData, input: PlanInputT) {
  const sceneIndex = ep.scenes.findIndex((sc) => (input.sceneIds ?? []).includes(sc.id));
  const sc = ep.scenes[sceneIndex];
  const seq = sc ? sequencesOf(sc).find((q) => q.id === input.seqId) : undefined;
  const take = sc && seq ? sc.clips[seq.id]?.takes.find((t) => t.assetId === input.takeId) : undefined;
  const frames = input.frames ?? [];
  if (!sc || !seq || !take) throw new Error("검수할 테이크를 찾을 수 없습니다(쇼트가 다시 나뉘었거나 테이크를 뺐습니다).");
  if (!frames.length) throw new Error("테이크에서 뽑은 장면이 없습니다. 다시 시도하세요.");
  const built = sequencePrompt(series, ep, sc, seq);
  const name = new Map(series.characters.map((c) => [c.id, c.name.trim()]));
  const kind = { key: "첫 프레임", character: "캐릭터", location: "장소", prop: "소품", costume: "의상", size: "크기 비교표" } as const;
  const items = [
    ...built.refs.map((r) => ({ assetId: r.assetId, label: `[참고 그림 ${r.n} — ${kind[r.kind]} ${r.name}: 영상은 이 그림대로여야 합니다]` })),
    ...frames.map((f) => ({ assetId: f.assetId, label: `[테이크의 장면 — 쇼트 ${f.shot}, 영상의 ${f.at}초]` })),
  ];
  let from = 0;
  const shots = seq.shots
    .map((sh, k) => {
      const no = seq.first + k + 1;
      const at = `${Math.round(from * 10) / 10}~${Math.round((from + sh.seconds) * 10) / 10}초`;
      from += sh.seconds;
      const said = shotLines(sc, sh);
      return `쇼트 ${no} (${at}): ${SIZE_LABEL[sh.size]} · ${ANGLE_LABEL[sh.angle]} · ${MOVE_LABEL[sh.move]}\n  화면에 있어야 하는 인물: ${sh.characterIds.map((id) => name.get(id)).filter(Boolean).join(", ") || "없음"}\n  설명: ${sh.description}${sh.acting.ko ? `\n  연기: ${sh.acting.ko}` : ""}${said.length ? `\n  대사하는 인물: ${[...new Set(said.map((b) => b.character))].join(", ")}` : ""}`;
    })
    .join("\n");
  const heights = built.sizes.filter((i) => i.cm > 0);
  const sizes = heights.length > 1 ? `\n- 크기: 인물끼리의 키가 맞는가(${heights.map((i) => `${i.name} ${i.cm}cm`).join(", ")}). 같은 거리에 서 있을 때만 판단하고, 눈에 띄게 다를 때만 적으세요.` : "";
  const text = `[작품]\n${series.title} · ${FORMAT_LABEL[series.format]} · 화면비 ${FORMAT_ASPECT[series.format]}${series.style.description ? `\n화풍: ${series.style.description}` : ""}\n\n[이 시퀀스의 쇼트 목록 — 영상은 이대로 만들어져야 합니다]\n${sceneHeading(sc, sceneIndex)}\n${shots}\n\n위의 '테이크의 장면'은 AI 영상 모델이 이 시퀀스를 만든 영상(${take.seconds}초)에서 뽑은 정지 화면입니다. 당신은 검수 담당입니다. 쇼트마다 다음을 확인하세요.\n- 인물: 참고 그림과 같은 사람인가(얼굴, 머리, 의상, 몸의 비율). 화면에 있어야 하는 인물만 있는가. 인물이 서로 섞이거나 둘로 늘지 않았는가.${sizes}\n- 쇼트 설정: 사이즈와 앵글이 목록과 같은가.\n- 내용: 설명과 연기에 적힌 자세·동작·표정이 정지 화면에서 보이는가.\n- 장소·소품: 참고 그림의 장소이고, 소품이 그 모양인가.\n- 결함: 뭉개진 얼굴이나 손, 손가락·팔다리 수, 화면 속 글자·자막·로고·워터마크, 참고 그림(시트의 여러 포즈, 흰 배경)이 화면에 그대로 나옴.\n- 컷: 장면의 시간에 그 쇼트가 아니라 앞뒤 쇼트의 내용이 보이면 컷이 제때 바뀌지 않은 것입니다.\n- 이어짐: 쇼트 사이에 의상, 머리, 소품, 좌우 위치가 바뀌지 않았는가.\n\n정지 화면으로 알 수 없는 것(소리, 대사, 입 모양, 움직임의 매끄러움, 카메라 움직임)은 판단하지 말고 언급하지도 마세요. 화풍의 작은 차이나 취향의 문제는 문제로 세지 않습니다. 장면이 없는 쇼트는 shots에 넣지 마세요.${note(input)}`;
  return { items, text };
}

/** The AI's boxes closed in on the figures, by the picture's own pixels (as they were when it cannot be read). */
async function closeIn(assetId: string, o: PlanOut<"sx_lineup">): Promise<PlanOut<"sx_lineup">> {
  try {
    const im = await imagePixels(assetId, 1600);
    if (!im) return o;
    const part = (v: number) => Math.max(0, Math.min(1, v / 1000));
    const boxes = o.figures.map((f): CropBox => [part(f.left), part(f.top), Math.max(0, part(f.right) - part(f.left)), Math.max(0, part(f.bottom) - part(f.top))]);
    const snapped = snapBoxes(im.px, im.w, im.h, boxes);
    return { ...o, figures: o.figures.map((f, i) => ({ ...f, left: snapped[i][0] * 1000, top: snapped[i][1] * 1000, right: (snapped[i][0] + snapped[i][2]) * 1000, bottom: (snapped[i][1] + snapped[i][3]) * 1000 })) };
  } catch (e) {
    console.error(`[ai] sx_lineup: the boxes were kept as the AI gave them: ${e instanceof Error ? e.message : String(e)}`);
    return o;
  }
}

export async function runPlanJob(jobId: string) {
  const sb = supabaseAdmin();
  const { data: job } = await sb.from("ai_jobs").select("id, project_id, kind, input, based_on_version").eq("id", jobId).maybeSingle<JobRow>();
  if (!job) return;
  await sb.from("ai_jobs").update({ status: "running" }).eq("id", jobId);
  const deadline = Date.now() + CLAUDE_BUDGET_MS;
  try {
    if (!isPlanJob(job.kind)) throw new Error("알 수 없는 작업입니다.");
    const kind = job.kind;
    const { data: ver } = await sb.from("project_versions").select("data").eq("project_id", job.project_id).eq("version", job.based_on_version).maybeSingle();
    const what = docKind(ver?.data);
    let text: string;
    let src = "";
    let pictures: Awaited<ReturnType<typeof imageBlocks>> = [];
    /** 비례도 읽기: the picture read */
    let lineup = "";
    /** 연기 설계: a request per sequence */
    let parts: { part: ActingPart; text: string }[] = [];
    /** the script the team gave (the manuscript, or a long episode brief): a written script is held to it */
    let givenScript = "";
    /** the scene headings of that script: the scenes made are held to their number */
    let heads: SceneHeading[] = [];
    if (what === "series") {
      const read = readSeries(ver?.data);
      if (read.recovered || kind.startsWith("ep_")) throw new Error("저장된 내용을 읽지 못했습니다. ‘버전 기록’에서 이전 버전으로 되돌린 뒤 다시 시도하세요.");
      src = await sourceText(read.data);
      if (kind === "sx_scenario" && !src.trim()) throw new Error("시나리오 원고가 없습니다. 원고를 올린 뒤 다시 시도하세요.");
      if (kind === "sx_assets" || kind === "sx_looks") {
        const slots = read.data.episodes.slice(0, read.data.episodeCount);
        const eps = (await Promise.all(slots.map(async (e, i) => ({ number: i + 1, data: e.projectId ? readEpisode(await currentData(e.projectId)).data : null })))).filter((e): e is { number: number; data: EpisodeData } => Boolean(e.data));
        text = kind === "sx_looks" ? looksRequest(read.data, eps, Boolean(src.trim()), job.input ?? {}) : assetsRequest(read.data, eps, job.input ?? {});
      } else text = seriesRequest(kind, read.data, src, job.input ?? {});
      if (kind === "sx_lineup") {
        const pics = lineupPictures(read.data);
        lineup = read.data.sizes.lineupAssetId;
        // who is who is read from the pictures; the manuscript would only make it slower
        src = "";
        const [row, people] = await Promise.all([imageBlocks(pics.row), imageBlocks(pics.people, 512)]);
        if (!row.length) throw new Error("올린 비례도를 읽지 못했습니다. JPG·PNG·WebP 그림으로 다시 올려 보세요.");
        pictures = [...row, ...people];
      }
      const pics = seriesPictures(kind, read.data, job.input ?? {});
      if (pics.items.length) pictures = await imageBlocks(pics.items, pics.side);
      if (pics.items.length && !pictures.length) throw new Error("참고 그림을 읽지 못했습니다. 그림 파일(JPG·PNG·WebP)인지 확인하고 다시 올려 보세요.");
    } else if (what === "episode") {
      const read = readEpisode(ver?.data);
      if (read.recovered || !kind.startsWith("ep_")) throw new Error("저장된 내용을 읽지 못했습니다. ‘버전 기록’에서 이전 버전으로 되돌린 뒤 다시 시도하세요.");
      const series = readSeries(await currentData(read.data.seriesId));
      if (series.recovered) throw new Error("이 회차의 작품(시리즈)을 읽지 못했습니다.");
      src = await sourceText(series.data);
      const at = series.data.episodes.findIndex((e) => e.projectId === job.project_id);
      if (kind === "ep_review") {
        // stills are read at a smaller size: a dozen pictures, and the faults looked for are not fine detail
        const r = reviewRequest(read.data, series.data, job.input ?? {});
        src = "";
        text = r.text;
        pictures = await imageBlocks(r.items, 1024);
        if (pictures.length < r.items.length * 2) throw new Error("테이크의 장면이나 참고 그림을 읽지 못했습니다. 다시 시도하세요.");
      } else if (kind === "ep_acting") {
        const number = at >= 0 ? at + 1 : read.data.number;
        parts = actingParts(read.data, job.input ?? {}).map((part) => ({ part, text: episodeRequest(kind, read.data, number, series.data, src, job.input ?? {}, part) }));
        if (!parts.length) throw new Error("연기를 설계할 시퀀스가 없습니다. 쇼트를 다시 나눴다면 화면을 새로 고친 뒤 다시 시도하세요.");
        text = "";
      } else text = episodeRequest(kind, read.data, at >= 0 ? at + 1 : read.data.number, series.data, src, job.input ?? {});
      if (kind === "ep_script" && !job.input?.fresh) givenScript = src.trim() || (read.data.brief.trim().length > 400 ? read.data.brief : "");
      // 씬 구성: the scenes of the given script, when it is this episode's alone (an old plan of several episodes shares one manuscript)
      if (kind === "ep_scenes") heads = sceneHeadings(src.trim() ? (series.data.episodeCount === 1 ? src : "") : read.data.brief.trim().length > 400 ? read.data.brief : "");
    } else throw new Error("이 작업은 시리즈 작품에서만 쓸 수 있습니다.");

    // the scenario comes first and is the same for every job of the series: cached, so the next stage reads it cheaply
    const contentOf = (text: string) => [...(src.trim() ? [{ type: "text" as const, text: sourceBlock(src), cache_control: { type: "ephemeral" as const } }] : []), ...pictures, { type: "text" as const, text }];
    if (parts.length) {
      const done = await settleAll(parts, ACTING_WIDTH, async (p) => {
        if (deadline - Date.now() < ACTING_MIN_MS) throw new Error("AI 답이 시간 안에 끝나지 않았습니다.");
        return callClaude(PLAN_OUT.ep_acting, SERIES_SYSTEM, [{ role: "user", content: contentOf(p.text) }], "medium", deadline);
      });
      for (const r of done) if (r.status === "rejected") console.error(aiErrorLog(job.kind, r.reason));
      const ok = done.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      if (!ok.length) throw (done[0] as PromiseRejectedResult).reason;
      const output = mergeActing(parts.map((p) => p.part), done.map((r) => (r.status === "fulfilled" ? r.value.output : null)));
      if (!output.scenes.length) throw new Error("AI의 답에 요청한 쇼트가 없습니다. 다시 시도하세요.");
      const sum = (k: "input" | "output") => ok.reduce((t, r) => t + r.usage[k], 0);
      console.info(`[ai] ${kind}: ${ok.length} of ${parts.length} sequences, input ${sum("input")}, output ${sum("output")}`);
      await sb.from("ai_jobs").update({ status: "done", output, input_tokens: sum("input"), output_tokens: sum("output"), finished_at: new Date().toISOString() }).eq("id", jobId);
      return;
    }
    const content = contentOf(text);
    let result = await callClaude(PLAN_OUT[kind], SERIES_SYSTEM, [{ role: "user", content }], kind === "ep_review" ? "high" : "medium", deadline);
    // 원고 그대로: lines that are not in the given script word for word go back once
    const off = givenScript ? changedLines(givenScript, result.output as ScriptOut) : [];
    if (off.length && deadline - Date.now() > 120_000) {
      try {
        const again = await callClaude(
          PLAN_OUT[kind],
          SERIES_SYSTEM,
          [{ role: "user", content }, { role: "assistant", content: JSON.stringify(result.output) }, { role: "user", content: correctionRequest(off) }],
          "medium",
          deadline,
        );
        const left = changedLines(givenScript, again.output as ScriptOut);
        console.info(`[ai] ep_script: ${off.length} lines differed from the given script, ${left.length} after the correction`);
        if (left.length < off.length) result = again;
      } catch (e) {
        console.error(aiErrorLog(job.kind, e)); // the first answer stands
      }
    }
    // 씬 구성: as many scenes as the given script has — a different number goes back once
    const made = () => (result.output as { scenes: unknown[] }).scenes.length;
    if (heads.length && made() !== heads.length && deadline - Date.now() > 120_000) {
      try {
        const first = made();
        const again = await callClaude(
          PLAN_OUT[kind],
          SERIES_SYSTEM,
          [{ role: "user", content }, { role: "assistant", content: JSON.stringify(result.output) }, { role: "user", content: scenesCorrection(heads, first) }],
          "medium",
          deadline,
        );
        const now = (again.output as { scenes: unknown[] }).scenes.length;
        console.info(`[ai] ep_scenes: the given script has ${heads.length} scenes; ${first} were made, ${now} after the correction`);
        if (Math.abs(now - heads.length) < Math.abs(first - heads.length)) result = again;
      } catch (e) {
        console.error(aiErrorLog(job.kind, e)); // the first answer stands
      }
    }
    if (lineup) {
      const o = result.output as PlanOut<"sx_lineup">;
      if (!o.figures.length) throw new Error("비례도에서 이 작품의 캐릭터를 찾지 못했습니다. 아래에서 한 명씩 직접 표시해 주세요.");
      result = { ...result, output: { ...(await closeIn(lineup, o)), assetId: lineup } as typeof result.output };
    }
    const u = result.usage;
    console.info(`[ai] ${kind} (${u.model}): input ${u.input} (cache read ${u.cacheRead}, cache write ${u.cacheWrite}), output ${u.output}`);
    await sb
      .from("ai_jobs")
      .update({ status: "done", output: result.output as object, input_tokens: u.input, output_tokens: u.output, finished_at: new Date().toISOString() })
      .eq("id", jobId);
  } catch (e) {
    console.error(aiErrorLog(job.kind, e));
    // the shared messages speak of cuts and scenarios (the scene tool); here the remedy is a smaller request
    const message = aiErrorMessage(e).replace("컷 수를 줄이거나 시나리오를 나눠 다시 시도해주세요.", "잠시 후 다시 시도하거나, 한 번에 쓰는 분량을 줄여 주세요.");
    await sb.from("ai_jobs").update({ status: "failed", error: message, finished_at: new Date().toISOString() }).eq("id", jobId);
  }
}
