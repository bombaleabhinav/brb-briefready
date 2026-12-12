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

export interface Asi1Params {
  messages: ChatMessage[]
  schemaName: string
  schema: Record<string, unknown>
  maxTokens?: number
  timeoutMs?: number
}

function requestBody(params: Asi1Params, model: string) {
  // ASI:One rejects unknown top-level fields with 400 unknown_parameter, so only send documented
  // ones (no OpenRouter-specific `provider`, `models` or `reasoning`).
  return {
    model,
    messages: params.messages,
    temperature: 0.1,
    // Reasoning tokens count against this cap on asi1 / asi1-ultra.
    max_tokens: params.maxTokens ?? 12000,
    // 'minimal' answers fastest. ('none' is slower: asi1 then reasons at length anyway.)
    reasoning_effort: 'minimal',
    response_format: {
      type: 'json_schema',
      json_schema: { name: params.schemaName, strict: true, schema: params.schema },
    },
  }
}

async function post(params: Asi1Params, body: Record<string, unknown>): Promise<Response> {
  const apiKey = process.env.ASI1_API_KEY
  if (!apiKey) throw new Asi1Error('ASI1_API_KEY is not set')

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
    throw networkError(error)
  }

  if (!res.ok) {
    const raw = await res.text()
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
  return res
}

function networkError(error: unknown) {
  const timedOut = error instanceof Error && error.name === 'TimeoutError'
  return new Asi1Error(timedOut ? 'ASI:One took too long to respond' : 'Could not reach ASI:One')
}

function finish(content: string | null | undefined, finishReason: string | undefined, model: string) {
  if (finishReason === 'length') throw new Asi1Error('ASI:One answer was cut off (max_tokens)')
  if (!content) throw new Asi1Error('ASI:One returned an empty answer')
  return { json: parseJsonLoose(content), model }
}

/** Call ASI:One and return the parsed JSON object it produced. */
export async function chatJsonAsi1(params: Asi1Params): Promise<{ json: unknown; model: string }> {
  const model = asi1Model()
  const res = await post(params, requestBody(params, model))

  const raw = await res.text()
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
  return finish(choice?.message?.content, choice?.finish_reason, payload.model ?? model)
}

/**
 * Same as chatJsonAsi1, but streamed: `onText` gets the answer so far after every chunk, so the
 * caller can show finished parts while the rest is still being written.
 */
export async function streamJsonAsi1(
  params: Asi1Params,
  onText: (textSoFar: string) => void,
): Promise<{ json: unknown; model: string }> {
  let model = asi1Model()
  const res = await post(params, { ...requestBody(params, model), stream: true })
  if (!res.body) throw new Asi1Error('ASI:One returned no stream')

  let content = ''
  let finishReason: string | undefined
  let buffer = ''
  const decoder = new TextDecoder()

  const handleLine = (line: string) => {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let chunk: {
      model?: string
      error?: { message?: string }
      choices?: { finish_reason?: string | null; delta?: { content?: string | null } }[]
    }
    try {
      chunk = JSON.parse(data)
    } catch {
      return
    }
    if (chunk.error) throw new Asi1Error(`ASI:One: ${chunk.error.message ?? 'unknown error'}`)
    if (chunk.model) model = chunk.model
    // The last chunk before [DONE] has `choices: []` (usage only).
    const choice = chunk.choices?.[0]
    if (!choice) return
    if (choice.finish_reason) finishReason = choice.finish_reason
    const delta = choice.delta?.content
    if (delta) {
      content += delta
      onText(content)
    }
  }

  try {
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(bytes, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        handleLine(buffer.slice(0, newline).trim())
        buffer = buffer.slice(newline + 1)
      }
    }
    handleLine(buffer.trim())
  } catch (error) {
    if (error instanceof Asi1Error) throw error
    throw networkError(error)
  }

  return finish(content, finishReason, model)
}
