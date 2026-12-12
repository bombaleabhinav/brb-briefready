import 'server-only'

import { SITE_NAME, SITE_URL } from '@/lib/site'

// Minimal OpenRouter client (OpenAI-compatible chat completions with JSON-schema output).
// Fallback provider: ASI:One (./asi1.ts) is tried first, see ./ai.ts.

export const DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl:free'
export const DEFAULT_FALLBACK_MODEL = 'nvidia/nemotron-3.5-super-vl'

export function openRouterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY)
}

export function modelIds(): string[] {
  const primary = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_MODEL
  const fallback = process.env.OPENROUTER_FALLBACK_MODEL?.trim() ?? DEFAULT_FALLBACK_MODEL
  return fallback && fallback !== primary ? [primary, fallback] : [primary]
}

export type ChatContent =
  | string
  | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: ChatContent
}

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'OpenRouterError'
  }
}

/** Call the model and return the parsed JSON object it produced. */
export async function chatJson(params: {
  messages: ChatMessage[]
  schemaName: string
  schema: Record<string, unknown>
  maxTokens?: number
  timeoutMs?: number
}): Promise<{ json: unknown; model: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY
  if (!apiKey) throw new OpenRouterError('OPENROUTER_API_KEY is not set')

  const models = modelIds()
  const body = {
    model: models[0],
    ...(models.length > 1 ? { models } : {}),
    messages: params.messages,
    temperature: 0.1,
    // Includes reasoning tokens. Nemotron ignores `effort: 'low'` and can reason for 6k+ tokens
    // before answering; a lower cap ends the reply with no content or with truncated JSON.
    max_tokens: params.maxTokens ?? 12000,
    response_format: {
      type: 'json_schema',
      json_schema: { name: params.schemaName, strict: true, schema: params.schema },
    },
    // Only route to providers that honour the JSON schema.
    provider: { require_parameters: true },
    // Keep latency down: the task is extraction, not open-ended reasoning.
    reasoning: { effort: 'low', exclude: true },
  }

  let res: Response
  try {
    res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': SITE_URL,
        'X-Title': SITE_NAME,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(params.timeoutMs ?? 120_000),
      cache: 'no-store',
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    throw new OpenRouterError(timedOut ? 'The AI model took too long to respond' : 'Could not reach OpenRouter')
  }

  const raw = await res.text()
  if (!res.ok) {
    let detail = raw.slice(0, 300)
    try {
      detail = (JSON.parse(raw) as { error?: { message?: string } }).error?.message ?? detail
    } catch {
      // keep raw text
    }
    throw new OpenRouterError(`OpenRouter ${res.status}: ${detail}`, res.status)
  }

  let payload: { model?: string; choices?: { message?: { content?: string | null } }[]; error?: { message?: string } }
  try {
    payload = JSON.parse(raw)
  } catch {
    throw new OpenRouterError('OpenRouter returned a non-JSON response')
  }
  if (payload.error) throw new OpenRouterError(`OpenRouter: ${payload.error.message ?? 'unknown error'}`)

  const content = payload.choices?.[0]?.message?.content
  if (!content) throw new OpenRouterError('The model returned an empty answer')

  return { json: parseJsonLoose(content), model: payload.model ?? models[0] }
}

/** Parse JSON, tolerating code fences or text around the object. */
export function parseJsonLoose(content: string): unknown {
  const trimmed = content.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/)
    const candidate = fenced?.[1] ?? trimmed.slice(trimmed.indexOf('{'), trimmed.lastIndexOf('}') + 1)
    try {
      return JSON.parse(candidate)
    } catch {
      throw new OpenRouterError('The model did not return valid JSON')
    }
  }
}
