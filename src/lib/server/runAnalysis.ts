import 'server-only'

import { DEFAULT_GUIDED_ANSWERS, type GuidedAnswers } from '@/types/brief'

import { analyzeBrief, type AnalysisAttachment, type AnalyzeOutput, type OnPartial } from './analysis/pipeline'
import { ATTACHMENT_BUCKET, MAX_IMAGE_BYTES_FOR_MODEL } from './attachments'
import { loadFreelancer, type BriefRow, type Supabase } from './briefs'

const MAX_IMAGES_FOR_MODEL = 3

/** Attachments with their extracted text, plus up to 3 images as data URLs for the vision model. */
async function loadAttachmentsForAnalysis(supabase: Supabase, briefId: string): Promise<AnalysisAttachment[]> {
  const { data, error } = await supabase
    .from('brief_attachments')
    .select('name, kind, mime_type, size_bytes, storage_path, extracted_text')
    .eq('brief_id', briefId)
    .order('created_at')
  if (error) throw error

  let images = 0
  const out: AnalysisAttachment[] = []
  for (const a of data ?? []) {
    const item: AnalysisAttachment = { name: a.name, kind: a.kind, text: a.extracted_text ?? '' }
    const isImage = a.kind === 'image' && /^image\/(png|jpe?g|webp|gif)$/.test(a.mime_type)
    if (isImage && images < MAX_IMAGES_FOR_MODEL && Number(a.size_bytes) <= MAX_IMAGE_BYTES_FOR_MODEL) {
      const { data: blob } = await supabase.storage.from(ATTACHMENT_BUCKET).download(a.storage_path)
      if (blob) {
        const base64 = Buffer.from(await blob.arrayBuffer()).toString('base64')
        item.imageDataUrl = `data:${a.mime_type};base64,${base64}`
        images++
      }
    }
    out.push(item)
  }
  return out
}

export interface AnalysisFields {
  title?: string
  clientName?: string
  originalText: string
  guided: GuidedAnswers
}

/**
 * Run the analysis for a brief at `round` (0 = first analysis) using its stored text,
 * follow-ups and attachments. `newFollowUp` is a reply that is not stored yet.
 */
export async function computeAnalysis(params: {
  supabase: Supabase
  userId: string
  brief: BriefRow
  round: 0 | 1 | 2
  originalText?: string
  guided?: GuidedAnswers
  newFollowUp?: { round: 1 | 2; text: string; source: 'freelancer' | 'client_form' }
  /** Streams growing snapshots of the AI review while it is being written. */
  onPartial?: OnPartial
}): Promise<AnalyzeOutput> {
  const { supabase, userId, brief, round } = params

  const { data: followRows, error: followError } = await supabase
    .from('brief_followups')
    .select('round, source, reply_text')
    .eq('brief_id', brief.id)
    .lte('round', round)
    .order('round')
  if (followError) throw followError

  const followUps = (followRows ?? []).map((f) => ({
    round: f.round as 1 | 2,
    text: f.reply_text as string,
    source: f.source as 'freelancer' | 'client_form',
  }))
  if (params.newFollowUp) followUps.push(params.newFollowUp)

  const [attachments, profile] = await Promise.all([
    loadAttachmentsForAnalysis(supabase, brief.id),
    loadFreelancer(supabase, userId),
  ])

  return analyzeBrief({
    originalText: params.originalText ?? brief.original_text,
    followUps,
    attachments,
    // A brief made without guided answers (e.g. from the Chrome extension) stores {}: fill in the defaults.
    guided: params.guided ?? { ...DEFAULT_GUIDED_ANSWERS, ...brief.guided_answers },
    profile,
    round,
    previousTodos: brief.stage === 'split-review' ? brief.todo_items : undefined,
  }, params.onPartial)
}

/** Store an analysis result on the brief. */
export async function saveAnalysis(
  supabase: Supabase,
  briefId: string,
  round: 0 | 1 | 2,
  result: AnalyzeOutput,
  fields: Partial<AnalysisFields> = {},
) {
  const { error } = await supabase
    .from('briefs')
    .update({
      ...(fields.title !== undefined ? { title: fields.title } : {}),
      ...(fields.clientName !== undefined ? { client_name: fields.clientName } : {}),
      ...(fields.originalText !== undefined ? { original_text: fields.originalText } : {}),
      ...(fields.guided !== undefined ? { guided_answers: fields.guided } : {}),
      stage: 'split-review',
      iteration: round,
      highlights: result.highlights,
      review_items: result.reviewItems,
      confirmed_facts: result.confirmedFacts,
      todo_items: result.todoItems,
      questions: result.questions,
      draft_intro: result.draftIntro,
      draft_closing: result.draftClosing,
      analysis_engine: result.engine,
      analysis_meta: result.meta,
    })
    .eq('id', briefId)
  if (error) throw error
}
