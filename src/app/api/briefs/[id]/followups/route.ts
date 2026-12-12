import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import { jsonError, loadBrief, parseUuid, requireUser, toProject } from '@/lib/server/briefs'
import { streamOrJson } from '@/lib/server/analysisStream'
import { computeAnalysis, saveAnalysis } from '@/lib/server/runAnalysis'

export const maxDuration = 300

const FollowUpBody = z
  .object({
    /** Reply pasted by the freelancer. */
    replyText: z.string().trim().min(1).max(20000).optional(),
    /** Or: apply answers the client sent through the form. */
    submissionId: z.uuid().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.replyText) !== Boolean(v.submissionId), {
    message: 'Send either replyText or submissionId',
  })

/**
 * POST /api/briefs/:id/followups
 * Process the client's next reply as follow-up round 1 or 2 (max 2 per brief) and re-run the review.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/briefs/[id]/followups'>) {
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
  const parsed = FollowUpBody.safeParse(body)
  if (!parsed.success) return jsonError(400, 'validation_failed', parsed.error.issues[0]?.message)

  const brief = await loadBrief(auth.supabase, id)
  if (!brief) return jsonError(404, 'not_found')
  if (brief.stage !== 'split-review') return jsonError(409, 'not_analyzed', 'Analyse the brief first.')
  if (brief.iteration >= 2) return jsonError(409, 'max_iterations', 'This brief already used its 2 follow-up rounds.')

  const round = (brief.iteration + 1) as 1 | 2
  let replyText = parsed.data.replyText ?? ''
  let source: 'freelancer' | 'client_form' = 'freelancer'

  if (parsed.data.submissionId) {
    const { data: sub } = await auth.supabase
      .from('form_submissions')
      .select('id, submitter_name, answers, applied_round')
      .eq('id', parsed.data.submissionId)
      .eq('brief_id', id)
      .maybeSingle()
    if (!sub) return jsonError(404, 'submission_not_found')
    if (sub.applied_round) return jsonError(409, 'already_applied', 'These answers were already applied.')
    const answers = (sub.answers ?? []) as { question: string; answer: string }[]
    replyText = answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join('\n\n')
    source = 'client_form'
  }

  return streamOrJson(request, async (onPartial) => {
    const openBefore = brief.todo_items.filter((t) => !t.done).length

    let result
    try {
      result = await computeAnalysis({
        supabase: auth.supabase,
        userId: auth.userId,
        brief,
        round,
        newFollowUp: { round, text: replyText, source },
        onPartial,
      })
    } catch (error) {
      console.error('[api/briefs/:id/followups] analysis failed:', error)
      return jsonError(500, 'analysis_failed', 'Could not process this reply. Please try again.')
    }

    const openAfter = result.todoItems.filter((t) => !t.done).length
    const { error: insertError } = await auth.supabase.from('brief_followups').insert({
      brief_id: id,
      user_id: auth.userId,
      round,
      source,
      reply_text: replyText,
      resolved_count: Math.max(0, openBefore - openAfter),
      summary_note: result.roundSummary.slice(0, 500),
    })
    if (insertError) {
      // Unique (brief_id, round): another request already processed this round.
      if (insertError.code === '23505') return jsonError(409, 'round_taken', 'This round was already processed.')
      console.error('[api/briefs/:id/followups] insert failed:', insertError)
      return jsonError(500, 'save_failed')
    }

    try {
      await saveAnalysis(auth.supabase, id, round, result)
    } catch (error) {
      console.error('[api/briefs/:id/followups] save failed:', error)
      await auth.supabase.from('brief_followups').delete().eq('brief_id', id).eq('round', round)
      return jsonError(500, 'save_failed')
    }

    if (parsed.data.submissionId) {
      await auth.supabase.from('form_submissions').update({ applied_round: round }).eq('id', parsed.data.submissionId)
    }

    const fresh = await loadBrief(auth.supabase, id)
    return NextResponse.json({ brief: toProject(fresh!) })
  })
}
