/**
 * 시나리오로 정하는 길이와 쇼트 수 (storyboard, Dec 2026): a quick reading of the team's scenario text — its lines and
 * its action paragraphs — gives the scene a starting length and shot count before any AI design. The AI storyboard
 * design then settles both from the same scenario (see expressionSetup.autoLength).
 */
import { estimateSpeechSeconds } from "./speech";

/** The longest video the models take in one go (Kling 4.0 · Seedance 2.5): a longer scenario is adapted to fit. */
export const VIDEO_LIMIT_SECONDS = 30;
/** A storyboard shot needs about this long for its one main action (shorter shots squeeze the motion). */
export const SECONDS_PER_SHOT = 4.5;
/** A beat of action that is not a line: someone moves, a look, a reaction. */
const ACTION_SECONDS = 2.5;
/** An action paragraph that only describes how a line is said or answered mostly plays under that line. */
const UNDER_LINE_SECONDS = 1.5;
/** "…", "—": a held breath inside a line. */
const PAUSE_SECONDS = 0.4;

export type ScenarioEstimate = {
  /** spoken lines found ("이름 : “…”", "이름   “…”", "이름(V.O.) : …") */
  lines: number;
  /** their speaking time with the pauses written into them (seconds) */
  speech: number;
  /** action paragraphs (not lines, headings or notes) */
  beats: number;
  /** the length the scenario asks for as written (seconds); its own time codes win when it has them */
  needed: number;
  /** longer than VIDEO_LIMIT_SECONDS: the AI adapts the scenario to fit */
  over: boolean;
  /** the scene's length: what it asks for, at most VIDEO_LIMIT_SECONDS (5–30) */
  duration: number;
  /** shots at about SECONDS_PER_SHOT each (2–8) */
  shots: number;
  /** the length came from time codes written in the scenario */
  timecoded: boolean;
};

const QUOTE = /["“”'‘’「」『』]/;
/** "미카엘   “약속해줘요, 아마조나…”", "칼리엘라 : “Step aside.”", "아스파샤(V.O.) : "영광을…"" */
const LINE_RE = /^\s*([^\s:："“”'‘’「」『』[\]]{1,20}(?:\s*\([^)]{1,12}\))?)\s*[:：]?\s*["“'‘「『](.+?)["”'’」』]?\s*$/;
/** "[01:42~01:47]", "02:02–02:18" */
const TIMECODE_RE = /(\d{1,2}):(\d{2})\s*[~\-–—]\s*(\d{1,2}):(\d{2})/g;

const isHeading = (l: string) =>
  /^\s*(S#|#|L\d+\b|씬\s*\d|\[(참고|노트|메모|note)|\(?(참고|노트|메모)\s*[:：])/i.test(l) || /^\s*[\-=_*·]{3,}\s*$/.test(l);

export function estimateScenario(scene: string): ScenarioEstimate | null {
  const text = scene.trim();
  if (!text) return null;
  let lines = 0;
  let speech = 0;
  let beats = 0;
  let action = 0;
  let coded = 0;
  for (const m of text.matchAll(TIMECODE_RE)) {
    const a = Number(m[1]) * 60 + Number(m[2]);
    const b = Number(m[3]) * 60 + Number(m[4]);
    if (b > a) coded += b - a;
  }
  for (const raw of text.split(/\n+/)) {
    const l = raw.trim();
    if (!l || isHeading(l)) continue;
    // a line of its own, or a parenthesis about the voice right under it ("(보이스오버 — …)")
    if (/^\(.*\)$/.test(l)) continue;
    // a speaker label on its own line ("아스파샤(V.O.) :"): the line itself follows
    if (/^[^\s:："“”'‘’「」『』]{1,20}(?:\s*\([^)]{1,12}\))?\s*[:：]\s*$/.test(l)) continue;
    const m = l.match(LINE_RE);
    // a line on its own, the whole paragraph one quote: "“영광을 버리는 일은…”" (not "“절대로”의 발음을 누른다.")
    const whole = l.match(/^["“'‘「『]([^"“”「」『』]+)["”'’」』][.!?…]*$/);
    const bare = whole ? whole[1] : null;
    if ((m && QUOTE.test(l)) || bare) {
      lines += 1;
      const said = bare ?? m![2];
      speech += estimateSpeechSeconds(said) + (said.match(/…|\.{3}|—|--/g) ?? []).length * PAUSE_SECONDS;
      continue;
    }
    beats += 1;
    // a paragraph that quotes the words of a line plays mostly under that line
    action += QUOTE.test(l) && lines > 0 ? UNDER_LINE_SECONDS : ACTION_SECONDS;
  }
  if (!lines && !beats && !coded) return null;
  const timecoded = coded >= 3;
  const raw = timecoded ? coded : speech + action;
  const needed = Math.max(5, Math.round(raw * 2) / 2);
  const duration = Math.min(VIDEO_LIMIT_SECONDS, needed);
  const shots = Math.min(8, Math.max(2, Math.round(duration / SECONDS_PER_SHOT)));
  return { lines, speech: Math.round(speech * 10) / 10, beats, needed, over: needed > VIDEO_LIMIT_SECONDS, duration, shots, timecoded };
}
