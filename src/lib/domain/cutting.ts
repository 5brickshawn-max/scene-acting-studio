/**
 * 컷 분할 원칙 (Shot-X 연출 스터디, 2026-12-04): a storyboard is one sequence cut into shots, one still per shot.
 * A cut that only shows the next pose of the same action, or the same person at the same size from a slightly
 * different angle, makes the picture jump instead of telling the audience something new. So every shot is planned
 * before it is drawn: its role, why it is cut there (what is new), what to read first, how it joins the shot before
 * (the same action, an eyeline, a reaction, a cause and its result…), its size and its main subject.
 */
import type { ProjectData } from "./project";

/** Shot sizes, widest first: the jump check compares neighbours on this scale. */
export const SHOT_SIZES = ["extreme_wide", "wide", "full", "medium", "medium_close", "close", "extreme_close", "insert"] as const;
export type ShotSize = (typeof SHOT_SIZES)[number];

export const SHOT_SIZE_LABEL: Record<ShotSize, string> = {
  extreme_wide: "익스트림 와이드 (공간 전체)",
  wide: "와이드 (공간 속 인물)",
  full: "풀 숏 (전신)",
  medium: "미디엄 (허리 위)",
  medium_close: "바스트 (가슴 위)",
  close: "클로즈업 (얼굴)",
  extreme_close: "익스트림 클로즈업 (눈·입)",
  insert: "인서트 (손·소품·접촉)",
};

export const SHOT_SIZE_EN: Record<ShotSize, string> = {
  extreme_wide: "extreme wide shot (the whole place)",
  wide: "wide shot (people within the place)",
  full: "full shot (whole body)",
  medium: "medium shot (waist up)",
  medium_close: "medium close-up (chest up)",
  close: "close-up (the face)",
  extreme_close: "extreme close-up (eyes or mouth)",
  insert: "insert close-up (a hand, a prop, a point of contact)",
};

/** Short shot sizes for the video prompt (it names one per shot). */
export const SHOT_SIZE_SHORT_EN: Record<ShotSize, string> = {
  extreme_wide: "extreme wide shot",
  wide: "wide shot",
  full: "full shot",
  medium: "medium shot",
  medium_close: "medium close-up",
  close: "close-up",
  extreme_close: "extreme close-up",
  insert: "insert close-up",
};

/**
 * How a shot joins the one before it. The continuous joins (action … reestablish) must read as the same moment
 * going on; a time cut, a change of place and an intended jump are breaks the audience is told about.
 */
export const JOIN_KINDS = ["open", "action", "eyeline", "reaction", "insert", "result", "reestablish", "time", "place", "jump"] as const;
export type JoinKind = (typeof JOIN_KINDS)[number];

export const JOIN_LABEL: Record<JoinKind, string> = {
  open: "첫 쇼트 — 공간과 관계 소개",
  action: "동작 연결 — 같은 동작이 컷 너머로 이어짐",
  eyeline: "시선 연결 — 앞 컷 인물이 보는 대상",
  reaction: "반응 — 말·사건을 받는 사람",
  insert: "인서트 — 원인·의미를 가까이 (손·소품·접촉)",
  result: "결과 — 앞 컷의 원인이 낳은 결과",
  reestablish: "다시 보여 주기 — 바뀐 관계·자세를 넓게",
  time: "시간 생략",
  place: "장소 이동",
  jump: "의도한 점프 (충격·시간 압축)",
};

/** What each join means, in English (pictures: with each shot; video: once in the header for the joins used). */
export const JOIN_EN: Record<JoinKind, string> = {
  open: "it shows where everyone is",
  action: "the movement carries straight across the cut from the exact phase it had reached",
  eyeline: "it shows what the character in the previous shot is looking at, from the matching direction and height",
  reaction: "the one who receives the line or the event; a line may carry on over it from off screen",
  insert: "a close detail (a hand, a prop, a point of contact) that carries the cause",
  result: "what the cause in the previous shot leads to",
  reestablish: "a wider shot where the changed positions and relation read at once",
  time: "a short jump in time — costumes and props follow the continuity",
  place: "a new place",
  jump: "an intended jump",
};

/** The join's name at each HARD CUT of the video prompt; its meaning is written once (JOIN_EN) in the header. */
export const JOIN_SHORT_EN: Record<JoinKind, string> = {
  open: "opening shot",
  action: "match on action",
  eyeline: "eyeline cut",
  reaction: "reaction shot",
  insert: "insert",
  result: "result",
  reestablish: "re-establishing shot",
  time: "time cut",
  place: "change of place",
  jump: "intended jump cut",
};

/** Joins that tell the audience time or place has moved on: neighbours may differ freely across them. */
const BREAKS: ReadonlySet<string> = new Set(["time", "place", "jump"]);

/** Korean rules for every AI job that splits or checks the cuts of a storyboard (compose, design, check, consult). */
export const CUT_PRINCIPLES_KO = [
  `컷 분할 원칙 (튀거나 점프가 생기지 않게 — Shot-X 연출 스터디):`,
  `① 비트로 나눕니다: 시나리오의 줄바꿈·시간이 아니라 인물의 목표·전략·알아차림·감정이 바뀌는 지점, 곧 관객이 새로 알게 되는 정보가 바뀌는 곳에서 컷을 나눕니다. 한 동작의 중간 자세(준비 → 동작 → 접촉)를 여러 컷으로 쪼개지 마세요 — 몸이 짧게 도약하는 점프로 보입니다. 한 쇼트에서 읽히는 작은 동작들은 그 컷의 장면 묘사로 묶습니다. 컷하는 이유를 한 문장으로 쓰지 못하면 앞 컷과 합칩니다.`,
  `② 쇼트마다 역할(공간 소개·접촉·깨달음·반응·원인 인서트·결과·관계 변화·여운)과 먼저 볼 대상 하나를 정하고, 그 대상이 읽히는 크기·위치·각도로 구도를 고릅니다(손이 핵심이면 손이 판독되는 크기, 침묵이 핵심이면 듣는 얼굴). 거리(샷 크기)·각도·높이는 보여 줄 정보에 따라 따로 정합니다.`,
  `③ 같은 대상을 비슷한 크기로 조금만 다른 각도에서 잇따라 잡지 마세요(점프 컷). 컷마다 '새로 읽는 것'이 있어야 하고, 있으면 크기(두 단계 안팎)·시점·주목 대상을 분명히 바꿉니다. 카메라를 다양하게 보이려고 바꾸지는 않습니다. 감정이 지속되는 순간에 머무르는 것은 이유가 있을 때만.`,
  `④ 관계를 보여 줄 기회: 첫 쇼트나 그 장면에 새 인물이 들어올 때, 자세·관계가 크게 바뀐 뒤에는 가까운 컷을 이어 가기 전에 관계가 읽히는 넓은 구도(다시 보여 주기)를 둡니다.`,
  `⑤ 축과 시선: 대화 축과 진행 축(달리기·낙하의 방향)을 구별해 유지하고, 시선 연결은 방향뿐 아니라 대상과 높이까지 맞춥니다(내려다보면 다음 컷의 대상은 그 높이에서 올려다봄).`,
  `⑥ 동작 연결은 자세 복사가 아니라 사건의 접점(손이 닿는 순간, 부딪히는 순간)을 잇습니다. 같은 손·같은 소품·같은 지지 부위가 같은 역할을 이어 가고, 이유 없이 손이 바뀌거나 소품이 옮겨지면 오류입니다. 뒤 컷은 앞 컷에서 동작이 도달한 단계부터 이어 갑니다(다시 시작하거나 되풀이하지 않음).`,
  `⑦ 인서트(손·소품·접촉 클로즈업)에는 원인이나 의미를 맡기고, 다음 컷이 그 결과(낙하·반응)를 보여 줍니다. 의미 없는 장식 인서트는 쓰지 않습니다.`,
  `⑧ 대사는 말하는 사람과 듣는 사람 사이에서: 대사 한 줄마다 화자 얼굴로 자동으로 바꾸지 말고, 말이 상대에게 일으키는 반응이 핵심이면 듣는 얼굴을 보여 주고 대사는 화면 밖에서 이어지게 합니다. 말하는 사람의 표정이 진실을 드러낼 때는 화자에 머뭅니다.`,
  `⑨ 대표 순간: 컷마다 그 쇼트의 정보가 가장 분명한 순간(충격이 몸에 전해진 순간, 받쳐 든 순간, 말 대신 눈이 반응하는 순간)을 한 장으로 고르고, 들어오는 상태·이후 행동·다음 컷에 넘길 상태는 글(장면 묘사·연결 상태)로 씁니다.`,
  `⑩ 연결의 종류를 구별합니다: 연속(동작·시선·반응·인서트·결과·다시 보여 주기) / 시간 생략 / 장소 이동 / 의도한 점프. 시나리오에 근거 없이 시간 생략을 만들지 말고, 시나리오가 정한 생략은 자세 복사로 지우지 마세요.`,
].join("\n");

/** Korean review priorities (Shot-X §8) for the conti check: what to fix first. */
export const CUT_REVIEW_KO =
  `검토 우선순위(수정 순서): A 사건·물리 오류(이유 없는 위치 이동, 오른손·왼손 바뀜, 들고 있던 소품이 사라짐, 지지 부위가 바뀜) → ` +
  `B 먼저 볼 대상이 그림에서 읽히지 않음(핵심 손이 가려짐, 너무 작음, 반응을 봐야 할 얼굴이 뒤통수) → ` +
  `C 앞뒤 연결의 해석 부담(진행 방향 반전, 시선 대상의 높이가 다름, 앞 컷의 원인이 다음 결과로 이어지지 않음) → ` +
  `D 컷의 이유가 약하거나 반복(같은 대상·같은 크기·작은 각도 차이가 이어짐, 비슷한 전신 그림이 정보 없이 계속됨, 대사마다 얼굴만 교대, 사건과 무관한 인서트). ` +
  `두 컷은 서로 다른 순간이니 같은 자세를 강요하지 말고, 그 사이의 동작이 모순 없이 이해되는지로 판단하세요. 시간 생략·장소 이동·의도한 점프로 정한 연결은 그 연결대로 판단하세요.`;

export type ShotPlan = {
  role: string;
  reason: string;
  focus: string;
  join: JoinKind | "";
  bridge: string;
  size: ShotSize | "";
  /** the main subject: a cast member id, "" = the place, a prop or nobody in particular */
  subject: string;
};

export const BLANK_SHOT_PLAN: ShotPlan = { role: "", reason: "", focus: "", join: "", bridge: "", size: "", subject: "" };

/** The plan has something in it (older designs have none). */
export const hasShotPlan = (p: ShotPlan | undefined): p is ShotPlan =>
  Boolean(p && (p.role.trim() || p.reason.trim() || p.focus.trim() || p.join || p.bridge.trim() || p.size));

/** One line of the plan in Korean (AI context, English sources). */
export function shotPlanText(p: ShotPlan | undefined, castName: (id: string) => string = (id) => id): string {
  if (!hasShotPlan(p)) return "";
  return [
    p.role.trim() && `역할 ${p.role.trim()}`,
    p.reason.trim() && `컷 이유 ${p.reason.trim()}`,
    p.focus.trim() && `먼저 볼 것 ${p.focus.trim()}`,
    p.join && `연결 ${JOIN_LABEL[p.join]}${p.bridge.trim() ? ` (단서: ${p.bridge.trim()})` : ""}`,
    !p.join && p.bridge.trim() && `이어 받을 단서 ${p.bridge.trim()}`,
    p.size && `크기 ${SHOT_SIZE_LABEL[p.size]}`,
    p.subject && `주 대상 ${castName(p.subject)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type CutWarning = { panel: number; message: string };

/**
 * What the app can point out by itself (Shot-X §8 D): the same subject at the same size right after itself (a jump
 * cut), a run of three shots at one size, a cut with no reason. Candidates to review, not errors: an intended cut
 * may meet them, and a cut without them may still be weak.
 */
export function cutWarnings(data: Pick<ProjectData, "mode" | "expressions" | "cast">): CutWarning[] {
  if (data.mode !== "storyboard") return [];
  const out: CutWarning[] = [];
  const name = (id: string) => data.cast.find((c) => c.id === id)?.name.trim() || "같은 인물";
  const ex = data.expressions;
  ex.forEach((e, i) => {
    if (i === 0) return;
    const p = e.shotPlan;
    const q = ex[i - 1].shotPlan;
    if (!hasShotPlan(p) || !hasShotPlan(q)) return;
    const broken = BREAKS.has(p.join);
    if (!broken && p.size && p.size === q.size && p.subject && p.subject === q.subject)
      out.push({
        panel: i + 1,
        message: `${i}→${i + 1}번 컷: ${name(p.subject)}을(를) 같은 크기(${SHOT_SIZE_LABEL[p.size]})로 잇따라 잡아 점프로 보이기 쉽습니다. 새로 보이는 것이 없으면 두 컷을 합치고, 있으면 크기·시점·먼저 볼 대상을 분명히 바꾸세요.`,
      });
    const r = i >= 2 ? ex[i - 2].shotPlan : undefined;
    if (!broken && i >= 2 && hasShotPlan(r) && p.size && p.size === q.size && q.size === r.size && !(p.subject && p.subject === q.subject))
      out.push({
        panel: i + 1,
        message: `${i - 1}~${i + 1}번 컷이 모두 ${SHOT_SIZE_LABEL[p.size]}입니다. 비슷한 그림이 정보 없이 이어지지 않는지 보고, 관계·반응·원인·결과 중 무엇을 보여 줄지에 맞춰 크기를 나누세요.`,
      });
    if (!p.reason.trim())
      out.push({ panel: i + 1, message: `${i + 1}번 컷: 컷하는 이유(이 컷에서 새로 알게 되는 것)가 비어 있습니다. 한 문장으로 쓸 수 없으면 앞 컷과 합치는 것을 검토하세요.` });
  });
  return out;
}
