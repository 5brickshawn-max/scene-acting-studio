import { NextResponse, type NextRequest } from "next/server";
import { canEdit, getCtx } from "@/lib/auth";
import { IMPORT_MAX_BYTES, fileText } from "@/lib/series/import-text";

export const maxDuration = 60;

/** A scenario file → its text. Nothing is stored here; the browser saves the text as the series' source document. */
export async function POST(req: NextRequest) {
  const { ctx } = await getCtx();
  if (!ctx || !canEdit(ctx.role)) return NextResponse.json({ error: "권한이 없습니다." }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "파일이 없습니다." }, { status: 400 });
  if (file.size > IMPORT_MAX_BYTES) return NextResponse.json({ error: "파일이 4MB를 넘습니다. 글만 남긴 PDF나 TXT로 올려 주세요." }, { status: 413 });
  try {
    const out = await fileText(file.name, new Uint8Array(await file.arrayBuffer()));
    return NextResponse.json({ ...out, fileName: file.name });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "파일을 읽지 못했습니다." }, { status: 400 });
  }
}
