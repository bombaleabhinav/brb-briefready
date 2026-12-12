import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowUp02Icon, Cancel01Icon } from '@hugeicons/core-free-icons'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { AuthPanel, type AuthMode } from '@/components/AuthPanel'
import { ClarifiHexagon } from '@/components/ClarifiLogo'
import { EditableDraftSection } from '@/components/EditableDraftSection'
import { ProjectTrackersSection } from '@/components/ProjectTrackersSection'
import { SplitReviewStage } from '@/components/SplitReviewStage'
import { analyzeDemo, DemoApiError, toDemoProject, type DemoAnalysis } from '@/lib/demoApi'
import { DEMO_SAMPLES, type DemoSample } from '@/lib/demoSamples'
import { syncReviewItemMove, toggleTodoItem } from '@/lib/reviewMoves'
import type { BriefItemStatus, BriefProject } from '@/types/brief'

interface DemoChatProps {
  /** Re-reads the session after an email + password sign-in. */
  onSignedIn: () => Promise<void>
  /** Opens the auth dialog from the navbar; bump `nonce` to reopen the same mode. */
  authRequest?: { mode: AuthMode; nonce: number } | null
}

type Turn =
  | { id: number; role: 'client'; text: string }
  /** An unsaved brief holding the sample's answer, rendered with the workspace components. */
  | { id: number; role: 'clarifi'; project: BriefProject }
  | { id: number; role: 'error'; message: string; retryText: string; rateLimited: boolean }

const MAX_MESSAGE_CHARS = 4000
/** A sample has a hand-written answer, so don't wait through the server's retry for it. */
const SAMPLE_TIMEOUT_MS = 55_000
const NUDGE_KEY = 'clarifi_demo_nudge_v1'
const NUDGE_DELAY_MS = 2200

function readNudgeSeen() {
  try {
    return sessionStorage.getItem(NUDGE_KEY) === '1'
  } catch {
    return false
  }
}

function markNudgeSeen() {
  try {
    sessionStorage.setItem(NUDGE_KEY, '1')
  } catch {
    // Private mode: the nudge may show again next visit, which is fine.
  }
}

/**
 * Landing page: a ChatGPT-style chat. Anyone can paste a client message (or tap one of three
 * samples) and it runs through the same AI analysis as the workspace, unsaved. The answer
 * is the workspace's own review (board, draft, trackers), editable locally. If the model call
 * fails, a sample falls back to its hand-written answer.
 */
export function DemoChat({ onSignedIn, authRequest }: DemoChatProps) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [usedIds, setUsedIds] = useState<string[]>([])
  const [thinking, setThinking] = useState(false)
  const [draft, setDraft] = useState('')
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)
  const [nudgeOpen, setNudgeOpen] = useState(false)

  const lastClientRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  const nudgeTimer = useRef<number | null>(null)
  const nextId = useRef(1)

  // A new request from the navbar opens the dialog (state adjusted during render, not in an effect).
  const [seenRequest, setSeenRequest] = useState(authRequest)
  if (authRequest !== seenRequest) {
    setSeenRequest(authRequest)
    if (authRequest) {
      setNudgeOpen(false)
      setAuthMode(authRequest.mode)
    }
  }

  const empty = turns.length === 0 && !thinking
  const remaining = DEMO_SAMPLES.filter((s) => !usedIds.includes(s.id))

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current)
    }
  }, [])

  // Like a chat app: bring the latest client message to the top, so its answer reads from the start.
  const lastClientId = [...turns].reverse().find((t) => t.role === 'client')?.id
  useEffect(() => {
    if (lastClientId) lastClientRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [lastClientId])

  const openAuth = (mode: AuthMode) => {
    setNudgeOpen(false)
    setAuthMode(mode)
  }

  const scheduleNudge = () => {
    if (readNudgeSeen() || nudgeTimer.current) return
    nudgeTimer.current = window.setTimeout(() => {
      nudgeTimer.current = null
      markNudgeSeen()
      setNudgeOpen(true)
    }, NUDGE_DELAY_MS)
  }

  /** Posts the client's message, runs the real analysis on it, then shows the answer. */
  const send = async (rawText: string, sample?: DemoSample) => {
    const text = rawText.trim()
    if (thinking || !text) return
    if (sample) setUsedIds((prev) => (prev.includes(sample.id) ? prev : [...prev, sample.id]))
    else setDraft('')
    setTurns((prev) => [...prev, { id: nextId.current++, role: 'client', text }])
    setThinking(true)

    const id = nextId.current++
    const title = sample?.title ?? 'Your client message'
    /** Shows (or updates) the answer card: called for each streamed snapshot and the final answer. */
    const show = (result: DemoAnalysis) => {
      if (!mounted.current) return
      const project = toDemoProject({ id: `demo-${id}`, title, originalText: text, analysis: result })
      setTurns((prev) =>
        prev.some((t) => t.id === id)
          ? prev.map((t) => (t.id === id && t.role === 'clarifi' ? { ...t, project } : t))
          : [...prev, { id, role: 'clarifi', project }],
      )
    }

    let analysis: DemoAnalysis | null = null
    let failure: DemoApiError | null = null
    try {
      analysis = await analyzeDemo(text, {
        ...(sample ? { timeoutMs: SAMPLE_TIMEOUT_MS } : {}),
        onPartial: show,
      })
      // The rules fallback is weaker than a sample's hand-written answer.
      if (sample && analysis.analysisEngine !== 'ai') analysis = sample.analysis
    } catch (error) {
      if (sample) analysis = sample.analysis
      else failure = error instanceof DemoApiError ? error : new DemoApiError('Something went wrong.', 0)
    }
    if (!mounted.current) return

    if (analysis) {
      show(analysis)
      scheduleNudge()
    } else {
      setTurns((prev) => [
        // Drop a half-streamed answer: the error replaces it.
        ...prev.filter((t) => t.id !== id),
        {
          id,
          role: 'error',
          message: failure?.message ?? 'Could not review this message. Please try again.',
          retryText: text,
          rateLimited: failure?.status === 429,
        },
      ])
    }
    setThinking(false)
  }

  const pick = (sample: DemoSample) => {
    if (usedIds.includes(sample.id)) return
    void send(sample.text, sample)
  }

  /** Puts a failed message back in the composer, dropping the failed exchange. */
  const retry = (turnId: number, text: string) => {
    setTurns((prev) => {
      const at = prev.findIndex((t) => t.id === turnId)
      return at > 0 ? prev.slice(0, at - 1) : prev.filter((t) => t.id !== turnId)
    })
    setDraft(text)
  }

  const composer = (
    <Composer value={draft} onChange={setDraft} onSend={() => void send(draft)} busy={thinking} autoFocus={empty} />
  )

  /** Local edits to one answer (card moves, ticked to-dos, draft edits). Nothing is saved. */
  const patchAnswer = (turnId: number, patch: Partial<BriefProject>) => {
    setTurns((prev) =>
      prev.map((t) => (t.id === turnId && t.role === 'clarifi' ? { ...t, project: { ...t.project, ...patch } } : t)),
    )
  }

  return (
    <div className="relative min-h-dvh w-full bg-[var(--br-bg)] text-neutral-950">
      <main
        className={`mx-auto flex w-full flex-col px-4 pt-24 pb-44 sm:px-8 ${
          empty ? 'min-h-dvh max-w-[760px] justify-center' : 'max-w-6xl'
        }`}
      >
        {empty ? (
          <EmptyState onPick={pick} disabled={thinking} composer={composer} />
        ) : (
          <div className="flex flex-col gap-10">
            {turns.map((turn) =>
              turn.role === 'client' ? (
                <div key={turn.id} ref={turn.id === lastClientId ? lastClientRef : undefined} className="scroll-mt-24">
                  <ClientMessage text={turn.text} />
                </div>
              ) : turn.role === 'error' ? (
                <ErrorMessage
                  key={turn.id}
                  message={turn.message}
                  onRetry={() => retry(turn.id, turn.retryText)}
                  onSignUp={turn.rateLimited ? () => openAuth('signup') : undefined}
                />
              ) : (
                <ClarifiAnswer
                  key={turn.id}
                  project={turn.project}
                  onMoveReviewItem={(itemId, status) =>
                    patchAnswer(turn.id, syncReviewItemMove(turn.project, itemId, status))
                  }
                  onUpdateDraft={(patch) => patchAnswer(turn.id, patch)}
                  onToggleTodo={(todoId, done) => patchAnswer(turn.id, toggleTodoItem(turn.project, todoId, done))}
                  onNeedsAccount={() => openAuth('signup')}
                />
              ),
            )}
            {/* Until the first streamed snapshot lands as an answer card. */}
            {thinking && turns.at(-1)?.role !== 'clarifi' && <Thinking />}
          </div>
        )}
      </main>

      {/* Fades content out under the floating navbar */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-10 h-20 bg-gradient-to-b from-[var(--br-bg)] via-[var(--br-bg)]/90 to-transparent"
      />

      {/* Bottom bar: the samples not tried yet, then the composer */}
      {!empty && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[var(--br-bg)] via-[var(--br-bg)]/95 to-transparent pt-10">
          <div className="pointer-events-auto mx-auto flex w-full max-w-[760px] flex-col gap-2.5 px-4 pb-4">
            {remaining.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {remaining.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={thinking}
                    onClick={() => pick(sample)}
                    className="cursor-pointer rounded-full border border-neutral-200 bg-white px-3.5 py-1.5 text-[12px] font-medium text-neutral-800 shadow-[0_6px_20px_-12px_rgba(15,23,42,0.25)] transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            )}
            {composer}
          </div>
        </div>
      )}

      <AnimatePresence>
        {nudgeOpen && authMode === null && (
          <PersonalizeNudge onSignUp={() => openAuth('signup')} onDismiss={() => setNudgeOpen(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {authMode && <AuthDialog mode={authMode} onClose={() => setAuthMode(null)} onSignedIn={onSignedIn} />}
      </AnimatePresence>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function EmptyState({
  onPick,
  disabled,
  composer,
}: {
  onPick: (sample: DemoSample) => void
  disabled: boolean
  composer: ReactNode
}) {
  return (
    <div className="flex flex-col items-center text-center">
      <ClarifiHexagon size={44} />
      <h1 className="mt-5 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl">
        See what your client didn&apos;t say.
      </h1>
      <p className="mt-2 max-w-[480px] text-sm leading-relaxed text-pretty text-neutral-500">
        Paste a vague client message, or pick a sample. Clarifi shows what is confirmed, what is unclear or
        missing, and writes the follow-up questions for you.
      </p>
      <div className="mt-8 w-full text-left">{composer}</div>
      <div className="mt-3 grid w-full gap-2.5 sm:grid-cols-3">
        {DEMO_SAMPLES.map((sample) => (
          <button
            key={sample.id}
            type="button"
            disabled={disabled}
            onClick={() => onPick(sample)}
            className="flex cursor-pointer flex-col disabled:cursor-not-allowed disabled:opacity-50 justify-start rounded-2xl border border-neutral-200 bg-white/60 px-4 py-3 text-left transition-colors hover:border-neutral-300 hover:bg-white"
          >
            <span className="text-[13px] font-medium text-neutral-900">{sample.label}</span>
            <span className="mt-1 line-clamp-3 text-xs leading-relaxed text-neutral-500">“{sample.text}”</span>
          </button>
        ))}
      </div>
      <p className="mt-6 text-[11px] text-neutral-400">Free demo, no account needed. Nothing is saved.</p>
    </div>
  )
}

function ClientMessage({ text }: { text: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
      className="ml-auto w-fit max-w-[min(85%,640px)]"
    >
      <p className="mb-1 text-right font-mono text-[10px] font-medium tracking-wide text-neutral-400 uppercase">
        Client message
      </p>
      <div className="rounded-[22px] bg-neutral-200/70 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap">
        {text}
      </div>
    </motion.div>
  )
}

function Thinking() {
  return (
    <div className="flex items-center gap-3" aria-label="Clarifi is reviewing the message">
      <ClarifiHexagon size={26} />
      <div className="flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="size-1.5 rounded-full bg-neutral-400"
            animate={{ opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1, repeat: Infinity, delay: i * 0.15 }}
          />
        ))}
      </div>
      <span className="text-xs text-neutral-500">Reviewing the brief… this can take up to a minute.</span>
    </div>
  )
}

function Composer({
  value,
  onChange,
  onSend,
  busy,
  autoFocus,
}: {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  busy: boolean
  autoFocus?: boolean
}) {
  const canSend = !busy && value.trim().length > 0
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (canSend) onSend()
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (canSend) onSend()
      }}
      className="flex items-end gap-2 rounded-[24px] border border-neutral-200 bg-white py-2 pr-2 pl-4 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.18)] focus-within:border-neutral-300"
    >
      <textarea
        aria-label="Paste a client message"
        rows={1}
        value={value}
        maxLength={MAX_MESSAGE_CHARS}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Paste a client's email or message…"
        className="no-scrollbar field-sizing-content max-h-[180px] min-h-[24px] flex-1 resize-none self-center bg-transparent py-1.5 text-[15px] leading-relaxed text-neutral-900 outline-none placeholder:text-neutral-400"
      />
      <button
        type="submit"
        disabled={!canSend}
        aria-label="Review message"
        className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-neutral-950 text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
      >
        <HugeiconsIcon icon={ArrowUp02Icon} className="size-4" />
      </button>
    </form>
  )
}

function ErrorMessage({
  message,
  onRetry,
  onSignUp,
}: {
  message: string
  onRetry: () => void
  onSignUp?: () => void
}) {
  return (
    <motion.div
      role="alert"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
      className="flex items-start gap-3"
    >
      <ClarifiHexagon size={26} />
      <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
        <p>{message}</p>
        <div className="mt-2 flex items-center gap-3 text-xs font-medium">
          <button type="button" onClick={onRetry} className="cursor-pointer underline underline-offset-2">
            Edit and try again
          </button>
          {onSignUp && (
            <button type="button" onClick={onSignUp} className="cursor-pointer underline underline-offset-2">
              Sign up free
            </button>
          )}
        </div>
      </div>
    </motion.div>
  )
}

/** The answer: the workspace's own review board, editable draft and to-do trackers. */
function ClarifiAnswer({
  project,
  onMoveReviewItem,
  onUpdateDraft,
  onToggleTodo,
  onNeedsAccount,
}: {
  project: BriefProject
  onMoveReviewItem: (itemId: string, status: BriefItemStatus) => void
  onUpdateDraft: (patch: Partial<BriefProject>) => void
  onToggleTodo: (todoId: string, done: boolean) => void
  onNeedsAccount: () => void
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
      className="flex flex-col gap-6"
    >
      <SplitReviewStage
        project={project}
        splitPulseKey={1}
        allowEditWording={false}
        onReanalyzeText={onNeedsAccount}
        onMoveReviewItem={onMoveReviewItem}
      />
      <EditableDraftSection
        project={project}
        onUpdateDraft={onUpdateDraft}
        onOpenFormPreview={onNeedsAccount}
        onViewResponse={onNeedsAccount}
        onCopyFormLink={onNeedsAccount}
      />
      <ProjectTrackersSection project={project} onToggleTodo={onToggleTodo} />
      <p className="text-center text-xs text-neutral-500">
        Written for a generic web freelancer, and not saved.{' '}
        <button
          type="button"
          onClick={onNeedsAccount}
          className="cursor-pointer font-medium text-neutral-700 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-700"
        >
          Sign up
        </button>{' '}
        to review your own client messages, tailored to your services and tone.
      </p>
    </motion.div>
  )
}

function PersonalizeNudge({ onSignUp, onDismiss }: { onSignUp: () => void; onDismiss: () => void }) {
  return (
    <motion.aside
      role="status"
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
      className="fixed top-20 right-4 left-4 z-30 mx-auto max-w-[340px] rounded-[22px] border border-neutral-200 bg-white/95 p-4 shadow-[0_18px_48px_-18px_rgba(15,23,42,0.3)] backdrop-blur-md sm:left-auto"
    >
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="absolute top-2.5 right-2.5 cursor-pointer rounded-full p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
      >
        <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
      </button>
      <div className="flex items-start gap-3 pr-5">
        <ClarifiHexagon size={28} />
        <div>
          <p className="text-sm font-semibold">Try it on your own clients?</p>
          <p className="mt-0.5 text-xs leading-relaxed text-neutral-500">
            Sign up to get questions tailored to your services and tone, attach files, and save every brief.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={onSignUp}
              className="cursor-pointer rounded-full bg-neutral-950 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800"
            >
              Sign up free
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="cursor-pointer rounded-full px-2.5 py-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-950"
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    </motion.aside>
  )
}

function AuthDialog({
  mode,
  onClose,
  onSignedIn,
}: {
  mode: AuthMode
  onClose: () => void
  onSignedIn: () => Promise<void>
}) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto px-3 py-16 sm:items-center sm:py-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <div aria-hidden className="fixed inset-0 bg-neutral-950/25 backdrop-blur-[3px]" onClick={onClose} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'signup' ? 'Sign up' : 'Log in'}
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ type: 'spring', bounce: 0, duration: 0.38 }}
        className="relative w-full max-w-[460px] rounded-[32px] border border-neutral-200 bg-white px-5 py-6 shadow-[0_24px_64px_-24px_rgba(15,23,42,0.35)] sm:p-8"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-4 right-4 cursor-pointer rounded-full p-1.5 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
        >
          <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
        </button>
        <AuthPanel key={mode} initialMode={mode} onSignedIn={onSignedIn} />
      </motion.div>
    </motion.div>
  )
}

export default DemoChat
