import 'server-only'

import type { AnalyzeOutput, OnPartial } from './analysis/pipeline'

// Streams an analysis to the browser as NDJSON, one JSON object per line:
//   {"type":"partial","analysis":{...}}   a growing snapshot while the AI is still writing
//   {"type":"done", ...body}              the route's normal JSON body, once everything is saved
//   {"type":"error","status":500, ...}    the route's normal error body
// Clients opt in with `Accept: application/x-ndjson`; everyone else gets the plain JSON response.

export const NDJSON = 'application/x-ndjson'

/** The analysis fields of a brief, as the review board reads them. */
export function analysisSnapshot(result: AnalyzeOutput) {
  return {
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
}

/**
 * Run `run` and answer with its response. When the client asked for a stream, `run` gets an
 * `onPartial` that forwards snapshots, and its final response is sent as the last line.
 */
export async function streamOrJson(
  request: Request,
  run: (onPartial?: OnPartial) => Promise<Response>,
): Promise<Response> {
  if (!(request.headers.get('accept') ?? '').includes(NDJSON)) return run()

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
      try {
        const res = await run((partial) => send({ type: 'partial', analysis: analysisSnapshot(partial) }))
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
        send(res.ok ? { ...body, type: 'done' } : { ...body, type: 'error', status: res.status })
      } catch (error) {
        console.error('[analysisStream] failed:', error)
        send({ type: 'error', status: 500, error: 'analysis_failed', message: 'Could not review this message. Please try again.' })
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': `${NDJSON}; charset=utf-8`,
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}
