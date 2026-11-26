"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRightIcon, HeadphonesIcon, PauseIcon, PlayIcon, VideoIcon } from "lucide-react"

interface MediaContextReplayProps {
  mediaId?: string | null
  mediaTitle?: string | null
  mediaSource?: string | null
  startMs?: number | null
  endMs?: number | null
  streamUrl?: string | null
  onBeforePlay?: () => void
}

function formatTimestamp(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return "0:00"
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}

export function MediaContextReplay({
  mediaId,
  mediaTitle,
  mediaSource,
  startMs,
  endMs,
  streamUrl,
  onBeforePlay,
}: MediaContextReplayProps) {
  const [isPlayingClip, setIsPlayingClip] = useState(false)
  const [clipErrorState, setClipErrorState] = useState<{ key: string; message: string } | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const clipKey = `${mediaId ?? ""}:${startMs ?? ""}:${streamUrl ?? ""}`
  const clipError = clipErrorState?.key === clipKey ? clipErrorState.message : ""

  const stopClip = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.ontimeupdate = null
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current = null
    }
    setIsPlayingClip(false)
  }, [])

  useEffect(() => {
    return () => stopClip()
  }, [mediaId, startMs, streamUrl, stopClip])

  if (!mediaId) return null

  const startSec = startMs !== null && startMs !== undefined && startMs >= 0
    ? Math.floor(startMs / 1000)
    : 0
  const isPodcast = mediaSource === "PODCAST"
  const targetHref = isPodcast
    ? `/podcasts/${encodeURIComponent(mediaId)}?t=${startSec}`
    : `/videos/${encodeURIComponent(mediaId)}?t=${startSec}`

  const toggleClip = async () => {
    if (!streamUrl) return
    if (isPlayingClip) {
      stopClip()
      return
    }
    onBeforePlay?.()
    stopClip()
    setClipErrorState(null)

    const audio = new Audio(streamUrl)
    audioRef.current = audio
    const clipStart = Math.max(0, (startMs ?? 0) / 1000)
    const clipEnd = endMs !== null && endMs !== undefined && endMs > (startMs ?? 0)
      ? endMs / 1000 + 0.15
      : null

    audio.ontimeupdate = () => {
      if (clipEnd !== null && audio.currentTime >= clipEnd) {
        stopClip()
      }
    }
    audio.onended = () => stopClip()
    audio.onerror = () => {
      stopClip()
      setClipErrorState({ key: clipKey, message: "原声片段加载失败" })
    }

    const startPlayback = async () => {
      try {
        if (clipStart > 0 && Number.isFinite(audio.duration) && clipStart < audio.duration) {
          audio.currentTime = clipStart
        } else if (clipStart > 0) {
          audio.currentTime = clipStart
        }
        setIsPlayingClip(true)
        await audio.play()
      } catch {
        stopClip()
        setClipErrorState({ key: clipKey, message: "原声播放受限，可跳转原片收听" })
      }
    }

    if (audio.readyState >= 1) {
      await startPlayback()
    } else {
      audio.addEventListener("loadedmetadata", () => void startPlayback(), { once: true })
    }
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2 text-[11px] text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {isPodcast ? (
          <HeadphonesIcon className="size-3 shrink-0 text-primary" />
        ) : (
          <VideoIcon className="size-3 shrink-0 text-primary" />
        )}
        <span className="truncate max-w-[200px] sm:max-w-[280px]">
          {mediaTitle || (isPodcast ? "播客原声" : "视频原声")}
        </span>
        {startMs !== null && startMs !== undefined && (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
            {formatTimestamp(startMs)}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {streamUrl && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              void toggleClip()
            }}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
              isPlayingClip
                ? "bg-primary text-primary-foreground"
                : "bg-primary/10 text-primary hover:bg-primary/20"
            }`}
          >
            {isPlayingClip ? <PauseIcon className="size-3" /> : <PlayIcon className="size-3" />}
            <span>{isPlayingClip ? "暂停原声" : "听原声"}</span>
          </button>
        )}

        <Link
          href={targetHref}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-0.5 font-medium text-foreground/80 underline-offset-2 hover:text-primary hover:underline"
        >
          <span>{isPodcast ? "回播客精听" : "回原片精听"}</span>
          <ArrowUpRightIcon className="size-3" />
        </Link>
      </div>

      {clipError && (
        <span className="w-full text-[10px] text-amber-600 dark:text-amber-400">
          {clipError}
        </span>
      )}
    </div>
  )
}
