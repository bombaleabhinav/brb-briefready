export type Discipline =
  | 'Product & UI/UX Design'
  | 'Full-Stack Web Development'
  | 'Brand Identity & Visual Design'
  | 'No-Code / Webflow & Framer'
  | 'Copywriting & Content Strategy'

export type TypicalClient = 'Startups' | 'Agencies' | 'SMBs' | 'Enterprise'

export type DraftTone = 'Warm' | 'Concise' | 'Consultative'

export interface FreelancerProfile {
  name: string
  email: string
  studioName: string
  discipline: Discipline
  services: string[]
  typicalClient: TypicalClient
  tone: DraftTone
  onboarded: boolean
}

export type BriefItemStatus = 'confirmed' | 'unclear' | 'missing'

export const TRACKER_CATEGORIES = [
  'Goals & Audience',
  'Deliverables & Scope',
  'Timeline & Dates',
  'Constraints & Assets',
] as const

export type TrackerCategory = (typeof TRACKER_CATEGORIES)[number]

export type AttachmentExtractStatus = 'ok' | 'empty' | 'unsupported' | 'failed' | 'skipped'

export interface BriefAttachment {
  id: string
  name: string
  sizeLabel: string
  sizeBytes: number
  mimeType: string
  kind: 'document' | 'image' | 'brief'
  /** Whether text could be read from the file for analysis. */
  extractStatus: AttachmentExtractStatus
}

export interface GuidedAnswers {
  pricingModel: 'Fixed scope' | 'Milestone-based' | 'Hourly / Retainer'
  contentOwner: 'Client provides' | 'Freelancer writes' | 'To be decided'
  revisionRounds: '2 rounds' | '3 rounds' | 'Flexible'
  extraNotes: string
}

export interface ReviewItem {
  id: string
  status: BriefItemStatus
  category: TrackerCategory
  title: string
  quote?: string
  explanation: string
  round: 0 | 1 | 2
  /** True once the freelancer dragged this card to another column. */
  movedByUser?: boolean
  /** Question to ask the client if this item is (or is moved to) unclear / missing. */
  suggestedQuestion?: string
  /** Ids of the question, todo and confirmed fact generated for this item, so moves stay in sync. */
  questionId?: string
  todoId?: string
  factId?: string
}

export interface TextHighlight {
  id: string
  start: number
  end: number
  text: string
  status: 'confirmed' | 'unclear'
  reviewId: string
  reason: string
}

export interface TrackerFact {
  id: string
  category: TrackerCategory
  label: string
  detail: string
  quote?: string
  round: 0 | 1 | 2
  resolved?: boolean
}

export interface TrackerTodo {
  id: string
  category: TrackerCategory
  task: string
  severity: 'missing' | 'unclear'
  priority: 'high' | 'medium' | 'low'
  done: boolean
  linkedQuote?: string
  round: 0 | 1 | 2
}

export interface DraftQuestion {
  id: string
  priority: 'high' | 'medium' | 'low'
  question: string
  reason: string
  included: boolean
  category: TrackerCategory
}

export interface FollowUpEntry {
  round: 1 | 2
  source: 'freelancer' | 'client_form'
  clientReply: string
  /** ISO timestamp */
  timestamp: string
  resolvedCount: number
  summaryNote: string
}

/**
 * Client questionnaire shown at /f/<shareToken>. Built from the brief's included questions by
 * buildQuestionnaire() (src/lib/questionnaire.ts): `kind === 'mcq'` renders option cards (plus an
 * optional note), `kind === 'text'` an open text box. One question is shown at a time.
 */
export type QuestionnaireItemKind = 'mcq' | 'text'

export interface QuestionnaireOption {
  id: string
  label: string
  hint?: string
}

export interface InteractiveQuestion {
  id: string
  /** Determines UI input control: 'mcq' (option cards) or 'text' (open text area) */
  kind: QuestionnaireItemKind
  prompt: string
  helperText?: string
  category: TrackerCategory
  /** 'original-draft' maps from the brief's questions; 'extra' is an optional standard question added after them */
  source: 'original-draft' | 'extra'
  required: boolean
  /** Provided when kind === 'mcq' */
  options?: QuestionnaireOption[]
  allowMultiple?: boolean
  /** Allows adding a quick custom note alongside an MCQ choice */
  allowCustomInput?: boolean
  /** Provided when kind === 'text' (or custom input note) */
  placeholder?: string
}

export interface FormSubmissionAnswer {
  questionId: string
  question: string
  /** Full answer as text (chosen options + note for multiple choice). This is what follow-up rounds read. */
  answer: string
  /** How the question was asked on the form. Missing on submissions from the older text-only form. */
  kind?: QuestionnaireItemKind
  /** Option labels the client picked, for multiple-choice questions. */
  choices?: string[]
}

/** Answers a client sent through the public form link. */
export interface FormSubmission {
  id: string
  submitterName: string
  answers: FormSubmissionAnswer[]
  appliedRound: 1 | 2 | null
  /** ISO timestamp */
  createdAt: string
}

export interface AnalysisMeta {
  /** Model id used, when the AI step ran. */
  model?: string
  /** Why the analysis fell back to rules only, if it did. */
  fallbackReason?: string
  /** Quotes returned by the model that could not be found in the source text (dropped). */
  droppedQuotes?: number
  /** Set on snapshots sent while the AI review is still being written (never stored). */
  streaming?: boolean
}

export interface BriefProject {
  id: string
  title: string
  clientName: string
  /** ISO timestamps */
  createdAt: string
  updatedAt: string
  stage: 'composer' | 'split-review'
  iteration: 0 | 1 | 2
  originalText: string
  attachments: BriefAttachment[]
  guidedAnswers: GuidedAnswers
  highlights: TextHighlight[]
  reviewItems: ReviewItem[]
  confirmedFacts: TrackerFact[]
  todoItems: TrackerTodo[]
  draftIntro: string
  draftClosing: string
  questions: DraftQuestion[]
  followUps: FollowUpEntry[]
  submissions: FormSubmission[]
  /** Public client form token: the form lives at /f/<shareToken>. */
  shareToken: string
  formOpen: boolean
  analysisEngine: 'ai' | 'rules' | null
  analysisMeta: AnalysisMeta
}

export const DEFAULT_GUIDED_ANSWERS: GuidedAnswers = {
  pricingModel: 'Fixed scope',
  contentOwner: 'To be decided',
  revisionRounds: '2 rounds',
  extraNotes: '',
}
