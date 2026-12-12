import { HugeiconsIcon } from '@hugeicons/react'
import {
  Attachment01Icon,
  Cancel01Icon,
  File01Icon,
  Image01Icon,
  Settings02Icon,
  SparklesIcon,
} from '@hugeicons/core-free-icons'
import { motion } from 'motion/react'
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { flushSync } from 'react-dom'

import { GlassActionButton, GlassButton } from '@/components/liquid-glass'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'
import { toast } from '@/components/liquid-glass/glass-toast'
import { GuidedQuestionsDialog } from '@/components/GuidedQuestionsDialog'
import { ACCEPTED_FILES, MAX_UPLOAD_BYTES } from '@/lib/briefsApi'
import { SAMPLE_PRESETS } from '@/lib/samplePresets'
import type { BriefAttachment, BriefProject, FreelancerProfile, GuidedAnswers } from '@/types/brief'

interface BriefComposerProps {
  profile: FreelancerProfile
  initialTitle: string
  initialClientName: string
  initialText: string
  /** Files already uploaded for this brief. */
  attachments: BriefAttachment[]
  initialGuided: GuidedAnswers
  /** Saves the draft as it is typed (title, client, message, guardrails), before any analysis. */
  onDraftChange: (patch: {
    title?: string
    clientName?: string
    originalText?: string
    guidedAnswers?: GuidedAnswers
  }) => void
  onUploadFiles: (files: File[]) => Promise<void>
  onRemoveAttachment: (attachmentId: string) => void
  /** Runs the analysis on the server; rejects on failure. */
  /**
   * Runs the analysis. Calls `startReview` once, as soon as there is something to show (the
   * first streamed snapshot, or the final result), with a getter for the newest version.
   */
  onAnalyze: (
    payload: {
      title: string
      clientName: string
      rawText: string
      guided: GuidedAnswers
    },
    startReview: (current: () => BriefProject) => void,
  ) => Promise<BriefProject>
  /** Called with the analysed brief once the page transition plays. */
  onAnalyzed: (project: BriefProject) => void
}

const BRIEF_SWEEP_COLORS = ['#0f172a', '#2563eb', '#60a5fa', '#e0f2fe']
/** The warp plays once the analysis is back, so its lean-in can be short: the wait already happened. */
const BRIEF_SWEEP_GATHER_MS = 450

const EXTRACT_NOTE: Record<BriefAttachment['extractStatus'], string | null> = {
  ok: null,
  skipped: 'Image: shown to the AI as context',
  empty: 'No text found',
  unsupported: 'Text not readable',
  failed: 'Text not readable',
}

export function BriefComposer({
  profile,
  initialTitle,
  initialClientName,
  initialText,
  attachments,
  initialGuided,
  onDraftChange,
  onUploadFiles,
  onRemoveAttachment,
  onAnalyze,
  onAnalyzed,
}: BriefComposerProps) {
  const [title, setTitle] = useState(initialTitle)
  const [clientName, setClientName] = useState(initialClientName)
  const [text, setText] = useState(initialText)
  const [uploading, setUploading] = useState(0)
  const [guided, setGuided] = useState<GuidedAnswers>(initialGuided)
  const [guidedOpen, setGuidedOpen] = useState(false)
  const [guidedDone, setGuidedDone] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [actionResetKey, setActionResetKey] = useState(0)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const submitRef = useRef<HTMLDivElement>(null)

  // Ready to type: the cursor starts in the message box (end of any saved draft).
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  /**
   * The page warp, played after the analysis has come back (not on press): the page leans in,
   * the band crosses, and the review lands behind it.
   */
  const turnToReview = (current: () => BriefProject) => {
    const show = () => flushSync(() => onAnalyzed(current()))
    const button = submitRef.current?.querySelector('button')
    if (!button) return void show()
    const started = sweepPage({
      ...sweepFrom(button, 'center'),
      colors: BRIEF_SWEEP_COLORS,
      tune: { gather: BRIEF_SWEEP_GATHER_MS },
      work: Promise.resolve(),
      change: show,
    })
    // No sweep possible (reduced motion, no WebGL / view transitions): just show the review.
    if (!started) show()
  }

  const addFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const list = Array.from(files)
    const tooBig = list.filter((f) => f.size > MAX_UPLOAD_BYTES)
    if (tooBig.length) {
      toast.warning('Some files are larger than 10 MB', { description: tooBig.map((f) => f.name).join(', ') })
    }
    const ok = list.filter((f) => f.size <= MAX_UPLOAD_BYTES)
    if (!ok.length) return
    setUploading((n) => n + ok.length)
    try {
      await onUploadFiles(ok)
    } finally {
      setUploading((n) => n - ok.length)
    }
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    void addFiles(e.target.files)
    e.target.value = ''
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    void addFiles(e.dataTransfer.files)
  }

  // An empty title is stored as the default name, which the composer shows as blank.
  const saveTitle = (next: string) => onDraftChange({ title: next.trim() || 'New Client Brief' })

  const applyPreset = (presetId: string) => {
    const found = SAMPLE_PRESETS.find((p) => p.id === presetId)
    if (!found) return
    setTitle(found.title)
    setClientName(found.clientName)
    setText(found.text)
    onDraftChange({ title: found.title, clientName: found.clientName, originalText: found.text })
    setFocused(true)
    setActionResetKey((k) => k + 1)
  }

  const runAnalysis = async () => {
    if (!text.trim()) {
      toast.error('Paste a client request first', {
        description: 'Drop in an email or message, or attach the brief as a file.',
      })
      throw new Error('Empty brief')
    }
    if (uploading > 0) {
      toast.info('Files are still uploading', { description: 'Wait a moment, then continue.' })
      throw new Error('Uploads pending')
    }
    try {
      // Warp to the review as soon as the first part of it streams in; it fills in live.
      await onAnalyze({ title: title.trim(), clientName: clientName.trim(), rawText: text.trim(), guided }, (current) =>
        window.requestAnimationFrame(() => turnToReview(current)),
      )
    } catch (error) {
      toast.error('Analysis failed', {
        description: error instanceof Error ? error.message : 'Please try again.',
      })
      throw error
    }
  }

  return (
    <div className="relative flex min-h-[calc(100dvh-2rem)] w-full flex-col items-center justify-center overflow-x-clip px-4 pt-20 pb-10 sm:px-8">
      {/* Soft pastel bloom behind composer */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 -z-10 h-[320px] w-[740px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-sky-100/35 via-transparent to-amber-100/25 blur-3xl dark:from-sky-950/25 dark:via-transparent dark:to-indigo-950/20"
      />

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.3 }}
        className="relative z-10 flex w-full max-w-[800px] flex-col items-center"
      >
        {/* Editorial Header */}
        <div className="mb-6 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-white/90 px-3 py-1 font-mono text-[11px] text-neutral-600 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/10 dark:bg-neutral-900/90 dark:text-neutral-300">
            <HugeiconsIcon icon={SparklesIcon} className="size-3.5" />
            {profile.discipline} · Intake Ready
          </span>
          <h1 className="mt-3.5 text-3xl font-semibold tracking-[-0.035em] text-neutral-950 sm:text-[40px] sm:leading-[1.08] dark:text-white">
            Paste the client request.
            <span className="block font-normal text-neutral-400 dark:text-neutral-500">
              Clarify every detail before work begins.
            </span>
          </h1>
        </div>

        {/* Sample quick-fill pills */}
        <div className="mb-3.5 flex flex-wrap items-center justify-center gap-2">
          <span className="mr-1 font-mono text-[11px] text-neutral-400 dark:text-neutral-500">
            Try sample:
          </span>
          {SAMPLE_PRESETS.map((preset, idx) => (
            <button
              key={preset.id}
              type="button"
              data-tutorial-sample={idx === 0 ? 'true' : undefined}
              onClick={() => applyPreset(preset.id)}
              className="cursor-pointer rounded-full border border-black/[0.07] bg-white/95 px-3 py-1 text-xs font-medium text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:border-black/20 hover:text-neutral-950 active:scale-[0.97] dark:border-white/10 dark:bg-neutral-900/90 dark:text-neutral-300 dark:hover:border-white/25 dark:hover:text-white"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Compact translucent Centered Composer Box */}
        <div
          data-tutorial-target="composer-card"
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`lg3d-stage lg3d-stage-translucent relative w-full overflow-hidden rounded-[26px] p-3.5 sm:p-4 ${
            focused ? 'ring-1 ring-black/15 dark:ring-white/25' : ''
          } ${dragging ? 'ring-2 ring-sky-500/60' : ''}`}
        >
          {/* Compact 2D metadata row */}
          <div className="mb-2 grid grid-cols-1 gap-2 border-b border-black/[0.05] pb-2 sm:grid-cols-2 dark:border-white/[0.07]">
            <input
              type="text"
              aria-label="Project title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                saveTitle(e.target.value)
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="Project title (e.g., Northbound Website)"
              className="h-7.5 rounded-xl bg-black/[0.04] px-3 text-xs font-medium text-neutral-900 outline-none placeholder:text-neutral-400 focus:bg-black/[0.065] dark:bg-white/[0.05] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:focus:bg-white/[0.08]"
            />
            <input
              type="text"
              aria-label="Client name"
              value={clientName}
              onChange={(e) => {
                setClientName(e.target.value)
                onDraftChange({ clientName: e.target.value.trim() })
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder="Client / Company (e.g., Maya Lin)"
              className="h-7.5 rounded-xl bg-black/[0.04] px-3 text-xs font-medium text-neutral-900 outline-none placeholder:text-neutral-400 focus:bg-black/[0.065] dark:bg-white/[0.05] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:focus:bg-white/[0.08]"
            />
          </div>

          {/* Original flat 2D compact prompt textarea */}
          <textarea
            ref={textRef}
            data-tutorial-target="composer-input"
            aria-label="Paste client project request"
            rows={2}
            value={text}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              setText(e.target.value)
              onDraftChange({ originalText: e.target.value })
            }}
            placeholder="Paste the client's email, chat message, or rough brief here — e.g. “Build a modern website quickly for our studio with Home, Portfolio, and Contact...”"
            className="no-scrollbar min-h-[54px] max-h-[150px] w-full resize-y bg-transparent px-1 py-0 text-[15px] leading-relaxed text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100 dark:placeholder:text-neutral-500"
          />

          {/* Attached Files Strip */}
          {(attachments.length > 0 || uploading > 0) && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.07]">
              {attachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-neutral-50 px-2.5 py-1 text-[11px] font-medium text-neutral-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-neutral-200"
                >
                  <HugeiconsIcon
                    icon={att.kind === 'image' ? Image01Icon : File01Icon}
                    className="size-3.5 text-neutral-500 dark:text-neutral-400"
                  />
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <span className="font-mono text-[10px] text-neutral-400">{att.sizeLabel}</span>
                  {EXTRACT_NOTE[att.extractStatus] && (
                    <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400">
                      {EXTRACT_NOTE[att.extractStatus]}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() => onRemoveAttachment(att.id)}
                    className="cursor-pointer rounded-full p-0.5 text-neutral-400 hover:bg-black/5 hover:text-neutral-800 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <HugeiconsIcon icon={Cancel01Icon} className="size-3" />
                  </button>
                </span>
              ))}
              {uploading > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-black/[0.1] px-2.5 py-1 font-mono text-[11px] text-neutral-500 dark:border-white/15 dark:text-neutral-400">
                  Uploading {uploading} file{uploading > 1 ? 's' : ''}…
                </span>
              )}
            </div>
          )}

          {/* Compact Liquid Glass Control Row — circular Attach & Guided Qs icons */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2.5 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.07]">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILES}
                onChange={handleFileChange}
                className="hidden"
              />

              <GlassButton
                size="md"
                type="button"
                material="tinted"
                aria-label="Attach brief"
                title="Attach document, image, or project brief"
                className="size-10 !px-0 bg-[#f2f3f5] text-neutral-800 dark:bg-[#1e2026] dark:text-neutral-100"
                onClick={() => fileInputRef.current?.click()}
              >
                <HugeiconsIcon icon={Attachment01Icon} />
              </GlassButton>

              <div className="relative">
                <GlassButton
                  size="md"
                  type="button"
                  material="tinted"
                  aria-label={guidedDone ? 'Calibrated' : 'Guided Qs (3)'}
                  title="Guided Questions (3)"
                  className="size-10 !px-0 bg-[#f2f3f5] text-neutral-800 dark:bg-[#1e2026] dark:text-neutral-100"
                  onClick={() => setGuidedOpen(true)}
                >
                  <HugeiconsIcon icon={Settings02Icon} />
                </GlassButton>
                {guidedDone && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-emerald-500 dark:border-[#0d0e10]"
                  />
                )}
              </div>
            </div>

            <div ref={submitRef} data-tutorial-target="composer-submit">
              <GlassActionButton
                aria-label="Continue & Split Review"
                resetKey={actionResetKey}
                size="md"
                material="tinted"
                className="bg-neutral-950 text-white dark:bg-white dark:text-neutral-950"
                pendingLabel="Auditing brief"
                successLabel="Analyzed"
                onAction={runAnalysis}
                onActionError={() => setActionResetKey((k) => k + 1)}
              >
                Continue & Split Review
              </GlassActionButton>
            </div>
          </div>
        </div>

        <p className="mt-3.5 text-center font-mono text-[11px] text-neutral-400 dark:text-neutral-500">
          Attach PDFs, Word files, text or images · Every confirmed point is checked against the client&apos;s exact words
        </p>
      </motion.div>

      <GuidedQuestionsDialog
        open={guidedOpen}
        onOpenChange={setGuidedOpen}
        initialAnswers={guided}
        onConfirm={(next) => {
          setGuided(next)
          setGuidedDone(true)
          onDraftChange({ guidedAnswers: next })
        }}
      />
    </div>
  )
}
