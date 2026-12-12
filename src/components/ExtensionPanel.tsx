import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowUp02Icon, Delete02Icon, Link02Icon } from '@hugeicons/core-free-icons'
import { motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { ClarifiHexagon } from '@/components/ClarifiLogo'
import { EditableDraftSection } from '@/components/EditableDraftSection'
import { GlassStyles } from '@/components/liquid-glass'
import { GlassToaster } from '@/components/liquid-glass/glass-toast'
import { ProjectTrackersSection } from '@/components/ProjectTrackersSection'
import { SplitReviewStage } from '@/components/SplitReviewStage'
import { fetchMe } from '@/lib/authApi'
import * as api from '@/lib/briefsApi'
import { toDemoProject } from '@/lib/demoApi'
import { syncReviewItemMove, toggleTodoItem } from '@/lib/reviewMoves'
import type { BriefProject } from '@/types/brief'

/** Same cap as the workspace's analyse route. */
const MAX_CHARS = 20_000
const MAX_HISTORY = 8
const SAVE_DELAY_MS = 600
/** How often to look for a sign-in made in another tab while the login screen shows. */
const AUTH_POLL_MS = 4000

/** Message the extension's side panel posts into this iframe. */
interface AnalyzeMessage {
  source: 'clarifi-extension'
  type: 'analyze'
  id: string
  text: string
  pageTitle?: string
  pageUrl?: string
}

interface Request {
  id: string
  text: string
  pageTitle?: string
  pageUrl?: string
}

type Entry = {
  id: string
  text: string
  /** The selection was longer than MAX_CHARS and only the start was reviewed. */
  trimmed: boolean
  pageTitle?: string
  pageUrl?: string
  /** The workspace brief this entry created (set as soon as it exists). */
  briefId?: string
} & (
  | { status: 'pending' }
  | { status: 'done'; project: BriefProject }
  | { status: 'error'; message: string }
)

type AuthState =
  | { status: 'checking' }
  | { status: 'signed-out' }
  | { status: 'needs-onboarding' }
  | { status: 'signed-in'; userId: string }
  | { status: 'error'; message: string }

/** What the panel remembers between openings: just which briefs it showed, newest first. */
interface StoredEntry {
  id: string
  briefId: string
  pageTitle?: string
  pageUrl?: string
}

const historyKey = (userId: string) => `clarifi_extension_briefs_v1:${userId}`

function readHistory(userId: string): StoredEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(historyKey(userId)) ?? '[]') as StoredEntry[]
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e.briefId === 'string').slice(0, MAX_HISTORY) : []
  } catch {
    return []
  }
}

function writeHistory(userId: string, entries: Entry[]) {
  try {
    const stored: StoredEntry[] = entries
      .filter((e) => e.briefId)
      .slice(0, MAX_HISTORY)
      .map((e) => ({ id: e.id, briefId: e.briefId!, pageTitle: e.pageTitle, pageUrl: e.pageUrl }))
    localStorage.setItem(historyKey(userId), JSON.stringify(stored))
  } catch {
    // Storage blocked: the panel just starts empty next time. The briefs are in the workspace.
  }
}

function isAnalyzeMessage(data: unknown): data is AnalyzeMessage {
  if (!data || typeof data !== 'object') return false
  const d = data as Record<string, unknown>
  return d.source === 'clarifi-extension' && d.type === 'analyze' && typeof d.id === 'string' && typeof d.text === 'string'
}

function hostOf(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** Workspace title for a brief made from the panel: where the text came from. */
function briefTitle(pageUrl?: string): string {
  const host = hostOf(pageUrl)
  return host ? `From ${host}` : 'Pasted client message'
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/** Opens a Clarifi page in a normal browser tab (via the extension, so it isn't caught as a popup). */
function openInTab(path: string) {
  if (window.parent !== window) {
    window.parent.postMessage({ source: 'clarifi-panel', type: 'open', path }, '*')
  } else {
    window.open(path, '_blank', 'noopener')
  }
}

/**
 * The Chrome extension's side panel. Only for signed-in freelancers: each selection sent from a
 * page becomes a brief in their workspace, reviewed by the same pipeline (their profile, their
 * tone) and shown with the workspace's own review board, draft message and trackers. Edits made
 * here are saved to that brief, so the workspace stays in step.
 */
export function ExtensionPanel() {
  const [auth, setAuth] = useState<AuthState>({ status: 'checking' })
  const [entries, setEntries] = useState<Entry[]>([])
  const [draft, setDraft] = useState('')
  const seenIds = useRef(new Set<string>())
  /** Selections that arrived before sign-in; reviewed once the freelancer is signed in. */
  const queued = useRef<Request[]>([])
  const [queuedCount, setQueuedCount] = useState(0)
  const userId = auth.status === 'signed-in' ? auth.userId : null
  const inExtension = typeof window !== 'undefined' && window.parent !== window

  // ---------------------------------------------------------------------------
  // Auth: check now, and keep checking while signed out (they sign in from another tab)
  // ---------------------------------------------------------------------------

  const checkAuth = useCallback(async () => {
    try {
      const me = await fetchMe()
      if (!me) setAuth((prev) => (prev.status === 'signed-out' ? prev : { status: 'signed-out' }))
      else if (!me.profile?.onboarding_completed) setAuth({ status: 'needs-onboarding' })
      else setAuth((prev) => (prev.status === 'signed-in' && prev.userId === me.user.id ? prev : { status: 'signed-in', userId: me.user.id }))
    } catch (error) {
      setAuth({ status: 'error', message: errorMessage(error, 'Could not reach Clarifi.') })
    }
  }, [])

  useEffect(() => {
    queueMicrotask(() => void checkAuth())
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkAuth()
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [checkAuth])

  useEffect(() => {
    if (auth.status === 'signed-in' || auth.status === 'checking') return
    const timer = window.setInterval(() => void checkAuth(), AUTH_POLL_MS)
    return () => window.clearInterval(timer)
  }, [auth.status, checkAuth])

  // ---------------------------------------------------------------------------
  // History: reload the briefs this panel showed before, fresh from the workspace
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const stored = readHistory(userId)
    stored.forEach((s) => seenIds.current.add(s.id))
    queueMicrotask(() => {
      if (cancelled) return
      // Merge rather than replace: a selection queued before sign-in may already be under review.
      const storedIds = new Set(stored.map((s) => s.id))
      setEntries((prev) => [
        ...prev.filter((e) => !storedIds.has(e.id)),
        ...stored.map((s): Entry => ({ ...s, text: '', trimmed: false, status: 'pending' })),
      ])
      for (const s of stored) {
        api.getBrief(s.briefId).then(
          (project) => {
            if (cancelled) return
            setEntries((prev) =>
              prev.map((e) => (e.id === s.id ? { ...e, text: project.originalText, status: 'done', project } : e)),
            )
          },
          () => {
            // Deleted in the workspace (or unreachable): drop it from the panel.
            if (!cancelled) setEntries((prev) => prev.filter((e) => e.id !== s.id))
          },
        )
      }
    })
    return () => {
      cancelled = true
    }
  }, [userId])

  useEffect(() => {
    if (userId) writeHistory(userId, entries)
  }, [userId, entries])

  // ---------------------------------------------------------------------------
  // Saving edits back to the brief (debounced, like the workspace)
  // ---------------------------------------------------------------------------

  const pendingPatches = useRef(new Map<string, { patch: api.BriefPatch; timer: number }>())

  const flushPatch = useCallback(async (briefId: string) => {
    const entry = pendingPatches.current.get(briefId)
    if (!entry) return
    window.clearTimeout(entry.timer)
    pendingPatches.current.delete(briefId)
    try {
      await api.updateBrief(briefId, entry.patch)
    } catch {
      // Kept locally; the next edit retries with the merged patch.
    }
  }, [])

  const patchEntry = useCallback(
    (entryId: string, briefId: string, patch: Partial<BriefProject>, immediate = false) => {
      setEntries((prev) =>
        prev.map((e) => (e.id === entryId && e.status === 'done' ? { ...e, project: { ...e.project, ...patch } } : e)),
      )
      const existing = pendingPatches.current.get(briefId)
      if (existing) window.clearTimeout(existing.timer)
      const merged = { ...(existing?.patch ?? {}), ...(patch as api.BriefPatch) }
      const timer = window.setTimeout(() => void flushPatch(briefId), immediate ? 0 : SAVE_DELAY_MS)
      pendingPatches.current.set(briefId, { patch: merged, timer })
    },
    [flushPatch],
  )

  useEffect(() => {
    const pending = pendingPatches.current
    const flushAll = () => {
      for (const [briefId, entry] of pending) {
        window.clearTimeout(entry.timer)
        void fetch(`/api/briefs/${briefId}`, {
          method: 'PATCH',
          keepalive: true,
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry.patch),
        })
      }
      pending.clear()
    }
    window.addEventListener('pagehide', flushAll)
    return () => window.removeEventListener('pagehide', flushAll)
  }, [])

  // ---------------------------------------------------------------------------
  // Reviewing a selection: create a brief in the workspace, then analyse it
  // ---------------------------------------------------------------------------

  const runAnalysis = useCallback(async (entryId: string, briefId: string, text: string, title: string) => {
    setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, briefId, status: 'pending' } : e)))
    try {
      // Pass the title: otherwise a first analysis renames the brief "Untitled Client Brief".
      const project = await api.analyzeBrief(briefId, { originalText: text, title }, (analysis) => {
        // Show the review while the AI is still writing it; the saved brief replaces it at the end.
        const partial = toDemoProject({ id: briefId, title, originalText: text, analysis })
        setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, briefId, status: 'done', project: partial } : e)))
      })
      setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, briefId, status: 'done', project } : e)))
    } catch (error) {
      // Keep the text on the draft brief so it can also be retried from the workspace.
      api.updateBrief(briefId, { originalText: text }).catch(() => {})
      const message = errorMessage(error, 'Could not review this message. Please try again.')
      setEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, briefId, status: 'error', message } : e)))
    }
  }, [])

  const review = useCallback(
    async (req: Request) => {
      const clean = req.text.replace(/\r\n/g, '\n').trim()
      if (!clean || seenIds.current.has(req.id)) return
      seenIds.current.add(req.id)

      const trimmed = clean.length > MAX_CHARS
      const text = trimmed ? clean.slice(0, MAX_CHARS) : clean
      const base = { id: req.id, text, trimmed, pageTitle: req.pageTitle, pageUrl: req.pageUrl }
      setEntries((prev) => [{ ...base, status: 'pending' }, ...prev])

      const title = briefTitle(req.pageUrl)
      let brief: BriefProject
      try {
        brief = await api.createBrief({ title })
      } catch (error) {
        const message = errorMessage(error, 'Could not create the brief. Please try again.')
        setEntries((prev) => prev.map((e) => (e.id === req.id ? { ...e, status: 'error', message } : e)))
        if (error instanceof api.ApiError && error.status === 401) void checkAuth()
        return
      }
      await runAnalysis(req.id, brief.id, text, title)
    },
    [checkAuth, runAnalysis],
  )

  const reviewRef = useRef(review)
  useEffect(() => {
    reviewRef.current = review
  }, [review])

  // Once signed in, review anything sent while signed out.
  useEffect(() => {
    if (!userId || queued.current.length === 0) return
    const waiting = queued.current.splice(0)
    queueMicrotask(() => setQueuedCount(0))
    for (const req of waiting) void reviewRef.current(req)
  }, [userId])

  // Receive selections from the extension, then tell it we're ready for them.
  const userIdRef = useRef(userId)
  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || !event.origin.startsWith('chrome-extension://')) return
      if (!isAnalyzeMessage(event.data)) return
      const { id, text, pageTitle, pageUrl } = event.data
      const req = { id, text, pageTitle, pageUrl }
      if (userIdRef.current) void reviewRef.current(req)
      else if (!queued.current.some((q) => q.id === id)) {
        queued.current.push(req)
        setQueuedCount(queued.current.length)
      }
    }
    window.addEventListener('message', onMessage)
    if (window.parent !== window) window.parent.postMessage({ source: 'clarifi-panel', type: 'ready' }, '*')
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const sendDraft = () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    void review({ id: `typed-${Date.now()}`, text })
  }

  const retry = (entry: Entry) => {
    if (entry.briefId) {
      void runAnalysis(entry.id, entry.briefId, entry.text, briefTitle(entry.pageUrl))
    } else {
      setEntries((prev) => prev.filter((e) => e.id !== entry.id))
      seenIds.current.delete(entry.id)
      void review(entry)
    }
  }

  const openBrief = (briefId?: string) => openInTab(briefId ? `/?brief=${briefId}` : '/')

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="relative min-h-dvh w-full bg-[var(--br-bg)] text-neutral-950 dark:text-white">
      <GlassStyles />
      <GlassToaster side="top" align="end" offset={12} tint={0.78} blur={12} title="Clarifi Alerts" />

      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-black/[0.06] bg-[var(--br-bg)]/90 px-3 py-2 backdrop-blur-md dark:border-white/10">
        <div className="flex items-center gap-2">
          <ClarifiHexagon size={22} />
          <span className="text-sm font-semibold tracking-tight">Clarifi</span>
        </div>
        <div className="flex items-center gap-1">
          <HeaderButton icon={Link02Icon} label="Workspace" onClick={() => openBrief()} />
          {userId && entries.length > 0 && (
            <HeaderButton
              icon={Delete02Icon}
              label="Clear panel"
              title="Clears this panel. The briefs stay in your workspace."
              onClick={() => setEntries((prev) => prev.filter((e) => e.status === 'pending' && !e.briefId))}
            />
          )}
        </div>
      </header>

      {auth.status !== 'signed-in' ? (
        <AuthGate auth={auth} queuedCount={queuedCount} onRetry={() => void checkAuth()} />
      ) : (
        <>
          <main className="flex flex-col gap-10 px-3 pt-4 pb-32">
            {entries.length === 0 ? (
              <EmptyState inExtension={inExtension} />
            ) : (
              entries.map((entry) => (
                <article key={entry.id} className="flex flex-col gap-4">
                  <SourceLine entry={entry} onOpen={() => openBrief(entry.briefId)} />
                  {entry.status === 'pending' && <Thinking text={entry.text} />}
                  {entry.status === 'error' && <ErrorCard message={entry.message} onRetry={() => retry(entry)} />}
                  {entry.status === 'done' && entry.briefId && (
                    <DoneEntry entry={entry} briefId={entry.briefId} onPatch={patchEntry} onOpen={() => openBrief(entry.briefId)} />
                  )}
                </article>
              ))
            )}
          </main>

          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[var(--br-bg)] via-[var(--br-bg)]/95 to-transparent pt-8">
            <div className="pointer-events-auto px-3 pb-3">
              <Composer value={draft} onChange={setDraft} onSend={sendDraft} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function DoneEntry({
  entry,
  briefId,
  onPatch: patch,
  onOpen,
}: {
  entry: Entry & { status: 'done' }
  briefId: string
  onPatch: (entryId: string, briefId: string, patch: Partial<BriefProject>, immediate?: boolean) => void
  onOpen: () => void
}) {
  const { project } = entry
  // Edits made while the AI is still writing would be overwritten by the final review.
  const streaming = Boolean(project.analysisMeta.streaming)
  const onPatch: typeof patch = (...args) => {
    if (!streaming) patch(...args)
  }
  return (
    <>
      <SplitReviewStage
        project={project}
        splitPulseKey={1}
        allowEditWording={false}
        onReanalyzeText={() => undefined}
        onMoveReviewItem={(itemId, status) => {
          const synced = syncReviewItemMove(project, itemId, status)
          if (synced.reviewItems !== project.reviewItems) onPatch(entry.id, briefId, synced, true)
        }}
      />
      <EditableDraftSection
        project={project}
        onUpdateDraft={(patch) => onPatch(entry.id, briefId, patch)}
        onOpenFormPreview={onOpen}
        onViewResponse={onOpen}
      />
      <ProjectTrackersSection
        project={project}
        onToggleTodo={(todoId, done) => onPatch(entry.id, briefId, toggleTodoItem(project, todoId, done), true)}
      />
    </>
  )
}

function HeaderButton({
  icon,
  label,
  title,
  onClick,
}: {
  icon: typeof Link02Icon
  label: string
  title?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-900 dark:hover:bg-white/10 dark:hover:text-white"
    >
      <HugeiconsIcon icon={icon} className="size-3.5" />
      {label}
    </button>
  )
}

function AuthGate({ auth, queuedCount, onRetry }: { auth: AuthState; queuedCount: number; onRetry: () => void }) {
  if (auth.status === 'checking') {
    return <p className="pt-24 text-center font-mono text-xs text-neutral-400">Checking your Clarifi account…</p>
  }
  const copy =
    auth.status === 'needs-onboarding'
      ? {
          title: 'Finish setting up Clarifi',
          body: 'Complete the short onboarding in Clarifi so reviews match your services and tone.',
          cta: 'Finish setup',
        }
      : auth.status === 'error'
        ? { title: "Can't reach Clarifi", body: auth.message, cta: 'Open Clarifi' }
        : {
            title: 'Log in to use Clarifi',
            body: 'The extension saves every review as a brief in your workspace, so it needs your Clarifi account.',
            cta: 'Log in to Clarifi',
          }
  return (
    <div className="flex flex-col items-center px-5 pt-20 text-center">
      <ClarifiHexagon size={44} />
      <h1 className="mt-4 text-lg font-semibold tracking-[-0.02em]">{copy.title}</h1>
      <p className="mt-2 max-w-[300px] text-[13px] leading-relaxed text-pretty text-neutral-500">{copy.body}</p>
      {queuedCount > 0 && (
        <p className="mt-3 rounded-xl border border-neutral-200 bg-white px-3 py-1.5 text-[11px] text-neutral-600 dark:border-white/10 dark:bg-white/5 dark:text-neutral-300">
          {queuedCount === 1 ? 'Your selection is' : `${queuedCount} selections are`} waiting and will be reviewed after you
          log in.
        </p>
      )}
      <div className="mt-5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => openInTab('/')}
          className="cursor-pointer rounded-full bg-neutral-950 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950"
        >
          {copy.cta}
        </button>
        <button
          type="button"
          onClick={onRetry}
          className="cursor-pointer rounded-full px-3 py-2 text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:hover:text-white"
        >
          I&apos;ve logged in
        </button>
      </div>
      <p className="mt-4 text-[11px] text-neutral-400">This panel updates by itself once you&apos;re signed in.</p>
    </div>
  )
}

function EmptyState({ inExtension }: { inExtension: boolean }) {
  return (
    <div className="flex flex-col items-center px-2 pt-16 text-center">
      <ClarifiHexagon size={40} />
      <h1 className="mt-4 text-xl font-semibold tracking-[-0.03em] text-balance">See what your client didn&apos;t say.</h1>
      <p className="mt-2 max-w-[320px] text-[13px] leading-relaxed text-pretty text-neutral-500">
        {inExtension ? (
          <>
            Select a client&apos;s message on any page, right-click it and choose{' '}
            <span className="font-medium text-neutral-800 dark:text-neutral-200">Send to Clarifi</span>. Or paste it
            below.
          </>
        ) : (
          <>Paste a client&apos;s message below to review it.</>
        )}{' '}
        Each review is saved as a brief in your workspace.
      </p>
    </div>
  )
}

function SourceLine({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const host = hostOf(entry.pageUrl)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-medium tracking-wide text-neutral-400 uppercase">
        <span className="truncate">
          {entry.pageUrl ? 'Selected text' : 'Pasted text'}
          {host && entry.pageUrl && (
            <>
              {' · '}
              <a
                href={entry.pageUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={entry.pageTitle || entry.pageUrl}
                className="normal-case hover:text-neutral-700 hover:underline dark:hover:text-neutral-200"
              >
                {host}
              </a>
            </>
          )}
        </span>
        {entry.briefId && (
          <button
            type="button"
            onClick={onOpen}
            className="shrink-0 cursor-pointer normal-case hover:text-neutral-700 hover:underline dark:hover:text-neutral-200"
          >
            Open in workspace ↗
          </button>
        )}
      </div>
      {entry.trimmed && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
          The selection was long, so only the first {MAX_CHARS.toLocaleString()} characters were reviewed.
        </p>
      )}
    </div>
  )
}

function Thinking({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-3">
      {text && (
        <div className="ml-auto w-fit max-w-[92%] rounded-[18px] bg-neutral-200/70 px-3.5 py-2 text-[13px] leading-relaxed whitespace-pre-wrap dark:bg-white/10">
          {text.length > 600 ? `${text.slice(0, 600)}…` : text}
        </div>
      )}
      <div className="flex items-center gap-3" aria-label="Clarifi is reviewing the message">
        <ClarifiHexagon size={24} />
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
        <span className="text-xs text-neutral-500">{text ? 'Reviewing… this can take up to a minute.' : 'Loading…'}</span>
      </div>
    </div>
  )
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3">
      <ClarifiHexagon size={24} />
      <div className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-900">
        <p>{message}</p>
        <button type="button" onClick={onRetry} className="mt-2 cursor-pointer text-xs font-medium underline underline-offset-2">
          Try again
        </button>
      </div>
    </div>
  )
}

function Composer({ value, onChange, onSend }: { value: string; onChange: (v: string) => void; onSend: () => void }) {
  const canSend = value.trim().length > 0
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
      className="flex items-end gap-2 rounded-[22px] border border-neutral-200 bg-white py-1.5 pr-1.5 pl-3.5 shadow-[0_8px_30px_-12px_rgba(15,23,42,0.18)] focus-within:border-neutral-300 dark:border-white/10 dark:bg-neutral-900"
    >
      <textarea
        aria-label="Paste a client message"
        rows={1}
        value={value}
        maxLength={MAX_CHARS}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Paste a client's message…"
        className="no-scrollbar field-sizing-content max-h-[140px] min-h-[22px] flex-1 resize-none self-center bg-transparent py-1 text-[13px] leading-relaxed text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-white"
      />
      <button
        type="submit"
        disabled={!canSend}
        aria-label="Review message"
        className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full bg-neutral-950 text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
      >
        <HugeiconsIcon icon={ArrowUp02Icon} className="size-4" />
      </button>
    </form>
  )
}

export default ExtensionPanel
