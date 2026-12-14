import { describe, expect, it } from "vitest";
import { classifyStudyQuestion, studySystemPrompt, studyUserPrompt, STUDY_DOCUMENT_PROMPT_BUDGET } from "@/lib/study";

describe("study question routing", () => {
  it("keeps project, resume, and document questions off the web", () => {
    expect(classifyStudyQuestion("How does Siftline ground its briefings?")).toBe("grounded");
    expect(classifyStudyQuestion("How is the Premier League Predictor ensemble weighted?")).toBe("grounded");
    expect(classifyStudyQuestion("Who won the Premier League this season?")).toBe("general");
    expect(classifyStudyQuestion("How does BuildWise decide a parcel is ambiguous?")).toBe("grounded");
    expect(classifyStudyQuestion("What does my resume say about Python?")).toBe("grounded");
    expect(classifyStudyQuestion("What should a resume include?")).toBe("general");
    expect(classifyStudyQuestion("Did I use LightGBM?")).toBe("grounded");
    expect(classifyStudyQuestion("How do I learn SQL?")).toBe("general");
    expect(classifyStudyQuestion("Summarize Kidus_AI_engineer_intern", ["Kidus_AI_engineer_intern"])).toBe("grounded");
    expect(classifyStudyQuestion("What is a footnote?", ["note"])).toBe("general");
    expect(classifyStudyQuestion("What is in the note?", ["note"])).toBe("grounded");
  });

  it("sends concepts, companies, and news to web search", () => {
    expect(classifyStudyQuestion("What is retrieval-augmented generation?")).toBe("general");
    expect(classifyStudyQuestion("What is new at Anthropic this week?")).toBe("general");
    expect(classifyStudyQuestion("What does Stripe look for in an intern?")).toBe("general");
  });

  it("tells a grounded answer to stay in the sources and a general answer to search", () => {
    const grounded = studySystemPrompt("grounded");
    const general = studySystemPrompt("general");
    expect(grounded).toMatch(/Never invent metrics/);
    expect(grounded).toMatch(/Do not use the web/);
    expect(grounded).not.toMatch(/Call the web search tool/);
    expect(general).toMatch(/Call the web search tool/);
    expect(general).toMatch(/Do not use web search to look up the candidate's projects/);
    expect(general).toMatch(/generic internship-advice ending/);
    expect(grounded).toMatch(/generic internship-advice ending/);
  });

  it("includes every knowledge base and stored document, and caps document text", () => {
    const prompt = studyUserPrompt({
      knowledge: [
        { name: "Siftline", text: "web_search_20250305" },
        { name: "Premier League Predictor", text: "Dixon-Coles" },
        { name: "BuildWise", text: "PARCEL_IDENTITY_VERIFICATION_REQUIRED" },
      ],
      documents: [{ name: "Kidus_AI_engineer_intern", text: "Built a grounded news reader." }, { name: "Huge", text: "x".repeat(STUDY_DOCUMENT_PROMPT_BUDGET + 50) }],
      turns: [
        { role: "user", content: "What did I build?" },
        { role: "assistant", content: "A news reader." },
        { role: "user", content: "Where?" },
      ],
    });
    expect(prompt).toContain("=== KNOWLEDGE BASE: Siftline ===");
    expect(prompt).toContain("web_search_20250305");
    expect(prompt).toContain("Dixon-Coles");
    expect(prompt).toContain("PARCEL_IDENTITY_VERIFICATION_REQUIRED");
    expect(prompt).toContain("=== STORED DOCUMENT: Kidus_AI_engineer_intern ===");
    expect(prompt).toContain("Built a grounded news reader.");
    expect(prompt).toContain("(Truncated.)");
    expect(prompt).toContain("Candidate: Where?");
    expect(prompt.length).toBeLessThan(STUDY_DOCUMENT_PROMPT_BUDGET + 5_000);
  });
});
