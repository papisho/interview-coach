import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setProvider } from "@/lib/llm";
import type { LLMRequest } from "@/lib/llm/types";

const dir = mkdtempSync(path.join(tmpdir(), "coach-study-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db").replace(/\\/g, "/")}`;

const FILE_ID = "1AbCdEfGhIjKlMnOpQrStUv";
const calls: LLMRequest[] = [];

function pdfWithText(text: string): Uint8Array {
  const stream = `BT\n/F1 24 Tf\n100 700 Td\n(${text}) Tj\nET\n`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const start = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(body + xref + trailer);
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(() => {
  setProvider({
    name: "fake",
    generate: async (req) => {
      calls.push(req);
      return req.webSearch ? "A general answer.\n\nSources:\n- [Example](https://example.com/concept)" : "From the stored sources.";
    },
  });
});

afterAll(() => setProvider(null));

beforeEach(() => {
  calls.length = 0;
});

describe("study documents", () => {
  it("rejects non-http links and private hosts", async () => {
    const { POST } = await import("@/app/api/study/documents/route");
    for (const url of ["file:///tmp/resume.pdf", "javascript:alert(1)", "ftp://example.com/resume.pdf", "http://127.0.0.1/resume.pdf", "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/resume.pdf"]) {
      const res = await POST(jsonRequest("http://test/api/study/documents", "POST", { url }));
      expect(res.status, url).toBe(400);
      const data = (await res.json()) as { error: string };
      expect(data.error.length).toBeGreaterThan(0);
    }
  });

  it("converts a public Drive file link, stores the text, and keeps a second document", async () => {
    const { addStudyLink, listStudyDocuments } = await import("@/lib/study-docs");
    const urls: string[] = [];
    const first = pdfWithText("Built a Next.js news reader with grounded briefings for the resume.");
    const saved = await addStudyLink(`https://drive.google.com/file/d/${FILE_ID}/view?usp=sharing`, "Kidus_AI_engineer_intern", {
      lookup: async () => ["142.250.190.14"],
      fetch: async (input) => {
        urls.push(String(input));
        const body = new ArrayBuffer(first.byteLength);
        new Uint8Array(body).set(first);
        return new Response(body, { status: 200, headers: { "content-type": "application/pdf" } });
      },
    });
    expect(urls).toEqual([`https://drive.google.com/uc?export=download&id=${FILE_ID}`]);
    expect(saved.name).toBe("Kidus_AI_engineer_intern");
    expect(saved.preview).toContain("Next.js news reader");

    const updated = pdfWithText("Updated resume text about a Next.js news reader with grounded briefings.");
    await addStudyLink(`https://www.drive.google.com/file/d/${FILE_ID}/view`, undefined, {
      lookup: async () => ["142.250.190.14"],
      fetch: async () => {
        const body = new ArrayBuffer(updated.byteLength);
        new Uint8Array(body).set(updated);
        return new Response(body, { status: 200, headers: { "content-type": "application/pdf" } });
      },
    });

    const extra = pdfWithText("Extra notes about a public GIS parcel screening checklist.");
    await addStudyLink("https://example.com/notes.pdf", "Parcel notes", {
      lookup: async () => ["93.184.216.34"],
      fetch: async (input) => {
        expect(String(input)).toBe("https://example.com/notes.pdf");
        const body = new ArrayBuffer(extra.byteLength);
        new Uint8Array(body).set(extra);
        return new Response(body, { status: 200, headers: { "content-type": "application/pdf" } });
      },
    });

    const documents = await listStudyDocuments();
    expect(documents).toHaveLength(2);
    expect(documents.map((document) => document.name).sort()).toEqual(["Kidus_AI_engineer_intern", "Parcel notes"]);
    expect(documents.find((document) => document.name === "Kidus_AI_engineer_intern")?.preview).toMatch(/Updated resume/);
  });

  it("stores an uploaded PDF and replaces the same file name", async () => {
    const { POST, GET, DELETE } = await import("@/app/api/study/documents/route");
    const { listStudyDocuments } = await import("@/lib/study-docs");
    const form = new FormData();
    form.set("name", "Class notes");
    form.set("file", new File([Buffer.from(pdfWithText("Uploaded notes about prompt injection defenses in the news reader."))], "class-notes.pdf", { type: "application/pdf" }));
    const created = await POST(new Request("http://test/api/study/documents", { method: "POST", body: form }));
    expect(created.status).toBe(200);
    const again = new FormData();
    again.set("file", new File([Buffer.from(pdfWithText("Replaced notes about prompt injection defenses in the news reader."))], "class-notes.pdf", { type: "application/pdf" }));
    expect((await POST(new Request("http://test/api/study/documents", { method: "POST", body: again }))).status).toBe(200);

    const listed = (await (await GET()).json()) as { documents: { id: string; name: string; preview: string }[] };
    const notes = listed.documents.filter((document) => document.name === "Class notes" || document.name === "class-notes.pdf");
    expect(notes).toHaveLength(1);
    expect(notes[0].preview).toContain("Replaced notes");

    const removed = await DELETE(jsonRequest("http://test/api/study/documents", "DELETE", { id: notes[0].id }));
    expect(removed.status).toBe(200);
    const after = await listStudyDocuments();
    expect(after.find((document) => document.id === notes[0].id)).toBeUndefined();
  });
});

describe("study chat", () => {
  it("answers project and document questions from stored sources on Sonnet, and searches only for general questions", async () => {
    const { POST } = await import("@/app/api/study/chat/route");
    const { addStudyPdf } = await import("@/lib/study-docs");
    await addStudyPdf(
      {
        filename: "Kidus_AI_engineer_intern.pdf",
        bytes: pdfWithText("Resume line: built a Next.js news reader with grounded briefings."),
      },
      "Kidus_AI_engineer_intern",
    );

    const grounded = await POST(
      jsonRequest("http://test/api/study/chat", "POST", {
        messages: [
          { role: "assistant", content: "Ask about a project or your resume." },
          { role: "user", content: "What does Kidus_AI_engineer_intern say I built?" },
        ],
      }),
    );
    expect(grounded.status).toBe(200);
    const groundedBody = (await grounded.json()) as { reply: string; kind: string };
    expect(groundedBody.kind).toBe("grounded");
    expect(groundedBody.reply).toContain("stored sources");
    expect(calls[0].tier).toBe("smart");
    expect(calls[0].webSearch).toBe(false);
    expect(calls[0].system).toMatch(/Never invent metrics/);
    expect(calls[0].system).toMatch(/Do not use the web/);
    expect(calls[0].prompt).toContain("web_search_20250305");
    expect(calls[0].prompt).toContain("Dixon-Coles");
    expect(calls[0].prompt).toContain("PARCEL_IDENTITY_VERIFICATION_REQUIRED");
    expect(calls[0].prompt).toContain("Resume line: built a Next.js news reader");
    expect(calls[0].prompt).toContain("Candidate: What does Kidus_AI_engineer_intern say I built?");

    const general = await POST(
      jsonRequest("http://test/api/study/chat", "POST", {
        messages: [{ role: "user", content: "What is a hashmap?" }],
      }),
    );
    expect(general.status).toBe(200);
    const generalBody = (await general.json()) as { kind: string; reply: string };
    expect(generalBody.kind).toBe("general");
    expect(generalBody.reply).toContain("https://example.com/concept");
    expect(calls[1].tier).toBe("smart");
    expect(calls[1].webSearch).toBe(true);
    expect(calls[1].system).toMatch(/Call the web search tool/);
    expect(calls[1].system).toMatch(/Do not use web search to look up the candidate's projects/);
    expect(calls[1].prompt).toContain("Dixon-Coles");
    expect(calls[1].prompt).toContain("Resume line: built a Next.js news reader");
  });
});
