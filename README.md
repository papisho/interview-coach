# Interview Coach

A private, adaptive practice site for AI engineering and AI forward-deployed engineer (FDE) internship interviews. It teaches three of my projects inside out (**Siftline**, **Premier League Predictor**, **BuildWise**), drills them with spaced repetition and adaptive quizzes, and runs voice mock interviews with an AI interviewer called **Marlowe**.

## What's inside

| Section | What it does |
|---|---|
| **Lessons** (per project) | Units with an AI-written technical deep-dive, the recruiter's view, likely questions with answer frameworks and strong sample answers, and graded check questions. The deep-dive adapts: remedial when you struggle, a short refresher once you've mastered it. Includes "Explain simpler / analogy / examples / go deeper" and STAR behavioral stories. |
| **Mock Interview** | Marlowe asks questions out loud, you answer by voice (or typing), Marlowe digs deeper on vague answers (up to 2 follow-ups), gives spoken feedback, then moves on. Mini mocks follow every 2 units; the cumulative mock unlocks after all units; the **FDE customer scenario** is a client role-play. Ends with a scorecard. |
| **Quizlet** | FSRS spaced-repetition flashcards (seeded with key facts; every weak answer anywhere becomes a card) plus an adaptive quiz on your weakest topics at ~70% target difficulty. |
| **AI Engineering** | Four levels of common internship interview questions (Foundations → LLM fundamentals → Building LLM apps → Production & FDE). Practise and get graded; **Refresh** generates a new set for that level, de-duplicated against what you've seen. |
| **Dashboard** | Mastery per topic, project and level, streak, due cards, interview trend, FDE skills, and a daily **Focus today** plan from the AI coach. |
| **Target Role** | Paste a job description; questions, lessons, Marlowe and the coach tilt toward that role. |

### How the adaptation works
- Every graded answer updates a per-topic **mastery** score (difficulty-weighted moving average that fades without practice): `lib/adaptive.ts`.
- Quizzes, mock-interview topics, AI Engineering refreshes and lesson depth all read mastery and recent misses.
- Answers scoring under 65% become flashcards automatically: `lib/store.ts` → `recordAttempt`.
- Project facts come only from verified knowledge bases in `content/projects/*/knowledge.md` (written from the repos with file references). The AI is told never to invent project facts.

## Run locally

Requires Node 22+.

```powershell
npm install
Copy-Item .env.example .env.local   # then add GEMINI_API_KEY, or LLM_PROVIDER=anthropic and ANTHROPIC_API_KEY
npm run dev
```

Open http://localhost:3000. Without `APP_PASSWORD` the login is skipped locally. Progress is stored in `.data/coach.db`.

**Voice.** On a laptop, open the app in Microsoft Edge and allow the microphone. Brave on a laptop cannot reach a speech service, so recognition stops instead of retrying, and you can type or edit the answer. The heard text is one editable box: focusing it stops the mic, Continue answering appends after your edit, and Done sends what is in the box. Marlowe speaks with Edge's English Natural or Online voice when the browser has one. Set `GOOGLE_TTS_API_KEY` (Google Cloud Text-to-Speech, free up to 1M characters/month, capped at 900k by default) for browsers that have no natural or neural voice; without a natural voice and without that key, the browser's built-in voice is used.

## Costs

| Service | Plan | Cost |
|---|---|---|
| Gemini API | Free tier (newest stable Flash + Flash-Lite, discovered automatically) | $0. Free-tier prompts may be used by Google to improve its models. |
| Google Cloud TTS | Neural2 free tier, app caps usage below the limit | $0 |
| Speech-to-text | Browser Web Speech API | $0 |
| Turso + Vercel | Free tiers | $0 |

To switch providers, change env vars only:

- `LLM_PROVIDER=anthropic` plus `ANTHROPIC_API_KEY`. `ANTHROPIC_MODEL_SMART` defaults to `claude-sonnet-5-5` (interviews, coach, lessons, AI Engineering, quizzes, target role, and grading that is not a flashcard). `ANTHROPIC_MODEL_FAST` defaults to `claude-haiku-5-5` (flashcard grading and new card wording). If that model errors, the request fails. It is not retried on a smaller model.
- `LLM_PROVIDER=groq` plus `GROQ_API_KEY`, or a paid Gemini key.

## Deploy (Vercel + Turso)

1. Create a Turso database and token.
2. Import this repo in Vercel and set `APP_PASSWORD`, `AUTH_SECRET`, `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, and either `GEMINI_API_KEY` or `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL_SMART` and `ANTHROPIC_MODEL_FAST`). Optionally set `GOOGLE_TTS_API_KEY`. Tables are created automatically on first request.
3. On Vercel the site refuses all access until `APP_PASSWORD` is set.

## Development

```powershell
npm run typecheck
npm test        # unit tests + API integration tests with a fake AI provider and temp DB
npm run build
```

Project map: `app/` pages and API routes · `components/` UI (interview room, flashcards, voice hooks) · `lib/adaptive.ts` mastery logic · `lib/interviewer.ts` Marlowe's state machine · `lib/srs.ts` FSRS · `lib/llm/` provider switch · `lib/prompts.ts` grounding rules · `content/` verified knowledge bases, lesson outlines and the AI Engineering seed bank.
