import 'server-only'

import { parseJsonLoose, type ChatMessage } from './openrouter'

// Minimal ASI:One client (https://api.asi1.ai, OpenAI-compatible chat completions with JSON-schema
// output). Docs: https://innovationlab.fetch.ai/resources/docs/asione/asi1-api-reference

export const ASI1_DEFAULT_MODEL = 'asi1'

export function asi1Configured(): boolean {
  return Boolean(process.env.ASI1_API_KEY)
}

export function asi1Model(): string {
  return process.env.ASI1_MODEL?.trim() || ASI1_DEFAULT_MODEL
}

export class Asi1Error extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'Asi1Error'
  }
}

/** Call ASI:One and return the parsed JSON object it produced. */
export async function chatJsonAsi1(params: {
  messages: ChatMessage[]
  schemaName: string
  schema: Record<string, unknown>
  maxTokens?: number
  timeoutMs?: number
}): Promise<{ json: unknown; model: string }> {
  const apiKey = process.env.ASI1_API_KEY
  if (!apiKey) throw new Asi1Error('ASI1_API_KEY is not set')

  const model = asi1Model()
  // ASI:One rejects unknown top-level fields with 400 unknown_parameter, so only send documented
  // ones (no OpenRouter-specific `provider`, `models` or `reasoning`).
  const body = {
    model,
    messages: params.messages,
    temperature: 0.1,
    // Reasoning tokens count against this cap on asi1 / asi1-ultra.
    max_tokens: params.maxTokens ?? 12000,
    // The task is extraction, not open-ended reasoning: keep latency down.
    reasoning_effort: 'low',
    response_format: {
      type: 'json_schema',
      json_schema: { name: params.schemaName, strict: true, schema: params.schema },
    },
  }

  let res: Response
  try {
    res = await fetch('https://api.asi1.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(params.timeoutMs ?? 90_000),
      cache: 'no-store',
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    throw new Asi1Error(timedOut ? 'ASI:One took too long to respond' : 'Could not reach ASI:One')
  }

  const raw = await res.text()
  if (!res.ok) {
    let detail = raw.slice(0, 300)
    try {
      // Usual shape is { error: { message } }; 402 puts `message` at the top level.
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string }
      detail = parsed.error?.message ?? parsed.message ?? detail
    } catch {
      // keep raw text
    }
    throw new Asi1Error(`ASI:One ${res.status}: ${detail}`, res.status)
  }

  let payload: {
    model?: string
    choices?: { finish_reason?: string; message?: { content?: string | null } }[]
    error?: { message?: string }
  }
  try {
    payload = JSON.parse(raw)
  } catch {
    throw new Asi1Error('ASI:One returned a non-JSON response')
  }
  if (payload.error) throw new Asi1Error(`ASI:One: ${payload.error.message ?? 'unknown error'}`)

  const choice = payload.choices?.[0]
  if (choice?.finish_reason === 'length') throw new Asi1Error('ASI:One answer was cut off (max_tokens)')
  const content = choice?.message?.content
  if (!content) throw new Asi1Error('ASI:One returned an empty answer')

  return { json: parseJsonLoose(content), model: payload.model ?? model }
}
