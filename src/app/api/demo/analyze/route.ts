import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'

import type { DemoAnalysis } from '@/lib/demoApi'
import { analyzeBrief, type AnalyzeInput } from '@/lib/server/analysis/pipeline'
import { jsonError } from '@/lib/server/briefs'
import { DEFAULT_GUIDED_ANSWERS } from '@/types/brief'

// The model call can take a while on free endpoints.
export const maxDuration = 300

/** Shorter than the workspace limit: the demo is for a quick try, not full briefs. */
const MAX_DEMO_CHARS = 4000

const DemoBody = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'Paste a client message first')
      .max(MAX_DEMO_CHARS, `Keep the demo message under ${MAX_DEMO_CHARS} characters`),
  })
  .strict()

/** The landing page has no account, so it answers as a generic web freelancer. */
const DEMO_PROFILE: AnalyzeInput['profile'] = {
  name: '',
  studioName: '',
  discipline: 'Full-Stack Web Development',
  services: ['Marketing Websites', 'Landing Pages', 'Web / SaaS UI'],
  typicalClient: 'SMBs',
  tone: 'Warm',
}

// Best-effort per-IP limit so the public endpoint can't drain the AI keys. It lives in
// this server instance's memory, so on serverless it limits per warm instance, not globally.
const WINDOW_MS = 10 * 60 * 1000
const MAX_PER_WINDOW = 8
const hits = new Map<string, number[]>()

function rateLimited(ip: string): boolean {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent)
    return true
  }
  recent.push(now)
  hits.set(ip, recent)
  if (hits.size > 5000) {
    for (const [key, times] of hits) if (times.every((t) => now - t >= WINDOW_MS)) hits.delete(key)
  }
  return false
}

function clientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown'
  )
}

/**
 * POST /api/demo/analyze
 * Public, unsaved analysis for the landing-page chat. Same pipeline as a signed-in brief,
 * with a generic freelancer profile and no attachments or follow-ups.
 */
export async function POST(request: NextRequest) {
  if (rateLimited(clientIp(request))) {
    return jsonError(429, 'rate_limited', 'You have tried the demo a lot. Sign up free to keep going, or wait a few minutes.')
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jsonError(400, 'invalid_json')
  }
  const parsed = DemoBody.safeParse(body)
  if (!parsed.success) return jsonError(400, 'validation_failed', parsed.error.issues[0]?.message)

  try {
    const result = await analyzeBrief({
      originalText: parsed.data.text,
      followUps: [],
      attachments: [],
      guided: DEFAULT_GUIDED_ANSWERS,
      profile: DEMO_PROFILE,
      round: 0,
    })
    const analysis: DemoAnalysis = {
      highlights: result.highlights,
      reviewItems: result.reviewItems,
      confirmedFacts: result.confirmedFacts,
      todoItems: result.todoItems,
      questions: result.questions,
      draftIntro: result.draftIntro,
      draftClosing: result.draftClosing,
      analysisEngine: result.engine,
      analysisMeta: result.meta,
    }
    return NextResponse.json({ analysis })
  } catch (error) {
    console.error('[api/demo/analyze] failed:', error)
    return jsonError(500, 'analysis_failed', 'Could not review this message. Please try again.')
  }
}
