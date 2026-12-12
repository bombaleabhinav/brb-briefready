// Browser-side client for the briefs API (src/app/api/briefs/*). All calls are same-origin
// and authenticated by the Supabase session cookie.

import { isAnalysisStream, NDJSON, readAnalysisStream, type OnPartialAnalysis } from '@/lib/analysisStream'
import { createClient } from '@/lib/supabase/client'
import type { BriefAttachment, BriefProject, GuidedAnswers, TrackerFact } from '@/types/brief'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const FRIENDLY: Record<number, string> = {
  401: 'Your session expired. Please sign in again.',
  404: 'This brief no longer exists.',
  413: 'That file is too large.',
  429: 'Too many requests. Please wait a moment and try again.',
}

function toApiError(status: number, data: Record<string, unknown>) {
  const message =
    (typeof data.message === 'string' && data.message) || FRIENDLY[status] || `Request failed (${status})`
  return new ApiError(message, status, typeof data.error === 'string' ? data.error : undefined)
}

async function request<T>(path: string, init?: RequestInit, onPartial?: OnPartialAnalysis): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        // Analysis routes then stream snapshots of the AI review while it is being written.
        ...(onPartial ? { Accept: NDJSON } : {}),
        ...(init?.headers as Record<string, string> | undefined),
      },
    })
  } catch {
    throw new ApiError('Network error. Check your connection and try again.', 0)
  }
  if (onPartial && res.ok && isAnalysisStream(res)) {
    let outcome
    try {
      outcome = await readAnalysisStream(res, onPartial)
    } catch {
      throw new ApiError('The connection dropped during the review. Please try again.', 0)
    }
    if (!outcome.ok) throw toApiError(outcome.status, outcome.body)
    return outcome.body as T
  }
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    // non-JSON error page
  }
  if (!res.ok) throw toApiError(res.status, data)
  return data as T
}

export async function listBriefs(): Promise<BriefProject[]> {
  return (await request<{ briefs: BriefProject[] }>('/api/briefs')).briefs
}

/** Id and last-change time of every brief: a cheap way to spot briefs created or edited elsewhere. */
export async function listBriefSummaries(): Promise<{ id: string; updatedAt: string }[]> {
  return (await request<{ briefs: { id: string; updatedAt: string }[] }>('/api/briefs?summary=1')).briefs
}

export async function createBrief(
  body: { duplicateOf?: string; title?: string; clientName?: string } = {},
): Promise<BriefProject> {
  return (await request<{ brief: BriefProject }>('/api/briefs', { method: 'POST', body: JSON.stringify(body) })).brief
}

export async function getBrief(id: string): Promise<BriefProject> {
  return (await request<{ brief: BriefProject }>(`/api/briefs/${id}`)).brief
}

export type BriefPatch = Partial<
  Pick<
    BriefProject,
    | 'title'
    | 'clientName'
    | 'originalText'
    | 'guidedAnswers'
    | 'draftIntro'
    | 'draftClosing'
    | 'questions'
    | 'todoItems'
    | 'formOpen'
    | 'reviewItems'
    | 'highlights'
  > & { confirmedFacts: TrackerFact[] }
>

export async function updateBrief(id: string, patch: BriefPatch): Promise<void> {
  await request(`/api/briefs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
}

export async function deleteBrief(id: string): Promise<void> {
  await request(`/api/briefs/${id}`, { method: 'DELETE' })
}

export async function analyzeBrief(
  id: string,
  body: { title?: string; clientName?: string; originalText: string; guidedAnswers?: GuidedAnswers },
  /** Gets growing snapshots of the AI review while it is being written. */
  onPartial?: OnPartialAnalysis,
): Promise<BriefProject> {
  return (
    await request<{ brief: BriefProject }>(
      `/api/briefs/${id}/analyze`,
      { method: 'POST', body: JSON.stringify(body) },
      onPartial,
    )
  ).brief
}

export async function submitFollowUp(
  id: string,
  body: { replyText: string } | { submissionId: string },
  /** Gets growing snapshots of the AI review while it is being written. */
  onPartial?: OnPartialAnalysis,
): Promise<BriefProject> {
  return (
    await request<{ brief: BriefProject }>(
      `/api/briefs/${id}/followups`,
      { method: 'POST', body: JSON.stringify(body) },
      onPartial,
    )
  ).brief
}

export async function dismissSubmission(briefId: string, submissionId: string): Promise<void> {
  await request(`/api/briefs/${briefId}/submissions/${submissionId}`, { method: 'DELETE' })
}

/** Client form answers waiting to be applied, per brief id. */
export async function fetchPendingAnswers(): Promise<Record<string, { count: number; latestAt: string }>> {
  return (await request<{ pending: Record<string, { count: number; latestAt: string }> }>('/api/form-answers/pending'))
    .pending
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const ACCEPTED_FILES = '.pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.gif'

function safeName(name: string) {
  const base = name.split(/[\/]/).pop() ?? 'file'
  return (base.replace(/[^\w.\- ()]+/g, '_').trim() || 'file').slice(0, 120)
}

/** Upload a file straight to Supabase Storage, then register it (the server reads its text). */
export async function uploadAttachment(userId: string, briefId: string, file: File): Promise<BriefAttachment> {
  if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(`${file.name} is larger than 10 MB.`, 413)
  const supabase = createClient()
  const path = `${userId}/${briefId}/${crypto.randomUUID()}-${safeName(file.name)}`
  const { error } = await supabase.storage
    .from('brief-attachments')
    .upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false })
  if (error) throw new ApiError(`Upload failed for ${file.name}: ${error.message}`, 500)

  return (
    await request<{ attachment: BriefAttachment }>(`/api/briefs/${briefId}/attachments`, {
      method: 'POST',
      body: JSON.stringify({ storagePath: path, name: file.name, sizeBytes: file.size, mimeType: file.type || '' }),
    })
  ).attachment
}

export async function deleteAttachment(briefId: string, attachmentId: string): Promise<void> {
  await request(`/api/briefs/${briefId}/attachments/${attachmentId}`, { method: 'DELETE' })
}

/** Public client form URL for a brief. */
export function shareUrlFor(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  return `${origin}/f/${token}`
}
