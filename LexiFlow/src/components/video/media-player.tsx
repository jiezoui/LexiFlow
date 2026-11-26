"use client"

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react"
import MediaThemeSutro from "@player.style/sutro/react"
import Hls from "hls.js"
import { LoaderCircleIcon, RepeatIcon } from "lucide-react"
import { statsApi, type MediaCue } from "@/lib/api-client"

export type CaptionMode = "bilingual" | "english" | "hidden"
type SubtitleDisplayOption = "always" | "hover" | "off"

const ALWAYS_SHOW_SUBTITLES_KEY = "lexiflow.video.alwaysShowSubtitles"
const SUBTITLE_DISPLAY_EVENT = "lexiflow_subtitle_display_changed"

function subscribeAlwaysShowSubtitles(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  window.addEventListener("storage", callback)
  window.addEventListener(SUBTITLE_DISPLAY_EVENT, callback)
  return () => {
    window.removeEventListener("storage", callback)
    window.removeEventListener(SUBTITLE_DISPLAY_EVENT, callback)
  }
}

function getAlwaysShowSubtitlesSnapshot(): boolean {
  if (typeof window === "undefined") return true
  return window.localStorage.getItem(ALWAYS_SHOW_SUBTITLES_KEY) !== "false"
}

function setAlwaysShowSubtitlesPreference(next: boolean): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(ALWAYS_SHOW_SUBTITLES_KEY, next ? "true" : "false")
  window.dispatchEvent(new Event(SUBTITLE_DISPLAY_EVENT))
}

const TOP_LEVEL_MENU_ZH: Record<string, string> = {
  "Playback Speed": "播放倍速",
  Quality: "清晰度",
  "Subtitles/CC": "字幕语言",
}

function localizeMenuItemText(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === "Off") return "关闭字幕"
  if (trimmed === "Captions") return "字幕"
  if (trimmed === "1x") return "1x 正常"
  if (trimmed === "Auto") return "自动"
  if (trimmed.startsWith("Auto •")) return trimmed.replace("Auto •", "自动 •")
  if (trimmed.startsWith("Auto (")) return trimmed.replace("Auto (", "自动 (")
  return raw
}

interface MediaPlayerProps {
  src: string
  fallbackSrc?: string
  title: string
  activeCue: MediaCue | null
  cues?: MediaCue[]
  loopRangeMs?: { startMs: number; endMs: number } | null
  onPlaybackTime: (seconds: number) => void
  onError: (message: string) => void
  onReady: () => void
}

interface TimedWord {
  text: string
  startMs: number
  endMs: number
}

export interface MediaPlayerHandle {
  seekTo: (seconds: number, autoplay?: boolean) => void
  play?: () => void
  pause?: () => void
  togglePlay?: () => void
}

function estimatedWordTimings(cue: MediaCue): TimedWord[] {
  const words = cue.sourceText.match(/\S+/g) ?? []
  if (!words.length) return []

  const duration = Math.max(words.length, cue.endMs - cue.startMs)
  const weights = words.map((word) =>
    Math.max(1, Math.pow(word.replace(/[^\p{L}\p{N}]/gu, "").length || 1, 0.68)),
  )
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  let cursor = cue.startMs

  return words.map((word, index) => {
    const startMs = cursor
    const endMs =
      index === words.length - 1
        ? cue.endMs
        : Math.min(cue.endMs, Math.round(startMs + duration * (weights[index] / totalWeight)))
    cursor = endMs
    return { text: word, startMs, endMs }
  })
}

export function cueWordTimings(cue: MediaCue | null): TimedWord[] {
  if (!cue) return []

  if (cue.tokens) {
    try {
      const parsed: unknown = JSON.parse(cue.tokens)
      if (Array.isArray(parsed)) {
        const words = parsed.flatMap((item): TimedWord[] => {
          if (!item || typeof item !== "object") return []
          const token = item as Record<string, unknown>
          const text =
            typeof token.text === "string"
              ? token.text.trim()
              : typeof token.word === "string"
                ? token.word.trim()
                : ""
          const startMs =
            typeof token.startMs === "number"
              ? token.startMs
              : typeof token.start === "number"
                ? Math.round(token.start * 1000)
                : Number.NaN
          const endMs =
            typeof token.endMs === "number"
              ? token.endMs
              : typeof token.end === "number"
                ? Math.round(token.end * 1000)
                : Number.NaN
          return text && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
            ? [{ text, startMs, endMs }]
            : []
        })
        if (words.length) return words
      }
    } catch {
      // Legacy cues have no word timing data and use the sentence-level fallback below.
    }
  }

  return estimatedWordTimings(cue)
}

function formatVttTimestamp(ms: number) {
  const safeMs = Math.max(0, Math.round(ms))
  const hours = Math.floor(safeMs / 3_600_000)
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000)
  const seconds = Math.floor((safeMs % 60_000) / 1000)
  const millis = safeMs % 1000
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`
}

export function formatShortTime(ms: number) {
  const wholeSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(wholeSeconds / 60)
  const seconds = wholeSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

const STUB_VTT_DATA_URL = `data:text/vtt;charset=utf-8,${encodeURIComponent("WEBVTT\n\n")}`

interface NormalizedChapter {
  startMs: number
  endMs: number
  text: string
}

function normalizeChapterCues(cues: MediaCue[] | undefined): NormalizedChapter[] {
  if (!cues?.length) return []
  const sorted = [...cues]
    .map((cue) => ({
      startMs: Math.max(0, cue.startMs),
      endMs: Math.max(0, cue.endMs),
      text: cue.sourceText.replace(/\r?\n/g, " ").trim(),
    }))
    .filter((cue) => cue.text.length > 0)
    .sort((a, b) => a.startMs - b.startMs)

  const normalized: NormalizedChapter[] = []
  let cursorMs = 0
  for (let i = 0; i < sorted.length; i += 1) {
    const item = sorted[i]
    const startMs = Math.max(cursorMs, item.startMs)
    const nextStart = i + 1 < sorted.length ? sorted[i + 1].startMs : Number.POSITIVE_INFINITY
    const rawEnd = Math.max(startMs + 250, item.endMs)
    const endMs = nextStart > startMs + 250 ? Math.min(rawEnd, nextStart) : rawEnd
    if (endMs - startMs < 200) continue
    normalized.push({
      startMs,
      endMs,
      text: item.text.length > 72 ? `${item.text.slice(0, 71)}…` : item.text,
    })
    cursorMs = endMs
  }
  return normalized
}

function buildChaptersVtt(chapters: NormalizedChapter[]): string {
  if (!chapters.length) return "WEBVTT\n\n"
  const lines = ["WEBVTT", ""]
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i]
    lines.push(`${i + 1}`)
    lines.push(`${formatVttTimestamp(ch.startMs)} --> ${formatVttTimestamp(ch.endMs)}`)
    lines.push(ch.text)
    lines.push("")
  }
  return lines.join("\n")
}

function safePlay(player: HTMLVideoElement | null) {
  if (!player) return
  try {
    const promise = player.play()
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {})
    }
  } catch {
    // Ignore synchronous play interruption errors
  }
}

export const MediaPlayer = forwardRef<MediaPlayerHandle, MediaPlayerProps>(function MediaPlayer(
  { src, fallbackSrc, title, activeCue, cues, loopRangeMs, onPlaybackTime, onError, onReady }: MediaPlayerProps,
  forwardedRef,
) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [captionMode, setCaptionMode] = useState<CaptionMode>("bilingual")
  const [isControlsActive, setIsControlsActive] = useState(true)
  const [failedHlsSrc, setFailedHlsSrc] = useState<string | null>(null)
  const alwaysShowSubtitles = useSyncExternalStore(
    subscribeAlwaysShowSubtitles,
    getAlwaysShowSubtitlesSnapshot,
    () => true,
  )

  const hlsSupportedInBrowser = typeof window !== "undefined" && Hls.isSupported()
  const prefersHls = src.includes(".m3u8") && failedHlsSrc !== src
  const effectiveSrc =
    prefersHls &&
    !hlsSupportedInBrowser &&
    fallbackSrc &&
    typeof document !== "undefined" &&
    !document.createElement("video").canPlayType("application/vnd.apple.mpegurl")
      ? fallbackSrc
      : prefersHls
        ? src
        : fallbackSrc && failedHlsSrc === src
          ? fallbackSrc
          : src
  const isHlsSource = effectiveSrc.includes(".m3u8")

  const timedWords = useMemo(() => cueWordTimings(activeCue), [activeCue])
  const normalizedChapters = useMemo(() => normalizeChapterCues(cues), [cues])
  const chaptersVttUrl = useMemo(
    () => `data:text/vtt;charset=utf-8,${encodeURIComponent(buildChaptersVtt(normalizedChapters))}`,
    [normalizedChapters],
  )

  const playerRef = useRef<HTMLVideoElement>(null)
  const sutroRef = useRef<HTMLElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<number | null>(null)
  const syncingTracksRef = useRef(false)
  const timedWordsRef = useRef<TimedWord[]>([])
  const karaokeWordRefs = useRef<Array<HTMLSpanElement | null>>([])
  const karaokeFillRefs = useRef<Array<HTMLSpanElement | null>>([])
  const reducedMotionRef = useRef(false)
  const captionModeRef = useRef<CaptionMode>(captionMode)
  const alwaysShowSubtitlesRef = useRef<boolean>(alwaysShowSubtitles)

  useEffect(() => {
    captionModeRef.current = captionMode
  }, [captionMode])

  useEffect(() => {
    alwaysShowSubtitlesRef.current = alwaysShowSubtitles
  }, [alwaysShowSubtitles])

  const syncSubtitleDisplayMenuState = useCallback((sutroRoot: ShadowRoot | null | undefined) => {
    const customItem = sutroRoot?.querySelector(
      'media-settings-menu-item[data-lexiflow-subtitle-display="true"]',
    ) as HTMLElement | null
    if (!customItem) return
    const submenu = customItem.querySelector('media-chrome-menu[slot="submenu"]') as
      | (HTMLElement & { value?: string })
      | null
    if (!submenu) return

    const desired: SubtitleDisplayOption =
      captionModeRef.current === "hidden"
        ? "off"
        : alwaysShowSubtitlesRef.current
          ? "always"
          : "hover"

    const items = Array.from(submenu.querySelectorAll("media-chrome-menu-item")) as Array<
      HTMLElement & { checked?: boolean; value?: string; dataset: DOMStringMap }
    >
    let checkedItem: (HTMLElement & { dataset: DOMStringMap; textContent: string | null }) | null = null
    for (const item of items) {
      const val = item.getAttribute("value") ?? item.value
      const isChecked = val === desired
      item.checked = isChecked
      if (isChecked) {
        item.setAttribute("checked", "")
        checkedItem = item
      } else {
        item.removeAttribute("checked")
      }
    }
    if (submenu.value !== desired) {
      submenu.value = desired
    }
    const descSlot = customItem.shadowRoot?.querySelector('slot[name="description"]')
    if (descSlot && checkedItem) {
      const span = document.createElement("span")
      span.textContent = checkedItem.dataset.description || checkedItem.textContent || ""
      descSlot.replaceChildren(span)
    }
  }, [])

  useEffect(() => {
    syncSubtitleDisplayMenuState(sutroRef.current?.shadowRoot)
  }, [alwaysShowSubtitles, captionMode, syncSubtitleDisplayMenuState])

  // Keep centered-chrome visible when controls fade out, observe userinactive,
  // localize Sutro settings menu to Chinese, and add "字幕显示" setting.
  useEffect(() => {
    let cleanupController: (() => void) | null = null
    let menuObserver: MutationObserver | null = null
    const observedSubmenuRoots = new WeakSet<ShadowRoot>()
    const submenuObservers: MutationObserver[] = []
    let isSyncing = false

    const syncShadowDom = () => {
      const sutroRoot = sutroRef.current?.shadowRoot
      if (!sutroRoot) return false

      const centeredSlot = sutroRoot.querySelector('slot[name="centered-chrome"]')
      if (centeredSlot && !centeredSlot.hasAttribute("noautohide")) {
        centeredSlot.setAttribute("noautohide", "")
      }

      const mediaController = sutroRoot.querySelector("media-controller")
      if (mediaController && !cleanupController) {
        const updateControlsState = () => {
          const active =
            !mediaController.hasAttribute("userinactive") ||
            mediaController.hasAttribute("mediapaused")
          setIsControlsActive(active)
        }
        updateControlsState()
        const ctrlObserver = new MutationObserver(updateControlsState)
        ctrlObserver.observe(mediaController, {
          attributes: true,
          attributeFilter: ["userinactive", "mediapaused"],
        })
        mediaController.addEventListener("userinactivechange", updateControlsState)
        cleanupController = () => {
          ctrlObserver.disconnect()
          mediaController.removeEventListener("userinactivechange", updateControlsState)
        }
      }

      const settingsMenu = sutroRoot.querySelector("media-settings-menu")
      if (settingsMenu && !isSyncing) {
        isSyncing = true
        try {
          const topItems = Array.from(
            settingsMenu.querySelectorAll(":scope > media-settings-menu-item"),
          ) as HTMLElement[]
          for (const item of topItems) {
            for (const node of Array.from(item.childNodes)) {
              if (node.nodeType === Node.TEXT_NODE && node.textContent) {
                const translated = TOP_LEVEL_MENU_ZH[node.textContent.trim()]
                if (translated) {
                  node.textContent = `\n      ${translated}\n      `
                }
              }
            }
            const titleEl = item.querySelector('[slot="submenu"] > [slot="title"]')
            if (titleEl && titleEl.textContent) {
              const translatedTitle = TOP_LEVEL_MENU_ZH[titleEl.textContent.trim()]
              if (translatedTitle) {
                titleEl.textContent = translatedTitle
              }
            }
            const submenuEl = item.querySelector('[slot="submenu"]')
            if (submenuEl?.shadowRoot && !observedSubmenuRoots.has(submenuEl.shadowRoot)) {
              observedSubmenuRoots.add(submenuEl.shadowRoot)
              const subObs = new MutationObserver(() => {
                syncShadowDom()
              })
              subObs.observe(submenuEl.shadowRoot, { childList: true, subtree: true })
              submenuObservers.push(subObs)
            }
            const subItems = [
              ...Array.from(submenuEl?.querySelectorAll("media-chrome-menu-item") ?? []),
              ...Array.from(submenuEl?.shadowRoot?.querySelectorAll("media-chrome-menu-item") ?? []),
            ] as Array<HTMLElement & { dataset: DOMStringMap }>
            for (const sub of subItems) {
              const labelSpan = sub.querySelector(":scope > span:not([slot])")
              const targetNode = labelSpan ?? sub
              const rawText = targetNode.textContent ?? ""
              const nextText = localizeMenuItemText(rawText)
              if (nextText !== rawText) {
                targetNode.textContent = nextText
                sub.dataset.description = nextText
              }
            }
            const descSpan = item.shadowRoot?.querySelector('slot[name="description"] > span')
            if (descSpan && descSpan.textContent) {
              const nextDesc = localizeMenuItemText(descSpan.textContent)
              if (nextDesc !== descSpan.textContent) {
                descSpan.textContent = nextDesc
              }
            }
          }

          if (!settingsMenu.querySelector('media-settings-menu-item[data-lexiflow-subtitle-display="true"]')) {
            const customItem = document.createElement("media-settings-menu-item")
            customItem.dataset.lexiflowSubtitleDisplay = "true"
            customItem.append(document.createTextNode("字幕显示"))

            const submenu = document.createElement("media-chrome-menu") as HTMLElement & {
              value?: string
            }
            submenu.setAttribute("slot", "submenu")
            submenu.setAttribute("hidden", "")

            const titleDiv = document.createElement("div")
            titleDiv.setAttribute("slot", "title")
            titleDiv.textContent = "字幕显示"
            submenu.append(titleDiv)

            const choices: Array<{ value: SubtitleDisplayOption; label: string; desc: string }> = [
              { value: "always", label: "不悬停也显示（默认）", desc: "常驻" },
              { value: "hover", label: "仅悬停时显示", desc: "仅悬停" },
              { value: "off", label: "关闭字幕", desc: "已关闭" },
            ]
            for (const choice of choices) {
              const optionEl = document.createElement("media-chrome-menu-item") as HTMLElement & {
                type?: string
                value?: string
              }
              optionEl.setAttribute("type", "radio")
              optionEl.setAttribute("value", choice.value)
              optionEl.dataset.description = choice.desc
              optionEl.part.add("menu-item", "radio")
              const span = document.createElement("span")
              span.textContent = choice.label
              optionEl.append(span)
              submenu.append(optionEl)
            }

            submenu.addEventListener("change", () => {
              const selected = (submenu.value || "") as SubtitleDisplayOption
              if (selected === "always") {
                setAlwaysShowSubtitlesPreference(true)
                if (captionModeRef.current === "hidden") {
                  setCaptionMode("bilingual")
                }
              } else if (selected === "hover") {
                setAlwaysShowSubtitlesPreference(false)
                if (captionModeRef.current === "hidden") {
                  setCaptionMode("bilingual")
                }
              } else if (selected === "off") {
                setCaptionMode("hidden")
              }
            })

            customItem.append(submenu)
            settingsMenu.append(customItem)
          }

          syncSubtitleDisplayMenuState(sutroRoot)

          if (!menuObserver) {
            menuObserver = new MutationObserver(() => {
              syncShadowDom()
            })
            menuObserver.observe(settingsMenu, { childList: true, subtree: true })
          }
        } finally {
          isSyncing = false
        }
      }
      return Boolean(mediaController && settingsMenu)
    }

    syncShadowDom()
    const timer = window.setTimeout(syncShadowDom, 100)
    const timer2 = window.setTimeout(syncShadowDom, 400)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(timer2)
      cleanupController?.()
      menuObserver?.disconnect()
      for (const obs of submenuObservers) {
        obs.disconnect()
      }
    }
  }, [syncSubtitleDisplayMenuState])

  const syncChapterSegments = useCallback(() => {
    if (!normalizedChapters.length) return
    const sutroRoot = sutroRef.current?.shadowRoot
    const timeRange = sutroRoot?.querySelector("media-time-range") as
      | (HTMLElement & {
          mediaChaptersCues?: Array<{ startTime: number; endTime: number; text: string }>
        })
      | null
      | undefined
    if (!timeRange) return
    const existing = timeRange.mediaChaptersCues
    if (!existing || existing.length !== normalizedChapters.length) {
      timeRange.mediaChaptersCues = normalizedChapters.map((ch) => ({
        startTime: ch.startMs / 1000,
        endTime: ch.endMs / 1000,
        text: ch.text,
      }))
    }
  }, [normalizedChapters])

  useEffect(() => {
    syncChapterSegments()
    const timer = window.setTimeout(syncChapterSegments, 120)
    return () => window.clearTimeout(timer)
  }, [syncChapterSegments])

  // Sync our bilingual/english/hidden captionMode with Sutro's CC button & Settings -> Subtitles/CC menu
  const applyTrackModes = useCallback((mode: CaptionMode) => {
    const video = playerRef.current
    if (!video?.textTracks) return
    syncingTracksRef.current = true
    try {
      for (let i = 0; i < video.textTracks.length; i += 1) {
        const track = video.textTracks[i]
        if (track.kind !== "subtitles") continue
        if (track.label === "双语字幕") {
          track.mode = mode === "bilingual" ? "showing" : "disabled"
        } else if (track.label === "仅英文字幕") {
          track.mode = mode === "english" ? "showing" : "disabled"
        }
      }
    } finally {
      window.setTimeout(() => {
        syncingTracksRef.current = false
      }, 0)
    }
  }, [])

  useEffect(() => {
    applyTrackModes(captionMode)
  }, [applyTrackModes, captionMode, chaptersVttUrl])

  useEffect(() => {
    const video = playerRef.current
    if (!video?.textTracks) return
    const handleTrackChange = () => {
      if (syncingTracksRef.current) return
      let nextMode: CaptionMode = "hidden"
      for (let i = 0; i < video.textTracks.length; i += 1) {
        const track = video.textTracks[i]
        if (track.kind !== "subtitles" || track.mode !== "showing") continue
        if (track.label === "仅英文字幕") {
          nextMode = "english"
          break
        }
        if (track.label === "双语字幕") {
          nextMode = "bilingual"
          break
        }
      }
      setCaptionMode(nextMode)
    }
    video.textTracks.addEventListener("change", handleTrackChange)
    return () => {
      video.textTracks.removeEventListener("change", handleTrackChange)
    }
  }, [])

  // 视听语境时长心跳上报 (每连续播放 60s 上报 1 分钟)
  useEffect(() => {
    if (!isPlaying) return
    const timer = setInterval(() => {
      void statsApi.recordDuration(1).catch(() => {})
    }, 60000)
    return () => clearInterval(timer)
  }, [isPlaying])

  const syncKaraoke = useCallback((currentSeconds: number) => {
    const currentMs = currentSeconds * 1000
    timedWordsRef.current.forEach((word, index) => {
      const element = karaokeWordRefs.current[index]
      const fill = karaokeFillRefs.current[index]
      if (!element || !fill) return

      if (currentMs < word.startMs) {
        element.dataset.state = "upcoming"
        fill.style.width = "0%"
      } else if (currentMs >= word.endMs) {
        element.dataset.state = "spoken"
        fill.style.width = "0%"
      } else {
        element.dataset.state = "active"
        const duration = Math.max(1, word.endMs - word.startMs)
        const progress = reducedMotionRef.current
          ? 1
          : Math.min(1, Math.max(0, (currentMs - word.startMs) / duration))
        fill.style.width = `${progress * 100}%`
      }
    })
  }, [])

  const syncPlaybackPosition = useCallback(() => {
    const player = playerRef.current
    if (!player) return
    const currentTime = player.currentTime
    syncKaraoke(currentTime)
    onPlaybackTime(currentTime)
  }, [onPlaybackTime, syncKaraoke])

  useImperativeHandle(
    forwardedRef,
    () => ({
      seekTo: (seconds, autoplay = true) => {
        const player = playerRef.current
        if (!player) return
        const maxDur = Number.isFinite(player.duration) ? player.duration : seconds
        player.currentTime = Math.max(0, Math.min(maxDur, seconds))
        syncPlaybackPosition()
        if (autoplay) safePlay(player)
      },
      play: () => {
        safePlay(playerRef.current)
      },
      pause: () => {
        playerRef.current?.pause()
      },
      togglePlay: () => {
        const player = playerRef.current
        if (!player) return
        if (player.paused) safePlay(player)
        else player.pause()
      },
    }),
    [syncPlaybackPosition],
  )

  const stopClock = useCallback(() => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
  }, [])

  const startClock = useCallback(() => {
    stopClock()
    const tick = () => {
      syncPlaybackPosition()
      if (playerRef.current && !playerRef.current.paused) {
        frameRef.current = window.requestAnimationFrame(tick)
      }
    }
    frameRef.current = window.requestAnimationFrame(tick)
  }, [stopClock, syncPlaybackPosition])

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const updatePreference = () => {
      reducedMotionRef.current = mediaQuery.matches
    }
    updatePreference()
    mediaQuery.addEventListener("change", updatePreference)
    return () => mediaQuery.removeEventListener("change", updatePreference)
  }, [])

  useEffect(() => {
    timedWordsRef.current = timedWords
    karaokeWordRefs.current.length = timedWords.length
    karaokeFillRefs.current.length = timedWords.length
    syncKaraoke(playerRef.current?.currentTime ?? 0)
  }, [syncKaraoke, timedWords])

  useEffect(() => {
    const video = playerRef.current
    if (!video || !isHlsSource) return

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 30,
        startFragPrefetch: true,
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError()
          return
        }
        hls.destroy()
        if (fallbackSrc && src !== fallbackSrc) {
          setFailedHlsSrc(src)
        } else {
          setIsBuffering(false)
          onError("流媒体分片加载失败；请尝试重试或重新检测伴侣。")
        }
      })
      hls.loadSource(effectiveSrc)
      hls.attachMedia(video)
      return () => {
        hls.destroy()
      }
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = effectiveSrc
      return () => {
        video.removeAttribute("src")
      }
    }
  }, [effectiveSrc, fallbackSrc, isHlsSource, onError, src])

  useEffect(() => {
    return () => stopClock()
  }, [stopClock])

  const seekBy = useCallback(
    (seconds: number) => {
      const player = playerRef.current
      if (!player) return
      const wasPlaying = !player.paused
      const limit = Number.isFinite(player.duration) ? player.duration : Number.POSITIVE_INFINITY
      player.currentTime = Math.max(0, Math.min(limit, player.currentTime + seconds))
      syncPlaybackPosition()
      if (wasPlaying && player.paused) safePlay(player)
    },
    [syncPlaybackPosition],
  )

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      seekBy(-5)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      seekBy(5)
    }
  }

  const showEnglish = captionMode !== "hidden" && activeCue
  const showTranslation = captionMode === "bilingual" && activeCue?.translation
  const controlsVisible = isControlsActive || !isPlaying
  const subtitlesEnabled = Boolean(showEnglish || showTranslation)
  const subtitlesVisible = subtitlesEnabled && (alwaysShowSubtitles || controlsVisible)

  return (
    <div
      ref={shellRef}
      className="relative aspect-video w-full max-w-5xl overflow-hidden rounded-2xl bg-zinc-950 shadow-xl shadow-zinc-950/20 outline-none"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      aria-label={`${title} 视频播放器`}
    >
      <MediaThemeSutro
        ref={sutroRef as React.Ref<never>}
        className="block size-full"
        style={
          {
            "--media-primary-color": "#fafafa",
            "--media-accent-color": "#ffffff",
            "--media-menu-background": "rgba(18, 18, 22, 0.94)",
            "--media-settings-menu-min-width": "224px",
            "--media-tooltip-background": "rgba(18, 18, 22, 0.88)",
            "--media-range-track-backdrop-filter": "none",
            "--media-range-track-background": "rgba(255, 255, 255, 0.25)",
            "--media-range-segments-gap": "2px",
            "--media-range-segment-hover-height": "8px",
            "--media-font-family": "inherit",
          } as CSSProperties
        }
        {...({ nohotkeys: "" } as Record<string, string>)}
      >
        <video
          ref={playerRef}
          slot="media"
          src={isHlsSource ? undefined : effectiveSrc}
          preload="auto"
          playsInline
          className="h-full w-full bg-zinc-950 object-contain"
          onLoadedMetadata={() => {
            applyTrackModes(captionMode)
            syncChapterSegments()
            syncPlaybackPosition()
            onReady()
          }}
          onLoadedData={() => setIsBuffering(false)}
          onCanPlay={() => setIsBuffering(false)}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => {
            setIsBuffering(false)
            setIsPlaying(true)
            startClock()
          }}
          onSeeked={() => {
            setIsBuffering(false)
            syncPlaybackPosition()
          }}
          onTimeUpdate={syncPlaybackPosition}
          onPlay={() => {
            setIsPlaying(true)
            startClock()
          }}
          onPause={() => {
            setIsBuffering(false)
            setIsPlaying(false)
            stopClock()
            syncPlaybackPosition()
          }}
          onEnded={() => {
            setIsBuffering(false)
            setIsPlaying(false)
            stopClock()
          }}
          onError={() => {
            if (isHlsSource && fallbackSrc && src !== fallbackSrc) return
            setIsBuffering(false)
            onError("浏览器无法播放该编码或流连接已断开；请尝试重试或重新检测伴侣。")
          }}
        >
          <track kind="chapters" src={chaptersVttUrl} default />
          <track kind="subtitles" src={STUB_VTT_DATA_URL} srcLang="zh-CN" label="双语字幕" default />
          <track kind="subtitles" src={STUB_VTT_DATA_URL} srcLang="en" label="仅英文字幕" />
        </video>

        <div
          slot="centered-chrome"
          {...({ noautohide: "" } as Record<string, string>)}
          className="pointer-events-none relative size-full"
        >
          {loopRangeMs && (
            <div className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-zinc-950/75 px-3 py-1 text-[11px] font-medium text-amber-200 shadow-lg backdrop-blur-md">
              <RepeatIcon className="size-3" />
              <span className="tabular-nums">
                精听循环 {formatShortTime(loopRangeMs.startMs)} – {formatShortTime(loopRangeMs.endMs)}
              </span>
            </div>
          )}

          {isPlaying && isBuffering && (
            <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-white/15 bg-zinc-950/75 px-3.5 py-2 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md">
              <LoaderCircleIcon className="size-4 animate-spin text-zinc-200" />
              <span>缓冲中...</span>
            </div>
          )}

          {subtitlesEnabled && (
            <div
              data-subtitle-overlay="true"
              aria-hidden={!subtitlesVisible}
              className={`absolute inset-x-4 text-center transition-[bottom,opacity] duration-200 sm:inset-x-8 ${
                controlsVisible ? "bottom-14 sm:bottom-16" : "bottom-4 sm:bottom-6"
              } ${subtitlesVisible ? "opacity-100" : "opacity-0"}`}
            >
              <div className="mx-auto inline-block max-w-full px-2 py-1 text-zinc-50 [text-shadow:0_2px_6px_rgba(0,0,0,0.98),0_0_2px_rgba(0,0,0,0.98)]">
                {showEnglish && (
                  <p className="text-sm font-semibold leading-6 tracking-[0.01em] sm:text-base" aria-label={activeCue.sourceText}>
                    {timedWords.map((word, index) => (
                      <span key={`${word.startMs}-${index}`} aria-hidden="true">
                        <span
                          ref={(element) => {
                            karaokeWordRefs.current[index] = element
                          }}
                          className="karaoke-word relative inline-block"
                          data-state="upcoming"
                        >
                          <span className="karaoke-word-base">{word.text}</span>
                          <span
                            ref={(element) => {
                              karaokeFillRefs.current[index] = element
                            }}
                            className="karaoke-word-fill absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap"
                          >
                            {word.text}
                          </span>
                        </span>
                        {index < timedWords.length - 1 ? " " : null}
                      </span>
                    ))}
                  </p>
                )}
                {showTranslation && (
                  <p className="mt-0.5 text-xs font-medium leading-5 text-zinc-200 sm:text-sm">
                    {activeCue.translation}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </MediaThemeSutro>
    </div>
  )
})
