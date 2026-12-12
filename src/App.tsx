'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { AccountInfo } from '@/components/AccountSettings'
import { AuthOnboarding } from '@/components/AuthOnboarding'
import type { AuthMode } from '@/components/AuthPanel'
import { BriefComposer } from '@/components/BriefComposer'
import { ClarifiTutorialGuide } from '@/components/ClarifiTutorialGuide'
import { ClientFormPreviewDialog } from '@/components/ClientFormPreviewDialog'
import { CursorGridBackdrop } from '@/components/CursorGridBackdrop'
import { DemoChat } from '@/components/DemoChat'
import { EditableDraftSection } from '@/components/EditableDraftSection'
import { FloatingReplyDock } from '@/components/FloatingReplyDock'
import { HistoryGalleryView } from '@/components/HistoryGalleryView'
import { HistorySidebar } from '@/components/HistorySidebar'
import { GlassStyles } from '@/components/liquid-glass'
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { Navbar, type NavRoute } from '@/components/Navbar'
import { ProfileView } from '@/components/ProfileView'
import { ProjectTrackersSection } from '@/components/ProjectTrackersSection'
import { ResetPasswordView } from '@/components/ResetPasswordView'
import { SplitReviewStage } from '@/components/SplitReviewStage'
import {
  DEFAULT_PROFILE,
  fetchMe,
  signOut,
  toFreelancerProfile,
  toProfilePatch,
  updateProfile,
  type MeResponse,
} from '@/lib/authApi'
import * as api from '@/lib/briefsApi'
import type { BriefPatch } from '@/lib/briefsApi'
import { syncReviewItemMove, toggleTodoItem } from '@/lib/reviewMoves'
import { applyDomTheme, THEME_STORAGE_KEY, type ThemeMode } from '@/lib/themeSweep'
import type {
  BriefAttachment,
  BriefItemStatus,
  BriefProject,
  FreelancerProfile,
  GuidedAnswers,
} from '@/types/brief'

type AuthStatus = 'loading' | 'signed-out' | 'signed-in'

const SAVE_DELAY_MS = 600
/** How often the workspace checks for new client form answers while the tab is visible. */
const ANSWERS_POLL_MS = 20_000
const EMPTY_ACCOUNT: AccountInfo = { name: '', email: '', avatarUrl: null, providers: [] }

function accountFrom(me: MeResponse): AccountInfo {
  const providers = me.user.providers?.length ? me.user.providers : me.user.provider ? [me.user.provider] : []
  return {
    name: me.profile?.full_name ?? '',
    email: me.user.email ?? me.profile?.email ?? '',
    avatarUrl: me.profile?.avatar_url ?? null,
    providers,
  }
}

function persistTheme(theme: ThemeMode) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage blocked: the theme still applies for this visit.
  }
}
/** Pause before the tutorial appears, so the composer has settled after scrolling to the top. */
const TUTORIAL_DELAY_MS = 380

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

function isEmptyDraft(p: BriefProject) {
  return p.stage === 'composer' && !p.originalText.trim() && p.attachments.length === 0
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })
  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading')
  const [userId, setUserId] = useState<string | null>(null)
  const [profile, setProfile] = useState<FreelancerProfile>(DEFAULT_PROFILE)
  const [account, setAccount] = useState<AccountInfo>(EMPTY_ACCOUNT)
  /** True on /reset-password: a reset link signed the user in to choose a new password. */
  const [resettingPassword, setResettingPassword] = useState(
    () => typeof window !== 'undefined' && window.location.pathname === '/reset-password',
  )

  const [projects, setProjects] = useState<BriefProject[]>([])
  const [briefsStatus, setBriefsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [activeId, setActiveId] = useState<string>('')
  // The brief history starts closed so the composer has the whole page; the navbar opens it.
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [activeRoute, setActiveRoute] = useState<NavRoute>('workspace')
  const [splitPulseKey, setSplitPulseKey] = useState(1)
  const [formPreviewOpen, setFormPreviewOpen] = useState(false)
  const [tutorialActive, setTutorialActive] = useState(false)
  const tutorialTimerRef = useRef<number | null>(null)
  /** Set when onboarding finishes: show the tutorial once the new user's first brief has loaded. */
  const tutorialAfterLoadRef = useRef(false)
  /** Lets the navbar menu open the landing page's sign-up / log-in dialog. */
  const [authRequest, setAuthRequest] = useState<{ mode: AuthMode; nonce: number } | null>(null)
  /** Bumped by the navbar's "New chat" to start the landing demo chat over. */
  const [demoChatKey, setDemoChatKey] = useState(0)

  /** Applies the signed-in user from GET /api/me, including their saved Light / Dark theme. */
  const applyMe = useCallback((me: MeResponse) => {
    setUserId(me.user.id)
    setProfile(toFreelancerProfile(me))
    setAccount(accountFrom(me))
    const savedTheme = me.profile?.theme
    if (savedTheme === 'light' || savedTheme === 'dark') {
      setTheme(savedTheme)
      persistTheme(savedTheme)
    }
    setAuthStatus('signed-in')
  }, [])

  /** Re-reads the session after an email + password sign-in on the landing page. */
  const refreshSession = useCallback(async () => {
    const me = await fetchMe()
    if (!me) throw new Error('Signed in, but the session could not be read. Please try again.')
    applyMe(me)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [applyMe])

  // Load the signed-in user + profile from the auth backend (Supabase session cookie).
  useEffect(() => {
    // Surface OAuth errors passed back by /auth/callback (?auth_error=...), then clean the URL.
    const url = new URL(window.location.href)
    const authError = url.searchParams.get('auth_error')
    if (authError) {
      toast.error('Sign-in failed', { description: authError })
      url.searchParams.delete('auth_error')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    }

    let cancelled = false
    fetchMe().then(
      (me) => {
        if (cancelled) return
        if (!me) {
          // A reset link that no longer works lands here signed out.
          if (window.location.pathname === '/reset-password') {
            toast.error('This reset link has expired', { description: 'Request a new one from Log in → Forgot password.' })
            window.history.replaceState(null, '', '/')
            setResettingPassword(false)
          }
          setAuthStatus('signed-out')
          return
        }
        applyMe(me)
      },
      (error: unknown) => {
        if (cancelled) return
        setAuthStatus('signed-out')
        toast.error(errorMessage(error, 'Could not reach the server'))
      },
    )
    return () => {
      cancelled = true
    }
  }, [applyMe])

  /** Theme toggle: applies at once and is saved to the account so it follows the freelancer. */
  const handleChangeTheme = (next: ThemeMode) => {
    setTheme(next)
    persistTheme(next)
    if (authStatus === 'signed-in') {
      updateProfile({ theme: next }).catch(() => {
        // Not critical: the browser still remembers the choice.
      })
    }
  }

  const isAuthenticated = authStatus === 'signed-in' && profile.onboarded

  // Keep the DOM theme in sync: the landing demo chat and onboarding always use the light theme,
  // the workspace uses the freelancer's chosen Light / Dark theme.
  useEffect(() => {
    applyDomTheme(isAuthenticated ? theme : 'light', { persist: false })
  }, [theme, isAuthenticated])

  // ---------------------------------------------------------------------------
  // Guided tutorial (mascot walkthrough of composer -> review -> draft)
  // ---------------------------------------------------------------------------

  const cancelTutorial = useCallback(() => {
    if (tutorialTimerRef.current) window.clearTimeout(tutorialTimerRef.current)
    tutorialTimerRef.current = null
    tutorialAfterLoadRef.current = false
    setTutorialActive(false)
  }, [])

  /** Shows the tutorial shortly after the workspace is on an empty composer. */
  const scheduleTutorial = useCallback(() => {
    if (tutorialTimerRef.current) window.clearTimeout(tutorialTimerRef.current)
    setTutorialActive(false)
    setActiveRoute('workspace')
    if (window.innerWidth < 1024) setSidebarOpen(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    tutorialTimerRef.current = window.setTimeout(() => {
      tutorialTimerRef.current = null
      setTutorialActive(true)
    }, TUTORIAL_DELAY_MS)
  }, [])

  useEffect(() => cancelTutorial, [cancelTutorial])

  // Load the freelancer's briefs once they are signed in and onboarded.
  const loadBriefs = useCallback(async (): Promise<BriefProject[] | null> => {
    setBriefsStatus('loading')
    try {
      let list = await api.listBriefs()
      if (list.length === 0) list = [await api.createBrief()]
      setProjects(list)
      // ?brief=<id> (e.g. "Open in workspace" from the Chrome extension) opens that brief.
      const url = new URL(window.location.href)
      const linked = url.searchParams.get('brief')
      if (linked) {
        url.searchParams.delete('brief')
        window.history.replaceState(null, '', url.pathname + url.search + url.hash)
      }
      setActiveId((current) =>
        linked && list.some((p) => p.id === linked)
          ? linked
          : list.some((p) => p.id === current)
            ? current
            : list[0].id,
      )
      setBriefsStatus('ready')
      return list
    } catch (error) {
      setBriefsStatus('error')
      toast.error(errorMessage(error, 'Could not load your briefs'))
      return null
    }
  }, [])

  useEffect(() => {
    if (!isAuthenticated) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      void loadBriefs().then((list) => {
        if (cancelled || !tutorialAfterLoadRef.current) return
        tutorialAfterLoadRef.current = false
        // A new account's only brief is the empty draft loadBriefs just created: start the tutorial on it.
        const first = list?.[0]
        if (first && isEmptyDraft(first)) {
          setActiveId(first.id)
          scheduleTutorial()
        }
      })
    })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated, loadBriefs, scheduleTutorial])

  // Client form answers: check for new ones every few seconds (and when the tab comes back), so
  // the freelancer hears about them without reloading. Only the submissions are merged in, so
  // edits still waiting to be saved are not overwritten.
  const projectsRef = useRef(projects)
  useEffect(() => {
    projectsRef.current = projects
  }, [projects])

  useEffect(() => {
    if (!isAuthenticated || briefsStatus !== 'ready') return
    let stopped = false
    const check = async () => {
      if (stopped || document.visibilityState !== 'visible') return
      let pending: Awaited<ReturnType<typeof api.fetchPendingAnswers>>
      try {
        pending = await api.fetchPendingAnswers()
      } catch {
        return
      }
      for (const [briefId, info] of Object.entries(pending)) {
        if (stopped) return
        const local = projectsRef.current.find((p) => p.id === briefId)
        if (!local) continue
        const known = local.submissions.filter((s) => s.appliedRound === null).length
        if (info.count <= known) continue
        try {
          const fresh = await api.getBrief(briefId)
          if (stopped) return
          setProjects((prev) => prev.map((p) => (p.id === fresh.id ? { ...p, submissions: fresh.submissions } : p)))
          toast.info('New answers from your client', {
            description: `${local.title}: open Client Form & Answers to review them.`,
          })
        } catch {
          // Try again on the next check.
        }
      }
    }
    const timer = window.setInterval(() => void check(), ANSWERS_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isAuthenticated, briefsStatus])

  // /onboarding is where /auth/callback sends new users; move to / once onboarding is done.
  useEffect(() => {
    if (authStatus === 'signed-in' && profile.onboarded && window.location.pathname === '/onboarding') {
      window.history.replaceState(null, '', '/')
    }
  }, [authStatus, profile.onboarded])

  // ---------------------------------------------------------------------------
  // Saving edits (debounced per brief)
  // ---------------------------------------------------------------------------

  const pendingPatches = useRef(new Map<string, { patch: BriefPatch; timer: number }>())
  /** Briefs whose edits are being sent right now. */
  const savingIds = useRef(new Set<string>())

  const flushPatch = useCallback(async (id: string) => {
    const entry = pendingPatches.current.get(id)
    if (!entry) return
    window.clearTimeout(entry.timer)
    pendingPatches.current.delete(id)
    savingIds.current.add(id)
    try {
      await api.updateBrief(id, entry.patch)
    } catch (error) {
      toast.error('Could not save your changes', { description: errorMessage(error, 'Please try again.') })
    } finally {
      savingIds.current.delete(id)
    }
  }, [])

  const savePatch = useCallback(
    (id: string, patch: BriefPatch, immediate = false) => {
      const existing = pendingPatches.current.get(id)
      if (existing) window.clearTimeout(existing.timer)
      const merged = { ...(existing?.patch ?? {}), ...patch }
      const timer = window.setTimeout(() => void flushPatch(id), immediate ? 0 : SAVE_DELAY_MS)
      pendingPatches.current.set(id, { patch: merged, timer })
    },
    [flushPatch],
  )

  // Flush unsaved edits when the tab is hidden / closed.
  useEffect(() => {
    const pending = pendingPatches.current
    const flushAll = () => {
      for (const [id, entry] of pending) {
        window.clearTimeout(entry.timer)
        void fetch(`/api/briefs/${id}`, {
          method: 'PATCH',
          keepalive: true,
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry.patch),
        })
      }
      pending.clear()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushAll()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flushAll)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flushAll)
    }
  }, [])

  // Briefs created or changed elsewhere (the Chrome extension's side panel, another tab) show up
  // here: checked when the tab comes back into view and every few seconds while it is visible.
  // Briefs with edits not yet saved here are left alone, so nothing typed locally is overwritten.
  const activeIdRef = useRef(activeId)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    if (!isAuthenticated || briefsStatus !== 'ready') return
    let stopped = false
    let running = false
    /** Last server `updatedAt` seen per brief, starting from the list just loaded. */
    const seen = new Map(projectsRef.current.map((p) => [p.id, p.updatedAt]))
    const sync = async (cameBack: boolean) => {
      if (stopped || running || document.visibilityState !== 'visible') return
      running = true
      try {
        const remote = await api.listBriefSummaries()
        const localIds = new Set(projectsRef.current.map((p) => p.id))
        const busy = (id: string) =>
          pendingPatches.current.has(id) ||
          savingIds.current.has(id) ||
          // A review still streaming in hasn't been saved yet: don't swap it for the stored copy.
          Boolean(projectsRef.current.find((p) => p.id === id)?.analysisMeta.streaming)
        const changed = remote.filter(
          (r) =>
            !localIds.has(r.id) ||
            (seen.get(r.id) !== r.updatedAt &&
              !busy(r.id) &&
              // While the freelancer is on a brief, only refresh it when they come back to the tab.
              (cameBack || r.id !== activeIdRef.current)),
        )
        for (const r of changed.slice(0, 10)) {
          if (stopped) return
          let fresh: BriefProject
          try {
            fresh = await api.getBrief(r.id)
          } catch {
            continue
          }
          if (stopped || busy(fresh.id)) continue
          seen.set(fresh.id, fresh.updatedAt)
          const isNew = !projectsRef.current.some((p) => p.id === fresh.id)
          setProjects((prev) =>
            prev.some((p) => p.id === fresh.id)
              ? prev.map((p) => (p.id === fresh.id ? fresh : p))
              : [fresh, ...prev],
          )
          if (isNew && fresh.stage !== 'composer') {
            toast.info('New brief added', { description: `${fresh.title}: open it from your brief history.` })
          }
        }
      } catch {
        // Offline or signed out: try again on the next check.
      } finally {
        running = false
      }
    }
    const timer = window.setInterval(() => void sync(false), ANSWERS_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [isAuthenticated, briefsStatus])

  // ---------------------------------------------------------------------------
  // Project helpers
  // ---------------------------------------------------------------------------

  const activeProject = projects.find((p) => p.id === activeId) ?? projects[0]

  const replaceProject = (next: BriefProject) => {
    setProjects((prev) => [next, ...prev.filter((p) => p.id !== next.id)])
  }

  const patchProject = (id: string, local: Partial<BriefProject>, remote: BriefPatch, immediate = false) => {
    // Edits made while the AI is still writing would be overwritten by the final review.
    if (projects.find((p) => p.id === id)?.analysisMeta.streaming) {
      toast.info('One moment: the AI is still writing this review.')
      return
    }
    setProjects((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...local, updatedAt: new Date().toISOString() } : p)),
    )
    savePatch(id, remote, immediate)
  }

  // ---------------------------------------------------------------------------
  // Auth / profile
  // ---------------------------------------------------------------------------

  const saveProfile = async (nextProfile: FreelancerProfile) => {
    const saved = await updateProfile(toProfilePatch(nextProfile))
    return { ...nextProfile, name: saved.full_name ?? nextProfile.name, onboarded: saved.onboarding_completed }
  }

  const handleCompleteOnboarding = (nextProfile: FreelancerProfile, meta?: { source: 'signup' | 'login' }) => {
    // Onboarding runs once per account, so a finished signup is the new user's first visit.
    if (meta?.source === 'signup') tutorialAfterLoadRef.current = true
    setProfile({ ...nextProfile, onboarded: true })
    applyDomTheme(theme, { persist: false })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSaveProfile = async (nextProfile: FreelancerProfile) => {
    try {
      setProfile(await saveProfile(nextProfile))
      toast.success('Profile preferences updated')
      return true
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save your profile'))
      return false
    }
  }

  /** Back to the signed-out landing page. */
  const resetToSignedOut = () => {
    setUserId(null)
    setProfile(DEFAULT_PROFILE)
    setAccount(EMPTY_ACCOUNT)
    setProjects([])
    setActiveId('')
    setBriefsStatus('idle')
    setActiveRoute('workspace')
    setAuthRequest(null)
    setResettingPassword(false)
    setAuthStatus('signed-out')
    if (window.location.pathname !== '/') window.history.replaceState(null, '', '/')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSignOut = async () => {
    cancelTutorial()
    await Promise.all([...pendingPatches.current.keys()].map((id) => flushPatch(id)))
    try {
      await signOut()
    } finally {
      resetToSignedOut()
    }
  }

  const handleAccountDeleted = () => {
    cancelTutorial()
    for (const entry of pendingPatches.current.values()) window.clearTimeout(entry.timer)
    pendingPatches.current.clear()
    resetToSignedOut()
    toast.success('Your account was deleted', { description: 'Your briefs, files and client answers are gone.' })
  }

  const handlePasswordReset = () => {
    setResettingPassword(false)
    window.history.replaceState(null, '', '/')
    toast.success('Password updated', { description: 'Use it next time you log in with email.' })
    setAccount((a) => (a.providers.includes('email') ? a : { ...a, providers: [...a.providers, 'email'] }))
  }

  /** Saves the composer as it is typed, so a draft brief survives switching briefs or reloading. */
  const handleDraftChange = (patch: BriefPatch) => {
    if (!activeProject) return
    patchProject(activeProject.id, patch, patch)
  }

  // ---------------------------------------------------------------------------
  // Brief actions
  // ---------------------------------------------------------------------------

  /** Opens an empty composer; resolves false if a new brief could not be created. */
  const handleNewBrief = async (): Promise<boolean> => {
    setActiveRoute('workspace')
    window.scrollTo({ top: 0, behavior: 'smooth' })
    // Reuse an untouched draft instead of piling up empty ones.
    const empty = projects.find(isEmptyDraft)
    if (empty) {
      setActiveId(empty.id)
      return true
    }
    try {
      const fresh = await api.createBrief()
      setProjects((prev) => [fresh, ...prev])
      setActiveId(fresh.id)
      return true
    } catch (error) {
      toast.error(errorMessage(error, 'Could not create a new brief'))
      return false
    }
  }

  const handleReplayTutorial = async () => {
    cancelTutorial()
    if (await handleNewBrief()) scheduleTutorial()
  }

  /**
   * First analysis from the composer. The AI review streams in: on the first snapshot,
   * `startReview` plays the transition to the review board, which then fills in live.
   * `startReview` gets a getter for the newest snapshot, read when the transition swaps views.
   */
  const handleAnalyzeBrief = async (
    payload: { title: string; clientName: string; rawText: string; guided: GuidedAnswers },
    startReview: (current: () => BriefProject) => void,
  ) => {
    const before = activeProject
    const base: BriefProject = {
      ...before,
      title: payload.title || (before.stage === 'composer' ? 'Untitled Client Brief' : before.title),
      clientName: payload.clientName,
      originalText: payload.rawText,
      guidedAnswers: payload.guided,
      stage: 'split-review',
    }
    let latest = base
    let requested = false
    let shown = false
    let failed = false
    const current = () => {
      if (failed) return before
      shown = true
      return latest
    }
    const update = (next: BriefProject) => {
      latest = next
      if (shown) replaceProject(next)
      else if (!requested) {
        requested = true
        startReview(current)
      }
    }
    try {
      const project = await api.analyzeBrief(
        before.id,
        {
          title: payload.title,
          clientName: payload.clientName,
          originalText: payload.rawText,
          guidedAnswers: payload.guided,
        },
        (analysis) => update({ ...base, ...analysis }),
      )
      const wasShown = shown
      update(project)
      // Otherwise handleAnalyzed shows the notice once the transition lands.
      if (wasShown) showEngineNotice(project)
      return project
    } catch (error) {
      // Back to the composer if a half-streamed review was already on screen.
      failed = true
      if (shown) replaceProject(before)
      throw error
    }
  }

  const showEngineNotice = (project: BriefProject) => {
    if (project.analysisEngine === 'rules') {
      toast.warning('AI unavailable: used rule-based analysis', {
        description: project.analysisMeta.fallbackReason ?? 'Results only use exact phrases found by rules.',
      })
    }
  }

  const handleAnalyzed = (project: BriefProject) => {
    replaceProject(project)
    setActiveId(project.id)
    setSplitPulseKey((k) => k + 1)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    showEngineNotice(project)
  }

  const handleReanalyzeOriginal = async (nextText: string) => {
    const id = activeProject.id
    await flushPatch(id)
    const before = activeProject
    const pending = toast.loading('Re-auditing the brief…')
    let started = false
    const start = () => {
      if (started) return
      started = true
      toast.dismiss(pending)
      setSplitPulseKey((k) => k + 1)
    }
    try {
      const project = await api.analyzeBrief(
        id,
        { originalText: nextText, guidedAnswers: before.guidedAnswers },
        // Streamed snapshots of the new review fill the board in as they arrive.
        (analysis) => {
          start()
          replaceProject({ ...before, originalText: nextText, ...analysis })
        },
      )
      start()
      replaceProject(project)
      toast.success('Brief re-audited with the updated wording')
      showEngineNotice(project)
    } catch (error) {
      toast.dismiss(pending)
      if (started) replaceProject(before)
      toast.error(errorMessage(error, 'Could not re-audit the brief'))
    }
  }

  const handleToggleTodo = (todoId: string, done: boolean) => {
    const next = toggleTodoItem(activeProject, todoId, done)
    patchProject(activeProject.id, next, next, true)
  }

  const handleMoveReviewItem = (itemId: string, targetStatus: BriefItemStatus) => {
    const synced = syncReviewItemMove(activeProject, itemId, targetStatus)
    if (synced.reviewItems === activeProject.reviewItems) return
    patchProject(activeProject.id, synced, synced, true)
  }

  const handleSubmitFollowUp = async (body: { replyText: string } | { submissionId: string }) => {
    const id = activeProject.id
    await flushPatch(id)
    const before = activeProject
    let started = false
    let project: BriefProject
    try {
      project = await api.submitFollowUp(id, body, (analysis) => {
        // Streamed snapshots of the updated review fill the board in as they arrive.
        if (!started) setSplitPulseKey((k) => k + 1)
        started = true
        replaceProject({ ...before, ...analysis })
      })
    } catch (error) {
      if (started) replaceProject(before)
      throw error
    }
    replaceProject(project)
    if (!started) setSplitPulseKey((k) => k + 1)
    toast.success(`Follow-up round ${project.iteration}/2 applied`, {
      description: project.followUps.at(-1)?.summaryNote || 'Brief context, trackers and questions updated.',
    })
    showEngineNotice(project)
    return project
  }

  const handleRenameProject = (id: string, nextTitle: string) => {
    const title = nextTitle.trim()
    if (!title) return
    patchProject(id, { title }, { title }, true)
    toast.success('Brief renamed')
  }

  const handleDuplicateProject = async (id: string) => {
    await flushPatch(id)
    try {
      const copy = await api.createBrief({ duplicateOf: id })
      setProjects((prev) => [copy, ...prev])
      setActiveId(copy.id)
      toast.success('Brief duplicated')
    } catch (error) {
      toast.error(errorMessage(error, 'Could not duplicate the brief'))
    }
  }

  const handleDeleteProject = async (id: string) => {
    const pendingEntry = pendingPatches.current.get(id)
    if (pendingEntry) {
      window.clearTimeout(pendingEntry.timer)
      pendingPatches.current.delete(id)
    }
    try {
      await api.deleteBrief(id)
    } catch (error) {
      toast.error(errorMessage(error, 'Could not delete the brief'))
      return
    }
    const remaining = projects.filter((p) => p.id !== id)
    if (remaining.length === 0) {
      try {
        const fresh = await api.createBrief()
        setProjects([fresh])
        setActiveId(fresh.id)
      } catch {
        setProjects([])
      }
    } else {
      setProjects(remaining)
      if (id === activeId) setActiveId(remaining[0].id)
    }
    toast.info('Brief deleted')
  }

  const handleUploadFiles = async (files: File[]) => {
    if (!userId) return
    const id = activeProject.id
    const uploaded: BriefAttachment[] = []
    for (const file of files) {
      try {
        uploaded.push(await api.uploadAttachment(userId, id, file))
      } catch (error) {
        toast.error(errorMessage(error, `Could not upload ${file.name}`))
      }
    }
    if (!uploaded.length) return
    setProjects((prev) =>
      prev.map((p) => (p.id === id ? { ...p, attachments: [...p.attachments, ...uploaded] } : p)),
    )
    const unreadable = uploaded.filter((a) => a.extractStatus === 'failed' || a.extractStatus === 'unsupported')
    toast.success(`Attached ${uploaded.length} file${uploaded.length > 1 ? 's' : ''}`, {
      description: unreadable.length
        ? `Text could not be read from: ${unreadable.map((a) => a.name).join(', ')}`
        : uploaded.map((a) => a.name).join(', '),
    })
  }

  const handleRemoveAttachment = async (attachmentId: string) => {
    const id = activeProject.id
    try {
      await api.deleteAttachment(id, attachmentId)
      setProjects((prev) =>
        prev.map((p) => (p.id === id ? { ...p, attachments: p.attachments.filter((a) => a.id !== attachmentId) } : p)),
      )
    } catch (error) {
      toast.error(errorMessage(error, 'Could not remove the file'))
    }
  }

  const handleDismissSubmission = async (submissionId: string) => {
    const id = activeProject.id
    try {
      await api.dismissSubmission(id, submissionId)
      setProjects((prev) =>
        prev.map((p) => (p.id === id ? { ...p, submissions: p.submissions.filter((s) => s.id !== submissionId) } : p)),
      )
    } catch (error) {
      toast.error(errorMessage(error, 'Could not dismiss these answers'))
    }
  }

  const handleRefreshActive = async () => {
    if (!activeProject) return
    try {
      const fresh = await api.getBrief(activeProject.id)
      setProjects((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p)))
    } catch (error) {
      toast.error(errorMessage(error, 'Could not refresh the brief'))
    }
  }

  /** Opens a brief's client form dialog, where the client's waiting answers can be applied or dismissed. */
  const handleViewResponse = (id: string) => {
    setActiveId(id)
    setActiveRoute('workspace')
    setSplitPulseKey((k) => k + 1)
    setFormPreviewOpen(true)
    api.getBrief(id).then(
      (fresh) => setProjects((prev) => prev.map((p) => (p.id === fresh.id ? fresh : p))),
      () => {
        // The dialog still shows the answers already loaded.
      },
    )
  }

  const handleNavigate = (route: NavRoute) => {
    if (route === 'form-preview') {
      if (!activeProject || activeProject.stage === 'composer') {
        toast.error('Analyze a brief first to get its client form')
        return
      }
      setFormPreviewOpen(true)
      void handleRefreshActive()
      return
    }
    setActiveRoute(route)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const centerNote = (text: string, action?: { label: string; onClick: () => void }) => (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3" aria-busy={!action}>
      <span className="font-mono text-xs text-neutral-400">{text}</span>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="cursor-pointer rounded-full border border-black/[0.08] bg-white px-4 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
        >
          {action.label}
        </button>
      )}
    </div>
  )

  const workspaceReady = Boolean(isAuthenticated && briefsStatus === 'ready' && activeProject)
  const showFloatingReplyDock = workspaceReady && activeRoute === 'workspace' && activeProject.stage === 'split-review'

  return (
    <div className="relative z-0 min-h-dvh overflow-x-clip bg-[var(--br-bg)] text-[var(--br-fg)]">
      <GlassStyles />
      {/* Alert box positioned top-right; sits cleanly below navbar on <1280px and softens dark-mode edges */}
      <GlassToaster
        side="top"
        align="end"
        offset={16}
        tint={theme === 'dark' ? 0.84 : 0.78}
        blur={12}
        optics={{
          refraction: 0.4,
          bendDepth: 0.35,
          shadow: 0.14,
          borderAlpha: 0.14,
          dark: { tintColor: '#0d0e10', borderAlpha: 0.18 },
        }}
        className="translate-y-[56px] xl:translate-y-0"
        title="Clarifi Alerts"
      />

      <Navbar
        isAuthenticated={isAuthenticated}
        theme={theme}
        activeRoute={activeRoute}
        sidebarOpen={sidebarOpen}
        tutorialActive={tutorialActive}
        onChangeTheme={handleChangeTheme}
        onNavigate={handleNavigate}
        onToggleSidebar={() => setSidebarOpen((o) => !o)}
        onNewBrief={() => void handleNewBrief()}
        onReplayTutorial={() => void handleReplayTutorial()}
        onOpenAuth={
          authStatus === 'signed-out' ? (mode) => setAuthRequest((r) => ({ mode, nonce: (r?.nonce ?? 0) + 1 })) : undefined
        }
        onNewChat={authStatus === 'signed-out' ? () => setDemoChatKey((k) => k + 1) : undefined}
        onSignOut={() => void handleSignOut()}
      />

      {isAuthenticated && <CursorGridBackdrop />}

      {authStatus === 'loading' ? (
        centerNote('Checking your session…')
      ) : authStatus === 'signed-in' && resettingPassword ? (
        <ResetPasswordView email={account.email} onDone={handlePasswordReset} />
      ) : authStatus === 'signed-out' ? (
        <DemoChat key={demoChatKey} onSignedIn={refreshSession} authRequest={authRequest} />
      ) : !isAuthenticated ? (
        <AuthOnboarding
          key={userId ?? 'anon'}
          initialProfile={profile}
          onSaveOnboarding={async (next) => {
            await saveProfile(next)
          }}
          onComplete={handleCompleteOnboarding}
          onSignOut={() => void handleSignOut()}
        />
      ) : activeRoute === 'profile' ? (
        <ProfileView
          profile={profile}
          onSave={handleSaveProfile}
          onBack={() => setActiveRoute('workspace')}
          account={account}
          onAccountDeleted={handleAccountDeleted}
        />
      ) : briefsStatus === 'error' ? (
        centerNote('Your briefs could not be loaded.', { label: 'Try again', onClick: () => void loadBriefs() })
      ) : !workspaceReady ? (
        centerNote('Loading your briefs…')
      ) : activeRoute === 'history' ? (
        <HistoryGalleryView
          projects={projects}
          activeId={activeProject.id}
          onOpenProject={(id) => {
            setActiveId(id)
            setActiveRoute('workspace')
            setSplitPulseKey((k) => k + 1)
          }}
          onNewBrief={() => void handleNewBrief()}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onViewResponse={(p) => handleViewResponse(p.id)}
        />
      ) : (
        <div className="flex min-h-dvh w-full">
          <HistorySidebar
            open={sidebarOpen}
            theme={theme}
            projects={projects}
            activeId={activeProject.id}
            onOpenSidebar={() => setSidebarOpen(true)}
            onSelectProject={(id) => {
              void flushPatch(activeProject.id)
              setActiveId(id)
              setSplitPulseKey((k) => k + 1)
              if (window.innerWidth < 1024) setSidebarOpen(false)
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
            onNewBrief={() => {
              if (window.innerWidth < 1024) setSidebarOpen(false)
              void handleNewBrief()
            }}
            onCloseMobile={() => setSidebarOpen(false)}
            onRenameProject={handleRenameProject}
            onDuplicateProject={(id) => void handleDuplicateProject(id)}
            onDeleteProject={(id) => void handleDeleteProject(id)}
            onViewResponse={(p) => handleViewResponse(p.id)}
          />

          <main className="min-w-0 flex-1">
            {activeProject.stage === 'composer' ? (
              <BriefComposer
                key={activeProject.id}
                profile={profile}
                initialTitle={activeProject.title === 'New Client Brief' ? '' : activeProject.title}
                initialClientName={activeProject.clientName}
                initialText={activeProject.originalText}
                attachments={activeProject.attachments}
                initialGuided={activeProject.guidedAnswers}
                onDraftChange={handleDraftChange}
                onUploadFiles={handleUploadFiles}
                onRemoveAttachment={(attachmentId) => void handleRemoveAttachment(attachmentId)}
                onAnalyze={handleAnalyzeBrief}
                onAnalyzed={handleAnalyzed}
              />
            ) : (
              <div className="relative mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-24 pb-28 sm:px-8">
                <SplitReviewStage
                  key={`${activeProject.id}-${splitPulseKey}`}
                  project={activeProject}
                  splitPulseKey={splitPulseKey}
                  onReanalyzeText={(text) => void handleReanalyzeOriginal(text)}
                  onMoveReviewItem={handleMoveReviewItem}
                />

                <EditableDraftSection
                  project={activeProject}
                  onUpdateDraft={(patch) => patchProject(activeProject.id, patch, patch)}
                  onOpenFormPreview={() => handleNavigate('form-preview')}
                  onViewResponse={() => handleViewResponse(activeProject.id)}
                />

                <ProjectTrackersSection project={activeProject} onToggleTodo={handleToggleTodo} />
              </div>
            )}
          </main>
        </div>
      )}

      {showFloatingReplyDock && (
        <FloatingReplyDock
          project={activeProject}
          sidebarOpen={sidebarOpen}
          theme={theme}
          onSubmitFollowUp={(replyText) => handleSubmitFollowUp({ replyText })}
          onOpenFormPreview={() => handleNavigate('form-preview')}
        />
      )}

      {workspaceReady && activeProject.stage === 'split-review' && (
        <ClientFormPreviewDialog
          open={formPreviewOpen}
          onOpenChange={setFormPreviewOpen}
          project={activeProject}
          onSetFormOpen={(open) => patchProject(activeProject.id, { formOpen: open }, { formOpen: open }, true)}
          onApplySubmission={(submissionId) => handleSubmitFollowUp({ submissionId })}
          onDismissSubmission={(submissionId) => void handleDismissSubmission(submissionId)}
          onRefresh={() => void handleRefreshActive()}
        />
      )}

      {workspaceReady && activeRoute === 'workspace' && tutorialActive && (
        <ClarifiTutorialGuide
          active={tutorialActive}
          projectStage={activeProject.stage}
          onComplete={() => setTutorialActive(false)}
          onSkip={() => setTutorialActive(false)}
        />
      )}
    </div>
  )
}

export default App
