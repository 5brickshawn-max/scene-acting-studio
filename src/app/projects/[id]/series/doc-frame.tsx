"use client";
import Link from "next/link";
import type { SaveStatus } from "../use-project-doc";

const STATUS: Record<SaveStatus, { label: string; cls: string }> = {
  saved: { label: "저장됨", cls: "pill-ok" },
  dirty: { label: "저장 대기", cls: "" },
  saving: { label: "저장 중…", cls: "" },
  conflict: { label: "저장 충돌", cls: "pill-err" },
  error: { label: "저장 실패", cls: "pill-err" },
};

/** The sticky top bar of a series or episode document. */
export function DocHeader(props: {
  back: { href: string; label: string };
  title: string;
  sub: string;
  status: SaveStatus;
  version: number;
  running: number;
  readOnly: boolean;
  onHistory: () => void;
  children?: React.ReactNode;
}) {
  const st = STATUS[props.status];
  return (
    <header className="sticky top-0 z-20 bg-white border-b border-line">
      <div className="mx-auto max-w-[1500px] px-4 sm:px-6 py-2 min-h-16 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link href={props.back.href} className="btn btn-sm btn-ghost">{props.back.label}</Link>
        <div className="flex-1 min-w-[160px]">
          <h1 className="font-bold text-lg truncate">{props.title}</h1>
          <div className="text-[13px] text-muted truncate">{props.sub}</div>
        </div>
        <div className="flex items-center gap-2" aria-live="polite">
          <span className={`pill ${st.cls}`}>{st.label} · v{props.version}</span>
          {props.running > 0 && <span className="pill pill-accent">AI 작업 {props.running}개 진행 중</span>}
          {props.readOnly && <span className="pill">읽기 전용(검토자)</span>}
        </div>
        {props.children}
        <button className="btn btn-sm" onClick={props.onHistory}>버전 기록</button>
      </div>
    </header>
  );
}

type NoticeDoc = {
  held: boolean;
  version: number;
  status: SaveStatus;
  error: string | null;
  conflict: { latestVersion: number } | null;
  pendingDraft: { at: string; baseVersion: number } | null;
  restoreDraft: (accept: boolean) => void;
  resolveConflict: (choice: "load_latest" | "keep_mine") => Promise<void>;
  save: () => Promise<unknown>;
};

/** Saving trouble, said where the team is working: unreadable data, a draft left in the browser, a conflict. */
export function DocNotices({ doc, what }: { doc: NoticeDoc; what: string }) {
  return (
    <>
      {doc.held && (
        <p className="notice notice-error" role="alert">
          저장된 내용(v{doc.version})을 읽지 못해 빈 {what}(으)로 열었습니다. 실제 내용을 덮어쓰지 않도록 <strong>자동 저장과 AI 요청을 멈췄습니다</strong>. ‘버전 기록’에서 이전 버전으로 되돌리면 정상으로 돌아갑니다.
        </p>
      )}
      {doc.pendingDraft && (
        <div className="notice notice-warn flex flex-wrap items-center gap-3" role="alert">
          <span className="flex-1">
            이 브라우저에 저장되지 않은 변경이 있습니다 ({new Date(doc.pendingDraft.at).toLocaleString("ko-KR")}, v{doc.pendingDraft.baseVersion} 기준).
            {doc.pendingDraft.baseVersion < doc.version && " 그 뒤에 저장된 내용이 있어, 복원하면 최신 내용을 덮어씁니다(이전 내용은 버전 기록에 남습니다)."}
          </span>
          <button className="btn btn-sm" onClick={() => doc.restoreDraft(true)}>복원해서 저장</button>
          <button className="btn btn-sm btn-ghost" onClick={() => doc.restoreDraft(false)}>버리기</button>
        </div>
      )}
      {doc.conflict && (
        <div className="notice notice-error flex flex-wrap items-center gap-3" role="alert">
          <span className="flex-1">다른 팀원이 먼저 저장했습니다 (v{doc.conflict.latestVersion}). 어떤 내용을 남길지 고르세요. 어느 쪽을 골라도 다른 쪽은 기록에 남습니다.</span>
          <button className="btn btn-sm" onClick={() => doc.resolveConflict("load_latest")}>최신본 불러오기</button>
          <button className="btn btn-sm btn-primary" onClick={() => doc.resolveConflict("keep_mine")}>내 변경으로 저장</button>
        </div>
      )}
      {doc.status === "error" && doc.error && (
        <p className="notice notice-error">
          저장하지 못했습니다: {doc.error} <button className="btn btn-sm ml-2" onClick={() => doc.save()}>다시 시도</button>
        </p>
      )}
    </>
  );
}
