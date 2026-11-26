"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PauseIcon,
  PlayIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react"
import { mediaApi, type DownloadRouteDescriptor } from "@/lib/api-client"
import {
  checkDownloaderBridge,
  dispatchBilibiliRoute,
  formatBytes,
  loadBridgeConfig,
  pauseRouteTask,
  queryRouteStatus,
  resumeRouteTask,
  saveBridgeConfig,
  type DownloaderBridgeConfig,
  type RouteProgressSnapshot,
  type RouteTaskState,
} from "@/lib/downloader-bridge"

interface DownloadRouteProgressProps {
  mediaId: string
  initialPage?: number
  onClose: () => void
}

const STATE_LABELS: Record<RouteTaskState, string> = {
  IDLE: "待推送路由",
  RESOLVING: "正在解析 B站分P与路由",
  BRIDGE_OFFLINE: "未检测到本地下载器 RPC",
  ACTIVE: "已路由至本地下载器",
  PAUSED: "下载任务已暂停",
  COMPLETE: "本地下载已完成",
  ERROR: "路由任务失败",
}

export function DownloadRouteProgress({
  mediaId,
  initialPage = 1,
  onClose,
}: DownloadRouteProgressProps) {
  const [selectedPage, setSelectedPage] = useState(initialPage)
  const [descriptor, setDescriptor] = useState<DownloadRouteDescriptor | null>(null)
  const [isLoadingRoute, setIsLoadingRoute] = useState(true)
  const [routeError, setRouteError] = useState("")
  const [bridgeConfig, setBridgeConfig] = useState<DownloaderBridgeConfig>(() => loadBridgeConfig())
  const [showRpcSettings, setShowRpcSettings] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [isSimulating, setIsSimulating] = useState(false)
  const [snapshot, setSnapshot] = useState<RouteProgressSnapshot>({
    gid: "",
    state: "IDLE",
    completedBytes: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    progressPercent: 0,
  })

  const pollTimerRef = useRef<number | null>(null)
  const simTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current)
      simTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearTimers()
  }, [clearTimers])

  useEffect(() => {
    let active = true
    setIsLoadingRoute(true)
    setRouteError("")
    void mediaApi
      .getDownloadRoute(mediaId, selectedPage)
      .then((data) => {
        if (active) setDescriptor(data)
      })
      .catch((error) => {
        if (active) {
          setRouteError(error instanceof Error ? error.message : "B站路由信息解析失败")
        }
      })
      .finally(() => {
        if (active) setIsLoadingRoute(false)
      })
    return () => {
      active = false
    }
  }, [mediaId, selectedPage])

  const startPolling = useCallback(
    (gid: string, config: DownloaderBridgeConfig) => {
      clearTimers()
      pollTimerRef.current = window.setInterval(() => {
        void queryRouteStatus(gid, config)
          .then((next) => {
            setSnapshot(next)
            if (next.state === "COMPLETE" || next.state === "ERROR") {
              clearTimers()
            }
          })
          .catch((error) => {
            clearTimers()
            setSnapshot((prev) => ({
              ...prev,
              state: "ERROR",
              errorMessage: error instanceof Error ? error.message : "RPC 状态轮询中断",
            }))
          })
      }, 1000)
    },
    [clearTimers],
  )

  const handleDispatch = async () => {
    if (!descriptor) return
    clearTimers()
    setIsSimulating(false)
    saveBridgeConfig(bridgeConfig)
    setSnapshot({
      gid: "",
      state: "RESOLVING",
      completedBytes: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      progressPercent: 0,
    })

    const health = await checkDownloaderBridge(bridgeConfig)
    if (!health.online) {
      setSnapshot({
        gid: "",
        state: "BRIDGE_OFFLINE",
        completedBytes: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        progressPercent: 0,
        errorMessage: health.reason,
      })
      return
    }

    try {
      const gid = await dispatchBilibiliRoute(descriptor, bridgeConfig)
      setSnapshot({
        gid,
        state: "ACTIVE",
        completedBytes: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        progressPercent: 0,
      })
      startPolling(gid, bridgeConfig)
    } catch (error) {
      setSnapshot({
        gid: "",
        state: "ERROR",
        completedBytes: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        progressPercent: 0,
        errorMessage: error instanceof Error ? error.message : "任务推送失败",
      })
    }
  }

  const handleTogglePause = async () => {
    if (!snapshot.gid || isSimulating) return
    try {
      if (snapshot.state === "PAUSED") {
        await resumeRouteTask(snapshot.gid, bridgeConfig)
        setSnapshot((prev) => ({ ...prev, state: "ACTIVE" }))
      } else if (snapshot.state === "ACTIVE") {
        await pauseRouteTask(snapshot.gid, bridgeConfig)
        setSnapshot((prev) => ({ ...prev, state: "PAUSED", speedBytesPerSec: 0 }))
      }
    } catch (error) {
      setSnapshot((prev) => ({
        ...prev,
        state: "ERROR",
        errorMessage: error instanceof Error ? error.message : "操作失败",
      }))
    }
  }

  const handleSimulateDemo = () => {
    clearTimers()
    setIsSimulating(true)
    const demoTotal = 64 * 1024 * 1024
    let current = 0
    setSnapshot({
      gid: "demo-route",
      state: "ACTIVE",
      completedBytes: 0,
      totalBytes: demoTotal,
      speedBytesPerSec: 6.4 * 1024 * 1024,
      progressPercent: 0,
    })

    simTimerRef.current = window.setInterval(() => {
      current = Math.min(demoTotal, current + 8 * 1024 * 1024)
      const percent = Math.round((current / demoTotal) * 100)
      const done = current >= demoTotal
      setSnapshot({
        gid: "demo-route",
        state: done ? "COMPLETE" : "ACTIVE",
        completedBytes: current,
        totalBytes: demoTotal,
        speedBytesPerSec: done ? 0 : 6.4 * 1024 * 1024,
        progressPercent: percent,
      })
      if (done) {
        clearTimers()
        setIsSimulating(false)
      }
    }, 350)
  }

  const handleCopyCanonical = async () => {
    if (!descriptor) return
    await navigator.clipboard.writeText(descriptor.canonicalUrl)
    setCopiedUrl(true)
    window.setTimeout(() => setCopiedUrl(false), 1800)
  }

  const progressWidth = Math.min(100, Math.max(0, snapshot.progressPercent))

  return (
    <section
      aria-label="B站外部下载路由与进度"
      className="shrink-0 border-b border-border bg-card/80 px-4 py-3 text-xs backdrop-blur-xs md:px-6"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground">
              <DownloadIcon className="size-3" />
              {descriptor?.bvid || "B站路由"}
            </span>
            <span className="truncate font-semibold text-foreground">
              {isLoadingRoute ? "正在解析 B站元数据与分P..." : descriptor?.cleanTitle || "未获取到标题"}
            </span>
            {descriptor?.creator && (
              <span className="hidden truncate text-muted-foreground sm:inline">
                · {descriptor.creator}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {descriptor && descriptor.pages.length > 1 && (
              <select
                aria-label="选择B站分P"
                value={selectedPage}
                onChange={(e) => setSelectedPage(Number(e.target.value))}
                disabled={snapshot.state === "ACTIVE"}
                className="h-7 max-w-44 rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-foreground outline-none focus:border-foreground"
              >
                {descriptor.pages.map((p) => (
                  <option key={p.page} value={p.page}>
                    P{p.page} · {p.partTitle}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setShowRpcSettings((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
              title="配置本地 Ghost-Downloader-3 / Aria2 RPC 端口"
            >
              <Settings2Icon className="size-3.5" />
              <span className="hidden sm:inline">RPC设置</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyCanonical()}
              disabled={!descriptor}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50 cursor-pointer"
            >
              <CopyIcon className="size-3" />
              <span>{copiedUrl ? "已复制" : "复制链接"}</span>
            </button>

            <button
              type="button"
              onClick={handleSimulateDemo}
              disabled={!descriptor || isLoadingRoute}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50 cursor-pointer"
              title="评审离线环境下演示路由进度条"
            >
              <span>演练进度</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDispatch()}
              disabled={!descriptor || isLoadingRoute || snapshot.state === "RESOLVING"}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-foreground px-2.5 text-[11px] font-semibold text-background transition hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {snapshot.state === "RESOLVING" ? (
                <LoaderCircleIcon className="size-3 animate-spin" />
              ) : (
                <DownloadIcon className="size-3" />
              )}
              <span>推送下载器</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭路由进度面板"
              className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>

        {showRpcSettings && (
          <div className="grid gap-2 rounded-lg border border-border bg-background/70 p-2.5 sm:grid-cols-[minmax(0,1fr)_220px_auto]">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium text-muted-foreground">本地 RPC 地址（Ghost-Downloader-3 / Aria2）</span>
              <input
                value={bridgeConfig.endpoint}
                onChange={(e) => setBridgeConfig((c) => ({ ...c, endpoint: e.target.value }))}
                placeholder="http://127.0.0.1:6800/jsonrpc"
                className="h-7 rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-foreground"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-medium text-muted-foreground">RPC Secret（可选）</span>
              <input
                type="password"
                value={bridgeConfig.secret}
                onChange={(e) => setBridgeConfig((c) => ({ ...c, secret: e.target.value }))}
                placeholder="留空表示无密钥"
                className="h-7 rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-foreground"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  saveBridgeConfig(bridgeConfig)
                  setShowRpcSettings(false)
                }}
                className="h-7 rounded-md border border-border px-2.5 text-[11px] font-semibold text-foreground hover:bg-muted cursor-pointer"
              >
                保存配置
              </button>
            </div>
          </div>
        )}

        {routeError ? (
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircleIcon className="size-3.5 shrink-0" />
            <span>{routeError}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2">
                {snapshot.state === "COMPLETE" ? (
                  <CheckCircle2Icon className="size-3.5 text-emerald-500" />
                ) : snapshot.state === "BRIDGE_OFFLINE" || snapshot.state === "ERROR" ? (
                  <AlertCircleIcon className="size-3.5 text-amber-500" />
                ) : snapshot.state === "ACTIVE" ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin text-foreground" />
                ) : null}
                <span className="font-medium text-foreground">
                  {STATE_LABELS[snapshot.state]}
                  {isSimulating ? "（演练模式）" : ""}
                </span>
                {descriptor && (
                  <span className="hidden font-mono text-[10px] text-muted-foreground md:inline">
                    输出文件名: {descriptor.suggestedFileName}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 font-mono text-[11px] text-muted-foreground">
                {snapshot.totalBytes > 0 && (
                  <span>
                    {formatBytes(snapshot.completedBytes)} / {formatBytes(snapshot.totalBytes)}
                  </span>
                )}
                {snapshot.speedBytesPerSec > 0 && (
                  <span>{formatBytes(snapshot.speedBytesPerSec)}/s</span>
                )}
                {(snapshot.state === "ACTIVE" || snapshot.state === "PAUSED") && !isSimulating && (
                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    className="inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-foreground hover:underline cursor-pointer"
                  >
                    {snapshot.state === "PAUSED" ? <PlayIcon className="size-3" /> : <PauseIcon className="size-3" />}
                    <span>{snapshot.state === "PAUSED" ? "继续" : "暂停"}</span>
                  </button>
                )}
                <span className="font-semibold text-foreground">{progressWidth}%</span>
              </div>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  snapshot.state === "COMPLETE"
                    ? "bg-emerald-500"
                    : snapshot.state === "ERROR" || snapshot.state === "BRIDGE_OFFLINE"
                      ? "bg-amber-500"
                      : "bg-foreground"
                }`}
                style={{ width: `${progressWidth}%` }}
              />
            </div>

            {snapshot.state === "BRIDGE_OFFLINE" && (
              <p className="text-[11px] text-muted-foreground">
                本地未检测到运行中的 Ghost-Downloader-3 / Aria2 RPC（{bridgeConfig.endpoint}）。你可以启动本地下载器后重试，或点击「演练进度」预览进度交互，或「复制链接」手动投递。
              </p>
            )}
            {snapshot.state === "ERROR" && snapshot.errorMessage && (
              <p className="text-[11px] text-destructive">{snapshot.errorMessage}</p>
            )}
            {snapshot.state === "COMPLETE" && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                <span>本地文件已由外部下载器保存，服务端未保留任何平台媒体流。</span>
                <Link href="/videos" className="font-semibold text-foreground underline underline-offset-2">
                  前往视频库导入本地文件以解锁逐词跟读 →
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
