import "server-only";
import { all, one, run } from "./db";
import { extractResumeText } from "./resume-pdf";
import { MAX_RESUME_BYTES, ResumeLinkError, downloadResumePdf, resumeFetchUrl, type ResumeFetchDeps } from "./resume-link";

export const MAX_STUDY_DOCUMENTS = 8;

export interface StudyDocumentSummary {
  id: string;
  name: string;
  kind: "upload" | "link";
  chars: number;
  preview: string;
  updatedAt: number;
}

interface StudyDocumentRow {
  id: string;
  name: string;
  kind: string;
  text: string;
  updated_at: number;
}

function cleanName(name: string, fallback: string): string {
  const cleaned = name.replace(/[\u0000-\u001f]/g, " ").replace(/[/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || fallback;
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 280 ? `${flat.slice(0, 277)}…` : flat;
}

function summarize(row: StudyDocumentRow): StudyDocumentSummary {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind === "link" ? "link" : "upload",
    chars: row.text.length,
    preview: preview(row.text),
    updatedAt: Number(row.updated_at),
  };
}

async function assertRoom(locator: string) {
  const existing = await one<{ id: string }>("SELECT id FROM study_documents WHERE locator = ?", [locator]);
  if (existing) return;
  const count = await one<{ n: number }>("SELECT COUNT(*) AS n FROM study_documents");
  if (Number(count?.n ?? 0) >= MAX_STUDY_DOCUMENTS) {
    throw new ResumeLinkError(`You already have ${MAX_STUDY_DOCUMENTS} documents. Remove one before adding another.`);
  }
}

async function save(locator: string, kind: "upload" | "link", name: string, text: string): Promise<StudyDocumentSummary> {
  const now = Date.now();
  await assertRoom(locator);
  const existing = await one<{ name: string }>("SELECT name FROM study_documents WHERE locator = ?", [locator]);
  const storedName = name === "Public link" && existing?.name ? existing.name : name;
  await run(
    `INSERT INTO study_documents (id, name, kind, locator, text, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(locator) DO UPDATE SET name = excluded.name, kind = excluded.kind, text = excluded.text, updated_at = excluded.updated_at`,
    [crypto.randomUUID(), storedName, kind, locator, text, now, now],
  );
  const row = await one<StudyDocumentRow>("SELECT id, name, kind, text, updated_at FROM study_documents WHERE locator = ?", [locator]);
  if (!row) throw new ResumeLinkError("Couldn't store that document.");
  return summarize(row);
}

export async function listStudyDocuments(): Promise<StudyDocumentSummary[]> {
  const rows = await all<StudyDocumentRow>("SELECT id, name, kind, text, updated_at FROM study_documents ORDER BY updated_at DESC");
  return rows.map(summarize);
}

export async function listStudyDocumentTexts(): Promise<{ name: string; text: string }[]> {
  const rows = await all<{ name: string; text: string }>("SELECT name, text FROM study_documents ORDER BY updated_at DESC");
  return rows.map((row) => ({ name: row.name, text: row.text }));
}

export async function deleteStudyDocument(id: string): Promise<void> {
  await run("DELETE FROM study_documents WHERE id = ?", [id]);
}

export async function addStudyPdf(file: { filename: string; bytes: Uint8Array }, displayName?: string): Promise<StudyDocumentSummary> {
  if (file.bytes.byteLength > MAX_RESUME_BYTES) {
    throw new ResumeLinkError(`That file is too large. The limit is ${Math.round(MAX_RESUME_BYTES / (1024 * 1024))} MB.`);
  }
  const text = await extractResumeText(file.bytes);
  const filename = cleanName(file.filename, "document.pdf");
  const name = cleanName(displayName ?? "", filename);
  return save(`upload:${filename.toLowerCase()}`, "upload", name, text);
}

/** Download a public PDF, including a Drive file link set to anyone with the link. */
export async function addStudyLink(url: string, displayName?: string, deps?: ResumeFetchDeps): Promise<StudyDocumentSummary> {
  const canonical = resumeFetchUrl(url);
  const text = await extractResumeText(await downloadResumePdf(url, deps));
  const name = cleanName(displayName ?? "", "Public link");
  return save(canonical, "link", name, text);
}
