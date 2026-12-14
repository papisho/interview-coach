import { NextResponse } from "next/server";
import { z } from "zod";
import { ResumeLinkError } from "@/lib/resume-link";
import { addStudyLink, addStudyPdf, deleteStudyDocument, listStudyDocuments } from "@/lib/study-docs";

const LinkBody = z.object({
  url: z.string().trim().min(1).max(2000),
  name: z.string().trim().max(120).optional(),
});

const DeleteBody = z.object({
  id: z.string().trim().min(1).max(80),
});

export async function GET() {
  return NextResponse.json({ documents: await listStudyDocuments() });
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const name = String(form.get("name") ?? "");
      const file = form.get("file");
      if (file instanceof File && file.size > 0) {
        const saved = await addStudyPdf({ filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, name);
        return NextResponse.json({ document: saved });
      }
      const url = String(form.get("url") ?? "");
      if (url.trim()) {
        const saved = await addStudyLink(url, name);
        return NextResponse.json({ document: saved });
      }
      return NextResponse.json({ error: "Add a PDF or a public link." }, { status: 400 });
    }
    const parsed = LinkBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Paste a public http or https link." }, { status: 400 });
    const saved = await addStudyLink(parsed.data.url, parsed.data.name);
    return NextResponse.json({ document: saved });
  } catch (err) {
    if (err instanceof ResumeLinkError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error(err);
    return NextResponse.json({ error: "Couldn't store that document." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const parsed = DeleteBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Missing document id." }, { status: 400 });
  await deleteStudyDocument(parsed.data.id);
  return NextResponse.json({ ok: true });
}
