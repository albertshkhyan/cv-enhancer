# CV Enhancer

A local web app for tailoring your CV to each job with Claude: edit your CV with a live A4 preview, get job-specific suggestions, track applications, prepare for interviews, and export clean PDFs.

Everything runs on your own computer. Your CV and applications are saved in `data/` (git-ignored); only requests to Claude leave your machine.

## Features

**Editing and export**
- Form editor with a live A4 preview; `**double asterisks**` for bold
- Extra sections: Education, Certifications, Languages or custom
- Export as PDF (text stays selectable for applicant tracking systems) or JSON
- Undo/redo (⌘Z / ⌘⇧Z) with a history list
- One-page check, with **Tighten with Claude** to make the CV fit

**Tailoring with Claude**
- Match score with before/after progress and a quick re-score
- Rewrites for the headline, summary, bullets, projects and achievements: edit before applying, or apply all
- Missing keywords, skills to add and a recommended skills order
- Claude asks you questions (e.g. "Have you used GraphQL in production?") and uses your answers truthfully
- CV review highlights in the preview: strong match, nice to have, recommend removing
- Cover letters in the same visual style as the CV

**Job search**
- A Master CV plus one version per job, with three-way **sync from Master**
- Application tracker: status, job link, dates, notes, follow-up reminders
- Interview prep: pitch, likely questions with answers from your CV, questions to ask them
- Follow-up, thank-you and check-in email drafts
- Live progress for every Claude call, with the estimated cost of each call and per month

## Setup

Requires Node.js 20+ and an Anthropic API account ([Claude Console](https://console.anthropic.com)). API usage is billed per call, separately from Claude subscriptions; a typical analysis costs a few cents.

```bash
npm install
ant auth login        # or: cp .env.example .env.local and set ANTHROPIC_API_KEY
npm run dev           # http://localhost:5173
```

The app starts with a fictional sample CV. Replace it with yours in the **Edit** tab, or import a JSON file.

## How it works

- **Frontend:** React + TypeScript (Vite). The CV page is HTML/CSS sized to A4; PDFs come from the browser's print engine.
- **Backend:** a small Vite plugin (`server/enhance.ts`) serves `/api/*` on the dev server. It keeps your API key server-side, calls Claude (`claude-opus-5-5`) with structured outputs, streams progress to the browser, and saves your workspace to `data/workspace.json` (with daily backups in `data/backups/`).
- The routes run with `npm run dev` or `npm run preview`, not on static hosting.

## Privacy

`data/`, `.env` and `.env.local` are git-ignored. Don't commit them: they hold your personal details, applications and credentials.

## License

[MIT](LICENSE)
