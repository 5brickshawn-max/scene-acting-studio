/**
 * AI jobs of the series pipeline: what each asks for (output schemas) and how its answer goes into the document.
 * Pure — used by the server (running the job) and by the browser (applying the answer).
 */
import { z } from "zod";
import {
  ASSET_KINDS,
  LOOK_KINDS,
  LookSchema,
  type Look,
  MAX_LOOKS,
  AssetItemSchema,
  MAX_ASSET_ITEMS,
  CharacterSchema,
  INT_EXT,
  ROLES,
  WorldSchema,
  editEpStage,
  editStage,
  newId,
  FORMAT_ASPECT,
  MAX_SET_PROPS,
  MAX_SHOTS,
  ShotActingSchema,
  ShotSchema,
  type Block,
  type EpisodeData,
  type SeriesData,
  type Shot,
} from "./model";
import { BODY_KEYS, FigSchema, POSES, PROP_KEYS, PropSchema, SHOT_ANGLES, SHOT_MOVES, SHOT_SIZES, actorsOf, aspectOf, nearestLens, planCam, type Dummies, type Fig } from "./board";
import { MAX_CM, heightOf, setSize, sizeKey, takeLineup, type CropBox } from "./sizes";

export const SERIES_JOBS = ["sx_heights", "sx_lineup", "sx_ideas", "sx_scenario", "sx_loglines", "sx_world", "sx_plan", "sx_characters", "sx_style", "sx_world_look", "sx_char_look", "sx_assets", "sx_looks"] as const;
export const EPISODE_JOBS = ["ep_scenes", "ep_script", "ep_shots", "ep_acting", "ep_review"] as const;
export const PLAN_JOBS = [...SERIES_JOBS, ...EPISODE_JOBS] as const;
export type PlanJob = (typeof PLAN_JOBS)[number];
export const isPlanJob = (k: string): k is PlanJob => (PLAN_JOBS as readonly string[]).includes(k);

export const PLAN_JOB_LABEL: Record<PlanJob, string> = {
  sx_ideas: "아이디어 만들기",
  sx_scenario: "시나리오 읽기",
  sx_loglines: "로그라인 만들기",
  sx_world: "세계관·배경 만들기",
  sx_plan: "시놉시스 만들기",
  sx_characters: "캐릭터 만들기",
  sx_style: "화풍 제안",
  sx_world_look: "세계관 참고 그림 읽기",
  sx_char_look: "캐릭터 참고 그림 읽기",
  sx_assets: "애셋 뽑기",
  sx_looks: "의상·변신 뽑기",
  sx_heights: "키 제안",
  sx_lineup: "비례도 읽기",
  ep_scenes: "씬 구성 만들기",
  ep_script: "대본 쓰기",
  ep_shots: "쇼트 분할",
  ep_acting: "연기 설계",
  ep_review: "테이크 검수",
};

/** What a job's request carries besides its kind. */
export const PlanInput = z.object({
  /** a note from the team for this request (direction, what to change) */
  instruction: z.string().max(2000).optional(),
  /** sx_ideas, sx_loglines: how many candidates */
  count: z.number().int().min(1).max(6).optional(),
  /** ep_script, ep_shots: the scenes to write (ids), in order */
  sceneIds: z.array(z.string().max(64)).max(40).optional(),
  /** ep_script: write the scenes anew even when the team gave a script (otherwise a given script is moved in as it is) */
  fresh: z.boolean().optional(),
  /** ep_acting: only the sequences that have no acting yet */
  open: z.boolean().optional(),
  /** sx_char_look: whose reference pictures to read */
  characterId: z.string().max(64).optional(),
  /** ep_acting: this sequence alone. ep_review: the sequence and its take, and the stills taken from the clip (shot = number in the scene, at = seconds in the clip) */
  seqId: z.string().max(64).optional(),
  takeId: z.string().max(64).optional(),
  frames: z.array(z.object({ assetId: z.string().max(64), shot: z.number().int().min(1).max(200), at: z.number().min(0).max(120) })).max(12).optional(),
});
export type PlanInputT = z.infer<typeof PlanInput>;

const IdeaOut = z.object({
  title: z.string().describe("작품 제목 후보"),
  pitch: z.string().describe("두세 문장: 누가, 어떤 상황에서, 무엇을 하려는 이야기인가"),
  hook: z.string().describe("이 작품만의 한 방 — 첫 화 첫 장면에서 시청자를 잡는 것"),
  target: z.string().describe("주 시청층과 그들이 보는 이유"),
  tags: z.array(z.string()).describe("장르·분위기 태그 2~5개"),
});
const LoglineOut = z.object({
  text: z.string().describe("로그라인 한 문장(120자 이내): 주인공이 무엇을 위해 무엇에 맞서고, 실패하면 무엇을 잃는가"),
  protagonist: z.string().describe("주인공: 누구이고 어떤 결핍이 있는가"),
  goal: z.string().describe("목표: 이야기 내내 원하는 것"),
  obstacle: z.string().describe("장애물: 가로막는 사람·상황·자기 자신"),
  stakes: z.string().describe("대가: 실패하면 잃는 것"),
});
const WorldOut = z.object({
  summary: z.string().describe("한 문단: 이 세계가 어떤 곳이고 이야기에 어떤 압력을 주는가"),
  era: z.string().describe("시대 (예: 현대, 1990년대, 가상의 중세풍 왕국)"),
  place: z.string().describe("주 무대가 되는 나라·지역·장소"),
  language: z.string().describe("대사 언어"),
  life: z.string().describe("사회·생활 모습과 기술(또는 마법) 수준"),
  look: z.string().describe("그림에 들어갈 모습: 의상·머리, 건축·거리, 소품·탈것"),
  rules: z.array(z.string()).describe("이 세계의 규칙 2~6개 (판타지 요소의 한계, 이야기가 지키는 약속)"),
  taboos: z.array(z.string()).describe("나오면 안 되는 것 (시대착오, 시청 연령에 맞지 않는 것)"),
  tone: z.string().describe("작품의 톤과 분위기, 유머의 종류"),
});
const LookOut = z.object({
  kind: z.enum(LOOK_KINDS).describe("outfit: 같은 인물이 기본 의상이 아닌 다른 옷을 입음(잠옷, 우비, 변장, 수영복) · form: 몸 자체가 다른 것으로 바뀜(동물·사물로 변신, 거대화, 다른 종족)"),
  name: z.string().describe("짧은 이름 (한국어 1~3낱말): 의상은 옷 이름(‘우비’, ‘캠핑’), 변신은 변한 것의 이름(‘독수리’, ‘우산’). 한 인물 안에서 겹치지 않게"),
  description: z.string().describe("그림으로 그릴 수 있는 모습(한국어 1~3문장): 의상은 옷의 종류·색·무늬·모자·신발과 달라지는 머리 모양, 변신은 형태·크기·색과 원래 캐릭터에게서 남는 특징(색, 눈, 무늬). 원고에 적힌 것을 먼저 쓰고, 없는 부분은 캐릭터의 외형과 세계관에 맞게 채움"),
  where: z.string().describe("어디에 나오는지 (한국어 한 줄): 씬 번호나 사건 — 예: ‘S#3~S#5, 비가 오기 시작한 뒤’"),
});
const CharacterOut = z.object({
  name: z.string().describe("이름 (대본과 그림에서 인물을 가리는 열쇠 — 서로 겹치지 않게)"),
  role: z.enum(ROLES).describe("lead 주인공 · support 조연 · minor 단역"),
  intro: z.string().describe("나이·직업·한 줄 소개"),
  personality: z.string().describe("성격과 행동 습관 — 장면에서 보이는 것으로"),
  want: z.string().describe("원하는 것과 두려워하는 것"),
  appearance: z.string().describe("외형: 체형·얼굴·머리·피부 — 그림으로 그릴 수 있게 구체적으로"),
  costume: z.string().describe("기본 의상과 늘 지니는 것"),
  voice: z.string().describe("목소리와 말투"),
  looks: z.array(LookOut).describe("이 인물이 이야기에서 ‘기본 모습’이 아닌 모습으로 나오는 경우 전부: 다른 옷(outfit)과 변신(form). 이야기에 실제로 나오는 것만. 없으면 빈 배열"),
});
export const PLAN_OUT = {
  sx_ideas: z.object({ ideas: z.array(IdeaOut) }),
  sx_scenario: z.object({
    idea: IdeaOut,
    logline: LoglineOut,
    world: WorldOut,
    synopsis: z.string().describe("시나리오 전체의 시놉시스 (기승전결, 6~12문장)"),
    characters: z.array(CharacterOut).describe("시나리오에 나오는 인물 전부 (단역 포함). 시나리오에 없는 설정은 지어내지 말고 비워 둠"),
    genre: z.string(),
    audience: z.string(),
  }),
  sx_loglines: z.object({ loglines: z.array(LoglineOut) }),
  sx_world: z.object({ world: WorldOut }),
  sx_plan: z.object({ synopsis: z.string().describe("작품 전체의 시놉시스 (기승전결, 6~12문장)") }),
  sx_characters: z.object({ characters: z.array(CharacterOut) }),
  sx_style: z.object({
    description: z.string().describe("화풍 설명(한국어, 3~6문장): 선, 색, 명암, 질감, 인물의 등신과 얼굴 그리는 법, 배경 그리는 법. 팀이 읽고 고칩니다"),
    prompt: z
      .string()
      .describe("그림 모델에 그대로 보낼 스타일 프롬프트(영어, 40~90단어): medium, line quality, color palette, shading, texture, character proportions, background treatment. 작품 내용·인물·장소는 쓰지 않고 그리는 방식만. 특정 작가·스튜디오·작품 이름은 쓰지 않음"),
  }),
  sx_world_look: z.object({ look: z.string().describe("그림에 들어갈 모습(한국어): 의상·머리, 건축·거리, 소품·탈것 — 참고 그림에서 보이는 색·재질·모양을 구체적으로") }),
  sx_char_look: z.object({
    appearance: z.string().describe("외형(한국어): 체형·등신, 얼굴형, 눈, 머리 모양과 색, 피부색, 눈에 띄는 특징 — 참고 그림에 보이는 대로"),
    costume: z.string().describe("기본 의상과 늘 지니는 것(한국어): 옷의 종류·색·무늬, 신발, 장신구 — 참고 그림에 보이는 대로"),
  }),
  ep_scenes: z.object({
    scenes: z.array(
      z.object({
        intExt: z.enum(INT_EXT).describe("INT 실내 · EXT 실외"),
        place: z.string().describe("장소 이름 (같은 장소는 회차 안에서 같은 이름으로)"),
        time: z.string().describe("낮 · 밤 · 새벽 · 해질녘 중 하나"),
        summary: z.string().describe("씬 카드: 누가 무엇을 하고, 이 씬이 끝나면 무엇이 달라져 있는가 (2~4문장)"),
        seconds: z.number().describe("이 씬의 길이(초)"),
      }),
    ),
  }),
  ep_script: z.object({
    scenes: z.array(
      z.object({
        scene: z.number().int().describe("씬 번호 (요청에 적힌 번호 그대로)"),
        blocks: z.array(
          z.object({
            kind: z.enum(["action", "dialogue"]).describe("action 지문 · dialogue 대사"),
            character: z.string().describe("대사: 말하는 인물의 이름 (캐릭터 목록의 이름 그대로). 지문은 빈 문자열"),
            paren: z.string().describe("대사: 말하는 방식이 필요할 때만 (예: 속삭이며, 화면 밖에서). 원고에 괄호로 적혀 있으면 그대로. 없으면 빈 문자열"),
            text: z.string().describe("지문: 화면에 보이는 행동·상황 한두 문장 / 대사: 실제로 말하는 말 (팀이 준 원고에 있으면 원문 그대로)"),
          }),
        ),
      }),
    ),
  }),
  sx_looks: z.object({ looks: z.array(LookOut.extend({ character: z.string().describe("캐릭터 이름 (캐릭터 목록의 이름 그대로)") })) }),
  sx_heights: z.object({
    heights: z.array(
      z.object({
        character: z.string().describe("캐릭터 이름 (목록의 이름 그대로)"),
        form: z.string().describe("변신 형태의 키면 그 형태의 이름(목록 그대로), 원래 모습이면 빈 문자열"),
        cm: z.number().describe("바닥에 똑바로 섰을 때 바닥에서 머리끝까지의 높이(cm). 모자와 긴 귀는 빼고, 네발 동물은 고개를 든 머리끝까지, 사물은 그 높이"),
      }),
    ),
  }),
  sx_lineup: z.object({
    figures: z.array(
      z.object({
        character: z.string().describe("이 자리에 선 캐릭터의 이름 (대상 목록의 이름 그대로)"),
        form: z.string().describe("변신 형태면 그 형태의 이름(목록 그대로), 원래 모습이면 빈 문자열"),
        left: z.number().describe("비례도에서 이 인물의 왼쪽 끝, 그림 너비를 1000으로 본 위치"),
        top: z.number().describe("머리끝, 그림 높이를 1000으로 본 위치 (이름표나 숫자는 빼고 몸만)"),
        right: z.number().describe("오른쪽 끝, 너비를 1000으로"),
        bottom: z.number().describe("발끝, 높이를 1000으로 (이름표나 숫자는 빼고 몸만)"),
        writtenCm: z.number().describe("이 인물의 키가 그림에 숫자로 적혀 있으면 cm로 바꾼 값, 적혀 있지 않으면 0. 눈금으로 짐작한 값은 쓰지 않음"),
      }),
    ),
    base: z
      .object({
        character: z.string().describe("키를 재는 기준으로 삼을 인물 (figures에 있는 이름)"),
        form: z.string().describe("그 인물의 변신 형태 이름, 원래 모습이면 빈 문자열"),
        cm: z.number().describe("그 인물의 키(cm)"),
      })
      .describe("키를 가장 믿을 수 있는 인물 하나: 똑바로 선 어른이 있으면 어른, 없으면 똑바로 선 사람"),
  }),
  sx_assets: z.object({
    items: z.array(
      z.object({
        kind: z.enum(ASSET_KINDS).describe("location 장소 · prop 소품 · costume 의상(기본 의상이 아닌 갈아입는 옷) · art 미술(화면에 얹는 그림 요소)"),
        name: z.string().describe("이름 — 장소는 씬 제목에 쓰인 장소 이름 그대로, 소품·의상·미술은 대본이 부르는 이름"),
        description: z.string().describe("모습(한국어, 2~4문장): 그림으로 그릴 수 있게 형태·색·재질·크기, 장소는 공간의 구조와 빛까지. 세계관의 ‘모습’과 어긋나지 않게"),
        character: z.string().describe("의상: 입는 인물의 이름(캐릭터 목록의 이름 그대로). 장소·소품은 빈 문자열"),
      }),
    ),
  }),
  ep_shots: z.object({
    cast: z
      .array(
        z.object({
          name: z.string().describe("캐릭터 이름 (캐릭터 목록 그대로)"),
          body: z.enum(BODY_KEYS).describe("콘티 더미의 체형: adult 성인 · child 아이 · giant 거구 · quad 네발 동물 · blob 작은 생물·덩어리(요정, 인형, 슬라임)"),
          scale: z.number().describe("크기 배율. 보통 1, 손바닥만 한 요정 0.15, 큰 괴수 3"),
        }),
      )
      .describe("이번 씬들에 나오는 캐릭터마다 한 번"),
    scenes: z.array(
      z.object({
        scene: z.number().int().describe("씬 번호 (요청에 적힌 번호 그대로)"),
        set: z
          .array(
            z.object({
              type: z.enum(PROP_KEYS).describe("wall 벽 · door 문 · window 창 · table 테이블 · chair 의자 · sofa 소파 · bed 침대 · box 박스(다른 큰 물건 대신) · tree 나무 · car 탈것"),
              label: z.string().describe("이 씬에서 무엇인지 (예: 텐트, 우물). 없으면 빈 문자열"),
              x: z.number(),
              z: z.number(),
              rot: z.number().describe("놓인 방향(도)"),
            }),
          )
          .describe("세트: 인물의 위치를 읽는 데 필요한 큰 것만 0~6개"),
        staging: z
          .array(z.object({ name: z.string().describe("캐릭터 이름"), x: z.number(), z: z.number(), rot: z.number().describe("바라보는 방향(도)"), pose: z.enum(POSES) }))
          .describe("씬이 시작할 때 이 씬에 나오는 인물 전부의 자리"),
        shots: z.array(
          z.object({
            size: z.enum(SHOT_SIZES).describe("EWS 익스트림 롱 · WS 롱 · FS 풀 · MS 미디엄 · MCU 바스트 · CU 클로즈업 · ECU 익스트림 클로즈업"),
            angle: z.enum(SHOT_ANGLES).describe("eye 눈높이 · low 로우 · high 하이 · top 부감 · ots 어깨 너머 · pov 시점"),
            move: z.enum(SHOT_MOVES).describe("static 고정 · push_in · pull_out · pan · tilt · tracking 따라가기 · orbit · crane · handheld"),
            lens: z.number().describe("렌즈(mm): 18 24 35 50 85 중 하나"),
            seconds: z.number().describe("쇼트 길이(초). 대사가 있으면 대사를 다 말할 수 있는 길이"),
            description: z.string().describe("이 쇼트에서 화면에 보이는 것과 일어나는 일 (한국어 한두 문장, 카메라 용어 없이)"),
            characters: z.array(z.string()).describe("화면에 나오는 캐릭터 이름 (ots·pov는 찍히는 인물을 먼저)"),
            assets: z.array(z.string()).describe("이 쇼트에서 중요한 소품·의상 이름 (애셋 목록 그대로). 없으면 빈 배열"),
            looks: z
              .array(z.object({ character: z.string().describe("캐릭터 이름"), look: z.string().describe("이 쇼트에서의 모습: 캐릭터 목록의 ‘기본 모습 말고 나오는 모습’ 이름 그대로"), from: z.string().describe("이 쇼트의 화면에서 바뀌는 경우에만: 바뀌기 전 모습의 이름(기본 모습이면 ‘기본’). 아니면 빈 문자열") }))
              .describe("기본 모습이 아닌 의상·변신 형태로 나오는 인물만. 없으면 빈 배열"),
            blocks: z.array(z.number().int()).describe("이 쇼트가 맡는 대본 블록 번호들"),
            bearing: z.number().describe("찍히는 인물에서 본 카메라의 방향(도): 0이면 +z 쪽에서 봄. 한 씬 안에서는 -80~80"),
            moved: z
              .array(z.object({ name: z.string(), x: z.number(), z: z.number(), rot: z.number(), pose: z.enum(POSES) }))
              .describe("이 쇼트에서 자리·방향·포즈가 앞 쇼트와 달라진 인물만. 없으면 빈 배열"),
          }),
        ),
      }),
    ),
  }),
  ep_review: z.object({
    verdict: z.enum(["ok", "fix", "redo"]).describe("ok: 이대로 써도 좋음 / fix: 작은 문제가 있지만 쓸 수 있음 / redo: 다시 만들어야 함(인물이 다른 사람이 됨, 쇼트가 빠짐, 큰 결함)"),
    summary: z.string().describe("한국어 2~3문장: 이 테이크의 전체 평가와 가장 큰 문제"),
    shots: z.array(
      z.object({
        shot: z.number().int().describe("쇼트 번호 (요청에 적힌 그대로)"),
        ok: z.boolean().describe("이 쇼트가 쇼트 목록대로이고 결함이 없으면 true"),
        note: z.string().describe("한국어 한두 문장: 무엇이 맞고 무엇이 다른지, 구체적으로(어느 인물의 무엇). 문제가 없으면 짧게"),
      }),
    ),
    fix: z.string().describe("다음 테이크의 프롬프트에 덧붙일 지시, 영어 1~3문장 (400자 이내). 일어나야 할 일을 긍정문으로, 쇼트 번호와 인물 이름을 넣어. verdict가 ok면 빈 문자열"),
  }),
  ep_acting: z.object({
    summary: z.string().describe("팀에게 알릴 것(한국어): 대사가 쇼트 길이를 넘는 곳, 쇼트 설명과 대본이 어긋나는 곳. 없으면 빈 문자열"),
    scenes: z.array(
      z.object({
        scene: z.number().int().describe("씬 번호 (요청에 적힌 번호 그대로)"),
        sequences: z.array(
          z.object({
            first: z.number().int().describe("이 시퀀스의 첫 쇼트 번호 (요청에 적힌 그대로)"),
            setting: z.string().describe("영어 1~2문장 (240자 이내): 장소, 시간대, 빛, 날씨 — 화면에 보이는 것으로"),
            scene: z.string().describe("THE SCENE, 영어 2~3문장 (320자 이내): 상황과 이 시퀀스에서 생겨나는 감정. 예: 'She has decided to go after all. This sequence is the birth of her resolve; the emotion lives in the held pauses.'"),
            start: z.string().describe("첫 프레임의 상태, 영어 한 문장 (200자 이내): 인물마다 자세와 손의 위치, 이미 숨을 쉬는 중"),
          }),
        ),
        shots: z.array(
          z.object({
            shot: z.number().int().describe("쇼트 번호 (요청에 적힌 그대로)"),
            en: z.string().describe("이 쇼트에서 화면에 보이는 것과 일어나는 일, 영어 한 문장 (220자 이내). 쇼트 설명을 옮기되 카메라 용어는 빼고(앱이 붙임), 인물은 이름 그대로"),
            ko: z.string().describe("이 쇼트의 연기를 팀이 읽을 한국어 요약 2~3문장: 인물마다 감정 상태, 의도, 계기와 반응, 큰 몸 동작, 대사의 어느 말에 무엇을 하는지"),
            hold: z.string().describe("감정이 가장 높은 쇼트에만(시퀀스에 한두 개): 큰 자세는 그대로 두고 숨·어깨·눈이 이어지는 무빙 홀드, 영어 한 문장 (160자 이내). 나머지는 빈 문자열"),
            cast: z.array(
              z.object({
                name: z.string().describe("캐릭터 이름 (캐릭터 목록 그대로). 화면에 나오는 인물마다 하나"),
                state: z.string().describe("감정 상태 이름, 영어 대문자 1~3단어 (예: SMUG, STRUCK, COVERED RELIEF)"),
                signs: z.string().describe("이 상태의 몸의 표시를 짧은 구로 쉼표로 이어서, 영어 (140자 이내). 좌우 차이는 화면 기준. 예: 'screen-left brow heavier and lower, empty eyes, slack shoulders'"),
                change: z.enum(["", "slow", "snap"]).describe("쇼트 안에서 감정이 바뀌면 그 속도: slow 또는 snap. 바뀌지 않으면 빈 문자열"),
                action: z
                  .string()
                  .describe(
                    "이 쇼트의 연기를 순서대로, 영어 1~3문장 (쇼트 3초 이하는 240자, 그보다 길면 380자 이내): 첫머리에 시작 자세와 손의 위치, 의도를 짧게('To halt the story, …'), 계기 → 눈 → 고개 → 몸 차례의 반응, 크고 분명한 몸 동작 하나. 손짓에는 그 뜻(as if to halt them), 동작에는 태도(calmly·lazily·eagerly). 대사가 있으면 핵심 동작을 대사 원문의 단어에 묶어 on \"원문 단어\" 처럼(1~3개). 하던 동작은 'all while still …'. 어느 손인지는 화면 기준(screen-left hand). 실제 속도, 수치(mm·도) 없이",
                  ),
                face: z.string().describe("MCU·CU·ECU: 'brows: …; lids: …; eyes: …; cheeks: …' 네 부분을 영어 한 줄로 (220자 이내), 좌우는 화면 기준, 언제 바뀌는지(on \"원문 단어\", after the line). MS: 한 구절(80자 이내). EWS·WS·FS: 빈 문자열"),
                delivery: z.string().describe("이 쇼트에서 이 인물이 대사를 하면: 말투와 소리 크기(whisper·low·normal·raised 중 하나는 꼭), 힘주는 단어가 있으면 stress on \"대사 원문의 그 단어\". 영어 3~12단어. 대사가 없으면 빈 문자열"),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
} satisfies Record<PlanJob, z.ZodType>;
export type PlanOut<K extends PlanJob> = z.infer<(typeof PLAN_OUT)[K]>;

/** 비례도 읽기, as stored on the job: the AI's answer with the boxes closed in, and the picture it is about. */
export const LineupResult = PLAN_OUT.sx_lineup.extend({ assetId: z.string() });
const sizeName = (v: string) => v.replace(/[\s‘’'"“”]+/g, "").toLowerCase();
/** The size key of a character (and form) called by name, or undefined. */
export function namedSize(d: SeriesData, n: { character: string; form: string }): string | undefined {
  const c = d.characters.find((k) => k.name.trim() && sizeName(k.name) === sizeName(n.character));
  if (!c || !n.form.trim()) return c && sizeKey(c.id);
  const form = c.looks.find((l) => l.kind === "form" && sizeName(l.name) === sizeName(n.form));
  return form && sizeKey(c.id, form.id);
}

const clip = (v: string, max: number) => v.trim().slice(0, max);
const idea = (o: z.infer<typeof IdeaOut>) => ({ id: newId(), title: clip(o.title, 200), pitch: clip(o.pitch, 1200), hook: clip(o.hook, 600), target: clip(o.target, 300), tags: o.tags.slice(0, 8).map((t) => clip(t, 40)) });
const logline = (o: z.infer<typeof LoglineOut>) => ({ id: newId(), text: clip(o.text, 400), protagonist: clip(o.protagonist, 300), goal: clip(o.goal, 300), obstacle: clip(o.obstacle, 300), stakes: clip(o.stakes, 300) });
const world = (o: z.infer<typeof WorldOut>) =>
  WorldSchema.parse({
    summary: clip(o.summary, 2000),
    era: clip(o.era, 300),
    place: clip(o.place, 300),
    language: clip(o.language, 60),
    life: clip(o.life, 1200),
    look: clip(o.look, 1200),
    rules: o.rules.slice(0, 12).map((r) => clip(r, 300)),
    taboos: o.taboos.slice(0, 16).map((r) => clip(r, 120)),
    tone: clip(o.tone, 600),
  });
/** The looks that come with a character: named, one per name, never "기본". */
function looksOf(items: z.infer<typeof LookOut>[]): Look[] {
  const norm = (v: string) => v.replace(/[\s‘’'"“”]+/g, "").toLowerCase();
  const out: Look[] = [];
  for (const it of items) {
    const name = clip(it.name, 60);
    if (!name || norm(name) === "기본" || out.some((l) => norm(l.name) === norm(name)) || out.length >= MAX_LOOKS) continue;
    out.push(LookSchema.parse({ id: newId(), kind: it.kind, name, description: clip(it.description, 600), where: clip(it.where, 200) }));
  }
  return out;
}
/** An answer from before characters came with looks (a job asked earlier, still on its way). */
function withCharacterLooks(output: unknown): unknown {
  const o = output as { characters?: Record<string, unknown>[] } | null;
  if (!o || !Array.isArray(o.characters)) return output;
  return { ...o, characters: o.characters.map((c) => (c && !("looks" in c) ? { ...c, looks: [] } : c)) };
}
const character = (o: z.infer<typeof CharacterOut>) =>
  CharacterSchema.parse({
    id: newId(),
    name: clip(o.name, 60),
    role: o.role,
    intro: clip(o.intro, 300),
    personality: clip(o.personality, 800),
    want: clip(o.want, 600),
    appearance: clip(o.appearance, 800),
    costume: clip(o.costume, 600),
    voice: clip(o.voice, 600),
    looks: looksOf(o.looks ?? []),
  });

/**
 * A series job's answer goes into the current document. Candidates (ideas, loglines) are added to the ones already
 * there; a stage that is one thing (world, plan, characters) is replaced — the editor asks before sending such a
 * request when the stage already has content, and the earlier content stays in the version history.
 */
export function applySeriesJob(d: SeriesData, kind: PlanJob, output: unknown, input: PlanInputT = {}): SeriesData {
  switch (kind) {
    case "sx_ideas": {
      const o = PLAN_OUT.sx_ideas.parse(output);
      // adding candidates does not change what was adopted, so the stage keeps its approval
      return { ...d, ideas: [...o.ideas.map(idea), ...d.ideas].slice(0, 40) };
    }
    case "sx_loglines": {
      const o = PLAN_OUT.sx_loglines.parse(output);
      return { ...d, loglines: [...o.loglines.map(logline), ...d.loglines].slice(0, 24) };
    }
    case "sx_scenario": {
      const o = PLAN_OUT.sx_scenario.parse(withCharacterLooks(output));
      const i = idea(o.idea);
      const l = logline(o.logline);
      let next: SeriesData = { ...d, genre: d.genre || clip(o.genre, 200), audience: d.audience || clip(o.audience, 200) };
      next = editStage(next, "idea", (x) => ({ ...x, ideas: [i, ...x.ideas].slice(0, 40), ideaId: i.id }));
      next = editStage(next, "logline", (x) => ({ ...x, loglines: [l, ...x.loglines].slice(0, 24), loglineId: l.id }));
      next = editStage(next, "world", (x) => ({ ...x, world: world(o.world) }));
      next = editStage(next, "plan", (x) => ({ ...x, synopsis: clip(o.synopsis, 6000) }));
      return editStage(next, "characters", (x) => ({ ...x, characters: o.characters.slice(0, 40).map(character) }));
    }
    case "sx_world": {
      const o = PLAN_OUT.sx_world.parse(output);
      return editStage(d, "world", (x) => ({ ...x, world: world(o.world) }));
    }
    case "sx_plan": {
      const o = PLAN_OUT.sx_plan.parse(output);
      return editStage(d, "plan", (x) => ({ ...x, synopsis: clip(o.synopsis, 6000) }));
    }
    case "sx_characters": {
      const o = PLAN_OUT.sx_characters.parse(withCharacterLooks(output));
      return editStage(d, "characters", (x) => ({ ...x, characters: o.characters.slice(0, 40).map(character) }));
    }
    case "sx_style": {
      const o = PLAN_OUT.sx_style.parse(output);
      return editStage(d, "style", (x) => ({ ...x, style: { ...x.style, description: clip(o.description, 1200), prompt: clip(o.prompt, 1200) } }));
    }
    case "sx_world_look": {
      const o = PLAN_OUT.sx_world_look.parse(output);
      return editStage(d, "world", (x) => ({ ...x, world: { ...x.world, look: clip(o.look, 1200) } }));
    }
    case "sx_char_look": {
      const o = PLAN_OUT.sx_char_look.parse(output);
      // the character may have been deleted while the AI was reading
      if (!d.characters.some((c) => c.id === input.characterId)) return d;
      return editStage(d, "characters", (x) => ({
        ...x,
        characters: x.characters.map((c) => (c.id === input.characterId ? { ...c, appearance: clip(o.appearance, 800), costume: clip(o.costume, 600) } : c)),
      }));
    }
    case "sx_looks": {
      const o = PLAN_OUT.sx_looks.parse(output);
      // what the team already has (sheets, edited descriptions) stays; the answer only adds, or fills what is empty
      const norm = (v: string) => v.replace(/[\s‘’'"“”]+/g, "").toLowerCase();
      let added = 0;
      const characters = d.characters.map((c) => {
        const looks = [...c.looks];
        for (const it of o.looks) {
          if (!c.name.trim() || norm(it.character) !== norm(c.name)) continue;
          const name = clip(it.name, 60);
          if (!name || norm(name) === "기본") continue;
          const at = looks.findIndex((l) => norm(l.name) === norm(name));
          if (at >= 0) {
            const old = looks[at];
            if (!old.description.trim() || !old.where.trim()) looks[at] = { ...old, description: old.description.trim() ? old.description : clip(it.description, 600), where: old.where.trim() ? old.where : clip(it.where, 200) };
            continue;
          }
          if (looks.length >= MAX_LOOKS) break;
          looks.push(LookSchema.parse({ id: newId(), kind: it.kind, name, description: clip(it.description, 600), where: clip(it.where, 200) }));
          added += 1;
        }
        return looks.length === c.looks.length && looks.every((l, i) => l === c.looks[i]) ? c : { ...c, looks };
      });
      if (characters.every((c, i) => c === d.characters[i])) return d;
      // a new look is a decision of the characters stage; a filled-in note is not
      return added ? editStage(d, "characters", (x) => ({ ...x, characters })) : { ...d, characters };
    }
    case "sx_heights": {
      const o = PLAN_OUT.sx_heights.parse(output);
      // a height the team already set stays
      return o.heights.reduce((x, h) => {
        const key = namedSize(x, h);
        if (!key || !(h.cm > 0)) return x;
        return x.sizes.of[key]?.cm ? x : setSize(x, key, { cm: Math.max(1, Math.min(MAX_CM, Math.round(h.cm))) });
      }, d);
    }
    case "sx_lineup": {
      const o = LineupResult.parse(output);
      // the team put up another picture meanwhile: this answer is about the old one
      if (!o.assetId || d.sizes.lineupAssetId !== o.assetId) return d;
      const key = (n: { character: string; form: string }) => namedSize(d, n) ?? "";
      const found = o.figures.map((f) => {
        const part = (v: number) => Math.max(0, Math.min(1, v / 1000));
        const box: CropBox = [part(f.left), part(f.top), Math.max(0, part(f.right) - part(f.left)), Math.max(0, part(f.bottom) - part(f.top))];
        return { key: key(f), box, cm: Math.max(0, f.writtenCm) };
      });
      return { ...d, sizes: takeLineup(d.sizes, o.assetId, found.filter((f) => f.key), { key: key(o.base), cm: Math.max(0, o.base.cm) }) };
    }
    case "sx_assets": {
      const o = PLAN_OUT.sx_assets.parse(output);
      // what the team already has (pictures, edited descriptions) stays; the answer only adds, or fills an empty description
      const key = (kind: string, name: string) => `${kind}:${name.replace(/\s+/g, "").toLowerCase()}`;
      const have = new Map(d.assets.map((a) => [key(a.kind, a.name), a]));
      const assets = [...d.assets];
      for (const it of o.items) {
        const name = clip(it.name, 80);
        if (!name) continue;
        const old = have.get(key(it.kind, name));
        if (old) {
          if (!old.description.trim()) assets[assets.indexOf(old)] = { ...old, description: clip(it.description, 800) };
          continue;
        }
        if (assets.length >= MAX_ASSET_ITEMS) break;
        const owner = it.kind === "costume" ? d.characters.find((c) => c.name.trim() && c.name.trim() === it.character.trim()) : undefined;
        const item = AssetItemSchema.parse({ id: newId(), kind: it.kind, name, description: clip(it.description, 800), characterId: owner?.id ?? "" });
        assets.push(item);
        have.set(key(it.kind, name), item);
      }
      return { ...d, assets };
    }
    default:
      return d;
  }
}

/** Dummies standing on each other are moved apart (the AI places people by eye). */
function spread(figs: Fig[]): Fig[] {
  const out = figs.map((f) => ({ ...f }));
  for (let pass = 0; pass < 4; pass++)
    for (let i = 0; i < out.length; i++)
      for (let k = i + 1; k < out.length; k++) {
        const dx = out[k].x - out[i].x, dz = out[k].z - out[i].z, dist = Math.hypot(dx, dz);
        if (dist >= 0.6) continue;
        const ux = dist > 0.01 ? dx / dist : 1, uz = dist > 0.01 ? dz / dist : 0, push = (0.6 - dist) / 2;
        out[i].x -= ux * push;
        out[i].z -= uz * push;
        out[k].x += ux * push;
        out[k].z += uz * push;
      }
  return out;
}

/** An answer from before shots named looks (a job asked earlier, still on its way) reads as "everyone in the base design". */
function withShotLooks(output: unknown): unknown {
  const o = output as { scenes?: { shots?: Record<string, unknown>[] }[] } | null;
  if (!o || !Array.isArray(o.scenes)) return output;
  return { ...o, scenes: o.scenes.map((sc) => (Array.isArray(sc?.shots) ? { ...sc, shots: sc.shots.map((sh) => (sh && !("looks" in sh) ? { ...sh, looks: [] } : sh)) } : sc)) };
}

/** 모습: the AI names each look; the shot keeps ids (a name that matches nothing is the base design). */
function shotLookIds(named: { character: string; look: string; from: string }[], characterIds: string[], series?: SeriesData) {
  const looks: Record<string, string> = {};
  const lookFrom: Record<string, string> = {};
  const norm = (v: string) => v.replace(/[\s‘’'"“”]+/g, "").toLowerCase();
  for (const n of named) {
    const c = series?.characters.find((x) => x.name.trim() && norm(x.name) === norm(n.character));
    if (!c || !characterIds.includes(c.id)) continue;
    const find = (name: string) => (norm(name) ? c.looks.find((l) => norm(l.name) === norm(name)) : undefined);
    const look = find(n.look);
    if (look) looks[c.id] = look.id;
    const from = find(n.from);
    if (norm(n.from) && (look || from)) {
      if (from && from !== look) lookFrom[c.id] = from.id;
      else if (!from && look) lookFrom[c.id] = "base";
    }
  }
  return { looks, lookFrom };
}

/** `series`: the episode's series (names to ids, the frame's shape) — needed by ep_shots only. */
export function applyEpisodeJob(d: EpisodeData, kind: PlanJob, output: unknown, input: PlanInputT = {}, series?: SeriesData): EpisodeData {
  if (kind === "ep_review") {
    // the answer is kept with its take; nothing else changes
    const o = PLAN_OUT.ep_review.parse(output);
    const review = { verdict: o.verdict, summary: clip(o.summary, 600), shots: o.shots.slice(0, 12).map((x) => ({ shot: x.shot, ok: x.ok, note: clip(x.note, 400) })), fix: o.verdict === "ok" ? "" : clip(o.fix, 600) };
    return {
      ...d,
      scenes: d.scenes.map((sc) => {
        const c = input.seqId ? sc.clips[input.seqId] : undefined;
        if (!c || !(input.sceneIds ?? [sc.id]).includes(sc.id) || !c.takes.some((t) => t.assetId === input.takeId)) return sc;
        return { ...sc, clips: { ...sc.clips, [input.seqId!]: { ...c, takes: c.takes.map((t) => (t.assetId === input.takeId ? { ...t, review } : t)) } } };
      }),
    };
  }
  if (kind === "ep_acting") {
    const o = PLAN_OUT.ep_acting.parse(output);
    const asked = new Set(input.sceneIds ?? d.scenes.map((sc) => sc.id));
    const byNumber = new Map(o.scenes.map((sc) => [sc.scene, sc]));
    const norm = (v: string) => v.replace(/\s+/g, "").toLowerCase();
    const chars = new Map((series?.characters ?? []).filter((c) => c.name.trim()).map((c) => [norm(c.name), c.id]));
    return editEpStage(d, "acting", (x) => ({
      ...x,
      scenes: x.scenes.map((sc, i) => {
        const got = byNumber.get(i + 1);
        if (!got || !asked.has(sc.id)) return sc;
        const acted = new Map(got.shots.map((sh) => [sh.shot, sh]));
        const seqs = { ...sc.seqs };
        for (const q of got.sequences) {
          const first = sc.shots[q.first - 1];
          if (first) seqs[first.id] = { setting: clip(q.setting, 400), scene: clip(q.scene, 500), start: clip(q.start, 300) };
        }
        return {
          ...sc,
          seqs,
          shots: sc.shots.map((sh, k) => {
            const a = acted.get(k + 1);
            if (!a) return sh;
            const cast = a.cast
              .map((p) => ({ characterId: chars.get(norm(p.name)) ?? "", state: clip(p.state, 60), signs: clip(p.signs, 240), change: p.change, action: clip(p.action, 600), face: clip(p.face, 320), delivery: clip(p.delivery, 160) }))
              .filter((p, n, all) => p.characterId && all.findIndex((q) => q.characterId === p.characterId) === n)
              .slice(0, 6);
            return { ...sh, acting: ShotActingSchema.parse({ en: clip(a.en, 500), ko: clip(a.ko, 800), hold: clip(a.hold, 240), cast }) };
          }),
        };
      }),
    }));
  }
  if (kind === "ep_shots") {
    const o = PLAN_OUT.ep_shots.parse(withShotLooks(output));
    const asked = new Set(input.sceneIds ?? d.scenes.map((sc) => sc.id));
    const byNumber = new Map(o.scenes.map((sc) => [sc.scene, sc]));
    const norm = (v: string) => v.replace(/\s+/g, "").toLowerCase();
    const chars = new Map((series?.characters ?? []).filter((c) => c.name.trim()).map((c) => [norm(c.name), c.id]));
    const assets = new Map((series?.assets ?? []).filter((a) => a.kind !== "location").map((a) => [norm(a.name), a.id]));
    const cast = (series?.characters ?? []).map((c) => ({ id: c.id, name: c.name, text: `${c.intro} ${c.appearance}`, cm: series ? heightOf(series, c.id) : undefined }));
    const aspect = aspectOf(series ? FORMAT_ASPECT[series.format] : "16:9");
    const dummies: Dummies = { ...d.dummies };
    for (const c of o.cast) {
      const id = chars.get(norm(c.name));
      if (id && !dummies[id]) dummies[id] = { body: c.body, scale: Math.max(0.05, Math.min(30, c.scale || 1)) };
    }
    const fig = (f: { name: string; x: number; z: number; rot: number; pose: Fig["pose"] }): Fig | null => {
      const id = chars.get(norm(f.name));
      return id ? FigSchema.parse({ id, x: Math.max(-12, Math.min(12, f.x)), z: Math.max(-12, Math.min(12, f.z)), rot: ((((f.rot + 180) % 360) + 360) % 360) - 180, pose: f.pose }) : null;
    };
    return editEpStage({ ...d, dummies }, "shots", (x) => ({
      ...x,
      scenes: x.scenes.map((sc, i) => {
        const got = byNumber.get(i + 1);
        if (!got || !asked.has(sc.id) || !got.shots.length) return sc;
        let figs: Fig[] = [];
        const put = (f: Fig | null) => {
          if (f) figs = [...figs.filter((k) => k.id !== f.id), f];
        };
        got.staging.forEach((f) => put(fig(f)));
        const shots = got.shots.slice(0, MAX_SHOTS).map((sh): Shot => {
          sh.moved.forEach((f) => put(fig(f)));
          const characterIds = [...new Set(sh.characters.map((n) => chars.get(norm(n))).filter((v): v is string => Boolean(v)))].slice(0, 12);
          // someone the shot names but the staging forgot still gets a place
          characterIds.filter((id) => !figs.some((f) => f.id === id)).forEach((id, n) => put(FigSchema.parse({ id, x: figs.length * 1.1 + n, z: 0 })));
          figs = spread(figs).slice(0, 12);
          const lens = nearestLens(sh.lens);
          const wide = sh.size === "EWS" || sh.size === "WS";
          const focus = wide ? [] : sh.angle === "ots" || sh.angle === "pov" ? characterIds.slice(0, 1) : characterIds;
          const bearing = Math.max(-180, Math.min(180, sh.bearing || 0));
          const board = figs.length ? { figs, cam: planCam(actorsOf(figs, cast, dummies), { size: sh.size, angle: sh.angle, lens, focus, bearing }, aspect) } : null;
          return ShotSchema.parse({
            id: newId(),
            size: sh.size,
            angle: sh.angle,
            move: sh.move,
            lens,
            seconds: Math.max(0.5, Math.min(60, Math.round((sh.seconds || 3) * 2) / 2)),
            description: clip(sh.description, 800),
            characterIds,
            ...shotLookIds(sh.looks, characterIds, series),
            assetIds: [...new Set(sh.assets.map((n) => assets.get(norm(n))).filter((v): v is string => Boolean(v)))].slice(0, 12),
            blockIds: [...new Set(sh.blocks.map((n) => sc.blocks[n - 1]?.id).filter((v): v is string => Boolean(v)))].slice(0, 40),
            board,
          });
        });
        const set = got.set.slice(0, MAX_SET_PROPS).map((p) => PropSchema.parse({ id: newId(), type: p.type, label: clip(p.label, 30), x: Math.max(-14, Math.min(14, p.x)), z: Math.max(-14, Math.min(14, p.z)), rot: p.rot, s: 1 }));
        return { ...sc, shots, set, seqs: {} };
      }),
    }));
  }
  if (kind === "ep_scenes") {
    const o = PLAN_OUT.ep_scenes.parse(output);
    return editEpStage(d, "scenes", (x) => ({
      ...x,
      scenes: o.scenes.slice(0, 80).map((sc) => ({
        id: newId(),
        intExt: sc.intExt,
        place: clip(sc.place, 120),
        time: clip(sc.time, 20),
        summary: clip(sc.summary, 1200),
        seconds: Math.max(0, Math.round(sc.seconds)),
        blocks: [],
        shots: [],
        set: [],
        seqs: {},
        clips: {},
      })),
    }));
  }
  if (kind === "ep_script") {
    const o = PLAN_OUT.ep_script.parse(output);
    // the request named its scenes by id; the answer numbers them as the request listed them (1-based position in the episode)
    const asked = new Set(input.sceneIds ?? d.scenes.map((sc) => sc.id));
    const byNumber = new Map(o.scenes.map((sc) => [sc.scene, sc.blocks]));
    return editEpStage(d, "script", (x) => ({
      ...x,
      scenes: x.scenes.map((sc, i) => {
        const blocks = byNumber.get(i + 1);
        if (!blocks || !asked.has(sc.id)) return sc;
        return {
          ...sc,
          blocks: blocks
            .filter((b) => b.text.trim())
            .slice(0, 200)
            .map((b): Block => ({ id: newId(), kind: b.kind, character: b.kind === "dialogue" ? clip(b.character, 60) : "", paren: b.kind === "dialogue" ? clip(b.paren.replace(/^\(|\)$/g, ""), 120) : "", text: clip(b.text, 1200) })),
        };
      }),
    }));
  }
  return d;
}

/**
 * Scenes to write in one request: as many as fit about three minutes of screen time (one request has to finish
 * inside the server's time limit), at least one. `ids` are the scenes still without a script, in order.
 */
export function nextScriptBatch(d: EpisodeData, ids?: string[]): string[] {
  const todo = d.scenes.filter((sc) => (ids ? ids.includes(sc.id) : !sc.blocks.length));
  const out: string[] = [];
  let sec = 0;
  for (const sc of todo) {
    if (out.length && (sec + sc.seconds > 180 || out.length >= 6)) break;
    out.push(sc.id);
    sec += sc.seconds;
  }
  return out;
}

/** Scenes to split into shots in one request: about two minutes of screen time, at most four scenes. */
export function nextShotBatch(d: EpisodeData): string[] {
  const out: string[] = [];
  let sec = 0;
  for (const sc of d.scenes.filter((x) => x.blocks.length && !x.shots.length)) {
    if (out.length && (sec + sc.seconds > 120 || out.length >= 4)) break;
    out.push(sc.id);
    sec += sc.seconds;
  }
  return out;
}
