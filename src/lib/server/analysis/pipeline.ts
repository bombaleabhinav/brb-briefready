import 'server-only'

import { z } from 'zod'

import type {
  AnalysisMeta,
  DraftQuestion,
  FreelancerProfile,
  GuidedAnswers,
  ReviewItem,
  TextHighlight,
  TrackerCategory,
  TrackerFact,
  TrackerTodo,
} from '@/types/brief'
import { TRACKER_CATEGORIES } from '@/types/brief'

import { buildChecklist, type ChecklistItem } from './checklist'
import { aiConfigured, chatJson } from './ai'
import type { ChatMessage } from './openrouter'
import { parsePartialObject } from './partialJson'
import { dedupeBy, describePrepass, runPrepass } from './prepass'
import { verifyQuote, type QuoteSource } from './quotes'

// ---------------------------------------------------------------------------
// Input / output
// ---------------------------------------------------------------------------

export interface AnalysisAttachment {
  name: string
  kind: 'document' | 'image' | 'brief'
  /** Extracted text (documents). */
  text: string
  /** data: URL for images the model can look at. */
  imageDataUrl?: string
}

export interface AnalyzeInput {
  originalText: string
  followUps: { round: 1 | 2; text: string; source: 'freelancer' | 'client_form' }[]
  attachments: AnalysisAttachment[]
  guided: GuidedAnswers
  profile: Pick<FreelancerProfile, 'name' | 'studioName' | 'discipline' | 'services' | 'typicalClient' | 'tone'>
  /** Round being produced: 0 = first analysis, 1/2 = after follow-ups. */
  round: 0 | 1 | 2
  /** Previous result, used to keep the freelancer's manual check-offs. */
  previousTodos?: TrackerTodo[]
}

export interface AnalyzeOutput {
  highlights: TextHighlight[]
  reviewItems: ReviewItem[]
  confirmedFacts: TrackerFact[]
  todoItems: TrackerTodo[]
  questions: DraftQuestion[]
  draftIntro: string
  draftClosing: string
  roundSummary: string
  engine: 'ai' | 'rules'
  meta: AnalysisMeta
}

const MAX_QUESTIONS = 7
const PRIORITY_WEIGHT = { high: 0, medium: 1, low: 2 } as const

// ---------------------------------------------------------------------------
// Model output schema
// ---------------------------------------------------------------------------

const Category = z.enum(TRACKER_CATEGORIES)
const Priority = z.enum(['high', 'medium', 'low'])

const ModelOutput = z.object({
  confirmed: z.array(
    z.object({ category: Category, title: z.string(), quote: z.string(), explanation: z.string() }),
  ),
  unclear: z.array(
    z.object({
      category: Category,
      title: z.string(),
      quote: z.string(),
      explanation: z.string(),
      question: z.string(),
      priority: Priority,
    }),
  ),
  checklist: z.array(
    z.object({ key: z.string(), status: z.enum(['confirmed', 'missing']), quote: z.string(), note: z.string() }),
  ),
  other_missing: z.array(
    z.object({
      category: Category,
      title: z.string(),
      explanation: z.string(),
      question: z.string(),
      priority: Priority,
    }),
  ),
  draft_intro: z.string(),
  draft_closing: z.string(),
  round_summary: z.string(),
})
type ModelOutput = z.infer<typeof ModelOutput>

function jsonSchema(checklistKeys: string[]): Record<string, unknown> {
  const str = { type: 'string' }
  const cat = { type: 'string', enum: [...TRACKER_CATEGORIES] }
  const prio = { type: 'string', enum: ['high', 'medium', 'low'] }
  const obj = (properties: Record<string, unknown>) => ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  })
  return obj({
    confirmed: { type: 'array', items: obj({ category: cat, title: str, quote: str, explanation: str }) },
    unclear: {
      type: 'array',
      items: obj({ category: cat, title: str, quote: str, explanation: str, question: str, priority: prio }),
    },
    checklist: {
      type: 'array',
      items: obj({
        key: { type: 'string', enum: checklistKeys },
        status: { type: 'string', enum: ['confirmed', 'missing'] },
        quote: str,
        note: str,
      }),
    },
    other_missing: {
      type: 'array',
      items: obj({ category: cat, title: str, explanation: str, question: str, priority: prio }),
    },
    draft_intro: str,
    draft_closing: str,
    round_summary: str,
  })
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are BriefReady, an assistant that reviews project requests that clients send to freelancers.
Your job is to separate what the client CONFIRMED from what is UNCLEAR and what is MISSING, so the freelancer never presents assumptions as facts.

Hard rules:
1. Every "quote" must be copied VERBATIM from one of the client sources (exact words, same order, no paraphrasing, no added words). Keep quotes short: the smallest phrase that proves the point (usually 2-15 words). A server checks every quote; anything that is not found word-for-word is thrown away.
2. "confirmed": only facts the client explicitly stated (a named page/feature, a date, an amount, a platform, an asset they will provide, a decision). Never infer. If you are not sure, it is not confirmed.
3. "unclear": wording that sounds like a requirement but is subjective or open to interpretation ("modern", "simple", "ASAP", "flexible", "reasonable budget"...). Quote the vague phrase, explain the ambiguity in one sentence, and write one short, friendly question that would settle it.
4. "checklist": return exactly one entry for EVERY checklist key you are given. status "confirmed" only if a client source explicitly settles it, with the verbatim quote that proves it; otherwise status "missing" with quote "". "note" is one short sentence (what was stated, or what is missing).
5. "other_missing": up to 3 important decisions not covered by the checklist that the client never mentioned but this specific project clearly needs. Never repeat checklist items. Use [] if nothing important.
6. Later follow-up rounds can settle things that were unclear or missing earlier: use the newest information.
7. Images and freelancer notes are context only: they can inform questions but can never be quoted or used as confirmation.
8. draft_intro: 1-2 sentences opening a message from the freelancer to the client, in the freelancer's tone, before a numbered list of questions. draft_closing: 1-2 sentences closing it (next step). Plain text, no placeholders like [Name], no markdown, do not list the questions.
9. round_summary: one sentence on what the latest client message settled (or "Initial analysis." for the first round).
10. Write titles in plain words (max ~8 words). Do not invent client names, dates, prices or facts.`

function buildPrompt(input: AnalyzeInput, sources: QuoteSource[], checklist: ChecklistItem[]): ChatMessage[] {
  const { profile, guided } = input
  const allText = sources.map((s) => s.text).join('\n\n')
  const prepass = runPrepass(allText)

  const parts: string[] = []
  parts.push(
    `FREELANCER: ${profile.name || 'Freelancer'}${profile.studioName ? ` (${profile.studioName})` : ''}\n` +
      `Discipline: ${profile.discipline}\nServices: ${profile.services.join(', ')}\n` +
      `Typical clients: ${profile.typicalClient}\nTone for the client message: ${profile.tone}`,
  )
  parts.push(
    `FREELANCER'S OWN SETUP FOR THIS PROJECT (not client statements, never quote these):\n` +
      `Pricing model: ${guided.pricingModel}\nWho provides content (freelancer's assumption): ${guided.contentOwner}\n` +
      `Default revision rounds: ${guided.revisionRounds}` +
      (guided.extraNotes.trim() ? `\nOut-of-scope note: ${guided.extraNotes.trim()}` : ''),
  )
  parts.push(
    'CHECKLIST (one entry per key):\n' +
      checklist.map((c) => `- ${c.key}: ${c.title}. Settled when: ${c.settledWhen}`).join('\n'),
  )
  parts.push(`RULE-BASED PRE-PASS HINTS:\n${describePrepass(prepass)}`)
  for (const s of sources) {
    parts.push(`=== CLIENT SOURCE: ${s.label} ===\n${s.text}\n=== END ${s.label} ===`)
  }
  const images = input.attachments.filter((a) => a.imageDataUrl)
  if (images.length) {
    parts.push(`Attached images (context only, not quotable): ${images.map((i) => i.name).join(', ')}`)
  }
  parts.push('Return the JSON object now.')

  const text = parts.join('\n\n')
  const content: ChatMessage['content'] = images.length
    ? [{ type: 'text', text }, ...images.map((i) => ({ type: 'image_url' as const, image_url: { url: i.imageDataUrl! } }))]
    : text

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content },
  ]
}

// ---------------------------------------------------------------------------
// Assembly (shared by AI and rules modes)
// ---------------------------------------------------------------------------

/** Short, stable hash (FNV-1a) used to build content-based ids. */
function hashKey(key: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

class Builder {
  highlights: TextHighlight[] = []
  reviewItems: ReviewItem[] = []
  confirmedFacts: TrackerFact[] = []
  todoItems: TrackerTodo[] = []
  questions: DraftQuestion[] = []
  /** Spans already used as confirmed quotes, per source, to avoid duplicates. */
  private spans: { source: string; start: number; end: number }[] = []
  private usedIds = new Set<string>()

  constructor(private readonly round: 0 | 1 | 2) {}

  /**
   * An id derived from the item's content, not its position, so the same card keeps its id
   * across the snapshots of a streamed review (cards are keyed by id in the UI).
   */
  private id(prefix: string, key: string) {
    const base = `${prefix}-${this.round}-${hashKey(key)}`
    let id = base
    for (let n = 2; this.usedIds.has(id); n++) id = `${base}-${n}`
    this.usedIds.add(id)
    return id
  }

  private highlight(
    q: { start: number; end: number; text: string; source: QuoteSource },
    status: 'confirmed' | 'unclear',
    reviewId: string,
    reason: string,
  ) {
    if (q.source.id !== 'original') return
    this.highlights.push({ id: this.id('hl', `${status}:${q.start}:${q.end}`), start: q.start, end: q.end, text: q.text, status, reviewId, reason })
  }

  /** True if this span overlaps a quote already confirmed. */
  overlaps(sourceId: string, start: number, end: number) {
    return this.spans.some((s) => s.source === sourceId && start < s.end && end > s.start)
  }

  confirmed(params: {
    category: TrackerCategory
    title: string
    explanation: string
    quote: { start: number; end: number; text: string; source: QuoteSource }
  }) {
    if (this.overlaps(params.quote.source.id, params.quote.start, params.quote.end)) return
    this.spans.push({ source: params.quote.source.id, start: params.quote.start, end: params.quote.end })
    const key = `c:${params.title}:${params.quote.text}`
    const reviewId = this.id('rev', key)
    const factId = this.id('fact', key)
    const sourceNote = params.quote.source.id === 'original' ? '' : ` (from ${params.quote.source.label})`
    this.reviewItems.push({
      id: reviewId,
      status: 'confirmed',
      category: params.category,
      title: params.title,
      quote: params.quote.text,
      explanation: `${params.explanation}${sourceNote}`,
      round: params.quote.source.round,
      suggestedQuestion: `Could you confirm the details of "${params.quote.text}"?`,
      factId,
    })
    this.confirmedFacts.push({
      id: factId,
      category: params.category,
      label: params.title,
      detail: `${params.explanation}${sourceNote}`,
      quote: params.quote.text,
      round: params.quote.source.round,
    })
    this.highlight(params.quote, 'confirmed', reviewId, params.explanation)
  }

  unclear(params: {
    category: TrackerCategory
    title: string
    explanation: string
    question: string
    priority: 'high' | 'medium' | 'low'
    quote: { start: number; end: number; text: string; source: QuoteSource }
  }) {
    const key = `u:${params.title}:${params.quote.text}`
    const reviewId = this.id('rev', key)
    const todoId = this.id('todo', key)
    const questionId = this.question(
      params.question,
      params.priority,
      `Unclear wording: "${params.quote.text}"`,
      params.category,
    )
    this.reviewItems.push({
      id: reviewId,
      status: 'unclear',
      category: params.category,
      title: params.title,
      quote: params.quote.text,
      explanation: params.explanation,
      round: this.round,
      suggestedQuestion: params.question.trim() || undefined,
      questionId,
      todoId,
    })
    this.todoItems.push({
      id: todoId,
      category: params.category,
      task: `Clarify "${params.quote.text}": ${params.title}`,
      severity: 'unclear',
      priority: params.priority,
      done: false,
      linkedQuote: params.quote.text,
      round: this.round,
    })
    this.highlight(params.quote, 'unclear', reviewId, params.explanation)
  }

  missing(params: {
    category: TrackerCategory
    title: string
    explanation: string
    task: string
    question: string
    priority: 'high' | 'medium' | 'low'
  }) {
    const key = `m:${params.title}`
    const reviewId = this.id('rev', key)
    const todoId = this.id('todo', key)
    const questionId = this.question(params.question, params.priority, `Missing: ${params.title}`, params.category)
    this.reviewItems.push({
      id: reviewId,
      status: 'missing',
      category: params.category,
      title: params.title,
      explanation: `${params.explanation} To be confirmed.`,
      round: this.round,
      suggestedQuestion: params.question.trim() || undefined,
      questionId,
      todoId,
    })
    this.todoItems.push({
      id: todoId,
      category: params.category,
      task: params.task,
      severity: 'missing',
      priority: params.priority,
      done: false,
      round: this.round,
    })
  }

  fact(fact: Omit<TrackerFact, 'id'>) {
    this.confirmedFacts.push({ id: this.id('fact', `f:${fact.label}:${fact.detail}`), ...fact })
  }

  /** Adds a question (deduplicated) and returns its id, or undefined when the text is empty. */
  private question(
    text: string,
    priority: DraftQuestion['priority'],
    reason: string,
    category: TrackerCategory,
  ): string | undefined {
    const question = text.trim()
    if (!question) return undefined
    const existing = this.questions.find((q) => q.question.toLowerCase() === question.toLowerCase())
    if (existing) return existing.id
    const id = this.id('q', question.toLowerCase())
    this.questions.push({ id, priority, question, reason, included: true, category })
    return id
  }

  finish(previousTodos: TrackerTodo[] | undefined) {
    // Keep the freelancer's manual check-offs for tasks that are still open.
    const doneTasks = new Set((previousTodos ?? []).filter((t) => t.done).map((t) => t.task.toLowerCase()))
    for (const todo of this.todoItems) {
      if (doneTasks.has(todo.task.toLowerCase())) {
        todo.done = true
        this.confirmedFacts.push({
          id: `manual-${todo.id}`,
          category: todo.category,
          label: todo.task,
          detail: 'Marked resolved by freelancer.',
          round: this.round,
        })
      }
    }

    // Highlights must not overlap; keep the earliest / longest.
    const sorted = [...this.highlights].sort((a, b) => a.start - b.start || b.end - a.end)
    const highlights: TextHighlight[] = []
    let lastEnd = -1
    for (const h of sorted) {
      if (h.start >= lastEnd) {
        highlights.push(h)
        lastEnd = h.end
      }
    }

    const questions = [...this.questions]
      .sort((a, b) => PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority])
      .map((q, i) => ({ ...q, included: i < MAX_QUESTIONS }))

    // Order the audit list: confirmed, unclear, missing.
    const order = { confirmed: 0, unclear: 1, missing: 2 }
    const reviewItems = [...this.reviewItems].sort((a, b) => order[a.status] - order[b.status])

    return { highlights, reviewItems, confirmedFacts: this.confirmedFacts, todoItems: this.todoItems, questions }
  }
}

function buildSources(input: AnalyzeInput): QuoteSource[] {
  const sources: QuoteSource[] = [
    { id: 'original', label: 'ORIGINAL MESSAGE', round: 0, text: input.originalText },
  ]
  for (const f of input.followUps) {
    sources.push({
      id: `round${f.round}`,
      label: `FOLLOW-UP ROUND ${f.round} (${f.source === 'client_form' ? 'client form answers' : 'client reply'})`,
      round: f.round,
      text: f.text,
    })
  }
  for (const a of input.attachments) {
    if (a.text.trim()) {
      sources.push({ id: `attachment:${a.name}`, label: `ATTACHMENT "${a.name}"`, round: 0, text: a.text })
    }
  }
  return sources
}

function commonFacts(b: Builder, input: AnalyzeInput) {
  if (input.attachments.length) {
    b.fact({
      category: 'Constraints & Assets',
      label: `${input.attachments.length} reference file${input.attachments.length > 1 ? 's' : ''} attached`,
      detail: input.attachments.map((a) => a.name).join(', '),
      round: 0,
    })
  }
  if (input.guided.extraNotes.trim()) {
    b.fact({
      category: 'Constraints & Assets',
      label: 'Your scope guardrail (not from client)',
      detail: input.guided.extraNotes.trim(),
      round: input.round,
    })
  }
}

// ---------------------------------------------------------------------------
// Tone templates (rules mode, and fallback if the model leaves drafts empty)
// ---------------------------------------------------------------------------

function toneDrafts(profile: AnalyzeInput['profile']) {
  const intro: Record<FreelancerProfile['tone'], string> = {
    Warm: "Thanks so much for sending this over! I'm excited about it and want to lock down a few details before I put together a clear scope and timeline.",
    Concise: 'Thanks for the details. To prepare an accurate scope and timeline, could you confirm the following?',
    Consultative: `Thank you for the overview. Before I finalise deliverables and milestones for this ${profile.discipline.toLowerCase()} project, let's align on a few open points:`,
  }
  const closing: Record<FreelancerProfile['tone'], string> = {
    Warm: "Once I have these answers (or you fill in the short form), I'll send back a confirmed scope and kickoff plan. Looking forward to it!",
    Concise: "Once confirmed, I'll send the final brief, milestones and start date.",
    Consultative: "As soon as these points are settled, I'll update the scope checklist and send a project plan with exact dates and deliverables.",
  }
  return { intro: intro[profile.tone], closing: closing[profile.tone] }
}

// ---------------------------------------------------------------------------
// Rules-only analysis
// ---------------------------------------------------------------------------

function analyzeWithRules(input: AnalyzeInput, sources: QuoteSource[], checklist: ChecklistItem[]) {
  const b = new Builder(input.round)
  const clientSources = sources

  // Concrete values (dates, money, counts) are literally in the text => confirmed.
  for (const s of clientSources) {
    const { signals } = runPrepass(s.text)
    for (const sig of dedupeBy(signals, (x) => x.phrase.toLowerCase())) {
      const category: TrackerCategory =
        sig.kind === 'money'
          ? 'Constraints & Assets'
          : sig.kind === 'count' || sig.kind === 'deliverable'
            ? 'Deliverables & Scope'
            : 'Timeline & Dates'
      const label = {
        money: 'Amount stated',
        date: 'Date stated',
        count: 'Quantity stated',
        duration: 'Duration stated',
        deliverable: 'Deliverable named',
      }[sig.kind]
      b.confirmed({
        category,
        title: `${label}: ${sig.phrase}`,
        explanation: 'Value stated by the client.',
        quote: { start: sig.start, end: sig.end, text: sig.phrase, source: s },
      })
    }
  }

  // Checklist: settled only when the detector finds the phrase in a client source.
  for (const item of checklist) {
    let settled = false
    for (const s of clientSources) {
      const m = s.text.match(item.detect)
      if (m && m.index !== undefined) {
        settled = true
        // Skip if the phrase is already captured as a concrete value above.
        if (!b.overlaps(s.id, m.index, m.index + m[0].length)) {
          b.confirmed({
            category: item.category,
            title: item.title,
            explanation: 'Stated by the client.',
            quote: { start: m.index, end: m.index + m[0].length, text: m[0], source: s },
          })
        }
        break
      }
    }
    if (!settled) {
      b.missing({
        category: item.category,
        title: item.title,
        explanation: 'Not stated in the client messages.',
        task: item.todo(input.guided),
        question: item.question(input.guided),
        priority: item.priority,
      })
    }
  }

  // Vague terms (one per term) from every client message.
  const seen = new Set<string>()
  for (const s of clientSources) {
    for (const v of runPrepass(s.text).vague) {
      if (seen.has(v.term)) continue
      seen.add(v.term)
      b.unclear({
        category: v.category,
        title: `Vague term "${v.phrase}"`,
        explanation: v.explanation,
        question: v.question,
        priority: v.category === 'Timeline & Dates' ? 'high' : 'medium',
        quote: { start: v.start, end: v.end, text: v.phrase, source: s },
      })
    }
  }

  commonFacts(b, input)
  const drafts = toneDrafts(input.profile)
  return { ...b.finish(input.previousTodos), draftIntro: drafts.intro, draftClosing: drafts.closing }
}

// ---------------------------------------------------------------------------
// AI analysis
// ---------------------------------------------------------------------------

function assembleFromModel(
  out: ModelOutput,
  input: AnalyzeInput,
  sources: QuoteSource[],
  checklist: ChecklistItem[],
  /** A snapshot of an answer still being streamed: leave out checklist keys not reached yet. */
  partial = false,
) {
  const b = new Builder(input.round)
  let dropped = 0

  for (const c of out.confirmed) {
    const q = verifyQuote(sources, c.quote)
    if (!q) {
      dropped++
      continue
    }
    b.confirmed({ category: c.category, title: c.title.trim(), explanation: c.explanation.trim(), quote: q })
  }

  const byKey = new Map(out.checklist.map((c) => [c.key, c]))
  for (const item of checklist) {
    const entry = byKey.get(item.key)
    if (partial && !entry) continue
    const q = entry?.status === 'confirmed' ? verifyQuote(sources, entry.quote) : null
    if (entry?.status === 'confirmed' && !q) dropped++
    if (q) {
      const already = b.confirmedFacts.some((f) => f.quote && f.quote.toLowerCase() === q.text.toLowerCase())
      if (!already) {
        b.confirmed({
          category: item.category,
          title: item.title,
          explanation: entry?.note.trim() || 'Stated by the client.',
          quote: q,
        })
      }
    } else {
      b.missing({
        category: item.category,
        title: item.title,
        explanation: entry?.note.trim() && entry.status === 'missing' ? entry.note.trim() : 'Not stated in the client messages.',
        task: item.todo(input.guided),
        question: item.question(input.guided),
        priority: item.priority,
      })
    }
  }

  for (const u of out.unclear) {
    const q = verifyQuote(sources, u.quote)
    if (!q) {
      dropped++
      continue
    }
    b.unclear({
      category: u.category,
      title: u.title.trim(),
      explanation: u.explanation.trim(),
      question: u.question.trim(),
      priority: u.priority,
      quote: q,
    })
  }

  for (const m of out.other_missing.slice(0, 3)) {
    b.missing({
      category: m.category,
      title: m.title.trim(),
      explanation: m.explanation.trim(),
      task: `Confirm: ${m.title.trim()}`,
      question: m.question.trim(),
      priority: m.priority,
    })
  }

  commonFacts(b, input)
  const fallback = toneDrafts(input.profile)
  return {
    ...b.finish(input.previousTodos),
    draftIntro: out.draft_intro.trim() || fallback.intro,
    draftClosing: out.draft_closing.trim() || fallback.closing,
    roundSummary: out.round_summary.trim(),
    dropped,
  }
}

/** Called with a growing snapshot of the AI review while the model is still writing it. */
export type OnPartial = (partial: AnalyzeOutput) => void

const EMPTY_OUTPUT: ModelOutput = {
  confirmed: [],
  unclear: [],
  checklist: [],
  other_missing: [],
  draft_intro: '',
  draft_closing: '',
  round_summary: '',
}

/** Turns streamed model text into review snapshots, one per newly finished card. */
function partialEmitter(
  input: AnalyzeInput,
  sources: QuoteSource[],
  checklist: ChecklistItem[],
  onPartial: OnPartial,
): (textSoFar: string) => void {
  let lastCut = ''
  return (text) => {
    const obj = parsePartialObject(text)
    if (!obj) return
    const key = JSON.stringify(obj)
    if (key === lastCut) return
    lastCut = key
    const parsed = ModelOutput.safeParse({ ...EMPTY_OUTPUT, ...obj })
    if (!parsed.success) return
    try {
      const { dropped, ...rest } = assembleFromModel(parsed.data, input, sources, checklist, true)
      onPartial({ ...rest, engine: 'ai', meta: { droppedQuotes: dropped, streaming: true } })
    } catch (error) {
      console.warn('[analysis] skipped a partial snapshot:', error)
    }
  }
}

async function loadModelOutput(
  input: AnalyzeInput,
  sources: QuoteSource[],
  checklist: ChecklistItem[],
  onPartial?: OnPartial,
) {
  const messages = buildPrompt(input, sources, checklist)
  const schema = jsonSchema(checklist.map((c) => c.key))
  let lastError: unknown
  const started = Date.now()
  // One retry: model endpoints occasionally return malformed output. Skip it when the first
  // attempt (possibly ASI:One timing out, then OpenRouter) already used half the route's budget.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && Date.now() - started > 150_000) break
    try {
      const onText = onPartial ? partialEmitter(input, sources, checklist, onPartial) : undefined
      const { json, model } = await chatJson({ messages, schemaName: 'brief_review', schema }, onText)
      const parsed = ModelOutput.safeParse(json)
      if (parsed.success) return { output: parsed.data, model }
      lastError = new Error(`Model output did not match the schema: ${parsed.error.issues[0]?.message ?? ''}`)
    } catch (error) {
      lastError = error
      // Auth / payment / rate-limit errors won't improve on retry.
      const status = (error as { status?: number }).status
      if (status && [401, 402, 403, 429].includes(status)) break
    }
  }
  throw lastError instanceof Error ? lastError : new Error('AI analysis failed')
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Review a brief. With `onPartial`, the AI review is streamed: `onPartial` gets a growing
 * snapshot each time the model finishes a card, before the final result is returned.
 */
export async function analyzeBrief(input: AnalyzeInput, onPartial?: OnPartial): Promise<AnalyzeOutput> {
  const sources = buildSources(input)
  const checklist = buildChecklist(input.profile.services, input.profile.discipline)

  if (aiConfigured()) {
    try {
      const { output, model } = await loadModelOutput(input, sources, checklist, onPartial)
      const result = assembleFromModel(output, input, sources, checklist)
      const { dropped, ...rest } = result
      return { ...rest, engine: 'ai', meta: { model, droppedQuotes: dropped } }
    } catch (error) {
      console.error('[analysis] AI step failed, using rules:', error)
      const rules = analyzeWithRules(input, sources, checklist)
      return {
        ...rules,
        roundSummary: input.round === 0 ? 'Initial analysis.' : 'Applied the new client details.',
        engine: 'rules',
        meta: { fallbackReason: error instanceof Error ? error.message : 'AI analysis failed' },
      }
    }
  }

  const rules = analyzeWithRules(input, sources, checklist)
  return {
    ...rules,
    roundSummary: input.round === 0 ? 'Initial analysis.' : 'Applied the new client details.',
    engine: 'rules',
    meta: { fallbackReason: 'No AI key configured (ASI1_API_KEY or OPENROUTER_API_KEY)' },
  }
}
