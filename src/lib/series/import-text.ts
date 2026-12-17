/**
 * The text of an uploaded scenario file (server only): plain text as it is, a Word file from its document XML,
 * a PDF through pdf.js. Hangul (.hwp) files are not read — the team saves them as PDF or DOCX first.
 */
import { strFromU8, unzipSync } from "fflate";
import { MAX_SOURCE_CHARS } from "./model";

export const IMPORT_MAX_BYTES = 4 * 1024 * 1024;
export const IMPORT_TYPES_HELP = "PDF · DOCX · TXT (4MB까지)";

const tidy = (t: string) =>
  t
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Word: paragraphs (<w:p>) become lines, tabs and line breaks are kept, everything else is text runs. */
export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("Word 문서에서 본문을 찾지 못했습니다.");
  const text = strFromU8(xml)
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:(br|cr)\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
  return tidy(text);
}

export async function fileText(name: string, bytes: Uint8Array): Promise<{ text: string; truncated: boolean }> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  let text: string;
  if (ext === "pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const out = await extractText(pdf, { mergePages: true });
    text = tidy(Array.isArray(out.text) ? out.text.join("\n\n") : out.text);
    if (!text) throw new Error("이 PDF에는 읽을 수 있는 글자가 없습니다(스캔한 그림일 수 있습니다). 글자가 들어 있는 PDF나 DOCX·TXT로 올려 주세요.");
  } else if (ext === "docx") {
    text = docxText(bytes);
  } else if (ext === "txt" || ext === "md" || ext === "fountain") {
    text = tidy(new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, ""));
  } else {
    throw new Error("PDF · DOCX · TXT 파일만 읽을 수 있습니다. 한글(.hwp) 파일은 PDF나 DOCX로 저장해 올려 주세요.");
  }
  if (!text) throw new Error("파일에 글이 없습니다.");
  return { text: text.slice(0, MAX_SOURCE_CHARS), truncated: text.length > MAX_SOURCE_CHARS };
}
