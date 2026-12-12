<div align="center">

<img src="docs/logo.svg" alt="Clarifi mascot logo" width="84" />

# Clarifi

**Turn messy client requests into crystal-clear project briefs.**

Clarifi (formerly *BriefReady*) reads a client's chat or email, shows what they actually said, what is vague and what is missing, and writes the questions to close the gaps before any work begins.

### [**Open the live app → clarifi.cv**](https://clarifi.cv/)

No account needed to try it. Paste a client message on the home page or pick one of the samples.

**New in v1.1: the [Clarifi Chrome extension](#chrome-extension).** Select a client's message on any page, right-click and review it in a side panel.

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_Auth-3FCF8E?logo=supabase&logoColor=white)](https://supabase.com/)
[![ASI:One](https://img.shields.io/badge/AI-ASI%3AOne-1F2937)](https://asi1.ai/)
[![OpenRouter](https://img.shields.io/badge/AI_fallback-OpenRouter-6566F1)](https://openrouter.ai/)
[![Vercel](https://img.shields.io/badge/Hosted_on-Vercel-000000?logo=vercel&logoColor=white)](https://clarifi.cv/)

<img src="docs/screenshots/review-board.jpg" alt="Clarifi review board: the client's original message with stated phrases highlighted green and vague phrases amber, above Confirmed, Unclear and Missing columns" width="100%" />

</div>

---

## Contents

- [The problem](#the-problem)
- [How Clarifi solves it](#how-clarifi-solves-it)
- [Walkthrough](#walkthrough)
- [Chrome extension](#chrome-extension)
- [How the analysis works](#how-the-analysis-works)
- [Tech stack](#tech-stack)
- [Privacy and AI disclosure](#privacy-and-ai-disclosure)
- [Roadmap](#roadmap)
- [Team Glitch](#team-glitch)

---

## The problem

Freelancers and small teams get project requests over chat or email. A request like *"Build a modern website quickly"* does not say how many pages are needed, what the site must do, who provides the content, what "quickly" means, or when the work counts as done.

When the builder guesses, the client and the builder end up expecting different things. That means rework, disputes and unpaid time.

| Who it affects | What goes wrong |
| --- | --- |
| **Freelancers and independent developers** | They have to work out scope, features and deliverables from vague messages themselves. |
| **Small development teams** | Unclear responsibilities and a different understanding of the project for each person. |
| **Designers and web developers** | Rework and wasted effort from assumptions about pages, features and content. |

Clients usually know what they want but not how to define it. Developers need precise requirements before they start. Clarifi bridges that gap.

## How Clarifi solves it

The core requirement is **trust**: the tool must never silently invent details. Everything in Clarifi is built around that.

| Principle | What it means in the product |
| --- | --- |
| 🔒 **Evidence-locked output** | The AI must quote the client's own words for every *Confirmed* or *Unclear* point. The server then checks that each quote appears word for word in the original message. A quote that can't be found is thrown out, so nothing unverified is ever shown as Confirmed. |
| 🧱 **Brief built from structured data** | The brief and checklist are generated from verified items only. Anything unresolved reads **To be confirmed** by construction, not because the AI chose those words. |
| 🎨 **Ambiguity heatmap** | The original request is colour-coded: green for stated, amber for vague. Missing decisions appear as their own cards. Labels and icons go with every colour, so meaning never relies on colour alone. |
| ✍️ **Human oversight** | Every question, message and checklist item is editable. The freelancer decides what gets sent. |
| 🔁 **Clarify in rounds** | Client answers, from a pasted reply or the interactive client link, feed back into the review. That happens for up to two follow-up rounds, until the scope is locked. |

---

## Walkthrough

### 1. Try it without an account

The home page is a live demo. Paste any client message, or tap one of the three samples. Clarifi runs the same AI review a signed-in user gets: the review board, the drafted questions and the trackers. Nothing is saved.

<img src="docs/screenshots/landing.jpg" alt="Clarifi home page with a message box and three sample client requests" width="100%" />

> [!TIP]
> Try a deliberately vague request such as *"Can you refresh our branding? Just make it pop."* and see how many decisions it leaves open.

### 2. Sign up and tell Clarifi how you work

Sign up with Google, GitHub or email. A short onboarding asks for your discipline, the services you offer, your typical clients and the tone you write in. Clarifi uses this to choose which scope decisions matter for you (page count, platform, brand formats and so on) and to write your follow-up messages in your voice.

### 3. Paste the client's request

Start a **New Client Brief**, add the project and client name, and paste the client's email or message. You can attach PDFs, Word files, text files or images; Clarifi reads their text and passes images to a vision model as context. The **Guided questions** button records your defaults for pricing model, who provides the content and the number of revision rounds.

<img src="docs/screenshots/new-brief.jpg" alt="New brief composer with project and client fields, attachment and guided-question buttons, and the brief history sidebar" width="100%" />

### 4. Review what was said, what is vague and what is missing

The original message stays on screen with every phrase the review relies on highlighted. Below it, each point is sorted into a column:

- **Confirmed**: stated in the request, with the client's exact words as proof.
- **Unclear**: mentioned, but vague ("modern", "simple and clean", "ASAP").
- **Missing**: a decision the project needs that the client never mentioned (deadline, budget, who provides content and so on).

If you disagree with the AI, drag a card to another column. The draft and checklist update to match.

<img src="docs/screenshots/review-board.jpg" alt="Review board showing highlighted client message and Confirmed, Unclear and Missing columns with quoted evidence" width="100%" />

### 5. Send the clarification message

Clarifi drafts a ready-to-send message with up to seven prioritised questions. Each question comes from a specific Unclear or Missing point. Copy the message straight into WhatsApp or email.

<img src="docs/screenshots/draft-message.jpg" alt="Draft client message with seven numbered questions and Copy Client Message and Copy Form Link buttons" width="100%" />

In the **Questions** tab you can edit the opening line, reword, reorder, add or remove questions, and untick any you don't want to ask.

<img src="docs/screenshots/questions.jpg" alt="Editable list of seven questions with checkboxes and reorder and delete controls" width="100%" />

### 6. Read the verified brief

The **Verified Brief** tab is a deliverables checklist built only from confirmed points, each with its quote. Everything else is listed under *Unresolved* and marked **To be confirmed**.

<img src="docs/screenshots/verified-brief.jpg" alt="Verified brief listing confirmed deliverables with quotes and unresolved items marked To be confirmed" width="100%" />

### 7. Track what is locked and what is still open

The trackers show how much of the scope is settled. **Mentioned & Confirmed** groups the verified facts by category. **Still Needed to Lock Scope** is a to-do list of open decisions you can tick off as they're resolved.

<img src="docs/screenshots/trackers.jpg" alt="Mentioned and Confirmed tracker grouped by category next to the Still Needed to Lock Scope to-do list" width="100%" />

### 8. Or share an interactive client link

Instead of a wall of questions, send the client a link. They don't need an account. They answer one question per screen, mostly by tapping a multiple-choice option, with a progress bar and a typed answer only where needed. When they submit, you get a notification and can review their answers before applying them.

<img src="docs/screenshots/client-form.jpg" alt="Client questionnaire showing question 1 of 8 with multiple-choice timeline options and a progress bar" width="100%" />

### 9. Apply the answers and repeat

Paste the client's reply with **Update with Reply**, or apply their form answers. Clarifi re-runs the review with the new details: settled points move to Confirmed and the remaining gaps get a fresh set of questions. Each brief supports **two follow-up rounds**, ending with a final checklist of confirmed requirements and any points still unresolved.

### 10. Pick up where you left off

Every brief is saved automatically, edits included. The **Brief History** sidebar lists all your briefs with their client and round, and you can search, reopen, duplicate or delete them.

<img src="docs/screenshots/history.jpg" alt="Brief history sidebar listing saved briefs next to an open review" width="100%" />

## Chrome extension

Client requests rarely arrive in Clarifi. They arrive in Gmail, on Fiverr and Upwork, in Slack or LinkedIn. The Clarifi extension brings the review to wherever the message is: select it, right-click, choose **Send to Clarifi**, and the full review opens in Chrome's side panel next to the page.

<img src="docs/screenshots/extension-side-panel.jpg" alt="A client's email selected on the left, with the Clarifi side panel on the right showing the same message with stated phrases highlighted green and vague phrases amber" width="100%" />

### What you get in the panel

It's the same review the workspace gives, with your freelancer profile and tone: the highlighted message, the Confirmed / Unclear / Missing board, the drafted client message with its questions, the verified brief and the trackers. Every review is saved as a brief in your workspace, and edits you make in the panel (moving cards, editing the draft, ticking off to-dos) are saved to it. **Open in workspace** opens the full brief, and an open workspace tab picks up new briefs from the panel by itself.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/extension-review.jpg" alt="Side panel showing the client's message with stated phrases highlighted green and vague phrases amber" /></td>
    <td width="33%"><img src="docs/screenshots/extension-board.jpg" alt="Side panel showing Confirmed and Unclear columns, each card quoting the client's own words" /></td>
    <td width="33%"><img src="docs/screenshots/extension-draft.jpg" alt="Side panel showing the drafted client message with seven numbered questions and a Copy Client Message button" /></td>
  </tr>
  <tr>
    <td align="center"><sub>What was said and what is vague</sub></td>
    <td align="center"><sub>Every point quotes the client</sub></td>
    <td align="center"><sub>A ready-to-send reply</sub></td>
  </tr>
</table>

### Install

The extension isn't on the Chrome Web Store yet. Install it from a release:

1. Download **`clarifi-extension.zip`** from the [latest release](../../releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped `clarifi-extension` folder.
4. Pin Clarifi from the puzzle-piece menu to keep the toolbar button handy.

Keep the folder: Chrome loads the extension from it. Chrome 116 or newer is required.

### Use it

1. Log in at [clarifi.cv](https://clarifi.cv/) once. The panel uses that login.
2. Select a client's message on any page, right-click it and choose **Send to Clarifi**.
3. The side panel opens and reviews the message. This takes up to a minute.

You can also click the Clarifi toolbar button and paste a message into the panel. If you're logged out, the panel asks you to log in and reviews your selection as soon as you do.

### How it works

```mermaid
flowchart LR
    A[Select text,<br/>right-click] --> B[background.js<br/>Send to Clarifi]
    B --> C[Side panel<br/>embeds /extension]
    C --> D[POST /api/briefs<br/>+ analyze]
    D --> E[Review in the panel,<br/>brief in the workspace]
```

The extension is a small Manifest V3 wrapper in [`chrome-extension/`](chrome-extension/). Its side panel embeds the web app's `/extension` page, which uses your Clarifi login, creates the brief and runs the same analysis pipeline as the workspace. The extension reads a page only when you choose **Send to Clarifi**, and only the text you selected. Details and permissions are in the [extension README](chrome-extension/README.md).

---

## How the analysis works

```mermaid
flowchart LR
    A[Client message<br/>+ attachments] --> B[Rules pre-pass<br/>vague words, dates,<br/>money, counts]
    P[Freelancer profile<br/>services and tone] --> C[Scope checklist<br/>decisions this project<br/>must settle]
    B --> D[AI review via ASI:One<br/>OpenRouter fallback<br/>JSON-schema output]
    C --> D
    D --> E{Every quote found<br/>word for word?}
    E -- yes --> F[Confirmed / Unclear<br/>with evidence]
    E -- no --> G[Quote dropped,<br/>point not confirmed]
    C -- no verified quote --> H[Missing ·<br/>To be confirmed]
    F --> I[Review board, draft message,<br/>verified brief, trackers]
    G --> I
    H --> I
```

1. **Pre-pass.** Fast rules flag vague wording ("modern", "ASAP", "simple") and pick out concrete values such as dates, prices and counts.
2. **Scope checklist.** Based on the freelancer's services, Clarifi builds the list of decisions the project needs: deliverables, deadline, budget, content ownership, revisions and sign-off, platform and so on.
3. **AI review.** ASI:One (falling back to a model on OpenRouter) reads the message and returns strictly typed JSON. It sorts each point into Confirmed or Unclear with a verbatim quote, and resolves every checklist item. [Zod](https://zod.dev/) rejects any malformed output.
4. **Quote verification.** The server checks each quote against the client's text. Anything it can't find is discarded, and any checklist item without a verified quote becomes **Missing / To be confirmed**.
5. **Fallback.** If the AI is unavailable, the same pipeline runs on rules alone, and the interface says so.

---

## Tech stack

| Layer | Technology | Role |
| --- | --- | --- |
| Framework | **Next.js 16** (App Router) | Pages and API routes in one app |
| Interface | **React 19**, Motion, Hugeicons | Review board, editable brief, client questionnaire |
| Language | **TypeScript** | Typed end to end |
| Styling | **Tailwind CSS 4** + custom Liquid Glass components | Consistent light and dark themes |
| AI | **ASI:One** (`asi1`), with **OpenRouter** (NVIDIA Nemotron 3.5 Super VL) as fallback | Structured JSON extraction, vision for image attachments |
| Validation | **Zod** | Rejects malformed AI output and API input |
| Data and auth | **Supabase** | Postgres, Google / GitHub / email sign-in, file storage, row-level security |
| Hosting | **Vercel** | Live deployment from GitHub |
| Browser extension | **Chrome Manifest V3** | Right-click menu and side panel |

---

## Privacy and AI disclosure

- **Your data stays yours.** Every table uses Postgres row-level security, so a signed-in user can only read and change their own briefs. Attachments live in a private storage bucket.
- **Client links expose only open questions.** The public form goes through two narrowly scoped database functions. It never reads the briefs table directly, and the freelancer can close a link at any time.
- **The demo is not stored.** Messages pasted on the home page are analysed and discarded. The demo is rate-limited to protect the service.
- **AI processing.** Client messages are sent to ASI:One (or OpenRouter, if ASI:One is unavailable) to be analysed. Don't paste anything you aren't comfortable sharing with a third-party AI provider.
- **AI can be wrong.** Quote verification stops the AI from inventing confirmed facts, but it can still misjudge what is vague or missing. Clarifi drafts; the freelancer decides. Always review before sending.
- **Development disclosure.** The project was scaffolded with `create-next-app` and uses the Supabase CLI for migrations. AI coding assistants were used during development.

---

## Roadmap

**Shipped**

- [x] **Chrome extension** (v1.1): review a client's message from any page, including Fiverr, Upwork and Gmail, in a side panel.

**Next up**

- [ ] **Chrome Web Store listing**: one-click install for the extension.
- [ ] **Alignment analysis**: compare client and freelancer expectations and give an alignment score.
- [ ] **Real-time meeting assistant**: spot unclear requirements during calls, suggest questions and track what gets resolved.

**Longer term**

- Integrations with major freelancing and communication platforms
- AI-assisted negotiation for clearer client and freelancer agreements
- Support for more languages and more freelance industries
- Full requirement management and tracking, from first message to delivery

---

## Team Glitch

| Member | Role |
| --- | --- |
| **Shivi Agrawal** | UI/UX & Prototype Designer |
| **Ritesh Prabhu** | Frontend Developer (Core Workspace) |
| **Prisha Joshi** | Frontend Developer (Client Link & Export) |
| **Samriddhi Dixit** | AI & Logic Lead |
| **Abhinav Bombale** | Backend & Deployment Lead |
| **Prachi Desai** | Research, QA Testing & Documentation |

<div align="center">

**[clarifi.cv](https://clarifi.cv/)** · *Clarify first, build second.*

</div>
