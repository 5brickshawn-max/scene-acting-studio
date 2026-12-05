import { z } from "zod";
import { FACING, GAZE, INTENSITY, PITCH, TILT } from "@/lib/domain/project";
import { AI_FIX_TARGETS, type CheckTextFix } from "@/lib/domain/fixes";
import { PRINCIPLE_KEYS } from "@/lib/domain/principles";
import { JOIN_KINDS, SHOT_SIZES, SHOT_VIEWS } from "@/lib/domain/cutting";

/** 2-3 priority animation principles for one beat (the field guide's rule: not all eight). */
const Principles = z
  .array(z.enum(PRINCIPLE_KEYS))
  .describe(
    "이 컷(표정)에서 가장 중요한 애니메이션 원칙 2~3개: squash_stretch(눌림·늘어남), anticipation(준비 동작), pose_to_pose(핵심 포즈 연결), follow_through(후속·시차 동작), slow_in_out(가속·감속), arcs(호 궤적), timing(시간 배분·홀드), staging(얼굴·손·목표물이 보이게)",
  );

/* Output schemas for each AI job. Panels are referenced by 1-based number so
 * the model never has to invent ids; the app maps numbers back to expressions
 * when a person applies the proposal. */

/** One analysis of the scene drawing: every cast member (by cast number) and the shared style. */
export const CharacterOut = z.object({
  summary: z.string().describe("한두 문장 요약"),
  characters: z
    .array(
      z.object({
        character: z.number().int().describe("인물 번호 (출연진 순서, 1부터)"),
        locks: z.string().describe("표정이 바뀌어도 절대 변하면 안 되는 식별 요소, 번호 목록"),
        appearance: z.string().describe("얼굴 비율, 눈·코·입, 피부, 머리"),
        outfit: z.string().describe("화면에 보이는 의상·장신구만"),
      }),
    )
    .describe("출연진 한 명마다 하나"),
  style: z.string().describe("장면 전체의 선, 채색, 명암, 색감"),
  questions: z.array(z.string()).describe("그림만으로 확신할 수 없는 점에 대한 확인 질문"),
});

/** 씬 구성: the scene composed from the scenario (and any material): the named characters, style, crowd and the opening. */
export const SceneComposeOut = z.object({
  summary: z.string().describe("이 장면을 어떻게 구성했는지 한두 문장"),
  characters: z
    .array(
      z.object({
        name: z.string().describe("인물 이름 (시나리오에 나온 그대로)"),
        locks: z.string().describe("그림에서 절대 변하면 안 되는 식별 요소, 번호 목록 (다른 인물과 구별되는 것부터)"),
        appearance: z.string().describe("나이대, 얼굴, 체형·키, 피부, 머리"),
        outfit: z.string().describe("의상과 장신구"),
        voice: z.string().describe("목소리: 나이·음색·속도·말투 (대사가 없는 인물은 빈 문자열)"),
      }),
    )
    .describe("이름이 있는 주요 인물 (대사하거나 이름으로 불리는 인물), 등장 순서대로"),
  extras: z.string().describe("이름 없는 군중·배경 인물 (없으면 빈 문자열)"),
  style: z.string().describe("장면 전체의 그림체: 선, 채색, 명암, 색감"),
  opening: z
    .string()
    .describe("첫 장면 묘사: 장소·시간·빛, 모든 주요 인물이 어디서 무엇을 하는지(얼굴이 보이게), 군중·소품 (3~5문장)"),
  questions: z
    .array(z.string())
    .describe("시나리오와 자료만으로 정할 수 없어 새로 정한 것이나 확인이 필요한 것 (팀이 이미 답한 질문은 다시 쓰지 않음, 없으면 빈 배열)"),
  scenario: z
    .string()
    .describe("팀의 확인 답변이 시나리오 글 자체를 바꾸라고 하면(예: '시나리오 내용 수정') 그 답을 반영해 고친 시나리오 전체. 시나리오가 30초보다 길어 30초에 맞춰 각색했으면 각색한 시나리오 전체. 둘 다 아니면 빈 문자열"),
  duration: z.number().describe("장면 전체 길이(초). 시나리오에 타임코드가 있으면 그 길이, 없으면 대사·동작에 맞는 길이. 30초 이하(더 길면 시나리오를 30초에 맞춰 각색)"),
  shots: z
    .array(
      z.object({
        title: z.string().describe("쇼트 내용 한 줄 (예: 입술 특대 클로즈업)"),
        seconds: z.number().describe("이 쇼트의 길이(초)"),
        panels: z
          .array(z.string().describe("패널(콘티 칸) 제목, 짧게 25자 안팎(예: 가로등 기둥을 돌아 자리 바꾸기). 초 단위 시간(0~2초 등)·카메라 설명·긴 묘사는 쓰지 말 것 — 내용은 다음 단계의 장면 묘사에"))
          .describe("이 쇼트의 패널. 스토리보드는 정확히 1개(쇼트 안의 카메라 이동은 title에). 인물별 연기 방식은 표정 비트마다 1개"),
      }),
    )
    .describe("쇼트(컷 분할) 구성, 순서대로. 스토리보드는 쇼트마다 패널 1개(쇼트당 패널 1장), 쇼트 사이는 컷으로 끊김. 인물별 연기 방식은 쇼트 1개(그 안의 패널 = 표정 비트)"),
});

/** Another character's acting at the same moment (group scenes). */
const ReactionOutItem = z.object({
  character: z.number().int().describe("인물 번호 (1부터)"),
  emotion: z.string(),
  intensity: z.enum(INTENSITY),
  brows: z.string(),
  eyes: z.string(),
  mouth: z.string().describe("말하지 않는 인물은 입을 다문 상태로"),
  gesture: z.string().describe("팔·손·어깨 동작 (클로즈업 구도면 빈 문자열)"),
  facing: z.enum(FACING),
  pitch: z.enum(PITCH),
  tilt: z.enum(TILT),
  gaze: z.enum(GAZE),
  body: z.enum(FACING),
});

export const ExpressionOutItem = z.object({
  character: z.number().int().describe("이 표정의 중심 인물(대사가 있으면 말하는 인물) 번호 (출연진 순서, 1부터). 한 명이면 1"),
  reactions: z
    .array(ReactionOutItem)
    .describe("여러 인물 장면: 같은 순간 나머지 인물 각각의 연기 (중심 인물 제외, 한 명마다 하나). 한 명 장면이면 빈 배열"),
  panel: z.number().int().nullable().describe("표정 참고 시트의 칸 번호(1부터). 참고 시트가 없으면 null"),
  emotion: z.string(),
  intensity: z.enum(INTENSITY),
  brows: z.string(),
  eyes: z.string(),
  mouth: z.string(),
  notes: z.string(),
  gesture: z
    .string()
    .describe("팔·손·어깨 동작: 어느 손이 어디에, 손 모양, 팔 위치 (클로즈업 구도면 빈 문자열)"),
  facing: z.enum(FACING),
  pitch: z.enum(PITCH),
  tilt: z.enum(TILT),
  gaze: z.enum(GAZE),
  body: z.enum(FACING),
  directionEvidence: z.string().describe("방향을 판단한 시각적 근거 (예: 오른쪽 귀가 보임, 코끝이 화면 왼쪽을 향함)"),
  principles: Principles,
});

export const ExpressionsOut = z.object({
  summary: z.string(),
  styleWarning: z
    .string()
    .nullable()
    .describe("표정 참고 시트의 그림체가 기본 그림과 크게 다르면 경고 문장, 아니면 null"),
  expressions: z.array(ExpressionOutItem),
});

/** Storyboard mode: the scene as successive panels, each described as a whole. */
export const StoryboardOut = z.object({
  summary: z.string(),
  duration: z.number().describe("영상 전체 길이(초). 컷 수·길이가 자동이면 시나리오에 맞춰 정한 길이(30초 이하), 아니면 주어진 길이 그대로"),
  scenario: z
    .string()
    .describe("컷 수·길이가 자동이고 시나리오가 30초보다 길어 30초에 맞춰 각색했으면 각색한 시나리오 전체(원래 형식 그대로, 대사는 '이름 : “…”'). 각색하지 않았으면 빈 문자열"),
  continuity: z
    .string()
    .describe(
      "장면 전체의 연결 규칙(모든 컷이 지킴), 번호 목록: 1) 180도 축 — 주요 인물이 화면 어느 쪽에 서고 서로 어느 방향을 보는지(카메라를 한 자리·한 측면에 고정하는 규칙은 쓰지 않음: 축의 같은 쪽 안에서 정면 3/4·어깨 너머·측면을 바꿔 씀) 2) 장소의 지리 — 성문·벽·출구 등이 화면 어느 쪽에 있는지 3) 빛 방향·시간 4) 의상·소품의 상태 변화와 그 변화가 일어나는 컷(예: 4번 컷에서 숄을 건넴 → 5번 컷부터 아이가 숄을 듦) 5) 인물의 이동 경로(어디서 어디로)",
    ),
  panels: z.array(
    z.object({
      // 컷 설계 (Shot-X): written before the moment itself, so the cut is decided by its reason, not by the next pose
      role: z.string().describe("쇼트의 역할, 짧게 (예: 공간 소개, 접촉, 깨달음, 반응, 원인 인서트, 결과, 관계 변화, 여운)"),
      reason: z
        .string()
        .describe("컷하는 이유: 이 컷에서 관객이 새로 알게 되는 정보나 감정, 한 문장 (예: 큰 빛의 변화에서 몸이 떨어지는 직접 원인으로 관심을 옮긴다). 한 문장으로 쓸 수 없으면 앞 컷과 합칠 것"),
      focus: z.string().describe("먼저 볼 대상 하나 (예: 샤리의 오른손과 손목, 대답하지 못하는 샤리의 얼굴) — 이 대상이 읽히는 크기·위치로 구도를 정함"),
      join: z
        .enum(JOIN_KINDS)
        .describe(
          "앞 컷과 이어지는 방식: open(첫 컷만) · action(동작 연결 — 같은 동작이 접점에서 이어짐) · eyeline(시선 연결 — 앞 컷 인물이 보는 대상) · reaction(반응 — 말·사건을 받는 사람) · insert(원인·의미를 가까이) · result(앞 컷 원인의 결과) · reestablish(바뀐 관계·자세를 넓게 다시) · time(시간 생략) · place(장소 이동) · jump(의도한 점프, 이유를 reason에)",
        ),
      bridge: z
        .string()
        .describe("이어 받을 단서: 앞 컷에서 이 컷으로 이어지는 것 — 같은 손·소품·지지 부위, 시선의 방향과 높이, 진행 방향, 이어지는 소리·대사 중 무엇이 두 컷을 잇는지 한 문장. 첫 컷은 빈 문자열"),
      title: z.string().describe("컷 제목, 짧게 25자 안팎 (예: 군중이 갈라지며 칼리엘라 등장). 초 단위 시간·카메라 설명은 쓰지 말 것"),
      action: z.string().describe("이 순간 화면 전체에서 일어나는 일: 누가 어디서 무엇을 하는지, 군중·소품, 표정과 자세의 핵심 (2~4문장)"),
      camera: z.string().describe("이 쇼트의 카메라: 샷 크기·앵글·높이, 쇼트 안에서 움직이면 그 한 가지 이동(시작 구도 → 끝 구도) (한 문장)"),
      // the camera summed up (its key framing — the end framing when it moves): what the app's jump check compares
      size: z
        .enum(SHOT_SIZES)
        .describe("camera의 핵심 구도(움직이면 끝 구도)의 샷 크기 그대로: extreme_wide·wide·full(전신)·medium(허리 위)·medium_close(가슴 위)·close(얼굴)·extreme_close(눈·입)·insert(손·소품·접촉)"),
      view: z
        .enum(SHOT_VIEWS)
        .describe("camera의 핵심 구도가 주 대상을 보는 방향 그대로: front(정면)·front_3q(정면 3/4)·side(측면·옆모습)·back_3q(뒤 3/4)·ots(상대 어깨 너머)·pov(인물 시점)·top(수직 부감)"),
      subject: z.number().int().describe("주 대상: 인물 번호(1부터), 두 사람 이상을 함께 잡는 투샷·그룹이면 -1, 공간·소품이면 0"),
      state: z
        .string()
        .describe(
          "이 컷의 연결 상태(HU), '시작: … / 끝: …' 두 부분으로. 보이는 주요 인물마다 화면 위치(화면 기준 왼쪽·가운데·오른쪽, 앞·뒤)·몸과 시선 방향, 손(몸 기준 오른손·왼손)에 든 것, 발 접지, 동작 단계와 운동 방향, 감정·호흡, 빛이 오는 쪽. 시작은 바로 앞 컷의 끝과 같아야 함(첫 컷 제외)",
        ),
      speaker: z.number().int().describe("대사가 있으면 말하는 주요 인물 번호(1부터), 없으면 0"),
      principles: Principles,
      link: z
        .enum(["continuous", "cut"])
        .describe("앞 컷과의 연결: 항상 cut (쇼트당 패널 1장 — 컷마다 새 쇼트, 쇼트 안의 카메라 이동은 camera에)"),
      seconds: z.number().describe("이 쇼트의 길이(초): 대사 시간 + 동작·반응·정적. 모든 컷의 합 = duration"),
    }),
  ),
});

export const SheetCheckOut = z.object({
  summary: z.string(),
  panelCountMatches: z.boolean(),
  issues: z.array(
    z.object({
      panel: z.number().int().nullable(),
      severity: z.enum(["high", "low"]),
      message: z.string(),
    }),
  ),
  textFixes: z
    .array(
      z.object({
        panel: z.number().int().describe("컷 번호 (1부터)"),
        field: z.enum(["action", "camera", "continuity"]).describe("고칠 칸: action=장면 묘사, camera=카메라, continuity=연결 상태"),
        text: z.string().describe("그 칸의 새 전체 내용 (한국어, 기존 글의 형식과 나머지 내용은 살림)"),
        reason: z.string().describe("그림과 글이 어떻게 달랐는지 한 문장"),
      }),
    )
    .describe("스토리보드 방식에서만: 그림이 장면에 맞는데 글이 그림과 다를 때, 글을 그림에 맞추는 수정. 그 밖에는 빈 배열"),
});

/** 4단계 자동 점검: 콘티 그림 · 컷 설계 글 · 액팅(시간·전환)이 서로 맞는지. */
export const ActingCheckOut = z.object({
  summary: z.string(),
  issues: z.array(
    z.object({
      panel: z.number().int().nullable().describe("컷 번호 (1부터), 전체 문제면 null"),
      severity: z.enum(["high", "low"]),
      message: z.string().describe("무엇과 무엇이 어긋났는지: 그림 / 장면 설계 글 / 액팅 중 어느 둘이 다른지 구체적으로"),
    }),
  ),
  fixes: z.array(
    z.object({
      panel: z.number().int().describe("컷 번호 (1부터)"),
      field: z
        .enum(["action", "camera", "continuity", "transition", "length"])
        .describe("action=장면 묘사, camera=카메라, continuity=연결 상태, transition=다음으로 넘어가는 연기(액팅), length=이 컷의 길이(초)"),
      text: z.string().describe("그 칸의 새 전체 내용(한국어). length면 빈 문자열"),
      seconds: z.number().nullable().describe("length일 때 이 컷의 새 길이(초), 그 밖에는 null"),
      reason: z.string().describe("왜 고치는지 한 문장"),
    }),
  ),
});

export const DialogueOut = z.object({
  summary: z.string(),
  voices: z
    .array(z.object({ character: z.number().int().describe("인물 번호 (1부터)"), voice: z.string().describe("그 인물의 목소리: 나이·음색·속도·말투·억양") }))
    .describe("대사가 있는 인물마다 하나"),
  lines: z.array(
    z.object({
      panel: z.number().int(),
      line: z.string(),
      meaning: z.string(),
      delivery: z.string(),
      vo: z
        .boolean()
        .describe(
          "보이스오버면 true — 화면 속 입은 움직이지 않음. true는 시나리오에 V.O.·속마음·내레이션이라고 되어 있거나, 말하는 인물이 그 컷 화면에 보이지 않을 때만. 화면에 보이는 인물이 소리 내어 말하면(구호·노래·외침 포함) false",
        ),
    }),
  ),
});

export const ActingOut = z.object({
  summary: z.string(),
  duration: z.number(),
  segments: z.array(
    z.object({ panel: z.number().int(), start: z.number(), end: z.number(), transition: z.string() }),
  ),
});

export const PromptCheckOut = z.object({
  summary: z.string().describe("전체 판단 한두 문장 (한국어)"),
  conflicts: z.array(
    z.object({
      severity: z.enum(["high", "low"]).describe("high: 영상이 의도와 다르게 나올 가능성이 큼, low: 다듬으면 좋음"),
      where: z.string().describe("어디와 어디가 부딪히는지 (예: 추가 연출 ↔ 2번 구간 연기)"),
      problem: z.string().describe("무엇이 부딪히는지 (한국어, 구체적으로)"),
      suggestion: z.string().describe("어느 칸을 어떻게 고치면 되는지 (한국어)"),
      step: z
        .number()
        .int()
        .nullable()
        .describe("사람이 고칠 단계: 1 캐릭터, 2 표정, 3 대사, 4 액팅, 5 영상·추가 연출. 모르면 null"),
      fix: z
        .object({
          target: z
            .enum(AI_FIX_TARGETS)
            .describe(
              "direction: 추가 연출 / transition: 다음 표정으로 넘어가는 연기 / gesture: 팔·손 동작 / notes: 표정 메모 / delivery: 대사 말투 / voice: 목소리",
            ),
          expression: z
            .number()
            .int()
            .nullable()
            .describe("transition·gesture·notes·delivery는 표정 번호(1부터), voice는 인물 번호(1부터), direction은 null"),
          text: z.string().describe("그 칸에 들어갈 고친 글 전체 (원래 글을 통째로 바꿈). 고칠 곳 말고는 원래 글을 그대로 둠"),
        })
        .nullable()
        .describe("글 한 칸을 고쳐 풀리면 채움. 같은 칸은 한 번만. 그림·시간 배분·영상 길이처럼 글로 못 고치면 null"),
    }),
  ),
});

/** 영어 정리: the design as short English for the image and video prompts (see domain/english.ts). */
export const EnglishOut = z.object({
  language: z.string().describe("대사 언어의 영어 이름 (예: 고대 아랍어 → Classical Arabic)"),
  style: z.string().describe("장면 전체의 그림체(선·채색·명암), 영어 한 문장 (160자 이내)"),
  arc: z
    .string()
    .describe(
      "장면의 감정 흐름(EMOTIONAL ARC), 영어 (550자 이내): 중심 인물의 감정 상태 3~5개를 순서대로 대문자 이름으로, 상태마다 괄호 안에 눈썹·이마·눈·몸의 보이는 표시, 상태 사이에는 바꾸는 계기(무엇을 보거나 듣거나 하는 순간)를 '→ 계기 →'로. 예: SPENT (brows heavy and low, forehead slack, empty eyes, slack shoulders) → her fingers find the toy → STRUCK (inner brows lift slightly, forehead tightens, a long still stare) → the sight of it undoes her → GRIEF (...)",
    ),
  continuity: z.string().describe("스토리보드의 연결 규칙(180도 축·지리·빛·의상/소품 변화·동선)을 영어로 짧게, 번호 목록 그대로 (500자 이내). 스토리보드가 아니거나 규칙이 없으면 빈 문자열"),
  cast: z
    .array(
      z.object({
        character: z.number().int().describe("인물 번호 (1부터)"),
        look: z.array(z.string()).describe("그 인물을 다른 인물과 구별해 주는 식별 요소를 짧은 영어 명사구로, 중요한 순서로 최대 8개 (항목당 60자 이내)"),
        outfit: z.string().describe("화면에 보이는 의상·장신구, 영어 한 문장 (160자 이내)"),
        voice: z.string().describe("목소리(나이·음색·속도·말투), 영어 한 문장 (160자 이내). 목소리 설정이 없으면 빈 문자열"),
      }),
    )
    .describe("출연진 한 명마다 하나"),
  beats: z.array(
    z.object({
      panel: z.number().int().describe("표정 번호 (1부터)"),
      emotion: z.string().describe("감정, 영어 2~5단어"),
      face: z.string().describe("연기하는 인물의 눈썹·눈·입 연기, 영어 한 문장 (160자 이내)"),
      body: z.string().describe("중심 인물의 팔·손·어깨·몸 연기, 영어 한 문장 (120자 이내). 손이 화면에 안 보이는 구도면 빈 문자열"),
      others: z
        .array(
          z.object({
            character: z.number().int().describe("인물 번호 (1부터)"),
            emotion: z.string().describe("감정, 영어 2~5단어"),
            face: z.string().describe("눈썹·눈·입 연기, 영어 한 문장 (120자 이내)"),
            body: z.string().describe("팔·손·몸 연기, 영어 한 문장 (100자 이내). 손이 안 보이는 구도면 빈 문자열"),
          }),
        )
        .describe("여러 인물 장면: 중심 인물을 뺀 나머지 인물마다 하나. 한 명 장면이면 빈 배열"),
      transition: z
        .string()
        .describe("다음 표정으로 넘어가게 하는 몸의 동작(깜빡임·숨·고개 돌림·얼굴 앞을 지나는 손 등), 영어 한 문장 (100자 이내). 마지막 표정이면 빈 문자열"),
      delivery: z
        .string()
        .describe("대사 말투, 영어 한 구절 (170자 이내): 크기(whisper/quiet/normal/loud), 강세 단어, 특정 단어에 맞춘 동작·시선(on \"word\" — action). 대사가 없으면 빈 문자열"),
      state: z.string().describe("스토리보드: 이 컷의 연결 상태(화면 위치·보는 방향·이동·의상/소품 상태·빛), 영어 한 문장 (220자 이내). 스토리보드가 아니면 빈 문자열"),
      focus: z.string().describe("스토리보드: 이 컷에서 먼저 볼 대상, 영어 명사구 (80자 이내). 컷 설계가 없거나 스토리보드가 아니면 빈 문자열"),
      bridge: z
        .string()
        .describe("스토리보드: 앞 컷에서 이 컷으로 이어 받는 단서(같은 손·소품, 시선의 방향과 높이, 진행 방향, 이어지는 소리), 영어 한 구절 (160자 이내). 첫 컷·컷 설계가 없을 때·스토리보드가 아니면 빈 문자열"),
      // 인물별 연기 방식의 연기 흐름 (Facial Acting Studio의 연기 시트, 2026-11-25). 스토리보드는 모두 빈 문자열
      mood: z.string().describe("인물별 연기: 이 표정의 감정 상태 이름, 영어 대문자 1~3단어 (예: BRACED FEAR). 스토리보드면 빈 문자열"),
      signs: z.string().describe("인물별 연기: 그 상태의 눈썹·이마·눈·몸의 보이는 표시, 영어 한 구절 (160자 이내). 스토리보드면 빈 문자열"),
      facework: z
        .string()
        .describe("인물별 연기: 중심 인물의 얼굴 근육을 네 부분으로 따로 — 'brows: …; lids: …; eyes: …; cheeks: …' (200자 이내, 언제 바뀌는지와 좌우를 화면 기준으로). 스토리보드면 빈 문자열"),
      change: z
        .enum(["", "slow"])
        .describe("인물별 연기: 이 구간으로 넘어오는 표정 변화의 속도 — 언제나 slow(아주 천천히, 2초쯤). 스냅은 쓰지 않음. 영상의 첫 구간과 스토리보드는 빈 문자열"),
      trigger: z.string().describe("인물별 연기: 다음 상태로 바뀌게 하는 계기(무엇을 보거나 듣거나 깨닫는 순간), 영어 한 구절 (110자 이내). 마지막 구간과 스토리보드는 빈 문자열"),
      action: z
        .string()
        .describe("인물별 연기: 이 구간의 연기를 순서대로 — 의도, 넘어오는 동작, 눈 → 고개 → 몸, 대사의 단어에 맞춘 동작(on \"word\" …), 숨·깜빡임. 영어 220자 이내. 스토리보드면 빈 문자열"),
      hold: z.string().describe("인물별 연기: 감정이 가장 높은 구간 하나에만, 포즈는 멈추고 숨·어깨·눈만 움직이는 무빙 홀드, 영어 한 문장. 그 밖에는 빈 문자열"),
      result: z.string().describe("인물별 연기: 마지막 구간에만, 끝 자세와 시선, 영어 한 문장. 그 밖에는 빈 문자열"),
    }),
  ),
  scene: z.string().describe("인물별 연기: 상황을 영어 2~3문장으로(무슨 일인지, 이 쇼트에서 생겨나는 감정). 스토리보드면 빈 문자열"),
  eyeline: z.string().describe("인물별 연기: 중심 인물의 시선이 가는 길과 양을 화면 기준으로, 영어 한 문장 (260자 이내). 스토리보드면 빈 문자열"),
  frameZero: z.string().describe("인물별 연기: 첫 프레임의 자세와 손 위치, 영어 한 문장 (200자 이내). 스토리보드면 빈 문자열"),
  weight: z.string().describe("인물별 연기: 몸의 무게를 동사로, 영어 한 문장 (160자 이내). 스토리보드면 빈 문자열"),
  heavy: z.string().describe("인물별 연기: 몸 다음에 따라오는 무거운 것(머리카락 덩어리, 망토), 영어 명사구. 스토리보드면 빈 문자열"),
  light: z.string().describe("인물별 연기: 그다음 따라오는 가벼운 것(귀걸이, 잔머리, 끈), 영어 명사구. 스토리보드면 빈 문자열"),
});

export const JOB_KINDS = [
  "compose_scene",
  "analyze_character",
  "design_expressions",
  "check_sheet",
  "write_dialogue",
  "plan_acting",
  "check_acting",
  "check_prompt",
  "write_english",
  "consult",
] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STEP: Record<Exclude<JobKind, "consult">, number> = {
  compose_scene: 0,
  analyze_character: 0,
  design_expressions: 1,
  check_sheet: 1,
  write_dialogue: 2,
  plan_acting: 3,
  check_acting: 3,
  check_prompt: 4,
  write_english: 4,
};

export const JOB_LABEL: Record<JobKind, string> = {
  compose_scene: "씬 구성",
  analyze_character: "기본 그림 분석",
  design_expressions: "표정 설계",
  check_sheet: "표정 그림 검사",
  write_dialogue: "대사 작성",
  plan_acting: "액팅 타이밍 설계",
  check_acting: "콘티·설계·액팅 일치 점검",
  check_prompt: "렌더 전 AI 점검",
  write_english: "영어 프롬프트 정리",
  consult: "상의",
};

/** Proposal schema the consult chat may return for a given step. */
export function proposalSchemaFor(step: number, storyboard = false) {
  switch (step) {
    case 0:
      return CharacterOut;
    case 1:
      return storyboard ? StoryboardOut : ExpressionsOut;
    case 2:
      return DialogueOut;
    case 3:
      return ActingOut;
    default:
      return null;
  }
}

export function consultSchemaFor(step: number, storyboard = false) {
  const p = proposalSchemaFor(step, storyboard);
  return z.object({
    reply: z.string(),
    proposal: p ? p.nullable().describe("내용 수정을 제안할 때만 채움. 질문에 답만 할 때는 null") : z.null(),
  });
}

export type CharacterOutT = z.infer<typeof CharacterOut>;
export type SceneComposeOutT = z.infer<typeof SceneComposeOut>;
export type ExpressionsOutT = z.infer<typeof ExpressionsOut>;
type StoryboardPanelT = z.infer<typeof StoryboardOut>["panels"][number];
type ShotPlanKeys = "role" | "reason" | "focus" | "join" | "bridge" | "size" | "view" | "subject";
/** A storyboard proposal; ones saved before the cut plan (Shot-X, 2026-12-04) have no plan fields. */
export type StoryboardOutT = Omit<z.infer<typeof StoryboardOut>, "panels"> & {
  panels: (Omit<StoryboardPanelT, ShotPlanKeys> & Partial<Pick<StoryboardPanelT, ShotPlanKeys>>)[];
};
export type SheetCheckOutT = z.infer<typeof SheetCheckOut>;
export type ActingCheckOutT = z.infer<typeof ActingCheckOut>;
export type DialogueOutT = z.infer<typeof DialogueOut>;
export type ActingOutT = z.infer<typeof ActingOut>;
export type PromptCheckOutT = z.infer<typeof PromptCheckOut>;
export type EnglishOutT = z.infer<typeof EnglishOut>;
/** What is stored: each fix is tied on the server to the exact text it replaces (older results have no step/fix). */
export type PromptCheckResult = Omit<PromptCheckOutT, "conflicts"> & {
  conflicts: (Omit<PromptCheckOutT["conflicts"][number], "fix" | "step"> & { step?: number | null; fix?: CheckTextFix | null })[];
};
