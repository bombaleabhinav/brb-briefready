// Reads a JSON object that is still being streamed. Returns what is complete so far: every
// finished top-level field and every finished element of a top-level array. Anything cut off
// mid-value is left out, so the result always parses.

/** Longest prefix of `text` that closes cleanly at a top-level array element or field. */
export function parsePartialObject(text: string): Record<string, unknown> | null {
  const stack: string[] = []
  let inString = false
  let escaped = false
  let cut = -1
  let closers = ''

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') {
      stack.pop()
      // Closed an element of a top-level array: { "key": [ ...{ } ← here
      if (stack.length === 2 && stack[0] === '{' && stack[1] === '[') {
        cut = i + 1
        closers = ']}'
      }
      // Closed a top-level array or object value: { "key": [ ... ] ← here
      else if (stack.length === 1 && stack[0] === '{') {
        cut = i + 1
        closers = '}'
      }
      // Closed the root object: the whole thing is done.
      else if (stack.length === 0) {
        cut = i + 1
        closers = ''
      }
    }
  }

  if (cut < 0) return null
  try {
    const value = JSON.parse(text.slice(text.indexOf('{'), cut) + closers)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
