import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowLeftRightIcon,
  File01Icon,
  Image01Icon,
  PencilEdit02Icon,
} from '@hugeicons/core-free-icons'
import { motion } from 'motion/react'
import { useState, type DragEvent, type ReactNode } from 'react'

import type { BriefItemStatus, BriefProject, ReviewItem, TextHighlight } from '@/types/brief'

interface SplitReviewStageProps {
  project: BriefProject
  splitPulseKey: number
  onReanalyzeText: (nextText: string) => void
  onMoveReviewItem: (itemId: string, targetStatus: BriefItemStatus) => void
  /** Show "Edit wording" (re-audit). Off on the landing demo, where nothing can be re-analysed. */
  allowEditWording?: boolean
}

const COLUMNS: {
  status: BriefItemStatus
  title: string
  subtitle: string
  dotClass: string
  borderAccent: string
  dropHighlight: string
  badgeClass: string
}[] = [
  {
    status: 'confirmed',
    title: 'Confirmed',
    subtitle: 'In the request, with a quote',
    dotClass: 'bg-emerald-500',
    borderAccent: 'border-l-emerald-500 dark:border-l-emerald-400',
    dropHighlight: 'ring-2 ring-emerald-500/45 bg-emerald-50/40 dark:bg-emerald-950/25',
    badgeClass:
      'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  {
    status: 'unclear',
    title: 'Unclear',
    subtitle: 'Mentioned, but vague',
    dotClass: 'bg-amber-500',
    borderAccent: 'border-l-amber-500 dark:border-l-amber-400',
    dropHighlight: 'ring-2 ring-amber-500/45 bg-amber-50/40 dark:bg-amber-950/25',
    badgeClass:
      'bg-amber-500/12 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  },
  {
    status: 'missing',
    title: 'Missing',
    subtitle: 'Not mentioned at all',
    dotClass: 'bg-rose-500',
    borderAccent: 'border-l-rose-500 dark:border-l-rose-400',
    dropHighlight: 'ring-2 ring-rose-500/45 bg-rose-50/40 dark:bg-rose-950/25',
    badgeClass:
      'bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  },
]

function GripDots() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 18"
      fill="currentColor"
      className="h-3.5 w-2.5 shrink-0 text-neutral-300 dark:text-neutral-600"
    >
      <circle cx="3" cy="3" r="1.35" />
      <circle cx="9" cy="3" r="1.35" />
      <circle cx="3" cy="9" r="1.35" />
      <circle cx="9" cy="9" r="1.35" />
      <circle cx="3" cy="15" r="1.35" />
      <circle cx="9" cy="15" r="1.35" />
    </svg>
  )
}

function renderHighlightedOriginal(
  text: string,
  highlights: TextHighlight[],
  activeReviewId: string | null,
  onSelectReview: (id: string | null) => void,
): ReactNode {
  if (!highlights.length) return text
  const parts: ReactNode[] = []
  let cursor = 0

  highlights.forEach((h) => {
    if (h.start > cursor) {
      parts.push(text.slice(cursor, h.start))
    }
    const isActive = activeReviewId === h.reviewId
    const cls =
      h.status === 'confirmed'
        ? `bg-emerald-500/15 text-emerald-950 decoration-emerald-500/60 dark:bg-emerald-500/20 dark:text-emerald-100 ${
            isActive ? 'ring-2 ring-emerald-500/50 bg-emerald-500/25' : ''
          }`
        : `bg-amber-300/35 text-amber-950 decoration-amber-500/70 dark:bg-amber-400/20 dark:text-amber-100 ${
            isActive ? 'ring-2 ring-amber-500/60 bg-amber-300/55' : ''
          }`

    parts.push(
      <mark
        key={h.id}
        title={h.reason}
        onMouseEnter={() => onSelectReview(h.reviewId)}
        onMouseLeave={() => onSelectReview(null)}
        onClick={() => onSelectReview(isActive ? null : h.reviewId)}
        className={`cursor-pointer rounded-md px-1 py-0.5 underline decoration-2 underline-offset-4 transition-all duration-150 ${cls}`}
      >
        {text.slice(h.start, h.end)}
      </mark>,
    )
    cursor = h.end
  })

  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }
  return parts
}

function cleanDisplayTitle(item: ReviewItem): string {
  return item.title.replace(
    /^(Deliverable|Constraint \/ Spec|Asset \/ Context|Milestone \/ Constraint|Vague term):\s*/i,
    '',
  )
}

export function SplitReviewStage({
  project,
  splitPulseKey,
  onReanalyzeText,
  onMoveReviewItem,
  allowEditWording = true,
}: SplitReviewStageProps) {
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null)
  const [editingOriginal, setEditingOriginal] = useState(false)
  const [draftOriginal, setDraftOriginal] = useState(project.originalText)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverCol, setDragOverCol] = useState<BriefItemStatus | null>(null)

  const handleDragStart = (e: DragEvent<HTMLDivElement>, id: string) => {
    setDraggedId(id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>, colStatus: BriefItemStatus) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverCol !== colStatus) setDragOverCol(colStatus)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>, colStatus: BriefItemStatus) => {
    e.preventDefault()
    const id = e.dataTransfer.getData('text/plain') || draggedId
    setDragOverCol(null)
    setDraggedId(null)
    if (id) onMoveReviewItem(id, colStatus)
  }

  return (
    <section aria-label="Split Brief Review" className="@container relative w-full space-y-5 overflow-x-clip">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-neutral-950 sm:text-3xl dark:text-white">
              {project.title}
            </h1>
            <span className="rounded-full border border-black/[0.08] bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-neutral-600 dark:border-white/10 dark:bg-white/[0.06] dark:text-neutral-300">
              Round {project.iteration}/2
            </span>
          </div>
          {project.analysisEngine && (
            <p className="mt-1 font-mono text-[11px] text-neutral-400 dark:text-neutral-500">
              {project.analysisMeta.streaming ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-1.5 animate-pulse rounded-full bg-sky-500" aria-hidden />
                  AI is writing the review…
                </span>
              ) : project.analysisEngine === 'ai'
                ? `AI review${project.analysisMeta.model ? ` (${project.analysisMeta.model})` : ''} · every quote verified against the client's text${
                    project.analysisMeta.droppedQuotes
                      ? ` · ${project.analysisMeta.droppedQuotes} unverifiable quote${project.analysisMeta.droppedQuotes > 1 ? 's' : ''} discarded`
                      : ''
                  }`
                : `Rule-based review (AI unavailable${project.analysisMeta.fallbackReason ? `: ${project.analysisMeta.fallbackReason}` : ''})`}
            </p>
          )}
        </div>
      </div>

      {/* SINGLE CLIENT REQUEST BOX ON TOP */}
      <motion.div
        key={`req-${splitPulseKey}`}
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', bounce: 0, duration: 0.38 }}
        className="lg3d-stage rounded-[28px] p-6 sm:p-7"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight text-neutral-950 sm:text-lg dark:text-white">
            Original Client Message (Quoted)
          </h2>

          {allowEditWording && (
            <button
              type="button"
              onClick={() => {
                if (!editingOriginal) setDraftOriginal(project.originalText)
                setEditingOriginal((prev) => !prev)
              }}
              className="lg3d-tile inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-neutral-700 active:scale-[0.97] dark:text-neutral-200"
            >
              <HugeiconsIcon icon={PencilEdit02Icon} className="size-3.5" />
              {editingOriginal ? 'Cancel' : 'Edit wording'}
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-black/[0.03] p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
          {editingOriginal ? (
            <div className="flex flex-col gap-3">
              <textarea
                rows={4}
                value={draftOriginal}
                onChange={(e) => setDraftOriginal(e.target.value)}
                className="w-full resize-y rounded-xl border border-black/[0.08] bg-white p-3 text-sm leading-relaxed text-neutral-900 outline-none focus:ring-2 focus:ring-sky-500/40 dark:border-white/10 dark:bg-neutral-900 dark:text-neutral-100"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setEditingOriginal(false)
                    if (draftOriginal.trim()) onReanalyzeText(draftOriginal.trim())
                  }}
                  className="cursor-pointer rounded-full bg-neutral-950 px-4 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
                >
                  Re-audit brief
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[15px] leading-[1.7] whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">
              {renderHighlightedOriginal(
                project.originalText,
                project.highlights,
                activeReviewId,
                setActiveReviewId,
              )}
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
          <div className="flex flex-wrap items-center gap-2">
            {project.attachments.length > 0 && (
              <>
                <span className="font-mono text-neutral-400 dark:text-neutral-500">Attachments:</span>
                {project.attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.07] bg-white px-2.5 py-0.5 font-medium text-neutral-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-neutral-200"
                  >
                    <HugeiconsIcon
                      icon={att.kind === 'image' ? Image01Icon : File01Icon}
                      className="size-3 text-neutral-500 dark:text-neutral-400"
                    />
                    {att.name}
                  </span>
                ))}
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 dark:bg-white/[0.07]">
              Pricing: {project.guidedAnswers.pricingModel}
            </span>
            <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 dark:bg-white/[0.07]">
              Copy: {project.guidedAnswers.contentOwner}
            </span>
            <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 dark:bg-white/[0.07]">
              Revisions: {project.guidedAnswers.revisionRounds}
            </span>
          </div>
        </div>
      </motion.div>

      {/* 3 SIDE-BY-SIDE DRAGGABLE REVIEW BOXES (Confirmed | Unclear | Missing) */}
      <div className="grid grid-cols-1 gap-5 @[760px]:grid-cols-3">
        {COLUMNS.map((col, colIdx) => {
          const items = project.reviewItems.filter((r) => r.status === col.status)
          const isOver = dragOverCol === col.status
          return (
            <motion.div
              key={`${col.status}-${splitPulseKey}`}
              initial={{ opacity: 0, y: 16, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{
                delay: 0.05 + colIdx * 0.055,
                type: 'spring',
                stiffness: 200,
                damping: 22,
              }}
              onDragOver={(e) => handleDragOver(e, col.status)}
              onDragLeave={() => setDragOverCol((curr) => (curr === col.status ? null : curr))}
              onDrop={(e) => handleDrop(e, col.status)}
              className="flex flex-col"
            >
              <div
                data-tutorial-target={`review-${col.status}`}
                className={`lg3d-stage flex h-full flex-col overflow-hidden rounded-[26px] p-5 transition-[box-shadow,border-color] duration-150 ${
                  isOver ? col.dropHighlight : ''
                }`}
              >
                {/* Column Header */}
                <div className="mb-4 flex items-start justify-between gap-2 px-0.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`size-2 rounded-full ${col.dotClass}`} />
                      <h3 className="text-[15px] font-semibold tracking-tight text-neutral-950 dark:text-white">
                        {col.title}
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                      {col.subtitle}
                    </p>
                  </div>
                  <span
                    className={`grid size-6 place-items-center rounded-full font-mono text-[11px] font-semibold tabular-nums ${col.badgeClass}`}
                  >
                    {items.length}
                  </span>
                </div>

                {/* Draggable Cards List */}
                <div className="no-scrollbar min-h-[160px] max-h-[380px] flex-1 space-y-3 overflow-y-auto px-0.5 py-0.5">
                  {items.length === 0 ? (
                    <div className="flex h-36 items-center justify-center rounded-2xl border border-dashed border-black/[0.09] px-4 text-center text-xs text-neutral-400 dark:border-white/12 dark:text-neutral-500">
                      Drag any card here to reclassify as {col.title.toLowerCase()}
                    </div>
                  ) : (
                    items.map((item) => {
                      const isActive = activeReviewId === item.id
                      const nextCol =
                        COLUMNS[(COLUMNS.findIndex((c) => c.status === col.status) + 1) % 3]
                      return (
                        <motion.div
                          key={item.id}
                          layout
                          draggable
                          onDragStart={(e) =>
                            handleDragStart(e as unknown as DragEvent<HTMLDivElement>, item.id)
                          }
                          onDragEnd={() => {
                            setDraggedId(null)
                            setDragOverCol(null)
                          }}
                          onMouseEnter={() => setActiveReviewId(item.id)}
                          onMouseLeave={() => setActiveReviewId(null)}
                          className={`lg3d-tile-accent group relative cursor-grab rounded-[18px] border-l-[3.5px] p-3.5 hover:-translate-y-[1px] active:cursor-grabbing ${
                            col.borderAccent
                          } ${
                            draggedId === item.id
                              ? 'scale-[0.98] opacity-55'
                              : isActive
                                ? 'ring-1 ring-black/15 dark:ring-white/25'
                                : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2">
                              <span className="mt-0.5">
                                <GripDots />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[13px] leading-snug font-semibold text-neutral-950 dark:text-neutral-100">
                                  {cleanDisplayTitle(item)}
                                </p>
                                <p className="mt-1 font-mono text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                                  {item.movedByUser
                                    ? item.explanation
                                    : item.quote
                                      ? `Quote: "${item.quote}"`
                                      : 'No phrase in the request'}
                                </p>
                              </div>
                            </div>

                            {/* Quick cycle move button for keyboard / mobile convenience */}
                            <button
                              type="button"
                              title={`Move to ${nextCol.title}`}
                              aria-label={`Move "${cleanDisplayTitle(item)}" to ${nextCol.title}`}
                              onClick={() => onMoveReviewItem(item.id, nextCol.status)}
                              className="shrink-0 cursor-pointer rounded-lg p-1 text-neutral-400 opacity-75 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 hover:bg-black/5 hover:text-neutral-800 focus-visible:opacity-100 dark:hover:bg-white/10 dark:hover:text-white"
                            >
                              <HugeiconsIcon icon={ArrowLeftRightIcon} className="size-3.5" />
                            </button>
                          </div>
                        </motion.div>
                      )
                    })
                  )}
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>
    </section>
  )
}
