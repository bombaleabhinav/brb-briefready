import 'server-only'

import { asi1Configured, chatJsonAsi1 } from './asi1'
import { chatJson as chatJsonOpenRouter, openRouterConfigured, type ChatMessage } from './openrouter'

// AI provider chain: ASI:One is the primary model, OpenRouter is the fallback.

export function aiConfigured(): boolean {
  return asi1Configured() || openRouterConfigured()
}

export async function chatJson(params: {
  messages: ChatMessage[]
  schemaName: string
  schema: Record<string, unknown>
  maxTokens?: number
}): Promise<{ json: unknown; model: string }> {
  if (asi1Configured()) {
    try {
      return await chatJsonAsi1(params)
    } catch (error) {
      if (!openRouterConfigured()) throw error
      console.warn('[analysis] ASI:One failed, falling back to OpenRouter:', error)
    }
  }
  return chatJsonOpenRouter(params)
}
