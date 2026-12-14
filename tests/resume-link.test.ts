import { describe, expect, it } from "vitest";
import { extractResumeText } from "@/lib/resume-pdf";
import { groundAnalysis, inventedMetric, resumeSupportsLine } from "@/lib/role";
import {
  MAX_RESUME_BYTES,
  ResumeLinkError,
  downloadResumePdf,
  isBlockedHostname,
  resumeFetchUrl,
} from "@/lib/resume-link";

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

const FILE_ID = "1AbCdEfGhIjKlMnOpQrStUv";

describe("resume links", () => {
  it("converts a public Google Drive file link into a download URL", () => {
    expect(resumeFetchUrl(`https://drive.google.com/file/d/${FILE_ID}/view?usp=sharing`)).toBe(
      `https://drive.google.com/uc?export=download&id=${FILE_ID}`,
    );
    expect(resumeFetchUrl(`https://drive.google.com/open?id=${FILE_ID}`)).toBe(
      `https://drive.google.com/uc?export=download&id=${FILE_ID}`,
    );
    expect(resumeFetchUrl(`https://www.drive.google.com/uc?id=${FILE_ID}&export=download`)).toBe(
      `https://drive.google.com/uc?export=download&id=${FILE_ID}`,
    );
    expect(resumeFetchUrl(`https://docs.google.com/document/d/${FILE_ID}/edit?usp=sharing`)).toBe(
      `https://docs.google.com/document/d/${FILE_ID}/export?format=pdf`,
    );
  });

  it("rejects non-http(s) URLs and private hosts", () => {
    expect(() => resumeFetchUrl("file:///tmp/resume.pdf")).toThrow(/http and https/);
    expect(() => resumeFetchUrl("javascript:alert(1)")).toThrow(ResumeLinkError);
    expect(() => resumeFetchUrl("ftp://example.com/resume.pdf")).toThrow(/http and https/);
    expect(() => resumeFetchUrl("not a url")).toThrow(/not a valid URL/);
    expect(() => resumeFetchUrl("http://localhost/resume.pdf")).toThrow(/private/);
    expect(() => resumeFetchUrl("https://127.0.0.1/resume.pdf")).toThrow(/private/);
    expect(() => resumeFetchUrl("http://10.0.0.5/resume.pdf")).toThrow(/private/);
    expect(() => resumeFetchUrl("http://192.168.1.9/resume.pdf")).toThrow(/private/);
    expect(() => resumeFetchUrl("http://169.254.169.254/latest/meta-data")).toThrow(/private/);
    expect(() => resumeFetchUrl("https://user:secret@example.com/resume.pdf")).toThrow(/password/);
    expect(isBlockedHostname("metadata.google.internal")).toBe(true);
    expect(resumeFetchUrl("https://example.com/resume.pdf")).toBe("https://example.com/resume.pdf");
  });

  it("refuses a download that resolves privately, exceeds the size cap, or is not a public PDF", async () => {
    const fetchCalls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      fetchCalls.push(String(input));
      const body = new Uint8Array(MAX_RESUME_BYTES + 1);
      return new Response(body, { status: 200 });
    };
    await expect(
      downloadResumePdf("https://example.com/resume.pdf", {
        fetch: fetchImpl,
        lookup: async () => ["127.0.0.1"],
      }),
    ).rejects.toThrow(/private/);
    expect(fetchCalls).toEqual([]);

    await expect(
      downloadResumePdf(`https://drive.google.com/file/d/${FILE_ID}/view`, {
        fetch: fetchImpl,
        lookup: async () => ["142.250.190.14"],
      }),
    ).rejects.toThrow(/too large/);
    expect(fetchCalls).toEqual([`https://drive.google.com/uc?export=download&id=${FILE_ID}`]);

    await expect(
      downloadResumePdf("https://example.com/private", {
        lookup: async () => ["93.184.216.34"],
        fetch: async () => new Response("<html>accounts.google.com/ServiceLogin</html>", { status: 200, headers: { "content-type": "text/html" } }),
      }),
    ).rejects.toThrow(/isn't public/);

    const urls: string[] = [];
    const pdf = pdfWithText("Built a Next.js news reader with grounded briefings.");
    const bytes = await downloadResumePdf(`https://drive.google.com/file/d/${FILE_ID}/view`, {
      lookup: async () => ["142.250.190.14"],
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        if (!url.includes("confirm=")) {
          return new Response(`<a href="/uc?export=download&amp;confirm=t&amp;id=${FILE_ID}">ok</a>`, {
            status: 200,
            headers: { "content-type": "text/html" },
          });
        }
        const body = new ArrayBuffer(pdf.byteLength);
        new Uint8Array(body).set(pdf);
        return new Response(body, { status: 200, headers: { "content-type": "application/pdf" } });
      },
    });
    expect(urls[1]).toContain(`confirm=t`);
    expect(urls[1]).toContain(FILE_ID);
    expect(Buffer.from(bytes.subarray(0, 4)).toString()).toBe("%PDF");

    await expect(
      downloadResumePdf("https://example.com/resume.pdf", {
        lookup: async () => ["93.184.216.34"],
        fetch: async () => new Response(null, { status: 302, headers: { location: "file:///etc/passwd" } }),
      }),
    ).rejects.toThrow(/http and https/);
  });

  it("reads text from an uploaded PDF and rejects a file that is not a PDF", async () => {
    const text = await extractResumeText(pdfWithText("Built a Next.js news reader with grounded briefings."));
    expect(text).toContain("Next.js news reader");
    await expect(extractResumeText(new TextEncoder().encode("hello"))).rejects.toThrow(/not a PDF/);
  });
});

describe("resume grounding", () => {
  const resume = "Built a Next.js news reader at Siftline. Cut archive search latency by 40% with a local index.";

  it("accepts a resume line and rejects a metric the resume does not state", () => {
    expect(resumeSupportsLine(resume, "Built a Next.js news reader at Siftline")).toBe(true);
    expect(resumeSupportsLine(resume, "Led a team of 12")).toBe(false);
    expect(inventedMetric("Cut latency by 40%", resume)).toBeNull();
    expect(inventedMetric("Improved accuracy to 99%", resume)).toBe("99%");
  });

  it("drops rewritten bullets that invent numbers", () => {
    const grounded = groundAnalysis(
      {
        company: "Acme",
        role: "Intern",
        roleType: "AI intern",
        keySkills: ["Next.js"],
        emphasis: ["ownership"],
        likelyQuestionThemes: ["projects"],
        projectAngles: [],
        matchScore: 140,
        covered: [
          { requirement: "Next.js", resumeLine: "Built a Next.js news reader at Siftline" },
          { requirement: "Leadership", resumeLine: "Managed a team of twelve engineers" },
        ],
        rewrittenBullets: [
          "Built a Next.js news reader at Siftline.",
          "Cut archive search latency by 40% with a local index.",
          "Raised click-through by 99% after a redesign.",
          "Shipped the reader to production.",
        ],
      },
      resume,
    );
    expect(grounded.analysis.matchScore).toBe(100);
    expect(grounded.analysis.covered).toHaveLength(1);
    expect(grounded.analysis.rewrittenBullets).toEqual([
      "Built a Next.js news reader at Siftline.",
      "Cut archive search latency by 40% with a local index.",
      "Shipped the reader to production.",
    ]);
    expect(grounded.ok).toBe(false);
  });
});
