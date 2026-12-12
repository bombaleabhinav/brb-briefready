// Browser side of the streamed analysis routes (see src/lib/server/analysisStream.ts). A request
// sent with `Accept: application/x-ndjson` gets one JSON object per line: growing `partial`
// snapshots of the AI review while it is written, then `done` (or `error`) with the normal body.

import type { BriefProject } from '@/types/brief'

/** The analysis part of a brief: everything the review board, draft and trackers read. */
export type AnalysisFields = Pick<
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

export type OnPartialAnalysis = (analysis: AnalysisFields) => void

export const NDJSON = 'application/x-ndjson'

export type StreamOutcome =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; body: Record<string, unknown> }

export function isAnalysisStream(res: Response): boolean {
  return (res.headers.get('content-type') ?? '').includes(NDJSON)
}

/** Read a streamed response, passing each snapshot to `onPartial`, and return the final line. */
export async function readAnalysisStream(res: Response, onPartial: OnPartialAnalysis): Promise<StreamOutcome> {
  if (!res.body) return { ok: false, status: 0, body: {} }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let outcome: StreamOutcome | null = null

  const handle = (line: string) => {
    if (!line) return
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line)
    } catch {
      return
    }
    if (event.type === 'partial' && event.analysis) onPartial(event.analysis as AnalysisFields)
    else if (event.type === 'done') outcome = { ok: true, body: event }
    else if (event.type === 'error') outcome = { ok: false, status: Number(event.status) || 500, body: event }
  }

  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, newline).trim())
      buffer = buffer.slice(newline + 1)
    }
  }
  handle(buffer.trim())

  return outcome ?? { ok: false, status: 0, body: { message: 'The review was interrupted. Please try again.' } }
}
