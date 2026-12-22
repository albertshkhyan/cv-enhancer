# CV Enhancer

A local web app for tailoring your CV to each job with Claude: edit your CV with a live A4 preview, get job-specific suggestions, track applications, prepare for interviews, and export clean PDFs.

Everything runs on your own computer. Your CV and applications are saved in `data/` (git-ignored); only requests to Claude leave your machine.

**Try it online:** [cv-enhancer.albertshkhyan.me](https://cv-enhancer.albertshkhyan.me). It starts with the fictional sample CV and a saved sample analysis, and your edits stay in your browser. To run the AI features there, add your own Anthropic or OpenAI API key under **Add API key**: your browser sends it straight to the provider, never to the site.

![When Claude's review arrives, a line sweeps down the CV and inks in green, amber and red highlights while the match score counts up from 61 to 82](docs/demo/analysis-lands.gif)

<sub>All demos use the fictional sample CV (Alex Morgan), a fictional job and a sample analysis.</sub>

## Features

**Editing and export**
- Form editor with a live A4 preview; `**double asterisks**` for bold
- Extra sections: Education, Certifications, Languages or custom
- Export as PDF (text stays selectable for applicant tracking systems) or JSON
- Undo/redo (⌘Z / ⌘⇧Z) with a history list
- One-page check, with **Tighten with Claude** to make the CV fit

**Tailoring with Claude**
- Match score ring with before/after progress ("▲ 21 from 61") and a quick re-score
- Rewrites for the headline, summary, bullets, projects and achievements: edit before applying, or apply all
- Missing keywords, skills to add and a recommended skills order
- Claude asks you questions (e.g. "Have you used GraphQL in production?") and uses your answers truthfully
- CV review highlights in the preview: strong match, nice to have, recommend removing. When a new analysis lands, they ink in down the page
- Cover letters in the same visual style as the CV

**Job search**
- A Master CV plus one version per job, with three-way **sync from Master**
- Application tracker: status, job link, dates, notes, follow-up reminders
- Interview prep: pitch, likely questions with answers from your CV, questions to ask them
- Follow-up, thank-you and check-in email drafts
- Up to 5 workspace tabs, each with its own Master CV and job versions (e.g. one per job hunt). Closed tabs stay saved
- Live progress for every AI call, with the estimated cost of each call and per month

**Your own API key (optional)**
- Use Claude (Opus 5.6, Sonnet 5.6, Haiku 5.5) or OpenAI GPT (6.2 Sol, 6.3 Astra, 6 Luna) with your own key, on the online demo or locally
- The key is saved in your browser only, with a **Forget key** button, and sent only to `api.anthropic.com` or `api.openai.com`. Checking a key is free
- Same prompts and structured results with either provider

**Layout**
- Desktop: editor beside the A4 preview
- Tablet and phone: an Edit ⇄ Preview switch, a bottom tab bar and a page scaled to fit
- Keyboard-friendly tabs and menus; animations follow your system's reduced-motion setting

## See it in action

**Review highlights on the page.** Click a highlight to see why, then remove it or keep it. *Issues only* hides the strong matches.

![Clicking a red "recommend removing" highlight opens a note explaining why, then Remove deletes the bullet and Issues only filters the view](docs/demo/review-highlights.gif)

**Apply Claude's rewrites.** Edit a suggestion before applying it, apply one at a time, or apply all. The preview updates as you go.

![Applying the headline and summary rewrites one by one, then Apply all, with the CV preview updating each time](docs/demo/apply-suggestions.gif)

**One CV per job, tracked.** Set each application's status, and switch between versions from the list.

![Marking an application as Applied, then opening the Lumen Health and Parcel Co versions from the applications list](docs/demo/versions-applications.gif)

**Workspace tabs.** Keep up to 5 job hunts open side by side, each with its own Master CV and job versions. A closed tab stays saved; reopen it from **+**.

![Opening a new workspace tab from the current Master CV, naming it Berlin roles, switching back to Main, closing the tab, and reopening it from the saved list in the + menu](docs/demo/workspace-tabs.gif)

**Your own API key.** Paste an Anthropic or OpenAI key, check it for free, and run the AI features with it. The key stays in your browser and goes only to the provider.

![Adding an Anthropic API key in the settings dialog, checking it, then running Re-analyze with it: Claude thinks for about half a minute, the result lands, and the footer shows the model, "your key" and this month's estimated cost](docs/demo/api-key.gif)

<sub>Here the AI reply is simulated with the saved sample analysis, and the half-minute wait is sped up. The cost is the app's estimate for that reply.</sub>

**On a phone.** Switch between the editor and the preview; the A4 page scales to fit.

<img src="docs/demo/mobile.gif" width="300" alt="Phone layout: switching from Edit to Preview, then to the Enhance tab and its preview, using the bottom tab bar">

## Setup

Requires Node.js 20+ and an Anthropic API account ([Claude Console](https://platform.claude.com)). API usage is billed per call, separately from Claude subscriptions; a typical analysis costs a few cents. You can also skip the server login and add an Anthropic or OpenAI key in the app (**Add API key**, bottom left).

```bash
npm install
ant auth login        # or set ANTHROPIC_API_KEY (cp .env.example .env.local), ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm run dev           # http://localhost:5173
```

The app starts with a fictional sample CV. Replace it with yours in the **Edit** tab, or import a JSON file.

## How it works

- **Frontend:** React + TypeScript (Vite). The CV page is HTML/CSS sized to A4; PDFs come from the browser's print engine.
- **Backend:** a small Vite plugin (`server/enhance.ts`) serves `/api/*` on the dev server. It keeps your API key server-side, calls Claude (`claude-opus-5-5`) with structured outputs, streams progress to the browser, and saves your workspaces to `data/workspace.json` and `data/workspaces/` (with daily backups in `data/backups/`).
- **Your own key:** with a key saved in the browser, the browser calls the provider directly (`src/lib/ai/`), using the same prompts and schemas as the server (`server/prompts.ts`). The Anthropic SDK loads only when it is needed.
- The routes run with `npm run dev` or `npm run preview`, not on static hosting.
- `npm run build:demo` builds the static online demo (used on Vercel): no server routes, and the sample workspace stored in the browser. AI features run only with the visitor's own key; the site holds none. A Content-Security-Policy (`vercel.json`) lets the page connect only to itself, `api.anthropic.com` and `api.openai.com`.

## Privacy

`data/`, `.env` and `.env.local` are git-ignored. Don't commit them: they hold your personal details, applications and credentials.

An API key you add in the app is saved in that browser's storage (`localStorage`). Anyone using the same browser profile, and extensions allowed on the site, can read it, so give the key a spend limit and use **Forget key** on a shared computer. With your own key, your CV and the job description go from your browser to Anthropic or OpenAI.

## License

[MIT](LICENSE)
