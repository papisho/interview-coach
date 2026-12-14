import "server-only";
import { extractText } from "unpdf";
import { ResumeLinkError, isPdf } from "./resume-link";

const MIN_CHARS = 40;
const MAX_CHARS = 80_000;

/** Pull text out of a resume PDF. Scans and password-protected files are rejected. */
export async function extractResumeText(bytes: Uint8Array): Promise<string> {
  if (!isPdf(bytes)) throw new ResumeLinkError("That file is not a PDF.");
  try {
    // unpdf destroys a document it opens from bytes once extraction finishes.
    const { text } = await extractText(bytes, { mergePages: true });
    const cleaned = text.replace(/\u0000/g, "").trim();
    if (cleaned.length < MIN_CHARS) {
      throw new ResumeLinkError("Couldn't read enough text from that PDF. If it's a scan, use a text PDF instead.");
    }
    return cleaned.slice(0, MAX_CHARS);
  } catch (err) {
    if (err instanceof ResumeLinkError) throw err;
    const name = err instanceof Error ? err.name : "";
    const message = err instanceof Error ? err.message : "";
    if (name === "PasswordException" || /password/i.test(message)) {
      throw new ResumeLinkError("That PDF is password-protected. Upload a copy without a password.");
    }
    throw new ResumeLinkError("Couldn't read the text in that PDF.");
  }
}
