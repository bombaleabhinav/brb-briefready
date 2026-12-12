import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import { GuidedAnswersSchema, jsonError, loadBrief, parseUuid, requireUser, toProject } from '@/lib/server/briefs'
import { streamOrJson } from '@/lib/server/analysisStream'
import { computeAnalysis, saveAnalysis } from '@/lib/server/runAnalysis'
import { DEFAULT_GUIDED_ANSWERS } from '@/types/brief'

// The model call can take a while on free endpoints.
export const maxDuration = 300

const AnalyzeBody = z
  .object({
    title: z.string().trim().max(200).optional(),
    clientName: z.string().trim().max(200).optional(),
    originalText: z.string().trim().min(1, 'Paste the client request first').max(20000),
    guidedAnswers: GuidedAnswersSchema.optional(),
  })
  .strict()

/**
 * POST /api/briefs/:id/analyze
 * Analyse (or re-analyse after editing the wording) the client request and store the review.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/briefs/[id]/analyze'>) {
  const id = parseUuid((await ctx.params).id)
  if (!id) return jsonError(404, 'not_found')
  const auth = await requireUser()
  if (auth.error) return auth.error

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jsonError(400, 'invalid_json')
  }
  const parsed = AnalyzeBody.safeParse(body)
  if (!parsed.success) return jsonError(400, 'validation_failed', parsed.error.issues[0]?.message)

  const brief = await loadBrief(auth.supabase, id)
  if (!brief) return jsonError(404, 'not_found')

  const round = Math.min(2, Math.max(0, brief.iteration)) as 0 | 1 | 2
  const fields = {
    title: parsed.data.title || (brief.stage === 'composer' ? 'Untitled Client Brief' : undefined),
    clientName: parsed.data.clientName,
    originalText: parsed.data.originalText,
    // Briefs created without guided answers (e.g. from the Chrome extension) store {}: fill in the defaults.
    guided: parsed.data.guidedAnswers ?? { ...DEFAULT_GUIDED_ANSWERS, ...brief.guided_answers },
  }

  return streamOrJson(request, async (onPartial) => {
    try {
      const result = await computeAnalysis({
        supabase: auth.supabase,
        userId: auth.userId,
        brief,
        round,
        originalText: fields.originalText,
        guided: fields.guided,
        onPartial,
      })
      await saveAnalysis(auth.supabase, id, round, result, fields)
    } catch (error) {
      console.error('[api/briefs/:id/analyze] failed:', error)
      return jsonError(500, 'analysis_failed', 'Could not analyse this brief. Please try again.')
    }

    const fresh = await loadBrief(auth.supabase, id)
    return NextResponse.json({ brief: toProject(fresh!) })
  })
}
