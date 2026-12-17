/**
 * 목소리 목록 (시리즈 제작 — 비주얼): the voices of the team's Higgsfield account, as the character cards offer them.
 * The answer of `list_voices` is read tolerantly: a structured list when there is one, otherwise its text lines
 * ("- Name (voice_id=…, voice_type=preset)").
 */
import { openSession, withWorkspace } from "./client";

export type Voice = { id: string; type: "preset" | "element"; name: string; previewUrl: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function parseVoices(r: unknown): { voices: Voice[]; next: string } {
  const o = (r ?? {}) as Record<string, unknown>;
  const list = [o.voices, o.items, o.data].find(Array.isArray) as Record<string, unknown>[] | undefined;
  const next = str(o.next_cursor) || str(o.nextCursor);
  if (list)
    return {
      voices: list
        .map((v) => ({
          id: str(v.voice_id) || str(v.id),
          type: (str(v.voice_type) || str(v.type)) === "element" ? ("element" as const) : ("preset" as const),
          name: str(v.name) || str(v.title) || "이름 없는 목소리",
          previewUrl: str(v.preview_url) || str(v.previewUrl),
        }))
        .filter((v) => v.id),
      next,
    };
  const voices: Voice[] = [];
  for (const m of str(o.text).matchAll(/^- (.+?) \(voice_id=([^,\s)]+), voice_type=(preset|element)\)/gm)) voices.push({ id: m[2], type: m[3] as Voice["type"], name: m[1].trim(), previewUrl: "" });
  return { voices, next: str(o.text).match(/next_cursor[=:]\s*"?([^\s"]+)/)?.[1] ?? "" };
}

/** Up to 300 voices: the account's own first (they are few), then the built-in ones. */
export async function listVoices(workspaceId: string): Promise<Voice[]> {
  const { s, conn } = await openSession(workspaceId);
  return withWorkspace(s, conn, async () => {
    const out: Voice[] = [];
    let cursor = "";
    for (let page = 0; page < 3; page++) {
      const { voices, next } = parseVoices(await s.call("list_voices", { size: 100, ...(cursor ? { cursor } : {}) }));
      out.push(...voices.filter((v) => !out.some((x) => x.id === v.id)));
      if (!next || !voices.length) break;
      cursor = next;
    }
    return [...out.filter((v) => v.type === "element"), ...out.filter((v) => v.type === "preset")];
  });
}
