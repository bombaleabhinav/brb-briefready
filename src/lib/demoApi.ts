// Shared types and helpers for the landing-page demo chat. Answers come from the public
// /api/demo/analyze route (the same AI pipeline as a signed-in brief, unsaved);
// the fixed samples in src/lib/demoSamples.ts are the fallback when that call fails.

import { DEFAULT_GUIDED_ANSWERS, type BriefProject } from '@/types/brief'

export class DemoApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'DemoApiError'
  }
}

/**
 * Runs the real analysis on a client message without an account. Nothing is saved.
 * `timeoutMs` gives up early (status 408), for callers that have a fallback answer.
 */
export async function analyzeDemo(text: string, options: { timeoutMs?: number } = {}): Promise<DemoAnalysis> {
  let res: Response
  try {
    res = await fetch('/api/demo/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      cache: 'no-store',
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new DemoApiError('The review took too long. Please try again.', 408)
    }
    throw new DemoApiError('Network error. Check your connection and try again.', 0)
  }
  let data: { analysis?: DemoAnalysis; message?: string } = {}
  try {
    data = await res.json()
  } catch {
    // non-JSON error page
  }
  if (!res.ok || !data.analysis) {
    throw new DemoApiError(data.message || `Request failed (${res.status})`, res.status)
  }
  return data.analysis
}

/** The analysis part of a brief: everything the review board, draft and trackers read. */
export type DemoAnalysis = Pick<
  BriefProject,
  | 'highlights'
  | 'reviewItems'
  | 'confirmedFacts'
  | 'todoItems'
  | 'questions'
  | 'draftIntro'
  | 'draftClosing'
  | 'analysisEngine'
  | 'analysisMeta'
>

/** A throwaway, unsaved brief around a demo analysis, so the workspace components can render it. */
export function toDemoProject(params: {
  id: string
  title: string
  originalText: string
  analysis: DemoAnalysis
}): BriefProject {
  const now = new Date().toISOString()
  return {
    id: params.id,
    title: params.title,
    clientName: 'Your client',
    createdAt: now,
    updatedAt: now,
    stage: 'split-review',
    iteration: 0,
    originalText: params.originalText,
    attachments: [],
    guidedAnswers: DEFAULT_GUIDED_ANSWERS,
    followUps: [],
    submissions: [],
    shareToken: '',
    formOpen: false,
    ...params.analysis,
  }
}
