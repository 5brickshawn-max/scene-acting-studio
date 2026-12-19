/**
 * 원고 그대로: when the team gave a script, the AI's script must carry its lines unchanged. This finds the lines
 * that are not in the given text word for word, so they can be sent back once for correction.
 */
const norm = (t: string) => t.normalize("NFC").replace(/[\s"'“”‘’「」『』…·.,!?~\-—–]/g, "");

export type ScriptOut = { scenes: { scene: number; blocks: { kind: "action" | "dialogue"; character: string; paren: string; text: string }[] }[] };

/**
 * The dialogue lines of `out` that the given text does not contain (spacing and punctuation aside). Empty when the
 * given text is not a script — when hardly any line is found in it, the lines were written from a treatment, and
 * there is nothing to hold them to.
 */
export function changedLines(given: string, out: ScriptOut): { scene: number; character: string; text: string }[] {
  const rows = given.split(/\r?\n/).map(norm).filter(Boolean);
  const hay = rows.join("");
  if (hay.length < 50) return [];
  const lines = out.scenes.flatMap((sc) => sc.blocks.filter((b) => b.kind === "dialogue" && norm(b.text).length >= 2).map((b) => ({ scene: sc.scene, character: b.character, text: b.text })));
  if (lines.length < 2) return [];
  // a line is there when a row of the given text ends with it ("아빠: …" rows too), or when it runs over several rows;
  // found only inside a row, it was cut short
  const found = (t: string) => rows.some((r) => r.endsWith(t)) || (hay.includes(t) && !rows.some((r) => r.includes(t)));
  const off = lines.filter((l) => !found(norm(l.text)));
  return off.length > lines.length * 0.7 ? [] : off;
}

/** What is sent back with them. */
export const correctionRequest = (off: { scene: number; character: string; text: string }[]) =>
  `방금 쓴 대본에서 아래 대사 ${off.length}개가 원문과 다릅니다(원문에서 그대로 찾을 수 없습니다):\n${off
    .slice(0, 60)
    .map((l) => `- S#${l.scene} ${l.character}: ${l.text}`)
    .join("\n")}\n\n대본 전체를 다시 내세요. 위 대사마다 원문에서 그 자리의 대사를 찾아 한 글자도 다르지 않게 옮기고(하나의 대사를 둘로 나누었거나 둘을 합쳤다면 원문대로 되돌립니다), 원문에 없는 대사였다면 뺍니다. 나머지 블록은 방금 쓴 그대로 둡니다.`;

// ───────────────────────── 씬 구성: the scenes of the given script ─────────────────────────

export type SceneHeading = { number: number; text: string };

const NUMBERED = /^[\s#*>\[(]*(?:S\s*#|씬\s*#?|신\s*#?|scene\s*#?|sc\.?\s*#?|#)\s*(\d{1,3})(?=$|[\s.:)\]\-—–,/])/i;
const SLUG = /^[\s*>]*(?:INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|INT|EXT|I\/E)[.\s]/i;

/**
 * The scene headings of a script the team gave, in order: "S#3 …", "씬 3 …", "Scene 3 …", "#3 …", or, when no line is
 * numbered, the "INT. …" / "EXT. …" lines. Empty when the text has no such headings (a treatment), and when the
 * numbers start over or go back — a text of several episodes, where one episode's scenes cannot be told apart.
 */
export function sceneHeadings(given: string): SceneHeading[] {
  const rows = given.normalize("NFC").split(/\r?\n/);
  const numbered: SceneHeading[] = [];
  for (const r of rows) {
    const m = NUMBERED.exec(r);
    if (m) numbered.push({ number: Number(m[1]), text: r.trim().replace(/^[#*>\s]+(?=\S)/, "").slice(0, 80) });
  }
  if (numbered.length >= 2) return numbered.every((h, i) => i === 0 || h.number > numbered[i - 1].number) ? numbered : [];
  const slugs = rows.filter((r) => SLUG.test(r)).map((r, i) => ({ number: i + 1, text: r.trim().replace(/^[*>\s]+/, "").slice(0, 80) }));
  return slugs.length >= 2 ? slugs : [];
}

/** What is sent back when the scenes made are not as many as the given script has. */
export const scenesCorrection = (heads: SceneHeading[], made: number) =>
  `원문에는 씬이 ${heads.length}개 있는데 방금 낸 씬 구성은 ${made}개입니다. 원문의 씬 머리글은 차례로 다음과 같습니다:\n${heads
    .map((h, i) => `${i + 1}. ${h.text}`)
    .join("\n")}\n\n씬 구성 전체를 다시 내세요. 위 목록과 같은 수, 같은 순서로 씬을 하나씩 냅니다: 합친 씬은 나누고, 빠뜨린 씬은 넣고, 원문에 없는 씬은 뺍니다. 장소와 시간대는 머리글에 적힌 대로 씁니다.`;
