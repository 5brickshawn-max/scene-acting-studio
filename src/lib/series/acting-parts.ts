/**
 * 연기 설계 of one scene, a sequence at a time: every sequence is its own request to the AI (several run side by
 * side), so a long scene no longer has to be answered in one breath. What came back is kept even when some of the
 * sequences did not make it in time.
 */
import type { z } from "zod";
import { hasActing, type EpisodeData, type Scene } from "./model";
import { sequencesOf } from "./acting";
import type { PLAN_OUT, PlanInputT } from "./jobs";

type ActingOut = z.infer<(typeof PLAN_OUT)["ep_acting"]>;
/** `first` and `shots`: shot numbers in the scene, counted from 1 */
export type ActingPart = { sceneId: string; scene: number; seqId: string; no: number; first: number; shots: number[] };

/** The sequences with a shot that has no acting yet. */
export const openSequences = (sc: Scene) => sequencesOf(sc).filter((q) => q.shots.some((sh) => !hasActing(sh)));

/** The sequences a request asks for, in order: one (`seqId`), the scene's open ones (`open`), or all of them. */
export function actingParts(d: EpisodeData, input: PlanInputT): ActingPart[] {
  const ids = new Set(input.sceneIds ?? []);
  return d.scenes.flatMap((sc, i) => {
    if (!ids.has(sc.id)) return [];
    const open = new Set(openSequences(sc).map((q) => q.id));
    return sequencesOf(sc)
      .map((q, n) => ({ sceneId: sc.id, scene: i + 1, seqId: q.id, no: n + 1, first: q.first + 1, shots: q.shots.map((_, k) => q.first + k + 1) }))
      .filter((p) => (input.seqId ? p.seqId === input.seqId : !input.open || open.has(p.seqId)));
  });
}

/** Runs `work` on every item, at most `width` at a time; one that fails does not stop the others. */
export async function settleAll<T, R>(items: T[], width: number, work: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await work(items[i]) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
  return out;
}

/** The answers put together: each gives only its own sequence, and the ones that failed are named for the team. */
export function mergeActing(parts: ActingPart[], outs: (ActingOut | null)[]): ActingOut {
  const scenes = new Map<number, ActingOut["scenes"][number]>();
  const notes: string[] = [];
  const failed: ActingPart[] = [];
  parts.forEach((p, i) => {
    const got = outs[i]?.scenes.find((sc) => sc.scene === p.scene);
    const shots = got?.shots.filter((sh) => p.shots.includes(sh.shot)) ?? [];
    if (!got || !shots.length) return void failed.push(p);
    const sc = scenes.get(p.scene) ?? { scene: p.scene, sequences: [], shots: [] };
    sc.sequences.push(...got.sequences.filter((q) => q.first === p.first).slice(0, 1));
    sc.shots.push(...shots);
    scenes.set(p.scene, sc);
    if (outs[i]!.summary.trim()) notes.push(outs[i]!.summary.trim());
  });
  if (failed.length) notes.unshift(`${failed.map((p) => `시퀀스 ${p.no}`).join(", ")}의 연기는 이번에 쓰지 못했습니다. ‘남은 시퀀스 설계’를 누르면 그 시퀀스만 다시 씁니다.`);
  return { summary: notes.join("\n"), scenes: [...scenes.values()] };
}
