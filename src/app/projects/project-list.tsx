"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { FORMATS, FORMAT_DEFAULTS, FORMAT_HELP, FORMAT_LABEL, STAGES, STAGE_LABEL, createSeries, fmtSeconds, type Format } from "@/lib/series/model";

export type ProjectRow = {
  id: string;
  name: string;
  status: "active" | "archived" | "trashed";
  current_version: number;
  current_step: number;
  approved_through: number;
  thumbnail_asset_id: string | null;
  updated_at: string;
  thumbUrl: string | null;
  /** a series, one of its episodes, its scenario text, or a scene of the earlier scene-acting tool */
  docKind: "series" | "episode" | "source" | "scene";
  /** 회차: the work this document is an episode of (its first episode's id), and its number */
  workId: string;
  number: number;
};

const TABS = [
  { key: "active", label: "작업 중" },
  { key: "archived", label: "보관함" },
  { key: "trashed", label: "휴지통" },
] as const;

const fmt = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

export function ProjectList({ projects, workspaceId, canEdit }: { projects: ProjectRow[]; workspaceId: string; canEdit: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<ProjectRow["status"]>("active");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  const series = useMemo(() => projects.filter((p) => p.docKind === "series"), [projects]);
  // the earlier tool's scenes: no longer made, still there to open
  const scenes = useMemo(() => projects.filter((p) => p.docKind === "scene" && p.status === "active"), [projects]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, new Set(series.filter((p) => p.status === t.key).map((p) => p.workId)).size])), [series]);
  // a work is its episodes: the rows of one work are shown together, named after its first episode
  const works = useMemo(() => {
    const groups = new Map<string, ProjectRow[]>();
    for (const p of series.filter((x) => x.status === tab)) groups.set(p.workId, [...(groups.get(p.workId) ?? []), p]);
    return [...groups.values()].map((eps) => {
      const sorted = [...eps].sort((a, b) => a.number - b.number);
      const head = sorted.find((p) => p.id === p.workId) ?? sorted[0];
      return { head, eps: sorted, name: head.id === head.workId ? head.name : head.name.replace(/\s*\d+화$/, ""), updated: eps.reduce((t, p) => (p.updated_at > t ? p.updated_at : t), "") };
    });
  }, [series, tab]);
  const visible = works.filter((w) => w.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => (a.updated < b.updated ? 1 : -1));

  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<Format>("shorts");

  async function create() {
    const name = title.trim();
    if (!name) return;
    setBusy(true);
    setError(null);
    const { data, error } = await supabaseBrowser().rpc("create_project", { p_workspace_id: workspaceId, p_name: name, p_data: createSeries(name, format, { episodeCount: 1 }) });
    setBusy(false);
    if (error) return setError("작품을 만들지 못했습니다: " + error.message);
    router.push(`/projects/${data}`);
  }

  async function setStatus(ids: string[], status: ProjectRow["status"]) {
    const { error } = await supabaseBrowser().from("projects").update({ status }).in("id", ids);
    if (error) return setError(error.message);
    router.refresh();
  }

  async function rename(id: string) {
    const name = newName.trim();
    if (!name) return;
    const { error } = await supabaseBrowser().rpc("rename_project", { p_project_id: id, p_name: name });
    if (error) return setError("이름을 바꾸지 못했습니다: " + error.message);
    setRenaming(null);
    router.refresh();
  }

  const def = FORMAT_DEFAULTS[format];
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">작품</h1>
          <p className="text-muted">
            아이디어 한 줄이나 시나리오에서 시작해 애니메이션을 회차 단위로 만듭니다. 회차 하나가 기획부터 편집·내보내기까지 모두 갖습니다. 단계마다 AI가 초안을 내고, 팀이 고르고 고쳐 승인합니다. 저장할 때마다 버전이 쌓입니다.
          </p>
        </div>
        {canEdit && !creating && (
          <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={busy}>
            + 새 작품
          </button>
        )}
      </div>

      {canEdit && creating && (
        <form
          className="card p-4 space-y-4"
          aria-label="새 작품 만들기"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="block max-w-xl">
            <span className="field-label">작품 제목</span>
            <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 하나와 몰리 (나중에 바꿀 수 있습니다)" />
          </label>
          <div role="group" aria-label="형식">
            <div className="field-label">형식</div>
            <div className="grid gap-3 sm:grid-cols-2">
              {FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={format === f}
                  onClick={() => setFormat(f)}
                  className={`text-left rounded-xl border p-3 ${format === f ? "border-accent bg-[#fff1e8]" : "border-line bg-white"}`}
                >
                  <div className="font-semibold">{FORMAT_LABEL[f]}</div>
                  <div className="text-sm text-muted">{FORMAT_HELP[f]}</div>
                </button>
              ))}
            </div>
            <p className="field-help">
              1화부터 시작합니다(기본 길이 {fmtSeconds(def.episodeSeconds)}, 나중에 바꿀 수 있습니다). 회차는 기획부터 편집까지 각자 따로 갖고, 다음 회차는 작품 안에서 ‘+ 회차’로 더합니다. 시나리오 파일은 첫 단계에서 올립니다.
            </p>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>
              {busy ? "만드는 중…" : "만들기"}
            </button>
            <button type="button" className="btn" onClick={() => setCreating(false)}>
              취소
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="seg" role="group" aria-label="작품 상태">
          {TABS.map((t) => (
            <button key={t.key} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label} <span className="opacity-70">{counts[t.key]}</span>
            </button>
          ))}
        </div>
        <input className="input max-w-xs" placeholder="제목으로 검색" aria-label="작품 제목 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {error && <p className="notice notice-error" role="alert">{error}</p>}

      {visible.length === 0 ? (
        <div className="card p-10 text-center text-muted">{tab === "active" ? "아직 작품이 없습니다. ‘새 작품’으로 시작하세요." : "비어 있습니다."}</div>
      ) : (
        <ul className="card divide-y divide-line">
          {visible.map((w) => {
            const p = w.head;
            const ids = w.eps.map((x) => x.id);
            return (
              <li key={p.workId} className="flex flex-wrap items-center gap-4 p-4">
                <div className="flex-1 min-w-[220px]">
                  {renaming === p.id ? (
                    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void rename(p.id); }}>
                      <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus aria-label="새 제목" />
                      <button className="btn btn-sm" type="submit">저장</button>
                      <button className="btn btn-sm btn-ghost" type="button" onClick={() => setRenaming(null)}>취소</button>
                    </form>
                  ) : (
                    <Link href={`/projects/${p.id}`} className="font-semibold text-[17px] hover:underline">
                      {w.name}
                    </Link>
                  )}
                  <div className="text-sm text-muted flex flex-wrap gap-x-3">
                    <span>회차 {w.eps.length}개</span>
                    <span>{fmt.format(new Date(w.updated))}</span>
                  </div>
                </div>
                <ul className="flex flex-wrap gap-1.5" aria-label={`${w.name}의 회차`}>
                  {w.eps.map((x) => {
                    const done = Math.min(STAGES.length, x.approved_through + 1);
                    return (
                      <li key={x.id}>
                        <Link href={`/projects/${x.id}`} className="pill hover:border-accent" title={done >= STAGES.length ? "기획 승인 완료" : `기획 ${done}/${STAGES.length} · 다음: ${STAGE_LABEL[STAGES[done]]}`}>
                          {x.number}화 <span className="text-muted font-normal">{done >= STAGES.length ? "제작" : `기획 ${done}/${STAGES.length}`}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    {p.status === "active" ? (
                      <>
                        <button className="btn btn-sm" onClick={() => { setRenaming(p.id); setNewName(p.name); }}>제목 변경</button>
                        <button className="btn btn-sm" onClick={() => setStatus(ids, "archived")}>보관</button>
                        <button className="btn btn-sm btn-danger" onClick={() => setStatus(ids, "trashed")}>휴지통</button>
                      </>
                    ) : (
                      <button className="btn btn-sm" onClick={() => setStatus(ids, "active")}>작업 중으로 복원</button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {scenes.length > 0 && (
        <details className="card p-4">
          <summary className="cursor-pointer font-semibold">이전 방식의 장면 작업 {scenes.length}개</summary>
          <p className="field-help mt-2">
            시리즈 제작으로 바뀌기 전에 만든 장면(Scene Acting) 작업입니다. 새로 만들 수는 없고, 열어 보거나 정리할 수 있습니다. 이 도구의 컷 설계·영상 생성은 앞으로 시리즈의 스토리보드·영상 단계로 옮겨 옵니다.
          </p>
          <ul className="divide-y divide-line mt-2">
            {scenes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
                <Link href={`/projects/${p.id}`} className="flex-1 min-w-[200px] hover:underline">
                  {p.name}
                </Link>
                <span className="text-sm text-muted">{fmt.format(new Date(p.updated_at))}</span>
                {canEdit && <button className="btn btn-sm" onClick={() => setStatus([p.id], "archived")}>보관</button>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
