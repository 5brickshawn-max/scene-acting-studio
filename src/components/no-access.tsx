import Link from "next/link";
import { SignOutButton } from "./sign-out-button";

/**
 * Why the work area cannot open. `down`: Supabase (sign-in and data) did not answer — the account is fine;
 * no email: not signed in; otherwise the signed-in account is not in a team yet.
 */
export function NoAccess({ email, down = false }: { email: string | null; down?: boolean }) {
  if (down)
    return (
      <main className="min-h-screen grid place-items-center px-4">
        <div className="card p-8 max-w-md space-y-3">
          <h1 className="text-xl font-bold">서버에 연결하지 못했습니다</h1>
          <p className="text-muted">
            로그인·데이터 서버(Supabase)가 지금 응답하지 않습니다. 계정이나 권한 문제는 아닙니다. 잠시 후 새로고침해 보세요.
          </p>
          <p className="text-[13px] text-muted">
            계속되면 관리자가 Supabase 대시보드에서 프로젝트가 일시정지(Paused)되지 않았는지 확인하세요. 무료 요금제는 한동안 쓰지 않으면 자동으로
            멈춥니다.
          </p>
          {/* an empty href reloads this same page */}
          <a className="btn btn-dark btn-sm w-full" href="">
            새로고침
          </a>
        </div>
      </main>
    );
  if (!email)
    return (
      <main className="min-h-screen grid place-items-center px-4">
        <div className="card p-8 max-w-md space-y-3">
          <h1 className="text-xl font-bold">로그인이 필요합니다</h1>
          <p className="text-muted">로그인이 만료되었거나 확인되지 않았습니다. 다시 로그인하세요.</p>
          <Link className="btn btn-dark btn-sm w-full" href="/login">
            로그인
          </Link>
        </div>
      </main>
    );
  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="card p-8 max-w-md space-y-3">
        <h1 className="text-xl font-bold">작업함 접근 권한이 없습니다</h1>
        <p className="text-muted">
          <strong className="text-ink">{email}</strong> 계정은 아직 팀에 등록되지 않았습니다. 관리자에게 이 이메일을
          등록해 달라고 요청하세요. 등록되면 다시 로그인하면 됩니다.
        </p>
        <SignOutButton />
      </div>
    </main>
  );
}
