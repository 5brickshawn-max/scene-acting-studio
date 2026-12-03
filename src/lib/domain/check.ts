/**
 * Pre-render check (충돌 점검): everything that goes into the video, side by
 * side, before credits are spent. Instant and deterministic; the AI check
 * (check_prompt) looks for the subtler contradictions on top of this.
 * Each warning carries the fix the team can apply with one click, when there is one.
 */
import { hasCameraMove } from "./constraints";
import { VIDEO_PROMPT_TARGET, cameraTextMoves, shownBeats, type VideoHandoff } from "./handoff";
import { lineNeed, castLabel, continuityAnchor, imageAspectFor, imageIsStale, sketchIsStale, shotsOf, timelineOrder, usesConti, type ProjectData } from "./project";
import { retime, timingMismatch } from "./timing";
import { englishStale } from "./english";
import { VAGUE_WORDS } from "./principles";

/** The kinds of camera move a camera text asks for (the guide: fixed, or one clear move per shot). */
const MOVE_KINDS: [string, RegExp][] = [
  ["팬", /팬(?!티)|패닝|\bpan(s|ning)?\b/i],
  ["틸트", /틸트|\btilt/i],
  ["트랙", /트랙|트래킹|돌리|달리|푸시\s*인|풀\s*백|풀백|밀고\s*들어|다가가|뒤로\s*빠|\btrack|\bdolly|push[- ]?in|pull[- ]?back/i],
  ["줌", /줌|\bzoom/i],
  ["오빗", /오빗|돌며|돌아\s*들어|호를\s*그리|축으로\s*.{0,12}돌|회전하며|\borbit|arc(s|ing)?\s+around/i],
  ["크레인", /크레인|붐\s*(업|다운)|\bcrane/i],
];
export function cameraMoveKinds(text: string): string[] {
  if (!text.trim()) return [];
  return MOVE_KINDS.filter(([, re]) => re.test(text)).map(([k]) => k);
}

/** What a warning's button does (run in the browser on the current document). */
export type CheckFix =
  /** open the step where it is fixed (0-based step index) */
  | { kind: "goto"; step: number; label: string }
  /** stretch the time marks of 추가 연출 (a camera plan's "0–3s …") to the video's length */
  | { kind: "retime"; to: number; label: string; changes: string[] }
  /** put the scene's camera sentences into 추가 연출 */
  | { kind: "append_direction"; text: string; label: string }
  /** run the AI check, which also writes the fixed texts */
  | { kind: "ai_check"; label: string }
  /** write the English for the prompts (영어 정리) */
  | { kind: "english"; label: string };

export type CheckItem = {
  /** warn = look at it before rendering, fixed = resolved automatically, ok = checked and fine */
  level: "warn" | "fixed" | "ok";
  area: string;
  text: string;
  fix?: CheckFix;
};

const r1 = (v: number) => Math.round(v * 10) / 10;

/** The scene's sentences that move the camera ("천천히 트랙아웃(클로즈업에서 바스트쇼트로)"). */
export function sceneCameraSentences(scene: string): string {
  return scene
    .split(/\n+|(?<=[.!?。])\s+/)
    .map((s) => s.trim())
    .filter((s) => s && hasCameraMove([s]))
    .join("\n");
}

const order0 = (d: ProjectData) => timelineOrder(d);

/** A cast member described as a child (an age under 13, or words like 아이·소녀·child). */
export function isChildCharacter(text: string): boolean {
  const age = text.match(/(\d{1,2})\s*(?:[~～\-–]\s*\d{1,2}\s*)?(?:세|살|years?\s*old|yo\b)/i);
  if (age && Number(age[1]) < 13) return true;
  return /어린\s*(?:아이|여자|남자|소녀|소년)|여자\s*아이|남자\s*아이|꼬마|유아|초등|\bchild\b|\bkid\b|\btoddler\b|little (?:girl|boy)/i.test(text);
}
const RISKY_WITH_CHILD =
  /\bcrop(?:ped)? top\b|\bmidriff\b|\bhips?\b|\bbutt\b|\bthighs?\b|\bcleavage\b|\bbare\b|\bunderwear\b|\bbikini\b|\blatex\b|\bspread(?:ing|s)? (?:her|his|their) (?:knees|legs)\b|\bsquat(?:s|ting)?\b|\bsexy\b|\bseductive\b|엉덩이|크롭|배꼽|허벅지/gi;

/** How many "never / no" phrases a prompt carries before acting shrinks (the team's final prompt had about 10). */
export const NEGATIVE_LIMIT = 14;

export function preRenderCheck(data: ProjectData, h: VideoHandoff): CheckItem[] {
  const items: CheckItem[] = [];
  const add = (level: CheckItem["level"], area: string, text: string, fix?: CheckFix) =>
    items.push(fix ? { level, area, text, fix } : { level, area, text });
  const director = data.video.extraDirection.trim();
  const duration = data.acting.duration;

  // ── negative wording: the team's Seedance tests saw acting shrink as "never/no" lines grew (7 → 12+: movement halved) ──
  const negatives = (h.prompt.match(/\bnever\b|\bno\b|\bnot\b|\bnothing\b|\bdon'?t\b|하지\s*마|금지|않/gi) ?? []).length;
  if (negatives > NEGATIVE_LIMIT)
    add(
      "warn",
      "금지 표현",
      `프롬프트에 금지 표현(never·no·not·금지 …)이 ${negatives}개입니다(권장 ${NEGATIVE_LIMIT}개 이하). 팀 시험에서 금지 문장이 늘자 인물 움직임이 절반 이하로 줄었습니다. 글이나 추가 연출의 ‘…하지 말 것’을 ‘무엇을 할지’로 바꾸세요.`,
    );
  else add("ok", "금지 표현", `금지 표현 ${negatives}개 — 권장 범위(${NEGATIVE_LIMIT}개 이하)입니다.`);
  // the team's composition rule: no mirror-symmetrical frontal face, no straight-on lens stare from one
  if (/Face angle:|FACE ANGLE:|horizontally symmetrical frame/.test(h.prompt)) {
    const frontal = data.mode !== "storyboard" && data.expressions.some((e) => e.direction.facing === "front");
    add(
      "ok",
      "구도",
      `대칭 정면 얼굴·그 얼굴로 렌즈 응시를 피하는 구도 규칙이 들어갑니다.${frontal ? " 얼굴 방향 ‘정면’인 표정은 고개를 살짝 돌리거나 기울인 비대칭 정면으로 그립니다. 이미 만든 표정 그림이 좌우 대칭 정면이면 다시 생성하세요(참고 그림이 영상을 끌고 감)." : ""}`,
    );
  }

  // child characters: wording about the body that a model's safety filter can read the wrong way (a Seedance
  // render of a dancing child was refused as nsfw over "crop top", "hips", "spreading her knees")
  const child = data.cast.some((c) => isChildCharacter(`${c.locks} ${c.appearance}`));
  if (child) {
    const risky = [...new Set((h.prompt.match(RISKY_WITH_CHILD) ?? []).map((w) => w.toLowerCase()))];
    if (risky.length)
      add(
        "warn",
        "어린이 표현",
        `어린 인물이 나오는 장면에 몸을 묘사하는 표현이 있습니다: ${risky.slice(0, 8).join(", ")}. 영상 모델의 검수(nsfw)에 걸릴 수 있으니 1·2단계 글을 바꾸세요(예: hips/엉덩이 → waist/허리, crop top/크롭 → short top/짧은 상의, spreading her knees → bending her knees, squat → bend down low).`,
        { kind: "goto", step: 1, label: "2단계 글로" },
      );
  }

  // ── the prompt's fixed frame ──
  const shots = shotsOf(data);
  if (shots.length > 1)
    add("ok", "컷 분할", `컷 분할로 ${shots.length}개 쇼트입니다. 표시한 곳에서만 컷이 바뀌고, 쇼트 안에서는 카메라가 이어서 움직이도록 지시합니다.`);
  else add("ok", "한 쇼트", "‘컷 없는 한 쇼트’ 지시가 프롬프트 맨 앞에 있습니다.");
  // the model takes a limited number of images: say which ones are left out (any mode)
  {
    const shown = shownBeats(h.references);
    const left = order0(data).filter((e) => e.imageAssetId && !shown.has(e.id));
    const unit = data.mode === "storyboard" ? "컷" : "표정";
    const combos = h.references.filter((r) => r.parts);
    if (!data.video.startFrameAssetId && combos.length)
      add(
        "ok",
        "참고 그림 수",
        `영상 모델이 받는 참고 그림 수에 한도가 있어, 이어지는 ${unit} 그림을 한 장에 나란히 붙여 첨부합니다: ${combos.map((r) => r.label.split(" — ")[0]).join(", ")}. 빠지는 ${unit}은 없습니다.`,
      );
    if (!data.video.startFrameAssetId && left.length)
      add(
        "warn",
        "참고 그림 수",
        `영상 모델이 받는 참고 그림 수에 한도가 있어 ${unit} 그림 ${left.length}장(${left.map((e) => `${data.expressions.indexOf(e) + 1}번`).join(", ")})은 첨부하지 않습니다. 장면 기준 그림과, 타임라인 전체에 고르게 고른 그림이 들어갑니다. ${unit} 수를 줄이면 모두 들어갑니다.`,
      );
  }
  if (h.prompt.endsWith(h.constraints)) add("ok", "제약사항", "스튜디오 제약사항이 프롬프트 맨 끝에 있습니다.");
  else add("warn", "제약사항", "스튜디오 제약사항이 프롬프트 맨 끝에 없습니다.");

  // ── the cast: who is in the shot, who speaks with which voice ──
  if (data.cast.length > 1) {
    if (data.mode === "storyboard")
      add("ok", "출연진", `스토리보드 방식: 주요 인물 ${data.cast.length}명(${data.cast.map((c) => castLabel(data, c.id)).join(", ")})을 이름과 특징으로 지키고, 컷마다 장면 전체를 한 장으로 지시합니다.`);
    else
      add("ok", "출연진", `${data.cast.length}명이 한 화면에 나옵니다: ${data.cast.map((c) => castLabel(data, c.id)).join(", ")}. 구간마다 모든 인물의 연기를 함께 지시하고, 대사마다 말하는 인물을 지정해 입 모양이 섞이지 않게 합니다.`);
    const speakers = new Set(
      data.dialogue.lines.filter((l) => l.line.trim()).map((l) => data.expressions.find((e) => e.id === l.expressionId)?.characterId),
    );
    const silent = data.cast.filter((c) => speakers.has(c.id) && !c.voice.trim());
    if (silent.length)
      add("warn", "목소리", `${silent.map((c) => castLabel(data, c.id)).join(", ")}의 목소리 설정이 없어 영상 모델이 목소리를 구분하지 못할 수 있습니다.`, { kind: "goto", step: 2, label: "3단계 대사로" });
  }

  // ── the director's direction wins over the app's general lines ──
  if (director) {
    if (h.prompt.includes("DIRECTOR'S DIRECTION"))
      add("ok", "추가 연출", h.adjustments.some((a) => a.where === "추가 연출")
        ? `추가 연출이 들어갔습니다 (줄바꿈 유지). 제약사항과 부딪히거나 겹치는 부분만 아래 ‘자동 조율’대로 손봤습니다.`
        : `추가 연출이 줄이지 않고 그대로 들어갔습니다 (${director.length.toLocaleString("ko-KR")}자, 줄바꿈 유지).`);
    else add("warn", "추가 연출", "추가 연출이 프롬프트에 들어가지 않았습니다.");
  }
  for (const o of h.overrides) add("fixed", "추가 연출 우선", o);
  add(
    "ok",
    "카메라",
    h.overrides.some((o) => o.startsWith("카메라"))
      ? "카메라는 추가 연출을 따릅니다."
      : h.cameraMove
        ? "구간 설명에 카메라 움직임이 있어 제약사항대로 핸드헬드로 지시합니다."
        : "카메라 움직임 지시가 없어 이동 없이 핸드헬드로 거의 고정된 화면으로 지시합니다.",
  );
  // ── a camera plan written for another length than the video ──
  const planned = timingMismatch(director, duration);
  if (planned !== null)
    add(
      "warn",
      "추가 연출 시간",
      `추가 연출의 시간 표시는 ${planned}초 기준인데 영상은 ${duration}초입니다. ${
        planned < duration ? `${planned}초 뒤에는 카메라가 할 일이 정해져 있지 않습니다.` : `${duration}초 뒤의 지시는 영상에 담기지 않습니다.`
      }`,
      { kind: "retime", to: duration, label: `${duration}초에 맞추기`, changes: retime(director, duration).changes },
    );

  // ── 영어 정리: the design reaches the models as short English, not Korean cut to fit ──
  const notEnglish = englishStale(data);
  const toEnglish: CheckFix = { kind: "english", label: "AI로 영어 정리" };
  if (!data.english)
    add("warn", "영어 정리", "아직 영어 정리가 없어 구간 설명이 한국어로 줄여 들어갑니다. 영상 모델은 짧은 영어를 더 잘 따릅니다.", toEnglish);
  else if (notEnglish.length)
    add("warn", "영어 정리", `영어 정리 뒤에 바뀐 곳: ${notEnglish.join(", ")}. 그 부분은 한국어로 줄여 들어갑니다.`, toEnglish);
  else add("ok", "영어 정리", "구간 설명·목소리·특징이 짧은 영어로 들어갑니다.");

  // ── the team's texts adjusted to the studio rules ──
  for (const a of h.adjustments) add("fixed", a.where, a.rule);

  // ── things that will not reach the video unless moved ──
  const scene = data.expressionSetup.scene.trim();
  if (scene && hasCameraMove([scene]) && !hasCameraMove([director])) {
    const moves = sceneCameraSentences(scene);
    add(
      "warn",
      "상황 설정",
      "상황 설정에 카메라 움직임이 있지만 영상 프롬프트에는 들어가지 않습니다. 영상에 넣으려면 2단계 컷 카드의 카메라 칸에 적으세요.",
      // the director's field is gone: the move belongs in the panels' camera text
      moves ? { kind: "goto", step: 1, label: "2단계 카메라로" } : undefined,
    );
  }

  // ── length ──
  if (h.prompt.length > (h.lengthTarget ?? VIDEO_PROMPT_TARGET))
    add(
      "warn",
      "길이",
      `프롬프트가 ${h.prompt.length.toLocaleString("ko-KR")}자로 깁니다. 영상 모델이 일부 지시를 놓칠 수 있으니 추가 연출이나 설계 문구를 줄여 보세요. AI가 앱 문장·제약사항과 겹치는 부분을 덜어 낸 안을 만들 수 있습니다.`,
      { kind: "ai_check", label: "AI로 줄일 안 만들기" },
    );
  else add("ok", "길이", `프롬프트 ${h.prompt.length.toLocaleString("ko-KR")}자.`);

  // ── expression images ──
  const order = timelineOrder(data);
  const framing = data.expressionSetup.framing;
  const missing = order.filter((e) => !e.imageAssetId);
  const stale = order.filter((e) => imageIsStale(e, framing, imageAspectFor(data)));
  const no = (id: string) => data.expressions.findIndex((x) => x.id === id) + 1;
  const toImages: CheckFix = { kind: "goto", step: 1, label: "2단계 표정 그림으로" };
  if (!data.video.startFrameAssetId && usesConti(data)) {
    const noSketch = data.expressions.filter((e) => !e.sketchAssetId);
    const changed = data.expressions.filter((e) => sketchIsStale(e));
    if (changed.length)
      add("warn", "러프 콘티", `${changed.map((e) => `${no(e.id)}번`).join(", ")} 컷: 러프 콘티를 그린 뒤 글이 바뀌어 그림과 글이 다를 수 있습니다. 영상은 둘 중 하나를 무시합니다.`, { kind: "goto", step: 3, label: "4단계 일치 점검으로" });
    if (noSketch.length) add("warn", "러프 콘티", `러프 콘티가 없는 컷: ${noSketch.map((e) => `${no(e.id)}번`).join(", ")}. 그 구간은 구도 참고 없이 만들어집니다.`, { kind: "goto", step: 1, label: "2단계 러프 콘티로" });
    else add("ok", "콘티 방식", "캐릭터 시트 → 배경·에셋 → 러프 콘티 순서로 첨부하고, 러프 콘티는 구도·동선·포즈·카메라만 따르도록 지시합니다(그림체는 시트와 장면 그림).");
  } else if (!data.video.startFrameAssetId) {
    if (missing.length) add("warn", "표정 그림", `그림이 없는 표정: ${missing.map((e) => `${no(e.id)}번`).join(", ")}. 그 구간은 참고 그림 없이 만들어집니다.`, toImages);
    if (stale.length) add("warn", "표정 그림", `구도·비율이 다른 그림: ${stale.map((e) => `${no(e.id)}번`).join(", ")}. 다시 생성하면 표정이 한 쇼트처럼 이어집니다.`, toImages);
    if (!missing.length && !stale.length) add("ok", "표정 그림", `표정 그림 ${order.length}장이 모두 지금 구도·비율입니다 (연결 기준: ${continuityAnchor(data) ? `${no(continuityAnchor(data)!.id)}번` : "없음"}).`);
  } else {
    add("ok", "표정 그림", "시작 프레임 방식이라 표정 그림은 첨부하지 않습니다.");
    if (data.video.endFrameAssetId) add("ok", "끝 프레임", "영상이 끝 프레임 장면에서 끝나도록 첨부합니다 (Kling 4.0·MiniMax H3. Seedance는 시작 프레임만 받음).");
  }
  if (data.video.endFrameAssetId && !data.video.startFrameAssetId)
    add("warn", "끝 프레임", "끝 프레임은 시작 프레임과 함께 쓸 때만 첨부됩니다. 지금은 참고 그림 방식이라 끝 프레임이 쓰이지 않습니다.");

  // ── dialogue against the timeline ──
  const tight = data.acting.segments
    .map((s, k) => {
      const line = data.dialogue.lines.find((l) => l.expressionId === s.expressionId)?.line ?? "";
      const { total: need, change } = lineNeed(data, s.expressionId, line);
      return { k, need, change, have: s.end - s.start };
    })
    .filter((x) => x.need > x.have);
  if (tight.length)
    add("warn", "대사 시간", tight.map((x) => `${x.k + 1}번 구간: 대사에 약 ${x.need}초가 필요한데${x.change ? `(표정 전환 ${x.change}초 포함)` : ""} ${r1(x.have)}초`).join(" · "), {
      kind: "goto",
      step: 3,
      label: "4단계 시간 분배로",
    });
  const n = data.acting.segments.length;
  if (n && duration / n < 2) {
    const u = data.mode === "storyboard" ? "컷" : "표정";
    add("warn", `${u}당 시간`, `${u}당 ${r1(duration / n)}초로 짧아 전환이 급해질 수 있습니다.`, { kind: "goto", step: 1, label: `2단계 길이·${u} 수로` });
  }
  items.push(...guideIssues(data));

  // a storyboard cut of about a second cannot hold a camera move plus several actions
  if (data.mode === "storyboard") {
    const crowded = data.acting.segments.flatMap((seg) => {
      const i = data.expressions.findIndex((e) => e.id === seg.expressionId);
      const e = data.expressions[i];
      const len = seg.end - seg.start;
      if (!e || len >= 1.5) return [];
      const busy = cameraTextMoves(e.camera) || e.action.trim().length > 160;
      return busy ? [`${i + 1}번 컷 ${r1(len)}초`] : [];
    });
    if (crowded.length)
      add(
        "warn",
        "짧은 컷",
        `${crowded.join(" · ")}: 1.5초도 안 되는 컷에 카메라 움직임이나 여러 동작이 있어 영상 모델이 다 하지 못하고 건너뛰거나 뭉갤 수 있습니다. 시간을 늘리거나(4단계), 동작을 하나로 줄이거나, 고정 샷으로 바꾸세요.`,
        { kind: "goto", step: 3, label: "4단계 시간 분배로" },
      );
  }

  const allLines = data.dialogue.lines.map((l) => l.line).join(" ");
  if (/[가-힣]/.test(allLines) && /영어|english/i.test(data.dialogue.language))
    add("warn", "대사 언어", `대사 언어는 ${data.dialogue.language}인데 대사에 한글이 있습니다.`, { kind: "goto", step: 2, label: "3단계 대사로" });

  return items;
}

/**
 * The team's field guides (8 animation principles, storyboard continuity): one clear camera move per panel,
 * observable wording instead of vague words, hook-ups recorded. Shown in step 2 and in the render check.
 */
export function guideIssues(data: ProjectData): CheckItem[] {
  const items: CheckItem[] = [];
  const add = (level: CheckItem["level"], area: string, text: string, fix?: CheckFix) =>
    items.push(fix ? { level, area, text, fix } : { level, area, text });
  // ── the field guides: one clear camera move per panel, observable wording, hook-ups recorded ──
  {
    const unit = data.mode === "storyboard" ? "컷" : "표정";
    const no = (id: string) => data.expressions.findIndex((e) => e.id === id) + 1;
    const mixed = data.expressions.filter((e) => cameraMoveKinds(e.camera).length > 1);
    if (mixed.length)
      add(
        "warn",
        "카메라 이동",
        `${mixed.map((e) => `${no(e.id)}번 ${unit}(${cameraMoveKinds(e.camera).join("+")})`).join(", ")}: 한 ${unit}에 카메라 이동이 여러 가지 섞여 있습니다. 영상 모델이 연기를 놓치기 쉬우니 고정이나 한 가지 이동으로 줄이고, 시작·끝 구도를 적으세요(팀 가이드: 카메라는 고정 또는 하나의 명확한 이동).`,
        { kind: "goto", step: 1, label: "2단계 카메라로" },
      );
    const vague = data.expressions.filter((e) => [e.action, e.camera, e.gesture, e.notes].some((t) => VAGUE_WORDS.test(t)));
    const vagueSeg = data.acting.segments.filter((sg) => VAGUE_WORDS.test(sg.transition));
    if (vague.length || vagueSeg.length)
      add(
        "warn",
        "모호한 표현",
        `${[...new Set([...vague.map((e) => no(e.id)), ...vagueSeg.map((sg) => no(sg.expressionId))])].sort((a, b) => a - b).map((n) => `${n}번`).join(", ")} ${unit}에 ‘자연스럽게·생동감 있게·역동적으로’ 같은 말이 있습니다. 어느 부위가 어떤 순서로 움직이는지(시선 → 준비 → 행동 → 접촉 → 정착)로 바꾸면 영상 모델이 더 정확히 따릅니다.`,
      );
    if (data.mode === "storyboard" && data.expressions.length > 1) {
      const noHu = data.expressions.filter((e) => !e.continuity.trim());
      if (noHu.length === data.expressions.length || !data.expressionSetup.continuity.trim())
        add("warn", "연결 상태(HU)", "장면 연결 규칙이나 컷마다의 연결 상태(시작/끝)가 비어 있습니다. 2단계 ‘처음부터 다시 설계’로 채우면 컷 사이 좌우·위치·소품·시선이 이어지게 그리고 지시합니다.", { kind: "goto", step: 1, label: "2단계 설계로" });
      else if (noHu.length)
        add("warn", "연결 상태(HU)", `${noHu.map((e) => `${no(e.id)}번`).join(", ")} 컷의 연결 상태(시작/끝)가 비어 있습니다.`, { kind: "goto", step: 1, label: "2단계 컷 카드로" });
    }
  }

  return items;
}
