"use client"

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  BookmarkIcon,
  CaptionsIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  PauseCircleIcon,
  PencilIcon,
  Repeat1Icon,
  RepeatIcon,
  XIcon,
} from "lucide-react"
import type { MediaCue } from "@/lib/api-client"
import styles from "./transcript-rail.module.css"

export type RailCaptionMode = "bilingual" | "english" | "blind"
export type RepeatMode = "off" | "cue" | "ab" | "pause"

interface TranscriptRailProps {
  mediaId: string
  cues: MediaCue[]
  activeIndex: number
  onCueSelect: (cue: MediaCue) => void
  favoriteSentenceIds?: Record<string, number>
  favoritePendingCueId?: number | null
  favoriteError?: string
  onFavoriteToggle?: (cue: MediaCue) => void
  onWordSelect?: (word: string, cue: MediaCue) => void
  selectedWord?: string
  captionMode?: RailCaptionMode
  onCaptionModeChange?: (mode: RailCaptionMode) => void
  supportsLoopControl?: boolean
  repeatMode?: RepeatMode
  onRepeatModeChange?: (mode: RepeatMode) => void
  loopCueId?: number | null
  onToggleCueLoop?: (cue: MediaCue) => void
  abRange?: { startCue: MediaCue | null; endCue: MediaCue | null }
  onAbCueSelect?: (cue: MediaCue) => void
  onClearAb?: () => void
  onUpdateTranslation?: (cue: MediaCue, newTranslation: string) => Promise<void>
  emptyTitle?: string
  emptyDescription?: string
  emptyAction?: ReactNode
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remaining = Math.floor(seconds % 60)
  return `${minutes}:${String(remaining).padStart(2, "0")}`
}

function renderClickableWords(
  text: string,
  cue: MediaCue,
  onWordSelect?: (word: string, cue: MediaCue) => void,
  selectedWord?: string,
  masked = false
) {
  if (!onWordSelect || masked) return text

  const tokens = text.split(/([a-zA-Z]+(?:'[a-zA-Z]+)?)/g)
  return tokens.map((token, i) => {
    const isWord = /^[a-zA-Z]+(?:'[a-zA-Z]+)?$/.test(token)
    if (!isWord) return <span key={i}>{token}</span>

    const isCurrentSelected =
      selectedWord && selectedWord.toLowerCase() === token.toLowerCase()

    return (
      <span
        key={i}
        onClick={(e) => {
          e.stopPropagation()
          onWordSelect(token, cue)
        }}
        className={`cursor-pointer rounded-xs px-0.5 transition-colors ${
          isCurrentSelected
            ? "bg-primary/25 text-primary font-bold underline underline-offset-2"
            : "hover:bg-primary/20 hover:text-primary hover:underline underline-offset-2"
        }`}
        title={`点击查词: ${token}`}
      >
        {token}
      </span>
    )
  })
}

const captionModeOptions: Array<{ id: RailCaptionMode; label: string }> = [
  { id: "bilingual", label: "双语" },
  { id: "english", label: "英文" },
  { id: "blind", label: "盲听" },
]

export function TranscriptRail({
  mediaId,
  cues,
  activeIndex,
  onCueSelect,
  favoriteSentenceIds = {},
  favoritePendingCueId = null,
  favoriteError,
  onFavoriteToggle,
  onWordSelect,
  selectedWord,
  captionMode = "bilingual",
  onCaptionModeChange,
  supportsLoopControl = false,
  repeatMode = "off",
  onRepeatModeChange,
  loopCueId = null,
  onToggleCueLoop,
  abRange,
  onAbCueSelect,
  onClearAb,
  onUpdateTranslation,
  emptyTitle = "字幕仍在处理中",
  emptyDescription = "识别完成后，这里会自动出现字幕。",
  emptyAction,
}: TranscriptRailProps) {
  const [manualMode, setManualMode] = useState(false)
  const [topFadeVisible, setTopFadeVisible] = useState(false)
  const [bottomFadeVisible, setBottomFadeVisible] = useState(true)
  const [tailSpace, setTailSpace] = useState(180)
  const [revealedCueIds, setRevealedCueIds] = useState<Set<number>>(() => new Set())
  const [editingCueId, setEditingCueId] = useState<number | null>(null)
  const [editingDraft, setEditingDraft] = useState("")
  const [savingCueId, setSavingCueId] = useState<number | null>(null)
  const [editError, setEditError] = useState("")

  const viewportRef = useRef<HTMLDivElement>(null)
  const cueRefs = useRef<Array<HTMLDivElement | null>>([])
  const followStartedRef = useRef(false)
  const manualModeRef = useRef(false)
  const targetScrollRef = useRef(0)
  const velocityRef = useRef(0)
  const animationRef = useRef<number | null>(null)
  const previousFrameRef = useRef<number | null>(null)
  const activeIndexRef = useRef(activeIndex)

  const updateFades = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    setTopFadeVisible(viewport.scrollTop > 12)
    setBottomFadeVisible(viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 12)
  }, [])

  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) {
      window.cancelAnimationFrame(animationRef.current)
      animationRef.current = null
    }
    previousFrameRef.current = null
  }, [])

  const animateToTarget = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || animationRef.current !== null) return

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      viewport.scrollTop = targetScrollRef.current
      velocityRef.current = 0
      updateFades()
      return
    }

    const step = (time: number) => {
      const currentViewport = viewportRef.current
      if (!currentViewport || manualModeRef.current) {
        animationRef.current = null
        previousFrameRef.current = null
        return
      }

      const previousTime = previousFrameRef.current ?? time
      const deltaTime = Math.min(0.032, Math.max(0.001, (time - previousTime) / 1000))
      previousFrameRef.current = time

      const current = currentViewport.scrollTop
      const distance = targetScrollRef.current - current
      const acceleration = distance * 230 - velocityRef.current * 30
      velocityRef.current += acceleration * deltaTime
      const next = current + velocityRef.current * deltaTime
      currentViewport.scrollTop = next

      if (Math.abs(distance) < 0.35 && Math.abs(velocityRef.current) < 2) {
        currentViewport.scrollTop = targetScrollRef.current
        velocityRef.current = 0
        animationRef.current = null
        previousFrameRef.current = null
        updateFades()
        return
      }

      animationRef.current = window.requestAnimationFrame(step)
    }

    animationRef.current = window.requestAnimationFrame(step)
  }, [updateFades])

  const setFollowTarget = useCallback((index: number, force = false) => {
    const viewport = viewportRef.current
    const cue = cueRefs.current[index]
    if (!viewport || !cue || index < 0) return

    const viewportRect = viewport.getBoundingClientRect()
    const cueRect = cue.getBoundingClientRect()
    const cueCenter = cueRect.top - viewportRect.top + viewport.scrollTop + cueRect.height / 2
    const viewportCenter = viewport.clientHeight / 2
    const visibleCueCenter = cueCenter - viewport.scrollTop

    if (!followStartedRef.current) {
      if (!force && visibleCueCenter < viewportCenter) return
      followStartedRef.current = true
    }
    if (manualModeRef.current && !force) return

    const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
    targetScrollRef.current = Math.max(0, Math.min(maxScroll, cueCenter - viewportCenter))
    animateToTarget()
  }, [animateToTarget])

  const enterManualMode = useCallback(() => {
    manualModeRef.current = true
    setManualMode(true)
    velocityRef.current = 0
    stopAnimation()
  }, [stopAnimation])

  const resumeFollowing = useCallback(() => {
    manualModeRef.current = false
    setManualMode(false)
    followStartedRef.current = true
    setFollowTarget(activeIndex, true)
  }, [activeIndex, setFollowTarget])

  useLayoutEffect(() => {
    followStartedRef.current = false
    targetScrollRef.current = 0
    velocityRef.current = 0
    viewportRef.current?.scrollTo({ top: 0 })
    setRevealedCueIds(new Set())
    setEditingCueId(null)
    setEditError("")
  }, [mediaId])

  useEffect(() => {
    if (captionMode !== "blind") {
      setRevealedCueIds(new Set())
    }
  }, [captionMode])

  useEffect(() => {
    activeIndexRef.current = activeIndex
    setFollowTarget(activeIndex)
  }, [activeIndex, setFollowTarget])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const observer = new ResizeObserver(() => {
      setTailSpace(Math.max(96, viewport.clientHeight / 2))
      if (followStartedRef.current && !manualModeRef.current) setFollowTarget(activeIndexRef.current, true)
      updateFades()
    })
    observer.observe(viewport)
    setTailSpace(Math.max(96, viewport.clientHeight / 2))
    updateFades()

    return () => {
      observer.disconnect()
      stopAnimation()
    }
  }, [setFollowTarget, stopAnimation, updateFades])

  const toggleRevealCue = (cueId: number) => {
    setRevealedCueIds((prev) => {
      const next = new Set(prev)
      if (next.has(cueId)) next.delete(cueId)
      else next.add(cueId)
      return next
    })
  }

  const startEditTranslation = (cue: MediaCue) => {
    setEditingCueId(cue.id)
    setEditingDraft(cue.translation || "")
    setEditError("")
  }

  const cancelEditTranslation = () => {
    setEditingCueId(null)
    setEditingDraft("")
    setEditError("")
  }

  const commitEditTranslation = async (cue: MediaCue) => {
    if (!onUpdateTranslation || savingCueId !== null) return
    const trimmed = editingDraft.trim()
    if (!trimmed) {
      setEditError("译文不能为空")
      return
    }
    setSavingCueId(cue.id)
    setEditError("")
    try {
      await onUpdateTranslation(cue, trimmed)
      setEditingCueId(null)
      setEditingDraft("")
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "保存译文失败")
    } finally {
      setSavingCueId(null)
    }
  }

  const hasAbStart = Boolean(abRange?.startCue)
  const hasAbComplete = Boolean(abRange?.startCue && abRange?.endCue)
  const abLabel = hasAbComplete
    ? `A-B #${abRange?.startCue?.sequenceNo}-#${abRange?.endCue?.sequenceNo}`
    : hasAbStart
      ? `点终点句B (起点#${abRange?.startCue?.sequenceNo})`
      : "A-B 复读"

  return (
    <aside className="relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-background" aria-label="双语字幕栏">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex min-w-0 items-center gap-2">
          <CaptionsIcon className="size-4 shrink-0" />
          <span className="truncate text-sm font-bold">双语字幕</span>
          <span className="font-mono text-[10px] text-muted-foreground">{cues.length} 句</span>
        </div>

        {onCaptionModeChange && cues.length > 0 && (
          <div
            role="group"
            aria-label="字幕显示模式"
            className="inline-flex shrink-0 items-center rounded-lg border border-border bg-muted/40 p-0.5 text-[11px]"
          >
            {captionModeOptions.map((option) => {
              const active = captionMode === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onCaptionModeChange(option.id)}
                  aria-pressed={active}
                  className={`rounded-md px-2 py-1 font-medium transition cursor-pointer ${
                    active
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {cues.length > 0 && (supportsLoopControl || captionMode === "blind") && (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border/80 bg-muted/20 px-3 py-1.5 text-[11px]">
          {supportsLoopControl && onRepeatModeChange ? (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => onRepeatModeChange(repeatMode === "cue" ? "off" : "cue")}
                aria-pressed={repeatMode === "cue"}
                title="单句循环当前句 (快捷键 L)"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition cursor-pointer ${
                  repeatMode === "cue"
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <Repeat1Icon className="size-3" />
                <span>单句循环</span>
              </button>
              <button
                type="button"
                onClick={() => onRepeatModeChange(repeatMode === "pause" ? "off" : "pause")}
                aria-pressed={repeatMode === "pause"}
                title="播完本句自动暂停，方便跟读或思考"
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition cursor-pointer ${
                  repeatMode === "pause"
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <PauseCircleIcon className="size-3" />
                <span>句末暂停</span>
              </button>
              <div className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => onRepeatModeChange(repeatMode === "ab" ? "off" : "ab")}
                  aria-pressed={repeatMode === "ab"}
                  title="先点本栏中起点句A，再点终点句B自动区间循环"
                  className={`inline-flex h-7 items-center gap-1 border px-2 font-medium transition cursor-pointer ${
                    repeatMode === "ab" && hasAbStart
                      ? "rounded-l-md border-foreground bg-foreground text-background"
                      : repeatMode === "ab"
                        ? "rounded-md border-foreground bg-foreground text-background"
                        : "rounded-md border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <RepeatIcon className="size-3" />
                  <span>{abLabel}</span>
                </button>
                {repeatMode === "ab" && hasAbStart && onClearAb && (
                  <button
                    type="button"
                    onClick={onClearAb}
                    aria-label="清除 A-B 复读区间"
                    className="inline-flex h-7 items-center rounded-r-md border border-l-0 border-foreground bg-foreground/90 px-1.5 text-background transition hover:bg-foreground cursor-pointer"
                  >
                    <XIcon className="size-3" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <span className="text-muted-foreground">盲听模式：点击句子右上角眼睛可单独核对译文</span>
          )}
          <span className="hidden font-mono text-[10px] text-muted-foreground xl:inline">
            Space 启停 · R 重播 · L 循环 · B 盲听
          </span>
        </div>
      )}

      {favoriteError && (
        <p role="alert" className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive">
          {favoriteError}
        </p>
      )}

      <div
        ref={viewportRef}
        className={`${styles.viewport} min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3 py-3`}
        onScroll={updateFades}
        onWheelCapture={(event) => {
          event.stopPropagation()
          enterManualMode()
        }}
        onTouchStart={enterManualMode}
      >
        {cues.length ? (
          <div className="flex flex-col gap-1.5">
            {cues.map((cue, index) => {
              const isRevealed = revealedCueIds.has(cue.id)
              const isMasked = captionMode === "blind" && !isRevealed
              const isLoopedCue = repeatMode === "cue" && loopCueId === cue.id
              const isAbStart = repeatMode === "ab" && abRange?.startCue?.id === cue.id
              const isAbEnd = repeatMode === "ab" && abRange?.endCue?.id === cue.id
              const isEditing = editingCueId === cue.id
              const isSaving = savingCueId === cue.id
              const isUserEdited = cue.translationProvider === "USER_EDITED"

              return (
                <div
                  ref={(element) => { cueRefs.current[index] = element }}
                  key={cue.id}
                  role="button"
                  tabIndex={0}
                  data-cue-index={index}
                  onClick={() => {
                    if (isEditing) return
                    if (repeatMode === "ab" && onAbCueSelect && (!abRange?.startCue || !abRange?.endCue)) {
                      onAbCueSelect(cue)
                      return
                    }
                    manualModeRef.current = false
                    setManualMode(false)
                    followStartedRef.current = true
                    onCueSelect(cue)
                    setFollowTarget(index, true)
                  }}
                  onKeyDown={(e) => {
                    if (isEditing) return
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault()
                      if (repeatMode === "ab" && onAbCueSelect && (!abRange?.startCue || !abRange?.endCue)) {
                        onAbCueSelect(cue)
                        return
                      }
                      manualModeRef.current = false
                      setManualMode(false)
                      followStartedRef.current = true
                      onCueSelect(cue)
                      setFollowTarget(index, true)
                    }
                  }}
                  className={`group w-full rounded-xl px-3 py-2.5 text-left transition-[background-color,color,box-shadow] duration-150 ease-out cursor-pointer select-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    index === activeIndex
                      ? "bg-muted/85 text-foreground"
                      : "text-muted-foreground hover:bg-muted/45 hover:text-foreground"
                  } ${isLoopedCue || isAbStart || isAbEnd ? "ring-1 ring-foreground/30" : ""}`}
                  aria-current={index === activeIndex ? "true" : undefined}
                  aria-label={`${formatTime(cue.startMs / 1000)}，${isMasked ? "盲听遮罩句" : cue.sourceText}`}
                >
                  <div className="flex min-h-6 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                        {formatTime(cue.startMs / 1000)}
                      </span>
                      {isAbStart && (
                        <span className="rounded bg-foreground px-1 py-0.2 font-mono text-[9px] font-bold text-background">
                          A
                        </span>
                      )}
                      {isAbEnd && (
                        <span className="rounded bg-foreground px-1 py-0.2 font-mono text-[9px] font-bold text-background">
                          B
                        </span>
                      )}
                      {isLoopedCue && (
                        <span className="rounded border border-foreground/30 px-1 py-0.2 font-mono text-[9px] font-semibold text-foreground">
                          循环中
                        </span>
                      )}
                      {isUserEdited && (
                        <span className="rounded bg-muted px-1.5 py-0.2 text-[9px] font-medium text-foreground/75">
                          已精校
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      {captionMode === "blind" && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            toggleRevealCue(cue.id)
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                          aria-label={isRevealed ? "重新遮罩本句" : "揭晓本句原文与译文"}
                          title={isRevealed ? "隐藏本句" : "核对本句"}
                          className={`inline-flex size-7 items-center justify-center rounded-md transition hover:bg-background ${
                            isRevealed
                              ? "text-foreground opacity-100"
                              : "text-muted-foreground opacity-100 sm:opacity-75 sm:group-hover:opacity-100"
                          }`}
                        >
                          {isRevealed ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                        </button>
                      )}

                      {supportsLoopControl && onToggleCueLoop && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onToggleCueLoop(cue)
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                          aria-label={isLoopedCue ? "取消单句循环" : "单句循环此句"}
                          aria-pressed={isLoopedCue}
                          title={isLoopedCue ? "取消单句循环" : "单句循环此句"}
                          className={`inline-flex size-7 items-center justify-center rounded-md transition hover:bg-background ${
                            isLoopedCue
                              ? "text-foreground opacity-100"
                              : "text-muted-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          }`}
                        >
                          <Repeat1Icon className="size-3.5" />
                        </button>
                      )}

                      {onUpdateTranslation && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            startEditTranslation(cue)
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                          aria-label="人工修改中文译文"
                          title="修改中文译文"
                          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-100 transition hover:bg-background hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                        >
                          <PencilIcon className="size-3.5" />
                        </button>
                      )}

                      {onFavoriteToggle && (
                        <button
                          type="button"
                          disabled={favoritePendingCueId !== null}
                          onClick={(event) => {
                            event.stopPropagation()
                            onFavoriteToggle(cue)
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                          aria-label={favoriteSentenceIds[cue.id] ? "取消收藏并从影子跟读移除" : "收藏到影子跟读"}
                          aria-pressed={Boolean(favoriteSentenceIds[cue.id])}
                          title={favoriteSentenceIds[cue.id] ? "取消收藏" : "收藏到影子跟读"}
                          className={`inline-flex size-7 items-center justify-center rounded-md transition-[color,background-color,opacity] duration-150 hover:bg-background focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${
                            favoriteSentenceIds[cue.id]
                              ? "text-foreground opacity-100"
                              : "text-muted-foreground opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                          }`}
                        >
                          <BookmarkIcon className={`size-3.5 ${favoriteSentenceIds[cue.id] ? "fill-current" : ""}`} />
                        </button>
                      )}
                    </div>
                  </div>

                  <p
                    className={`mt-1 text-sm leading-relaxed transition-[filter,opacity] duration-150 ${
                      index === activeIndex ? "font-semibold" : "font-medium"
                    } ${isMasked ? "blur-[5px] opacity-45 select-none pointer-events-none" : ""}`}
                  >
                    {renderClickableWords(cue.sourceText, cue, onWordSelect, selectedWord, isMasked)}
                  </p>

                  {isEditing ? (
                    <div
                      className="mt-2 space-y-1.5"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <textarea
                        value={editingDraft}
                        onChange={(e) => setEditingDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault()
                            void commitEditTranslation(cue)
                          } else if (e.key === "Escape") {
                            e.preventDefault()
                            cancelEditTranslation()
                          }
                        }}
                        rows={2}
                        autoFocus
                        placeholder="输入更准确的中文译文..."
                        disabled={isSaving}
                        className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs leading-5 text-foreground outline-none focus:border-foreground"
                      />
                      {editError && <p className="text-[11px] text-destructive">{editError}</p>}
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={cancelEditTranslation}
                          disabled={isSaving}
                          className="inline-flex h-6 items-center rounded-md border border-border px-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void commitEditTranslation(cue)}
                          disabled={isSaving || !editingDraft.trim()}
                          className="inline-flex h-6 items-center gap-1 rounded-md bg-foreground px-2.5 text-[11px] font-medium text-background disabled:opacity-50 cursor-pointer"
                        >
                          {isSaving ? <LoaderCircleIcon className="size-3 animate-spin" /> : <CheckIcon className="size-3" />}
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    captionMode !== "english" && cue.translation && (
                      <p
                        className={`mt-1 text-xs leading-5 text-muted-foreground transition-[filter,opacity] duration-150 ${
                          isMasked ? "blur-[5px] opacity-40 select-none" : ""
                        }`}
                      >
                        {cue.translation}
                      </p>
                    )
                  )}
                </div>
              )
            })}
            <div aria-hidden="true" style={{ height: tailSpace }} />
          </div>
        ) : (
          <div className="flex min-h-52 flex-col items-center justify-center px-6 text-center">
            <CaptionsIcon className="size-6 text-muted-foreground" />
            <p className="mt-3 text-sm font-semibold">{emptyTitle}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{emptyDescription}</p>
            {emptyAction}
          </div>
        )}
      </div>

      <div className={`pointer-events-none absolute inset-x-0 top-14 h-12 bg-gradient-to-b from-background via-background/85 to-transparent transition-opacity duration-200 ${topFadeVisible ? "opacity-100" : "opacity-0"}`} />
      <div className={`pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-background via-background/90 to-transparent transition-opacity duration-200 ${bottomFadeVisible ? "opacity-100" : "opacity-0"}`} />

      {manualMode && cues.length > 0 && (
        <button
          type="button"
          onClick={resumeFollowing}
          className="absolute bottom-4 left-1/2 z-10 flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-semibold text-foreground shadow-md transition duration-150 ease-out hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
        >
          <LocateFixedIcon className="size-3.5" />
          回到当前字幕
        </button>
      )}
    </aside>
  )
}
