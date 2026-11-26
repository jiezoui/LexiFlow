"use client"

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react"
import {
  CaptionsIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  Maximize2Icon,
  Minimize2Icon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  SkipBackIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"
import type { MediaCue } from "@/lib/api-client"
import {
  cueWordTimings,
  formatShortTime,
  type CaptionMode,
  type MediaPlayerHandle,
} from "@/components/video/media-player"

interface YouTubePlayerProps {
  videoId: string
  title: string
  activeCue: MediaCue | null
  loopRangeMs?: { startMs: number; endMs: number } | null
  repeatMode?: "off" | "cue" | "ab" | "pause"
  durationHintSeconds?: number | null
  onPrevCue?: () => void
  onNextCue?: () => void
  onToggleRepeat?: () => void
  onPlaybackTime: (seconds: number) => void
  onError: (message: string) => void
  onReady: () => void
}

interface YouTubePlayerInstance {
  destroy: () => void
  playVideo: () => void
  pauseVideo?: () => void
  seekTo: (seconds: number, allowSeekAhead: boolean) => void
  getCurrentTime: () => number
  getDuration?: () => number
  getVideoLoadedFraction?: () => number
  setPlaybackRate?: (rate: number) => void
  setVolume?: (volume: number) => void
  mute?: () => void
  unMute?: () => void
  setOption?: (module: string, option: string, value: unknown) => void
  unloadModule?: (module: string) => void
}

interface YouTubePlayerEvent {
  target: YouTubePlayerInstance
  data: number
}

interface YouTubeNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string
      host?: string
      playerVars: Record<string, string | number>
      events: {
        onReady: (event: YouTubePlayerEvent) => void
        onStateChange: (event: YouTubePlayerEvent) => void
        onApiChange?: (event: YouTubePlayerEvent) => void
        onError: (event: YouTubePlayerEvent) => void
      }
    }
  ) => YouTubePlayerInstance
  ready?: (fn: () => void) => void
}

declare global {
  interface Window {
    YT?: YouTubeNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

const VOLUME_STORAGE_KEY = "lexiflow.yt.volume"
const MUTED_STORAGE_KEY = "lexiflow.yt.muted"
const CAPTION_SUPPRESS_DELAYS_MS = [300, 800, 1500, 3000]
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2]

let apiPromise: Promise<YouTubeNamespace> | null = null

function loadYouTubeApi(timeoutMs = 8000): Promise<YouTubeNamespace> {
  if (typeof window === "undefined") return Promise.reject(new Error("SSR not supported"))
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (apiPromise) return apiPromise

  apiPromise = new Promise<YouTubeNamespace>((resolve, reject) => {
    let timeoutTimer: number | null = null

    const cleanup = () => {
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer)
        timeoutTimer = null
      }
    }

    const checkReady = () => {
      if (window.YT?.Player) {
        cleanup()
        resolve(window.YT)
        return true
      }
      return false
    }

    if (checkReady()) return

    if (window.YT?.ready) {
      window.YT.ready(() => {
        checkReady()
      })
    }

    const previousReady = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.()
      checkReady()
    }

    const pollTimer = window.setInterval(() => {
      if (checkReady()) {
        window.clearInterval(pollTimer)
      }
    }, 120)

    timeoutTimer = window.setTimeout(() => {
      window.clearInterval(pollTimer)
      cleanup()
      apiPromise = null
      reject(new Error("YouTube 播放器加载超时，请检查当前网络是否可访问 YouTube"))
    }, timeoutMs)

    const existing = document.querySelector<HTMLScriptElement>('script[src*="youtube.com/iframe_api"]')
    if (existing) {
      existing.addEventListener(
        "error",
        () => {
          window.clearInterval(pollTimer)
          cleanup()
          apiPromise = null
          reject(new Error("YouTube 播放器脚本加载失败，请检查当前网络"))
        },
        { once: true }
      )
      return
    }

    const script = document.createElement("script")
    script.src = "https://www.youtube.com/iframe_api"
    script.async = true
    script.onerror = () => {
      window.clearInterval(pollTimer)
      cleanup()
      apiPromise = null
      reject(new Error("YouTube 播放器脚本加载失败，请检查当前网络"))
    }
    document.head.appendChild(script)
  }).catch((err) => {
    apiPromise = null
    throw err
  })

  return apiPromise
}

function suppressNativeCaptions(player: YouTubePlayerInstance | null | undefined) {
  if (!player) return
  try {
    player.setOption?.("captions", "track", {})
    player.setOption?.("cc", "track", {})
    player.unloadModule?.("captions")
    player.unloadModule?.("cc")
  } catch {
    // Ignore unsupported caption module calls before player stabilizes
  }
}

function playerErrorMessage(code: number) {
  if (code === 101 || code === 150) return "视频作者不允许在站外嵌入播放，请点击打开原视频观看。"
  if (code === 100) return "该 YouTube 视频不存在或已被设为私密。"
  if (code === 2) return "YouTube 视频编号无效。"
  return "无法连接 YouTube 播放器，请确认当前浏览器网络可访问 YouTube。"
}

function readStoredVolume(): number {
  if (typeof window === "undefined") return 100
  const raw = Number(window.localStorage.getItem(VOLUME_STORAGE_KEY))
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? Math.round(raw) : 100
}

function readStoredMuted(): boolean {
  if (typeof window === "undefined") return false
  return window.localStorage.getItem(MUTED_STORAGE_KEY) === "true"
}

export const YouTubePlayer = forwardRef<MediaPlayerHandle, YouTubePlayerProps>(function YouTubePlayer(
  {
    videoId,
    title,
    activeCue,
    loopRangeMs,
    repeatMode = "off",
    durationHintSeconds,
    onPrevCue,
    onNextCue,
    onToggleRepeat,
    onPlaybackTime,
    onError,
    onReady,
  },
  forwardedRef
) {
  const shellRef = useRef<HTMLDivElement>(null)
  const mountRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const playerRef = useRef<YouTubePlayerInstance | null>(null)
  const clockRef = useRef<number | null>(null)
  const suppressTimersRef = useRef<number[]>([])
  const resumeMaskTimerRef = useRef<number | null>(null)
  const seekGraceUntilRef = useRef(0)
  const isPlayingRef = useRef(false)
  const isScrubbingRef = useRef(false)

  const [useFallback, setUseFallback] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)
  const sessionKey = `${videoId}:${retryNonce}`
  const [errorInfo, setErrorInfo] = useState<{ key: string; msg: string } | null>(null)
  const [readyKey, setReadyKey] = useState<string | null>(null)
  const [startedKey, setStartedKey] = useState<string | null>(null)
  const [resumeMaskKey, setResumeMaskKey] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBufferingState, setIsBufferingState] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(() =>
    durationHintSeconds && durationHintSeconds > 0 ? durationHintSeconds : 0
  )
  const [bufferedPercent, setBufferedPercent] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [volume, setVolume] = useState<number>(readStoredVolume)
  const [isMuted, setIsMuted] = useState<boolean>(readStoredMuted)
  const [captionMode, setCaptionMode] = useState<CaptionMode>("bilingual")
  const [isFullscreen, setIsFullscreen] = useState(false)

  const embedError = errorInfo?.key === sessionKey ? errorInfo.msg : ""
  const hasStarted = startedKey === sessionKey
  const isResumingFade = resumeMaskKey === sessionKey
  const showPauseEdgeShield = hasStarted && (!isPlaying || isBufferingState || isResumingFade)
  const isBuffering = !embedError && (readyKey !== sessionKey || isBufferingState)
  const timedWords = useMemo(() => cueWordTimings(activeCue), [activeCue])

  const sendFallbackCommand = useCallback((func: string, args: unknown[] = []) => {
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args }),
      "*"
    )
  }, [])

  const clearSuppressTimers = useCallback(() => {
    for (const timer of suppressTimersRef.current) {
      window.clearTimeout(timer)
    }
    suppressTimersRef.current = []
  }, [])

  const scheduleCaptionSuppression = useCallback(
    (player: YouTubePlayerInstance | null | undefined) => {
      suppressNativeCaptions(player)
      clearSuppressTimers()
      suppressTimersRef.current = CAPTION_SUPPRESS_DELAYS_MS.map((delay) =>
        window.setTimeout(() => suppressNativeCaptions(playerRef.current), delay)
      )
    },
    [clearSuppressTimers]
  )

  const clearResumeMaskTimer = useCallback(() => {
    if (resumeMaskTimerRef.current !== null) {
      window.clearTimeout(resumeMaskTimerRef.current)
      resumeMaskTimerRef.current = null
    }
  }, [])

  const triggerResumeMaskWindow = useCallback(() => {
    clearResumeMaskTimer()
    setResumeMaskKey(sessionKey)
    resumeMaskTimerRef.current = window.setTimeout(() => {
      setResumeMaskKey(null)
      resumeMaskTimerRef.current = null
    }, 5000)
  }, [clearResumeMaskTimer, sessionKey])

  const performSeek = useCallback(
    (seconds: number, autoplay?: boolean) => {
      const targetSeconds = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds)
      seekGraceUntilRef.current = Date.now() + 300
      setCurrentTime(targetSeconds)
      onPlaybackTime(targetSeconds)

      if (autoplay) {
        setStartedKey(sessionKey)
        triggerResumeMaskWindow()
      } else if (startedKey === sessionKey) {
        triggerResumeMaskWindow()
      }

      if (useFallback) {
        sendFallbackCommand("seekTo", [targetSeconds, true])
        if (autoplay) {
          isPlayingRef.current = true
          setIsPlaying(true)
          sendFallbackCommand("playVideo")
        }
        return
      }

      const player = playerRef.current
      if (player && typeof player.seekTo === "function") {
        try {
          player.seekTo(targetSeconds, true)
          if (autoplay) {
            isPlayingRef.current = true
            setIsPlaying(true)
            player.playVideo?.()
          }
        } catch {
          // Ignore transient YT API error before player settles
        }
      }
    },
    [duration, onPlaybackTime, sendFallbackCommand, sessionKey, startedKey, triggerResumeMaskWindow, useFallback]
  )

  const performPlay = useCallback(() => {
    isPlayingRef.current = true
    setStartedKey(sessionKey)
    triggerResumeMaskWindow()
    setIsPlaying(true)
    if (useFallback) {
      sendFallbackCommand("playVideo")
      return
    }
    try {
      playerRef.current?.playVideo?.()
    } catch {
      // Ignore transient playVideo error
    }
  }, [sendFallbackCommand, sessionKey, triggerResumeMaskWindow, useFallback])

  const performPause = useCallback(() => {
    isPlayingRef.current = false
    clearResumeMaskTimer()
    setResumeMaskKey(null)
    setIsPlaying(false)
    if (useFallback) {
      sendFallbackCommand("pauseVideo")
      return
    }
    try {
      playerRef.current?.pauseVideo?.()
    } catch {
      // Ignore transient pauseVideo error
    }
  }, [clearResumeMaskTimer, sendFallbackCommand, useFallback])

  const performTogglePlay = useCallback(() => {
    if (isPlayingRef.current) performPause()
    else performPlay()
  }, [performPause, performPlay])

  useImperativeHandle(
    forwardedRef,
    () => ({
      seekTo: (seconds, autoplay = true) => performSeek(seconds, autoplay),
      play: () => performPlay(),
      pause: () => performPause(),
      togglePlay: () => performTogglePlay(),
    }),
    [performPause, performPlay, performSeek, performTogglePlay]
  )

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === shellRef.current)
    }
    document.addEventListener("fullscreenchange", onFullscreenChange)
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange)
  }, [])

  // Fallback iframe message listener when script API timed out
  useEffect(() => {
    if (!useFallback) return
    const handleMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data
        if (!data) return
        if (data.event === "infoDelivery" && data.info) {
          if (typeof data.info.playerState === "number") {
            const playing = data.info.playerState === 1
            isPlayingRef.current = playing
            setIsPlaying(playing)
            setIsBufferingState(data.info.playerState === 3)
          }
          if (typeof data.info.duration === "number" && data.info.duration > 0) {
            setDuration(data.info.duration)
          }
          if (typeof data.info.videoLoadedFraction === "number") {
            setBufferedPercent(Math.min(100, Math.max(0, data.info.videoLoadedFraction * 100)))
          }
          if (
            typeof data.info.currentTime === "number" &&
            !isScrubbingRef.current &&
            Date.now() >= seekGraceUntilRef.current
          ) {
            setCurrentTime(data.info.currentTime)
            onPlaybackTime(data.info.currentTime)
          }
        } else if (data.event === "onReady" || data.event === "initialDelivery") {
          setReadyKey(sessionKey)
          setIsBufferingState(false)
          onReady()
        }
      } catch {
        // Ignore non-JSON messages
      }
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [onPlaybackTime, onReady, sessionKey, useFallback])

  useEffect(() => {
    let disposed = false

    const stopClock = () => {
      if (clockRef.current !== null) {
        window.clearInterval(clockRef.current)
        clockRef.current = null
      }
    }

    const sampleProgress = (player: YouTubePlayerInstance | null | undefined) => {
      if (!player) return
      const nextDuration = player.getDuration?.()
      if (typeof nextDuration === "number" && Number.isFinite(nextDuration) && nextDuration > 0) {
        setDuration(nextDuration)
      }
      const fraction = player.getVideoLoadedFraction?.()
      if (typeof fraction === "number" && Number.isFinite(fraction)) {
        setBufferedPercent(Math.min(100, Math.max(0, fraction * 100)))
      }
      if (isScrubbingRef.current || Date.now() < seekGraceUntilRef.current) return
      const seconds = player.getCurrentTime?.()
      if (typeof seconds === "number" && Number.isFinite(seconds)) {
        setCurrentTime(seconds)
        onPlaybackTime(seconds)
      }
    }

    const startClock = () => {
      stopClock()
      clockRef.current = window.setInterval(() => {
        sampleProgress(playerRef.current)
      }, 80)
    }

    loadYouTubeApi(8000)
      .then((YT) => {
        if (disposed || !mountRef.current) return
        playerRef.current = new YT.Player(mountRef.current, {
          videoId,
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            enablejsapi: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            cc_load_policy: 0,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (disposed) return
              const target = event.target
              playerRef.current = target
              setReadyKey(sessionKey)
              setIsBufferingState(false)
              if (readStoredMuted()) target.mute?.()
              else {
                target.unMute?.()
                target.setVolume?.(readStoredVolume())
              }
              scheduleCaptionSuppression(target)
              sampleProgress(target)
              onReady()
            },
            onApiChange: (event) => {
              suppressNativeCaptions(event.target)
            },
            onStateChange: (event) => {
              if (disposed) return
              const state = event.data
              const playing = state === 1
              isPlayingRef.current = playing
              setIsPlaying(playing)
              setIsBufferingState(state === 3)
              if (playing) {
                setStartedKey(sessionKey)
                triggerResumeMaskWindow()
                scheduleCaptionSuppression(event.target)
                startClock()
              } else {
                if (state !== 3) {
                  clearResumeMaskTimer()
                  setResumeMaskKey(null)
                }
                stopClock()
                sampleProgress(event.target)
              }
            },
            onError: (event) => {
              if (disposed) return
              stopClock()
              setReadyKey(sessionKey)
              setIsBufferingState(false)
              const msg = playerErrorMessage(event.data)
              setErrorInfo({ key: sessionKey, msg })
              onError(msg)
            },
          },
        })
      })
      .catch(() => {
        if (disposed) return
        setUseFallback(true)
        setReadyKey(sessionKey)
        setIsBufferingState(false)
        onReady()
      })

    return () => {
      disposed = true
      stopClock()
      clearSuppressTimers()
      clearResumeMaskTimer()
      try {
        playerRef.current?.destroy()
      } catch {
        // Ignore cleanup errors
      }
      playerRef.current = null
    }
  }, [
    clearResumeMaskTimer,
    clearSuppressTimers,
    onError,
    onPlaybackTime,
    onReady,
    retryNonce,
    scheduleCaptionSuppression,
    sessionKey,
    triggerResumeMaskWindow,
    videoId,
  ])

  const handleVolumeChange = (nextVolume: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVolume)))
    setVolume(clamped)
    const nextMuted = clamped === 0
    setIsMuted(nextMuted)
    if (typeof window !== "undefined") {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped))
      window.localStorage.setItem(MUTED_STORAGE_KEY, String(nextMuted))
    }
    if (useFallback) {
      sendFallbackCommand(nextMuted ? "mute" : "unMute")
      if (!nextMuted) sendFallbackCommand("setVolume", [clamped])
    } else {
      if (nextMuted) playerRef.current?.mute?.()
      else {
        playerRef.current?.unMute?.()
        playerRef.current?.setVolume?.(clamped)
      }
    }
  }

  const handleToggleMute = () => {
    const nextMuted = !isMuted
    setIsMuted(nextMuted)
    if (typeof window !== "undefined") {
      window.localStorage.setItem(MUTED_STORAGE_KEY, String(nextMuted))
    }
    if (useFallback) {
      sendFallbackCommand(nextMuted ? "mute" : "unMute")
      if (!nextMuted && volume > 0) sendFallbackCommand("setVolume", [volume])
    } else {
      if (nextMuted) playerRef.current?.mute?.()
      else {
        playerRef.current?.unMute?.()
        if (volume > 0) playerRef.current?.setVolume?.(volume)
      }
    }
  }

  const handleRateCycle = () => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate)
    const nextRate = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]
    setPlaybackRate(nextRate)
    if (useFallback) {
      sendFallbackCommand("setPlaybackRate", [nextRate])
    } else {
      playerRef.current?.setPlaybackRate?.(nextRate)
    }
  }

  const handleCaptionCycle = () => {
    setCaptionMode((prev) =>
      prev === "bilingual" ? "english" : prev === "english" ? "hidden" : "bilingual"
    )
  }

  const handleToggleFullscreen = () => {
    const shell = shellRef.current
    if (!shell) return
    if (document.fullscreenElement === shell) {
      void document.exitFullscreen?.()
    } else {
      void shell.requestFullscreen?.()
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      performSeek(currentTime - 5, isPlayingRef.current)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      performSeek(currentTime + 5, isPlayingRef.current)
    }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const fallbackSrc = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?enablejsapi=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&modestbranding=1&cc_load_policy=0&playsinline=1&rel=0&origin=${encodeURIComponent(origin)}`
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}${currentTime > 1 ? `&t=${Math.floor(currentTime)}` : ""}`

  const safeDuration = Math.max(duration, 0)
  const playedPercent = safeDuration > 0 ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0
  const showEnglish = captionMode !== "hidden" && Boolean(activeCue)
  const showTranslation = captionMode === "bilingual" && Boolean(activeCue?.translation)
  const nowMs = currentTime * 1000
  const isLoopActive = repeatMode === "cue" || repeatMode === "ab"

  return (
    <div
      ref={shellRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="flex h-full max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-zinc-100 shadow-xl shadow-zinc-950/25 outline-none select-none"
      aria-label={`${title} 视频播放器`}
    >
      {/* 1. Upper theater video frame — iframe mouse/hover disabled so native YouTube controls never trigger */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black/95 px-3 pt-3 pb-2 sm:px-6 sm:pt-4">
        <div
          className="flex size-full items-center justify-center"
          style={{ containerType: "size" }}
        >
          <div
            className="relative overflow-hidden rounded-xl bg-black"
            style={{
              width: "min(100%, calc(100cqh * 16 / 9))",
              height: "min(100%, calc(100cqw * 9 / 16))",
            }}
          >
          <div className="pointer-events-none size-full [&>iframe]:pointer-events-none [&>iframe]:size-full">
            {useFallback ? (
              <iframe
                ref={iframeRef}
                src={fallbackSrc}
                title={`${title} 播放器`}
                className="pointer-events-none size-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                onLoad={() => {
                  setReadyKey(sessionKey)
                  setIsBufferingState(false)
                  onReady()
                  try {
                    iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening" }), "*")
                  } catch {
                    // Ignore cross-window failure
                  }
                }}
              />
            ) : (
              <div ref={mountRef} className="pointer-events-none size-full" />
            )}
          </div>

          {/* Clean poster cover before first play so YouTube's initial title/share/more-videos UI stays hidden */}
          {!hasStarted && !embedError && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] size-full object-cover"
            />
          )}

          {/* Solid opaque edge masks appear instantaneously (0ms) on pause/seek and fade out after 5s of steady playback */}
          <div
            aria-hidden="true"
            data-pause-edge-shield="top"
            className={`pointer-events-none absolute inset-x-0 top-0 z-[15] flex flex-col ${
              showPauseEdgeShield ? "opacity-100 transition-none" : "opacity-0 transition-opacity duration-300"
            }`}
            style={{ height: "max(4.75rem, 18%)" }}
          >
            <div className="flex-1 bg-black" />
            <div className="h-5 shrink-0 bg-gradient-to-b from-black to-transparent" />
          </div>
          <div
            aria-hidden="true"
            data-pause-edge-shield="bottom"
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-[15] flex flex-col ${
              showPauseEdgeShield ? "opacity-100 transition-none" : "opacity-0 transition-opacity duration-300"
            }`}
            style={{ height: "max(5.25rem, 20%)" }}
          >
            <div className="h-5 shrink-0 bg-gradient-to-t from-black to-transparent" />
            <div className="flex-1 bg-black" />
          </div>

          {/* Transparent shield intercepts ALL pointer/hover events above the YouTube iframe */}
          <div
            role="presentation"
            onClick={performTogglePlay}
            onDoubleClick={handleToggleFullscreen}
            className="absolute inset-0 z-10 cursor-pointer"
          />

          {loopRangeMs && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300/35 bg-zinc-950/80 px-2.5 py-1 text-[11px] font-medium text-amber-200 shadow-lg backdrop-blur-md">
              <RepeatIcon className="size-3" />
              <span className="tabular-nums">
                精听循环 {formatShortTime(loopRangeMs.startMs)} – {formatShortTime(loopRangeMs.endMs)}
              </span>
            </div>
          )}

          {isBuffering && !embedError && (
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-white/15 bg-zinc-950/80 px-3.5 py-2 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md">
              <LoaderCircleIcon className="size-4 animate-spin text-zinc-200" />
              <span>缓冲中...</span>
            </div>
          )}

          {!isPlaying && !isBuffering && !embedError && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                performPlay()
              }}
              aria-label="播放视频"
              className="absolute left-1/2 top-1/2 z-20 flex size-13 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-zinc-950/80 text-white shadow-xl backdrop-blur-md transition hover:scale-105 hover:bg-zinc-900 cursor-pointer"
            >
              <PlayIcon className="ml-0.5 size-5 fill-current" />
            </button>
          )}

          {embedError && (
            <div
              role="alert"
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-zinc-950/92 px-6 text-center text-zinc-200"
            >
              <p className="max-w-md text-sm font-medium">{embedError}</p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setErrorInfo(null)
                    setUseFallback(false)
                    setRetryNonce((v) => v + 1)
                  }}
                  className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 cursor-pointer"
                >
                  重试播放器
                </button>
                <a
                  href={watchUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
                >
                  <ExternalLinkIcon className="size-3.5" />
                  打开原视频
                </a>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* 2. Dedicated subtitle stage directly below the video frame (never overlaps video or watermark) */}
      {captionMode !== "hidden" && (
        <div
          data-subtitle-overlay="true"
          className="flex h-[5.75rem] shrink-0 flex-col items-center justify-center overflow-hidden px-4 py-2 text-center sm:px-8"
        >
          {showEnglish && activeCue ? (
            <>
              <p className="max-w-3xl text-sm font-semibold leading-6 tracking-[0.01em] sm:text-base">
                {timedWords.map((word, idx) => {
                  const active = nowMs >= word.startMs && nowMs <= word.endMs
                  const spoken = nowMs > word.endMs
                  return (
                    <span
                      key={`${word.startMs}-${idx}`}
                      className={
                        active
                          ? "text-white"
                          : spoken
                            ? "text-zinc-200"
                            : "text-zinc-400"
                      }
                    >
                      {word.text}
                      {idx < timedWords.length - 1 ? " " : ""}
                    </span>
                  )
                })}
              </p>
              {showTranslation && (
                <p className="mt-1 max-w-3xl text-xs font-medium leading-5 text-zinc-400 sm:text-sm">
                  {activeCue.translation}
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-zinc-600"> </p>
          )}
        </div>
      )}

      {/* 3. Full-width bottom control dock positioned cleanly below subtitles */}
      <div className="shrink-0 border-t border-white/10 bg-zinc-950 px-3 pb-3 pt-2.5 text-white sm:px-5">
        <div className="group/seek relative mb-2 flex h-3.5 items-center">
          <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] group-hover/seek:h-1.5">
            <div
              className="absolute inset-y-0 left-0 bg-white/35 transition-[width] duration-150"
              style={{ width: `${bufferedPercent}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-[#fafafa]"
              style={{ width: `${playedPercent}%` }}
            />
          </div>
          <div
            className="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform group-hover/seek:scale-110"
            style={{ left: `${playedPercent}%` }}
          />
          <input
            type="range"
            aria-label="视频播放进度"
            min={0}
            max={safeDuration || 100}
            step={0.1}
            value={safeDuration > 0 ? Math.min(safeDuration, currentTime) : 0}
            onPointerDown={() => {
              isScrubbingRef.current = true
            }}
            onPointerUp={() => {
              isScrubbingRef.current = false
            }}
            onChange={(e) => {
              const targetSec = Number(e.target.value)
              performSeek(targetSec, isPlayingRef.current)
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={performTogglePlay}
              aria-label={isPlaying ? "暂停" : "播放"}
              className="flex size-8 items-center justify-center rounded-lg bg-white/10 transition hover:bg-white/20 cursor-pointer"
            >
              {isPlaying ? <PauseIcon className="size-4 fill-current" /> : <PlayIcon className="size-4 fill-current" />}
            </button>

            {onPrevCue && (
              <button
                type="button"
                onClick={onPrevCue}
                aria-label="上一句"
                title="上一句 ([)"
                className="flex size-8 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <SkipBackIcon className="size-4" />
              </button>
            )}

            {onNextCue && (
              <button
                type="button"
                onClick={onNextCue}
                aria-label="下一句"
                title="下一句 (])"
                className="flex size-8 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <SkipForwardIcon className="size-4" />
              </button>
            )}

            {onToggleRepeat && (
              <button
                type="button"
                onClick={onToggleRepeat}
                aria-label="单句循环"
                title="单句循环 (L)"
                className={`flex size-8 items-center justify-center rounded-lg transition cursor-pointer ${
                  isLoopActive
                    ? "bg-amber-400/20 text-amber-300 hover:bg-amber-400/30"
                    : "text-zinc-300 hover:bg-white/15 hover:text-white"
                }`}
              >
                <RepeatIcon className="size-4" />
              </button>
            )}

            <span className="ml-1 rounded-md bg-white/5 px-2 py-1 font-mono text-[11px] tabular-nums text-zinc-200">
              {formatShortTime(currentTime * 1000)} / {formatShortTime(safeDuration * 1000)}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5">
            {useFallback && (
              <button
                type="button"
                onClick={() => {
                  setUseFallback(false)
                  setRetryNonce((v) => v + 1)
                }}
                className="rounded-md px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/15 hover:text-white cursor-pointer"
              >
                重试API
              </button>
            )}

            <button
              type="button"
              onClick={handleRateCycle}
              title="切换播放倍速"
              className="h-7 min-w-[3rem] rounded-md px-2 font-mono text-[11px] font-medium text-zinc-200 transition hover:bg-white/15 hover:text-white cursor-pointer"
            >
              {playbackRate}x
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? "取消静音" : "静音"}
                className="flex size-8 items-center justify-center rounded-lg text-zinc-200 transition hover:bg-white/15 cursor-pointer"
              >
                {isMuted || volume === 0 ? <VolumeXIcon className="size-4" /> : <Volume2Icon className="size-4" />}
              </button>
              <input
                type="range"
                aria-label="音量"
                min={0}
                max={100}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="hidden h-1 w-16 accent-white cursor-pointer sm:block"
              />
            </div>

            <button
              type="button"
              onClick={handleCaptionCycle}
              title="切换视频字幕模式"
              className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-zinc-200 transition hover:bg-white/15 hover:text-white cursor-pointer"
            >
              <CaptionsIcon className="size-3.5" />
              <span>{captionMode === "bilingual" ? "双语" : captionMode === "english" ? "英文" : "隐藏"}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? "退出全屏" : "全屏"}
              className="flex size-8 items-center justify-center rounded-lg text-zinc-200 transition hover:bg-white/15 hover:text-white cursor-pointer"
            >
              {isFullscreen ? <Minimize2Icon className="size-4" /> : <Maximize2Icon className="size-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
