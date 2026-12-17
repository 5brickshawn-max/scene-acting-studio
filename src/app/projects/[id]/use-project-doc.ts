"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { parseProjectData, reopenFrom, type ProjectData, type StepIndex } from "@/lib/domain/project";

export type SaveStatus = "saved" | "dirty" | "saving" | "conflict" | "error";
type VersionKind = "save" | "approve" | "unapprove" | "ai_apply" | "restore";

type Draft<T = ProjectData> = { baseVersion: number; data: T; at: string };
const draftKey = (id: string) => `fas:draft:${id}`;

function readDraft<T>(id: string): Draft<T> | null {
  try {
    const raw = localStorage.getItem(draftKey(id));
    return raw ? (JSON.parse(raw) as Draft<T>) : null;
  } catch {
    return null;
  }
}
function writeDraft<T>(id: string, d: Draft<T> | null) {
  try {
    if (d) localStorage.setItem(draftKey(id), JSON.stringify(d));
    else localStorage.removeItem(draftKey(id));
  } catch {
    /* storage unavailable: autosave to the server still works */
  }
}

/**
 * One document, one version line.
 * - Every edit marks the doc dirty and is mirrored to ONE local draft slot per project.
 * - Autosave runs 1.5s after the last edit with optimistic concurrency.
 * - On conflict nothing is duplicated: the user picks "load latest" or "save mine as newest".
 */
export function useDoc<T, S = number>(
  projectId: string,
  initial: { data: T; version: number },
  readOnly: boolean,
  /** the stored data could not be read: nothing is saved automatically until the team restores a version */
  hold: boolean,
  /** how this kind of document is read back from storage, and what an edit to one of its steps re-opens */
  ops: { parse: (raw: unknown) => T; reopen: (d: T, step: S) => T },
) {
  const opsRef = useRef(ops);
  const holdRef = useRef(hold);
  const [held, setHeld] = useState(hold);
  const [data, setData] = useState(initial.data);
  const [version, setVersion] = useState(initial.version);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ latestVersion: number } | null>(null);
  const [pendingDraft, setPendingDraft] = useState<Draft<T> | null>(null);

  const dataRef = useRef(data);
  const versionRef = useRef(version);
  const dirtyRef = useRef(false);
  const savingRef = useRef<Promise<number | false> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // dataRef is set wherever the data changes (edit, save, conflict, draft), never from a render,
  // so a render with older state cannot overwrite a newer edit
  versionRef.current = version;
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Offer to restore an unsaved local draft from a previous session.
  useEffect(() => {
    const d = readDraft<T>(projectId);
    if (d && JSON.stringify(d.data) !== JSON.stringify(initial.data)) setPendingDraft(d);
    else writeDraft(projectId, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const save = useCallback(
    async (kind: VersionKind = "save", note: string | null = null, override?: T): Promise<number | false> => {
      if (readOnly) return false;
      // one save at a time: wait until no save is running (another caller may start one while we wait),
      // so each save sends the version the previous one produced
      while (savingRef.current) await savingRef.current;
      if (timer.current) clearTimeout(timer.current);
      const payload = override ?? dataRef.current;
      const run = (async () => {
        setStatus("saving");
        const { data: newVersion, error } = await supabaseBrowser().rpc("save_project", {
          p_project_id: projectId,
          p_expected_version: versionRef.current,
          p_data: payload,
          p_kind: kind,
          p_note: note,
        });
        if (error) {
          if (error.message.includes("version_conflict")) {
            setConflict({ latestVersion: Number(error.details) || versionRef.current + 1 });
            setStatus("conflict");
          } else {
            setError(error.message);
            setStatus("error");
          }
          return false;
        }
        versionRef.current = newVersion as number;
        setVersion(newVersion as number);
        if (override) {
          dataRef.current = override;
          setData(override);
        }
        if (dataRef.current === payload) {
          dirtyRef.current = false;
          writeDraft(projectId, null);
          setStatus("saved");
        } else {
          setStatus("dirty");
        }
        setError(null);
        return newVersion as number;
      })();
      savingRef.current = run;
      const ok = await run;
      if (savingRef.current === run) savingRef.current = null;
      return ok;
    },
    [projectId, readOnly],
  );

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (dirtyRef.current && status !== "conflict" && !holdRef.current) void save();
    }, 1500);
  }, [save, status]);

  /** Edit data belonging to `step`. Editing an approved step re-opens it (and later steps). */
  const edit = useCallback(
    (step: S, fn: (d: T) => T) => {
      if (readOnly) return;
      // computed outside the state updater: several edits in one tick (and a flush right after) see each other
      const next = opsRef.current.reopen(fn(dataRef.current), step);
      dataRef.current = next;
      setData(next);
      // the local draft (the whole document) is written at most every 400 ms, not on every key
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(() => {
        if (dirtyRef.current) writeDraft(projectId, { baseVersion: versionRef.current, data: dataRef.current, at: new Date().toISOString() });
      }, 400);
      dirtyRef.current = true;
      setStatus("dirty");
      schedule();
    },
    [projectId, readOnly, schedule],
  );

  /** Replace the whole document and save it immediately as a new version. */
  const commit = useCallback(
    async (next: T, kind: VersionKind, note: string | null) => {
      // an explicit save (restoring a version) ends the hold
      const v = await save(kind, note, next);
      if (v && holdRef.current) {
        holdRef.current = false;
        setHeld(false);
      }
      return v;
    },
    [save],
  );

  /** Flush pending edits before something depends on the saved version (AI jobs, hand-off). */
  const flush = useCallback(async () => {
    if (holdRef.current) return false;
    while (savingRef.current) await savingRef.current;
    if (dirtyRef.current) return save();
    return status !== "conflict";
  }, [save, status]);

  const resolveConflict = useCallback(
    async (choice: "load_latest" | "keep_mine") => {
      const sb = supabaseBrowser();
      const { data: p } = await sb.from("projects").select("current_version").eq("id", projectId).single();
      const latest = p?.current_version as number;
      if (choice === "load_latest") {
        const { data: v } = await sb
          .from("project_versions")
          .select("data")
          .eq("project_id", projectId)
          .eq("version", latest)
          .single();
        // keep mine in the single draft slot so it can still be recovered
        writeDraft(projectId, { baseVersion: versionRef.current, data: dataRef.current, at: new Date().toISOString() });
        const latestData = opsRef.current.parse(v?.data);
        dataRef.current = latestData;
        versionRef.current = latest;
        setData(latestData);
        setVersion(latest);
        dirtyRef.current = false;
        setConflict(null);
        setStatus("saved");
      } else {
        versionRef.current = latest;
        setVersion(latest);
        setConflict(null);
        await save("save", `v${latest} 이후 충돌 — 내 변경으로 저장`);
      }
    },
    [projectId, save],
  );

  const restoreDraft = useCallback(
    (accept: boolean) => {
      if (accept && pendingDraft) {
        dataRef.current = pendingDraft.data;
        setData(pendingDraft.data);
        dirtyRef.current = true;
        setStatus("dirty");
        void save("save", "브라우저에 남은 변경 복원");
      } else {
        writeDraft(projectId, null);
      }
      setPendingDraft(null);
    },
    [pendingDraft, projectId, save],
  );

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  // one object per change (not per render), so the editor context below is not rebuilt on every render
  return useMemo(
    () => ({ data, version, status, error, conflict, pendingDraft, held, edit, commit, flush, save, resolveConflict, restoreDraft }),
    [data, version, status, error, conflict, pendingDraft, held, edit, commit, flush, save, resolveConflict, restoreDraft],
  );
}

const SCENE_OPS = { parse: parseProjectData, reopen: reopenFrom };
/** The scene tool's document (the original editor). */
export function useProjectDoc(projectId: string, initial: { data: ProjectData; version: number }, readOnly: boolean, hold = false) {
  return useDoc<ProjectData, StepIndex>(projectId, initial, readOnly, hold, SCENE_OPS);
}

export type ProjectDoc = ReturnType<typeof useProjectDoc>;
export type Doc<T, S = number> = ReturnType<typeof useDoc<T, S>>;
