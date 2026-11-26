"use client"

import { ChangeEvent, type CSSProperties, useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { AlertCircleIcon, ArrowLeftIcon, CaptionsIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon, HeadphonesIcon, LoaderCircleIcon, RefreshCwIcon, SparklesIcon, VideoIcon } from "lucide-react"
import { mediaApi, reviewApi, shadowingApi, type MediaCue, type MediaCueTranslation, type MediaItem } from "@/lib/api-client"
import { MediaPlayer, type MediaPlayerHandle } from "@/components/video/media-player"
import { YouTubePlayer } from "@/components/video/youtube-player"
import { TranscriptRail, type RailCaptionMode, type RepeatMode } from "@/components/video/transcript-rail"
import { VideoWordDrawer } from "@/components/video/video-word-drawer"
import { PodcastAudioPlayer } from "@/components/podcast/podcast-audio-player"

const statusLabels: Record<string, string> = {
  UPLOADING: "上传中",
  PROCESSING: "转写中",
  WAITING_SUBTITLE: "准备转写",
  READY: "处理完成",
  FAILED: "处理失败",
}

const translationStatusLabels: Record<string, string> = {
  DISABLED: "仅英文字幕",
  PENDING: "等待翻译",
  TRANSLATING: "正在生成中文",
  READY: "双语字幕已就绪",
  PARTIAL: "部分译文生成失败",
  FAILED: "中文翻译失败",
}

const unavailableAudioPrefix = "SOURCE_AUDIO_UNAVAILABLE:"

const processingStageLabels: Record<string, string> = {
  VALIDATING: "检查媒体",
  FETCHING_METADATA: "读取媒体信息",
  UPLOADING: "等待上传完成",
  PROBING: "分析音频",
  TRANSCODING: "准备音频",
  ACQUIRING_SUBTITLE: "查找可用字幕",
  DOWNLOADING_AUDIO: "获取音频",
  DOWNLOADING_MODEL: "准备识别模型",
  TRANSCRIBING: "逐句识别语音",
  NORMALIZING: "整理字幕",
  TRANSLATING: "生成中文译文",
  TOKENIZING: "对齐单词时间",
  FINALIZING: "即将完成",
  READY: "处理完成",
}

function automaticStage(source: string) {
  if (source === "PODCAST") return "DOWNLOADING_AUDIO"
  if (source === "EXTERNAL_VIDEO" || source === "BILIBILI") return "ACQUIRING_SUBTITLE"
  return "PROBING"
}

function TranscriptionProgress({ media, isPodcast }: { media: MediaItem; isPodcast: boolean }) {
  const progress = Math.min(100, Math.max(0, media.processingProgress || 0))
  const stage = media.processingDetail || processingStageLabels[media.processingStage || ""] || "准备转写"

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-12 text-center" aria-live="polite">
      <div className="w-full max-w-md">
        <div className="mx-auto flex h-16 items-center justify-center gap-3 font-mono text-sm font-semibold tracking-[0.18em]" aria-hidden="true">
          <span className="text-muted-foreground/55">AUDIO</span>
          <span className="text-muted-foreground/35">→</span>
          <span className="flex items-center text-foreground">
            {"TEXT".split("").map((letter, index) => (
              <span
                key={letter + index}
                className="transcription-letter"
                style={{ "--letter-index": index } as CSSProperties}
              >
                {letter}
              </span>
            ))}
            <span className="transcription-caret" />
          </span>
        </div>

        <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          正在生成{isPodcast ? "精听文本" : "字幕"}
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-xs leading-6 text-muted-foreground">
          转写完成后即可播放，字幕会自动出现。
        </p>

        <div className="mx-auto mt-7 max-w-sm text-left">
          <div className="flex items-center justify-between gap-4 text-xs">
            <span className="truncate font-medium text-foreground">{stage}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {progress > 0 ? `${progress}%` : "排队中"}
            </span>
          </div>
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted">
            {progress > 0 ? (
              <div className="h-full rounded-full bg-foreground transition-[width] duration-300 ease-out" style={{ width: `${progress}%` }} />
            ) : (
              <div className="transcription-progress-indeterminate h-full w-1/4 rounded-full bg-foreground" />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function TranscriptionFailure({
  media,
  isPodcast,
  isRetrying,
  onRetry,
}: {
  media: MediaItem
  isPodcast: boolean
  isRetrying: boolean
  onRetry: () => void
}) {
  const sourceUnavailable = media.errorMessage?.startsWith(unavailableAudioPrefix)
  const rawMessage = sourceUnavailable
    ? media.errorMessage?.slice(unavailableAudioPrefix.length).trim()
    : media.errorMessage || "转写没有完成，请稍后重试。"
  const message = /youtube|youtu\.be|bilibili|b23\.tv|sessdata|cookie|yt-dlp|https?:\/\/|Command \[/i.test(rawMessage || "")
    ? "未能获取字幕，请检查视频是否可访问，或导入本地字幕。"
    : rawMessage

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-12 text-center">
      <div className="max-w-sm">
        <AlertCircleIcon className="mx-auto size-6 text-muted-foreground" aria-hidden="true" />
        <h2 className="mt-4 text-base font-bold text-foreground">
          {sourceUnavailable ? "原始音频不可用" : `${isPodcast ? "精听文本" : "字幕"}生成失败`}
        </h2>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">{message}</p>
        <button
          type="button"
          onClick={onRetry}
          disabled={isRetrying}
          className="mt-5 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCwIcon className={`size-3.5 ${isRetrying ? "animate-spin" : ""}`} />
          重新检查
        </button>
      </div>
    </div>
  )
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remaining = Math.floor(seconds % 60)
  return `${minutes}:${String(remaining).padStart(2, "0")}`
}

function findActiveCueIndex(cues: MediaCue[], currentMs: number) {
  let low = 0
  let high = cues.length - 1

  while (low <= high) {
    const middle = (low + high) >> 1
    const cue = cues[middle]
    if (currentMs < cue.startMs) {
      high = middle - 1
    } else if (currentMs >= cue.endMs) {
      low = middle + 1
    } else {
      return middle
    }
  }

  return -1
}

const STUDY_CACHE_TTL_MS = 15 * 60 * 1000
const STREAM_CACHE_TTL_MS = 20 * 60 * 1000
const STUDY_SESSION_PREFIX = "lexiflow.mediaStudy.v1:"
const mediaStudyMemCache = new Map<string, { detail: MediaItem; cues: MediaCue[]; cachedAt: number }>()
const bilibiliStreamMemCache = new Map<string, { hlsUrl: string; playUrl: string; cachedAt: number }>()

function readCachedMediaStudy(mediaId: string): { detail: MediaItem; cues: MediaCue[] } | null {
  const mem = mediaStudyMemCache.get(mediaId)
  if (mem && Date.now() - mem.cachedAt < STUDY_CACHE_TTL_MS) {
    return { detail: mem.detail, cues: mem.cues }
  }
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(`${STUDY_SESSION_PREFIX}${mediaId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { detail?: MediaItem; cues?: MediaCue[]; cachedAt?: number }
    if (!parsed.detail || !Array.isArray(parsed.cues) || typeof parsed.cachedAt !== "number") return null
    if (Date.now() - parsed.cachedAt >= STUDY_CACHE_TTL_MS) return null
    mediaStudyMemCache.set(mediaId, { detail: parsed.detail, cues: parsed.cues, cachedAt: parsed.cachedAt })
    return { detail: parsed.detail, cues: parsed.cues }
  } catch {
    return null
  }
}

function writeCachedMediaStudy(mediaId: string, detail: MediaItem, cues: MediaCue[]): void {
  const entry = { detail, cues, cachedAt: Date.now() }
  mediaStudyMemCache.set(mediaId, entry)
  if (mediaStudyMemCache.size > 20) {
    const oldestKey = mediaStudyMemCache.keys().next().value
    if (oldestKey) mediaStudyMemCache.delete(oldestKey)
  }
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.setItem(`${STUDY_SESSION_PREFIX}${mediaId}`, JSON.stringify(entry))
  } catch {
    // Ignore sessionStorage quota limits cleanly
  }
}

function extractYouTubeVideoId(media: MediaItem): string | null {
  const direct = media.playback?.externalId?.trim()
  if (direct && /^[A-Za-z0-9_-]{11}$/.test(direct)) return direct
  for (const candidate of [media.playback?.url, media.sourceUrl]) {
    if (!candidate) continue
    const match = candidate.match(/(?:[?&]v=|youtu\.be\/|youtube\.com\/(?:embed|shorts|v|live)\/)([A-Za-z0-9_-]{11})/)
    if (match?.[1]) return match[1]
  }
  return null
}

function mergeTranslations(cues: MediaCue[], translations: MediaCueTranslation[]) {
  if (!translations.length) return cues
  const byCueId = new Map(translations.map((translation) => [translation.cueId, translation]))
  return cues.map((cue) => {
    const update = byCueId.get(cue.id)
    return update ? {
      ...cue,
      translation: update.translation,
      translationLang: update.translationLang,
      translationProvider: update.translationProvider ?? cue.translationProvider ?? null,
    } : cue
  })
}

export function MediaStudyWorkspace({ mediaId, mode = "video" }: { mediaId: string; mode?: "video" | "podcast" }) {
  const [media, setMedia] = useState<MediaItem | null>(null)
  const [cues, setCues] = useState<MediaCue[]>([])
  const [activeIndex, setActiveIndex] = useState(-1)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [playerError, setPlayerError] = useState("")
  const [isRetryingTranslation, setIsRetryingTranslation] = useState(false)
  const [isReprocessing, setIsReprocessing] = useState(false)
  const [isUploadingSubtitle, setIsUploadingSubtitle] = useState(false)
  const [isLoadingPlatformSubtitle, setIsLoadingPlatformSubtitle] = useState(false)
  const [platformSubtitleError, setPlatformSubtitleError] = useState("")
  const [showSubtitles, setShowSubtitles] = useState(true)
  const [externalStreamUrls, setExternalStreamUrls] = useState<{
    mediaId: string
    hlsUrl: string
    playUrl: string
  } | null>(null)
  const [streamUrlsError, setStreamUrlsError] = useState("")
  const [mediaVocabCount, setMediaVocabCount] = useState(0)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [favoriteState, setFavoriteState] = useState<{
    mediaId: string
    items: Record<string, number>
    pendingCueId: number | null
    error: string
  } | null>(null)
  const [selectedWordTarget, setSelectedWordTarget] = useState<{
    word: string
    cue: MediaCue
  } | null>(null)
  const [railCaptionMode, setRailCaptionMode] = useState<RailCaptionMode>("bilingual")
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off")
  const [loopCue, setLoopCue] = useState<MediaCue | null>(null)
  const [abRange, setAbRange] = useState<{ startCue: MediaCue | null; endCue: MediaCue | null }>({
    startCue: null,
    endCue: null,
  })

  const playerRef = useRef<MediaPlayerHandle>(null)
  const cuesRef = useRef<MediaCue[]>([])
  const mediaSourceRef = useRef<string>("")
  const activeIndexRef = useRef(-1)
  const currentTimeRef = useRef(0)
  const repeatModeRef = useRef<RepeatMode>("off")
  const loopCueRef = useRef<MediaCue | null>(null)
  const abRangeRef = useRef<{ startCue: MediaCue | null; endCue: MediaCue | null }>({
    startCue: null,
    endCue: null,
  })
  const watchingCueRef = useRef<MediaCue | null>(null)
  const pausedCueIdRef = useRef<number | null>(null)
  const lastLoopJumpAtRef = useRef(0)
  const pollTimerRef = useRef<number | null>(null)
  const subtitleInputRef = useRef<HTMLInputElement>(null)
  const autoTranscriptionMediaRef = useRef<string | null>(null)
  const autoPlatformSubtitleMediaRef = useRef<string | null>(null)
  const pendingSeekRef = useRef<number | null>(null)
  const seekAppliedRef = useRef<string | null>(null)

  useEffect(() => {
    if (typeof window === "undefined") return
    const raw = new URLSearchParams(window.location.search).get("t")
    if (raw === null) {
      pendingSeekRef.current = null
      return
    }
    const seconds = Number(raw)
    if (Number.isFinite(seconds) && seconds >= 0) {
      pendingSeekRef.current = seconds
      seekAppliedRef.current = null
      currentTimeRef.current = seconds
    }
  }, [mediaId])

  const mediaSource = media?.source
  useEffect(() => {
    setExternalStreamUrls(null)
    setStreamUrlsError("")
    if (mediaSource !== "BILIBILI") {
      return
    }
    const cachedStream = bilibiliStreamMemCache.get(mediaId)
    if (cachedStream && Date.now() - cachedStream.cachedAt < STREAM_CACHE_TTL_MS) {
      setExternalStreamUrls({ mediaId, hlsUrl: cachedStream.hlsUrl, playUrl: cachedStream.playUrl })
    }
    let active = true
    void mediaApi.streamUrls(mediaId)
      .then((urls) => {
        if (!active) return
        bilibiliStreamMemCache.set(mediaId, { hlsUrl: urls.hlsUrl, playUrl: urls.playUrl, cachedAt: Date.now() })
        setExternalStreamUrls({ mediaId, hlsUrl: urls.hlsUrl, playUrl: urls.playUrl })
      })
      .catch((error) => {
        if (!active) return
        if (!cachedStream) {
          setStreamUrlsError(error instanceof Error ? error.message : "无法获取视频播放地址")
        }
      })
    return () => { active = false }
  }, [mediaId, mediaSource])

  useEffect(() => {
    let active = true
    const loadMediaVocabCount = () => {
      void reviewApi.getScopeCounts(mediaId)
        .then((counts) => {
          if (active) setMediaVocabCount(counts.mediaCount ?? 0)
        })
        .catch(() => {})
    }
    loadMediaVocabCount()
    window.addEventListener("lexiflow_wordbook_updated", loadMediaVocabCount)
    return () => {
      active = false
      window.removeEventListener("lexiflow_wordbook_updated", loadMediaVocabCount)
    }
  }, [mediaId])

  useEffect(() => {
    let active = true
    void shadowingApi.mediaFavorites(mediaId)
      .then((items) => {
        if (active) setFavoriteState({ mediaId, items, pendingCueId: null, error: "" })
      })
      .catch((error) => {
        if (active) setFavoriteState({
          mediaId,
          items: {},
          pendingCueId: null,
          error: error instanceof Error ? `收藏状态加载失败：${error.message}` : "收藏状态加载失败",
        })
      })
    return () => { active = false }
  }, [mediaId])

  const toggleFavorite = async (cue: MediaCue) => {
    if (favoriteState?.mediaId !== mediaId || favoriteState.pendingCueId !== null) return
    const savedId = favoriteState.items[cue.id]
    setFavoriteState((current) => current?.mediaId === mediaId
      ? { ...current, pendingCueId: cue.id, error: "" } : current)
    try {
      let sentenceId: number | null
      if (savedId) {
        await shadowingApi.deleteSentence(savedId)
        sentenceId = null
      } else {
        sentenceId = (await shadowingApi.saveMediaCue(mediaId, cue.id)).id
      }
      setFavoriteState((current) => {
        if (current?.mediaId !== mediaId) return current
        const items = { ...current.items }
        if (sentenceId === null) delete items[cue.id]
        else items[cue.id] = sentenceId
        return { ...current, items }
      })
    } catch (error) {
      setFavoriteState((current) => current?.mediaId === mediaId
        ? { ...current, error: error instanceof Error ? error.message : "收藏操作失败，请重试" }
        : current)
    } finally {
      setFavoriteState((current) => current?.mediaId === mediaId
        ? { ...current, pendingCueId: null }
        : current)
    }
  }

  const handleWordSelect = useCallback((word: string, cue: MediaCue) => {
    setSelectedWordTarget({ word, cue })
    // 自动暂停视频播放，便于静心查词与跟读学习
    playerRef.current?.pause?.()
  }, [])

  useEffect(() => {
    repeatModeRef.current = repeatMode
  }, [repeatMode])

  useEffect(() => {
    loopCueRef.current = loopCue
  }, [loopCue])

  useEffect(() => {
    abRangeRef.current = abRange
  }, [abRange])

  useEffect(() => {
    mediaSourceRef.current = media?.source || ""
  }, [media?.source])

  useEffect(() => {
    setRepeatMode("off")
    setLoopCue(null)
    setAbRange({ startCue: null, endCue: null })
    watchingCueRef.current = null
    pausedCueIdRef.current = null
  }, [mediaId])

  const selectAndPlayCue = useCallback((cue: MediaCue) => {
    pausedCueIdRef.current = null
    watchingCueRef.current = cue
    if (repeatModeRef.current === "cue") {
      setLoopCue(cue)
      loopCueRef.current = cue
    }
    playerRef.current?.seekTo(cue.startMs / 1000, true)
  }, [])

  const handleRepeatModeChange = useCallback((nextMode: RepeatMode) => {
    pausedCueIdRef.current = null
    if (nextMode === "cue") {
      const current =
        (activeIndexRef.current >= 0 ? cuesRef.current[activeIndexRef.current] : null) ??
        cuesRef.current[0] ??
        null
      setLoopCue(current)
      loopCueRef.current = current
    } else if (nextMode !== "ab") {
      setLoopCue(null)
      loopCueRef.current = null
    }
    if (nextMode !== "ab") {
      setAbRange({ startCue: null, endCue: null })
      abRangeRef.current = { startCue: null, endCue: null }
    }
    if (nextMode === "pause") {
      const current =
        (activeIndexRef.current >= 0 ? cuesRef.current[activeIndexRef.current] : null) ??
        null
      watchingCueRef.current = current
    }
    setRepeatMode(nextMode)
    repeatModeRef.current = nextMode
  }, [])

  const handleToggleCueLoop = useCallback((cue: MediaCue) => {
    pausedCueIdRef.current = null
    if (repeatModeRef.current === "cue" && loopCueRef.current?.id === cue.id) {
      setRepeatMode("off")
      repeatModeRef.current = "off"
      setLoopCue(null)
      loopCueRef.current = null
      return
    }
    setLoopCue(cue)
    loopCueRef.current = cue
    setRepeatMode("cue")
    repeatModeRef.current = "cue"
    watchingCueRef.current = cue
    playerRef.current?.seekTo(cue.startMs / 1000, true)
  }, [])

  const handleAbCueSelect = useCallback((cue: MediaCue) => {
    const current = abRangeRef.current
    if (!current.startCue || current.endCue) {
      const next = { startCue: cue, endCue: null }
      setAbRange(next)
      abRangeRef.current = next
      setRepeatMode("ab")
      repeatModeRef.current = "ab"
      playerRef.current?.seekTo(cue.startMs / 1000, true)
      return
    }
    const ordered =
      cue.startMs < current.startCue.startMs
        ? { startCue: cue, endCue: current.startCue }
        : { startCue: current.startCue, endCue: cue }
    setAbRange(ordered)
    abRangeRef.current = ordered
    setRepeatMode("ab")
    repeatModeRef.current = "ab"
    lastLoopJumpAtRef.current = performance.now()
    playerRef.current?.seekTo(ordered.startCue.startMs / 1000, true)
  }, [])

  const handleClearAb = useCallback(() => {
    setAbRange({ startCue: null, endCue: null })
    abRangeRef.current = { startCue: null, endCue: null }
    if (repeatModeRef.current === "ab") {
      setRepeatMode("off")
      repeatModeRef.current = "off"
    }
  }, [])

  const handleUpdateCueTranslation = useCallback(
    async (cue: MediaCue, newTranslation: string) => {
      const updated = await mediaApi.updateCueTranslation(mediaId, cue.id, newTranslation, true)
      const nextCues = cuesRef.current.map((item) =>
        item.id === cue.id
          ? {
              ...item,
              translation: updated.translation,
              translationLang: updated.translationLang,
              translationProvider: updated.translationProvider || "USER_EDITED",
            }
          : item
      )
      cuesRef.current = nextCues
      setCues(nextCues)
    },
    [mediaId]
  )

  const updateActiveCue = useCallback((seconds: number) => {
    currentTimeRef.current = seconds
    const nowMs = seconds * 1000
    const nextIndex = findActiveCueIndex(cuesRef.current, nowMs)
    if (nextIndex !== activeIndexRef.current) {
      activeIndexRef.current = nextIndex
      setActiveIndex(nextIndex)
      if (nextIndex >= 0 && cuesRef.current[nextIndex]) {
        const entered = cuesRef.current[nextIndex]
        if (watchingCueRef.current?.id !== entered.id) {
          watchingCueRef.current = entered
          pausedCueIdRef.current = null
        }
      }
    }

    const modeNow = repeatModeRef.current
    if (modeNow === "off") {
      return
    }
    const wallNow = performance.now()
    const bufferMs = 60

    if (modeNow === "cue") {
      const target =
        loopCueRef.current ??
        (nextIndex >= 0 ? cuesRef.current[nextIndex] : null)
      if (
        target &&
        (nowMs >= target.endMs + bufferMs || nowMs < target.startMs - 500) &&
        wallNow - lastLoopJumpAtRef.current > 350
      ) {
        lastLoopJumpAtRef.current = wallNow
        playerRef.current?.seekTo(target.startMs / 1000, true)
      }
      return
    }

    if (modeNow === "ab") {
      const { startCue, endCue } = abRangeRef.current
      if (startCue && endCue) {
        const minMs = Math.min(startCue.startMs, endCue.startMs)
        const maxMs = Math.max(startCue.endMs, endCue.endMs)
        if (
          (nowMs >= maxMs + bufferMs || nowMs < minMs - 500) &&
          wallNow - lastLoopJumpAtRef.current > 350
        ) {
          lastLoopJumpAtRef.current = wallNow
          playerRef.current?.seekTo(minMs / 1000, true)
        }
      }
      return
    }

    if (modeNow === "pause") {
      const target = watchingCueRef.current
      if (
        target &&
        nowMs >= target.endMs + bufferMs &&
        pausedCueIdRef.current !== target.id &&
        wallNow - lastLoopJumpAtRef.current > 350
      ) {
        pausedCueIdRef.current = target.id
        lastLoopJumpAtRef.current = wallNow
        playerRef.current?.pause?.()
      }
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return
      }
      if (!cuesRef.current.length) return
      const supportsLoop = true

      if (event.code === "Space" && supportsLoop) {
        event.preventDefault()
        playerRef.current?.togglePlay?.()
        return
      }
      if (event.key === "r" || event.key === "R") {
        const current =
          (activeIndexRef.current >= 0 ? cuesRef.current[activeIndexRef.current] : null) ??
          cuesRef.current[0]
        if (current) {
          event.preventDefault()
          selectAndPlayCue(current)
        }
        return
      }
      if ((event.key === "l" || event.key === "L") && supportsLoop) {
        event.preventDefault()
        handleRepeatModeChange(repeatModeRef.current === "cue" ? "off" : "cue")
        return
      }
      if (event.key === "b" || event.key === "B") {
        event.preventDefault()
        setRailCaptionMode((prev) =>
          prev === "bilingual" ? "english" : prev === "english" ? "blind" : "bilingual"
        )
        return
      }
      if (event.key === "[" || event.key === "ArrowUp") {
        const idx = activeIndexRef.current > 0 ? activeIndexRef.current - 1 : 0
        const prevCue = cuesRef.current[idx]
        if (prevCue) {
          event.preventDefault()
          selectAndPlayCue(prevCue)
        }
        return
      }
      if (event.key === "]" || event.key === "ArrowDown") {
        const idx =
          activeIndexRef.current < cuesRef.current.length - 1
            ? activeIndexRef.current + 1
            : cuesRef.current.length - 1
        const nextCue = cuesRef.current[idx]
        if (nextCue) {
          event.preventDefault()
          selectAndPlayCue(nextCue)
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleRepeatModeChange, selectAndPlayCue])

  useEffect(() => {
    let active = true
    const cachedStudy = readCachedMediaStudy(mediaId)
    if (cachedStudy) {
      cuesRef.current = cachedStudy.cues
      setMedia(cachedStudy.detail)
      setCues(cachedStudy.cues)
      setLoadError("")
      setIsLoading(false)
    }

    const load = async (initial: boolean) => {
      if (initial && !cachedStudy) setIsLoading(true)
      try {
        const detail = await mediaApi.detail(mediaId)
        const refreshFullTranscript = initial || cuesRef.current.length === 0
          || ["UPLOADING", "PROCESSING"].includes(detail.status)
        const shouldFetchTranslations = ["PENDING", "TRANSLATING", "READY", "PARTIAL"].includes(detail.translationStatus)
        const [transcript, translations] = await Promise.all([
          refreshFullTranscript ? mediaApi.cues(mediaId) : Promise.resolve(cuesRef.current),
          shouldFetchTranslations ? mediaApi.cueTranslations(mediaId) : Promise.resolve([]),
        ])
        if (!active) return

        const nextCues = mergeTranslations(transcript, translations)
        let visibleDetail = detail
        const hasNoTranscript = nextCues.length === 0 && detail.subtitleStatus !== "READY"
        const legacyRemotePodcast = detail.source === "PODCAST"
          && detail.status === "READY"
          && detail.playback.type === "HTML5_AUDIO_REMOTE"
        const sourceAudioUnavailable = detail.errorMessage?.startsWith(unavailableAudioPrefix)
        const canAutomaticallyStart = ["WAITING_SUBTITLE", "FAILED", "READY"].includes(detail.status)
          && !sourceAudioUnavailable
        if (initial && detail.source !== "BILIBILI" && ((hasNoTranscript && canAutomaticallyStart) || legacyRemotePodcast)
          && autoTranscriptionMediaRef.current !== mediaId) {
          autoTranscriptionMediaRef.current = mediaId
          try {
            await mediaApi.reprocess(mediaId)
            visibleDetail = {
              ...detail,
              status: "PROCESSING",
              processingStage: automaticStage(detail.source),
              processingProgress: 0,
              processingDetail: legacyRemotePodcast
                ? "正在重新生成与播放音频一致的字幕"
                : "转写任务已自动开始",
              errorMessage: null,
            }
          } catch (error) {
            visibleDetail = {
              ...detail,
              status: "FAILED",
              errorMessage: error instanceof Error
                ? `未能自动开始转写：${error.message}`
                : "未能自动开始转写，请手动重试。",
            }
          }
        }
        cuesRef.current = nextCues
        setMedia(visibleDetail)
        setCues(nextCues)
        setLoadError("")
        writeCachedMediaStudy(mediaId, visibleDetail, nextCues)
        const nextIndex = findActiveCueIndex(nextCues, currentTimeRef.current * 1000)
        activeIndexRef.current = nextIndex
        setActiveIndex(nextIndex)

        if ((visibleDetail.status !== "FAILED"
          && !(visibleDetail.status === "READY" && visibleDetail.subtitleStatus === "READY" && nextCues.length > 0))
          || ["PENDING", "TRANSLATING"].includes(visibleDetail.translationStatus)) {
          pollTimerRef.current = window.setTimeout(() => void load(false), 3000)
        }
      } catch (error) {
        if (!active) return
        if (!cachedStudy) {
          setLoadError(error instanceof Error ? error.message : "无法读取视频详情。")
        }
      } finally {
        if (active && initial) setIsLoading(false)
      }
    }

    void load(true)
    return () => {
      active = false
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current)
    }
  }, [mediaId, refreshNonce])

  const platformMediaId = media?.source === "BILIBILI" ? media.id : null
  const platformMediaStatus = media?.status
  const loadBilibiliSubtitle = useCallback(async () => {
    await mediaApi.loadPlatformSubtitle(mediaId)
  }, [mediaId])
  useEffect(() => {
    if (platformMediaId !== mediaId
      || platformMediaStatus !== "WAITING_SUBTITLE" || cues.length > 0
      || autoPlatformSubtitleMediaRef.current === mediaId) return
    autoPlatformSubtitleMediaRef.current = mediaId
    let active = true
    setIsLoadingPlatformSubtitle(true)
    setPlatformSubtitleError("")
    void loadBilibiliSubtitle()
      .then(() => { if (active) setRefreshNonce((value) => value + 1) })
      .catch((error) => {
        if (active) setPlatformSubtitleError(error instanceof Error ? error.message : "无法读取平台字幕")
      })
      .finally(() => { if (active) setIsLoadingPlatformSubtitle(false) })
    return () => { active = false }
  }, [platformMediaId, platformMediaStatus, cues.length, mediaId, loadBilibiliSubtitle])

  const handleLoadPlatformSubtitle = async () => {
    if (isLoadingPlatformSubtitle) return
    setIsLoadingPlatformSubtitle(true)
    setPlatformSubtitleError("")
    try {
      await loadBilibiliSubtitle()
      setRefreshNonce((value) => value + 1)
    } catch (error) {
      setPlatformSubtitleError(error instanceof Error ? error.message : "无法读取平台字幕")
    } finally {
      setIsLoadingPlatformSubtitle(false)
    }
  }

  const isMediaProcessing = media?.status === "PROCESSING"
  const isTranslating = media?.status === "READY" && (media?.translationStatus === "TRANSLATING" || media?.translationStatus === "PENDING")
  useEffect(() => {
    if (!isMediaProcessing && !isTranslating) return
    const controller = new AbortController()
    let active = true

    const connectSse = async () => {
      try {
        const jobs = await mediaApi.jobs(mediaId)
        if (!active || controller.signal.aborted) return
        const targetJob = jobs.find((job) =>
          ["PENDING", "RUNNING", "RETRY_WAIT"].includes(job.status)
          && (isMediaProcessing
            ? job.jobType !== "SUBTITLE_TRANSLATION"
            : job.jobType === "SUBTITLE_TRANSLATION")
        )
        if (!targetJob) return

        await mediaApi.subscribeJobEvents(
          targetJob.id,
          (job) => {
            if (!active) return
            if (job.jobType === "SUBTITLE_TRANSLATION") {
              setMedia((current) =>
                current ? { ...current, translationProgress: job.progress } : current
              )
              if (job.progress > 0) {
                setRefreshNonce((value) => value + 1)
              }
            } else {
              setMedia((current) =>
                current
                  ? {
                      ...current,
                      processingStage: job.stage,
                      processingProgress: job.progress,
                    }
                  : current
              )
            }
            if (["SUCCEEDED", "FAILED", "CANCELLED"].includes(job.status)) {
              setRefreshNonce((value) => value + 1)
            }
          },
          controller.signal
        )
      } catch {
        // Fallback polling timer remains active if SSE disconnects
      }
    }

    void connectSse()
    return () => {
      active = false
      controller.abort()
    }
  }, [mediaId, isMediaProcessing, isTranslating])

  const retryTranslation = async () => {
    setIsRetryingTranslation(true)
    try {
      await mediaApi.translate(mediaId)
      setRefreshNonce((value) => value + 1)
    } catch (error) {
      setPlayerError(error instanceof Error ? error.message : "无法重新开始字幕翻译。")
    } finally {
      setIsRetryingTranslation(false)
    }
  }

  const handleReprocess = async () => {
    setIsReprocessing(true)
    setPlayerError("")
    setMedia((current) => current ? {
      ...current,
      status: "PROCESSING",
      processingProgress: 0,
      processingDetail: "转写任务已开始",
      errorMessage: null,
    } : current)
    try {
      await mediaApi.reprocess(mediaId)
      setRefreshNonce((value) => value + 1)
    } catch (error) {
      setMedia((current) => current ? {
        ...current,
        status: "FAILED",
        errorMessage: error instanceof Error ? error.message : "无法重新获取字幕。",
      } : current)
    } finally {
      setIsReprocessing(false)
    }
  }

  const handleSubtitleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return

    setIsUploadingSubtitle(true)
    setPlayerError("")
    try {
      await mediaApi.uploadSubtitle(mediaId, file, "en")
      setRefreshNonce((value) => value + 1)
    } catch (error) {
      setPlayerError(error instanceof Error ? error.message : "字幕导入失败。")
    } finally {
      setIsUploadingSubtitle(false)
    }
  }

  const handlePlayerReady = useCallback(() => {
    setPlayerError("")
    const targetSec = pendingSeekRef.current
    if (targetSec !== null && seekAppliedRef.current !== mediaId) {
      seekAppliedRef.current = mediaId
      playerRef.current?.seekTo(targetSec, false)
      updateActiveCue(targetSec)
    }
  }, [mediaId, updateActiveCue])

  if (isLoading) {
    return (
      <div className="grid min-h-0 flex-1 gap-px bg-border lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="animate-pulse bg-muted" />
        <div className="animate-pulse bg-background p-5"><div className="h-full rounded-xl bg-muted" /></div>
      </div>
    )
  }

  if (loadError || !media) {
    const isPodcastMode = mode === "podcast"
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
        {isPodcastMode ? <HeadphonesIcon className="size-7 text-muted-foreground" /> : <VideoIcon className="size-7 text-muted-foreground" />}
        <h1 className="mt-3 text-base font-bold">无法打开这个{isPodcastMode ? "播客" : "视频"}</h1>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{loadError || `${isPodcastMode ? "播客" : "视频"}不存在或已经被删除。`}</p>
        <Link href={isPodcastMode ? "/podcasts" : "/videos"} className="mt-5 rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted">返回{isPodcastMode ? "播客" : "视频"}库</Link>
      </div>
    )
  }

  const activeCue = activeIndex >= 0 ? cues[activeIndex] : null
  const isPodcast = mode === "podcast" || media.source === "PODCAST"
  const isBilibiliVideo = media.source === "BILIBILI"
  const isYoutubeVideo = media.source === "EXTERNAL_VIDEO"
  const youtubeVideoId = isYoutubeVideo ? extractYouTubeVideoId(media) : null
  const activeExternalStreams = externalStreamUrls?.mediaId === media.id ? externalStreamUrls : null
  const transcriptReady = media.status === "READY" && media.subtitleStatus === "READY" && cues.length > 0
  const transcriptionFailed = media.status === "FAILED"
  const canReprocess = media.status === "WAITING_SUBTITLE" || transcriptionFailed ||
    (media.source === "BILIBILI" && !transcriptReady && media.status !== "PROCESSING")
  const showMobileAudioRecognition = media.source === "BILIBILI" && canReprocess
  const activeLoopRangeMs =
    repeatMode === "cue" && loopCue
      ? { startMs: loopCue.startMs, endMs: loopCue.endMs }
      : repeatMode === "ab" && abRange.startCue && abRange.endCue
        ? {
            startMs: Math.min(abRange.startCue.startMs, abRange.endCue.startMs),
            endMs: Math.max(abRange.startCue.endMs, abRange.endCue.endMs),
          }
        : null

  return (
    <div className={`flex min-w-0 max-w-full flex-1 flex-col ${isPodcast ? "overflow-visible lg:min-h-0 lg:overflow-hidden" : "min-h-0 overflow-hidden"}`}>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4 md:px-6">
        <div className="mr-2 flex min-w-0 flex-1 items-center gap-3">
          <Link href={isPodcast ? "/podcasts" : "/videos"} className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]" aria-label={`返回${isPodcast ? "播客" : "视频"}库`}>
            <ArrowLeftIcon className="size-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold text-foreground sm:text-base">{media.title}</h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {isPodcast ? (media.creator || "播客") : media.source === "BILIBILI" ? "B站" : media.source === "EXTERNAL_VIDEO" ? "外部视频" : "本地视频"} · {media.durationSeconds === null ? (media.source !== "LOCAL" ? "在线播放" : "时长检测中") : formatTime(media.durationSeconds)} · {media.source === "BILIBILI" && media.status === "WAITING_SUBTITLE" ? "待加载字幕" : statusLabels[media.status] || media.status}
            </p>
          </div>
        </div>
        <div className={`shrink-0 items-center gap-2 text-[11px] text-muted-foreground md:flex ${showMobileAudioRecognition ? "flex" : "hidden"}`}>
          {canReprocess && (
            <button
              type="button"
              onClick={() => void handleReprocess()}
              disabled={isReprocessing || isLoadingPlatformSubtitle}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 font-semibold text-primary transition hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              title={isPodcast ? "重新生成播客精听文本" : "使用音轨识别或重新查找可用字幕"}
            >
              <RefreshCwIcon className={`size-3.5 ${isReprocessing ? "animate-spin" : ""}`} />
              <span className={showMobileAudioRecognition ? "sr-only md:not-sr-only" : undefined}>{media.source === "BILIBILI" ? "音轨识别字幕" : "重试转写"}</span>
            </button>
          )}

          {(media.source === "EXTERNAL_VIDEO" || media.source === "BILIBILI") && (
            <button
              type="button"
              onClick={() => subtitleInputRef.current?.click()}
              disabled={isUploadingSubtitle}
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 font-semibold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer md:flex"
            >
              {isUploadingSubtitle ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <CaptionsIcon className="size-3.5" />}
              导入本地字幕
            </button>
          )}

          {mediaVocabCount > 0 && (
            <Link
              href={`/cards?mediaId=${encodeURIComponent(mediaId)}&mediaTitle=${encodeURIComponent(media.title)}`}
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 font-semibold text-primary transition hover:bg-primary/20 md:flex"
              title="专项巩固在本片中采集的全部生词"
            >
              <SparklesIcon className="size-3.5" />
              <span>本片生词 ({mediaVocabCount})</span>
            </Link>
          )}

          {isPodcast && media.sourceUrl && (
            <a
              href={media.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex"
              title="打开原始音频"
            >
              <ExternalLinkIcon className="size-3.5" />
              <span>原始音频</span>
            </a>
          )}

          {media.status === "READY" && (media.translationStatus === "TRANSLATING" || media.translationStatus === "PENDING") ? (
            <div className="flex items-center gap-1.5 text-primary">
              <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
              <span>{translationStatusLabels[media.translationStatus]} · {media.translationProgress}%</span>
            </div>
          ) : media.status === "READY" && (media.translationStatus === "FAILED" || media.translationStatus === "PARTIAL") ? (
            <button
              type="button"
              onClick={() => void retryTranslation()}
              disabled={isRetryingTranslation}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 font-semibold text-rose-600 dark:text-rose-400 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              title={media.translationError || undefined}
            >
              <RefreshCwIcon className={`size-3.5 ${isRetryingTranslation ? "animate-spin" : ""}`} />
              <span>重试翻译</span>
            </button>
          ) : media.status === "READY" && media.translationStatus === "READY" ? (
            <button
              type="button"
              onClick={() => void retryTranslation()}
              disabled={isRetryingTranslation}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 font-semibold text-foreground/85 transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              title="使用当前配置的大模型或本地模型重新生成中文翻译"
            >
              <RefreshCwIcon className={`size-3.5 ${isRetryingTranslation ? "animate-spin" : ""}`} />
              <span>AI重译</span>
            </button>
          ) : null}
        </div>
        {!isPodcast && (
          <button
            type="button"
            onClick={() => {
              setShowSubtitles((value) => !value)
              setSelectedWordTarget(null)
            }}
            aria-pressed={showSubtitles}
            aria-label={showSubtitles ? "隐藏右侧字幕" : "显示右侧字幕"}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {showSubtitles ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
            <span className="hidden sm:inline">{showSubtitles ? "隐藏字幕" : "显示字幕"}</span>
          </button>
        )}
      </header>

      {(media.source === "EXTERNAL_VIDEO" || media.source === "BILIBILI") && (
        <input
          ref={subtitleInputRef}
          type="file"
          accept=".srt,.vtt,text/vtt,application/x-subrip"
          onChange={handleSubtitleUpload}
          className="sr-only"
        />
      )}

      <div className={isPodcast
        ? "grid min-h-0 min-w-0 max-w-full flex-1 gap-px overflow-y-auto overflow-x-hidden bg-border lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-1 lg:overflow-hidden"
        : showSubtitles
          ? "grid min-h-0 flex-1 grid-rows-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-px bg-border lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-1"
          : "grid min-h-0 flex-1 grid-rows-1 gap-px bg-border"
      }>
        <main className={`relative flex min-h-0 min-w-0 max-w-full justify-center bg-background p-3 md:p-5 ${isPodcast ? "items-start overflow-visible lg:items-center lg:overflow-hidden" : "items-center overflow-hidden"}`}>
          {isBilibiliVideo ? (
            activeExternalStreams ? (
              <MediaPlayer
                ref={playerRef}
                src={activeExternalStreams.hlsUrl}
                fallbackSrc={activeExternalStreams.playUrl}
                title={media.title}
                activeCue={activeCue}
                cues={cues}
                loopRangeMs={activeLoopRangeMs}
                onPlaybackTime={updateActiveCue}
                onReady={handlePlayerReady}
                onError={setPlayerError}
              />
            ) : (
              <div className="flex aspect-video w-full max-w-5xl flex-col items-center justify-center rounded-2xl bg-zinc-950 px-6 text-center text-zinc-300">
                {streamUrlsError ? (
                  <>
                    <AlertCircleIcon className="size-7 text-zinc-500" />
                    <p className="mt-3 text-sm font-semibold">{streamUrlsError}</p>
                  </>
                ) : (
                  <>
                    <LoaderCircleIcon className="size-7 animate-spin text-zinc-400" />
                    <p className="mt-3 text-sm font-semibold">正在准备播放器流...</p>
                  </>
                )}
              </div>
            )
          ) : isYoutubeVideo ? (
            youtubeVideoId ? (
              <YouTubePlayer
                videoId={youtubeVideoId}
                ref={playerRef}
                title={media.title}
                activeCue={activeCue}
                loopRangeMs={activeLoopRangeMs}
                repeatMode={repeatMode}
                durationHintSeconds={media.durationSeconds}
                onPrevCue={cues.length ? () => {
                  const idx = activeIndex > 0 ? activeIndex - 1 : 0
                  const target = cues[idx]
                  if (target) selectAndPlayCue(target)
                } : undefined}
                onNextCue={cues.length ? () => {
                  const idx = activeIndex < cues.length - 1 ? activeIndex + 1 : cues.length - 1
                  const target = cues[idx]
                  if (target) selectAndPlayCue(target)
                } : undefined}
                onToggleRepeat={cues.length ? () => handleRepeatModeChange(repeatMode === "cue" ? "off" : "cue") : undefined}
                onPlaybackTime={updateActiveCue}
                onReady={handlePlayerReady}
                onError={setPlayerError}
              />
            ) : (
              <div className="flex aspect-video w-full max-w-5xl flex-col items-center justify-center rounded-2xl bg-zinc-950 px-6 text-center text-zinc-300">
                <AlertCircleIcon className="size-7 text-zinc-500" />
                <p className="mt-3 text-sm font-semibold">无法解析 YouTube 视频编号</p>
              </div>
            )
          ) : !transcriptReady ? (
            <div className="flex aspect-video w-full max-w-5xl flex-col items-center justify-center rounded-2xl bg-zinc-950 px-6 text-center text-zinc-300">
              {transcriptionFailed ? <AlertCircleIcon className="size-7 text-zinc-500" /> : <LoaderCircleIcon className="size-7 animate-spin text-zinc-400" />}
              <p className="mt-3 text-sm font-semibold">{transcriptionFailed ? "字幕生成失败" : isPodcast ? "正在同步音频与精听文本" : "字幕生成完成后即可播放"}</p>
            </div>
          ) : isPodcast && media.playback.url ? (
            <PodcastAudioPlayer
              ref={playerRef}
              src={media.playback.url}
              title={media.title}
              creator={media.creator}
              coverUrl={media.coverUrl}
              activeCue={activeCue}
              onPlaybackTime={updateActiveCue}
              onReady={handlePlayerReady}
              onError={setPlayerError}
            />
          ) : media.playback.url ? (
            <MediaPlayer
              ref={playerRef}
              src={media.playback.url}
              title={media.title}
              activeCue={activeCue}
              cues={cues}
              loopRangeMs={activeLoopRangeMs}
              onPlaybackTime={updateActiveCue}
              onReady={handlePlayerReady}
              onError={setPlayerError}
            />
          ) : (
            <div className="flex aspect-video w-full max-w-5xl flex-col items-center justify-center rounded-2xl bg-zinc-950 text-center text-zinc-300">
              {isPodcast ? <HeadphonesIcon className="size-8 text-zinc-500" /> : <VideoIcon className="size-8 text-zinc-500" />}
              <p className="mt-3 text-sm font-semibold">播放文件尚未准备好</p>
              <p className="mt-1 text-xs text-zinc-500">页面会自动刷新处理状态。</p>
            </div>
          )}

          {playerError && (
            <div role="alert" className="absolute bottom-4 left-1/2 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg bg-zinc-900/92 px-3 py-2 text-center text-xs text-zinc-200 shadow-lg">
              <span>{playerError}</span>
              {(media.source === "EXTERNAL_VIDEO" || media.source === "BILIBILI" || isPodcast) && media.sourceUrl && (
                <a href={media.sourceUrl} target="_blank" rel="noreferrer" className="shrink-0 font-semibold text-white underline underline-offset-2">
                  {isPodcast ? "打开原始音频" : "打开原视频"}
                </a>
              )}
            </div>
          )}
        </main>

        {(isPodcast || showSubtitles) && <div className={`relative flex min-w-0 flex-col overflow-hidden bg-background ${isPodcast ? "min-h-[55vh] lg:min-h-0" : "min-h-0"}`}>
          {transcriptionFailed ? (
            <TranscriptionFailure
              media={media}
              isPodcast={isPodcast}
              isRetrying={isReprocessing}
              onRetry={() => void handleReprocess()}
            />
          ) : !transcriptReady && media.status === "PROCESSING" ? (
            <TranscriptionProgress media={media} isPodcast={isPodcast} />
          ) : media.source === "BILIBILI" && !transcriptReady ? (
            <TranscriptRail
              mediaId={mediaId}
              cues={[]}
              activeIndex={-1}
              onCueSelect={() => {}}
              emptyTitle={isLoadingPlatformSubtitle ? "正在加载平台字幕" : "暂无英文字幕"}
              emptyDescription={isLoadingPlatformSubtitle
                ? "正在检查该视频的平台字幕并准备兜底识别。"
                : platformSubtitleError || "可加载平台字幕、上传本地 SRT/VTT，或使用顶部的音轨识别。"}
              emptyAction={
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLoadPlatformSubtitle()}
                    disabled={isLoadingPlatformSubtitle || isReprocessing}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50 cursor-pointer"
                  >
                    {isLoadingPlatformSubtitle ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <RefreshCwIcon className="size-3.5" />}
                    {isLoadingPlatformSubtitle ? "加载中" : "加载平台字幕"}
                  </button>
                  <button
                    type="button"
                    onClick={() => subtitleInputRef.current?.click()}
                    disabled={isUploadingSubtitle}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50 cursor-pointer"
                  >
                    <CaptionsIcon className="size-3.5" />
                    上传本地字幕
                  </button>
                </div>
              }
            />
          ) : !transcriptReady ? (
            <TranscriptionProgress media={media} isPodcast={isPodcast} />
          ) : (
            <TranscriptRail
              mediaId={mediaId}
              cues={cues}
              activeIndex={activeIndex}
              onCueSelect={selectAndPlayCue}
              favoriteSentenceIds={favoriteState?.mediaId === mediaId ? favoriteState.items : undefined}
              favoritePendingCueId={favoriteState?.mediaId === mediaId ? favoriteState.pendingCueId : null}
              favoriteError={favoriteState?.mediaId === mediaId ? favoriteState.error : undefined}
              onFavoriteToggle={favoriteState?.mediaId === mediaId ? (cue) => void toggleFavorite(cue) : undefined}
              onWordSelect={handleWordSelect}
              selectedWord={selectedWordTarget?.word}
              captionMode={railCaptionMode}
              onCaptionModeChange={setRailCaptionMode}
              supportsLoopControl={!isBilibiliVideo || Boolean(activeExternalStreams)}
              repeatMode={repeatMode}
              onRepeatModeChange={handleRepeatModeChange}
              loopCueId={loopCue?.id ?? null}
              onToggleCueLoop={handleToggleCueLoop}
              abRange={abRange}
              onAbCueSelect={handleAbCueSelect}
              onClearAb={handleClearAb}
              onUpdateTranslation={handleUpdateCueTranslation}
              emptyTitle={isPodcast ? "精听文本正在准备" : media.source === "EXTERNAL_VIDEO" ? "尚未导入字幕" : undefined}
              emptyDescription={isPodcast ? "识别完成后，这里会自动出现逐句文本。" : media.source === "EXTERNAL_VIDEO" ? "导入 SRT 或 VTT 英文字幕后，可逐句查看并生成中文翻译。" : undefined}
            />
          )}

          {/* 右侧单词精析抽屉 */}
          {selectedWordTarget && (
            <VideoWordDrawer
              word={selectedWordTarget.word}
              cue={selectedWordTarget.cue}
              mediaId={media.id}
              mediaTitle={media.title}
              mediaSource={media.source}
              onClose={() => setSelectedWordTarget(null)}
              onReplayCue={(cue) => {
                playerRef.current?.seekTo(cue.startMs / 1000, true)
              }}
            />
          )}
        </div>}
      </div>
    </div>
  )
}
