/**
 * 本地外部下载器（Ghost-Downloader-3 / Aria2 兼容 JSON-RPC）浏览器端桥接器。
 * 仅在浏览器端与用户本地回环端口通信，LexiFlow 服务端不接触任何第三方媒体流。
 */

import type { DownloadRouteDescriptor } from "@/lib/api-client"

export const DEFAULT_RPC_ENDPOINT = "http://127.0.0.1:6800/jsonrpc"
const STORAGE_ENDPOINT_KEY = "lexiflow.downloader.rpcEndpoint"
const STORAGE_SECRET_KEY = "lexiflow.downloader.rpcSecret"

export interface DownloaderBridgeConfig {
  endpoint: string
  secret: string
}

export type RouteTaskState =
  | "IDLE"
  | "RESOLVING"
  | "BRIDGE_OFFLINE"
  | "ACTIVE"
  | "PAUSED"
  | "COMPLETE"
  | "ERROR"

export interface RouteProgressSnapshot {
  gid: string
  state: RouteTaskState
  completedBytes: number
  totalBytes: number
  speedBytesPerSec: number
  progressPercent: number
  errorMessage?: string
}

export function loadBridgeConfig(): DownloaderBridgeConfig {
  if (typeof window === "undefined") {
    return { endpoint: DEFAULT_RPC_ENDPOINT, secret: "" }
  }
  return {
    endpoint: window.localStorage.getItem(STORAGE_ENDPOINT_KEY) || DEFAULT_RPC_ENDPOINT,
    secret: window.localStorage.getItem(STORAGE_SECRET_KEY) || "",
  }
}

export function saveBridgeConfig(config: DownloaderBridgeConfig) {
  if (typeof window === "undefined") return
  window.localStorage.setItem(STORAGE_ENDPOINT_KEY, config.endpoint.trim() || DEFAULT_RPC_ENDPOINT)
  window.localStorage.setItem(STORAGE_SECRET_KEY, config.secret.trim())
}

async function callJsonRpc<T>(
  config: DownloaderBridgeConfig,
  method: string,
  params: unknown[] = [],
  timeoutMs = 3000,
): Promise<T> {
  const endpoint = config.endpoint.trim() || DEFAULT_RPC_ENDPOINT
  const rpcParams = config.secret.trim()
    ? [`token:${config.secret.trim()}`, ...params]
    : params

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: `lexiflow-${Date.now()}`,
        method,
        params: rpcParams,
      }),
    })
    if (!response.ok) {
      throw new Error(`RPC 响应异常 (${response.status})`)
    }
    const payload = (await response.json()) as {
      result?: T
      error?: { code?: number; message?: string }
    }
    if (payload.error) {
      throw new Error(payload.error.message || `RPC 错误 (${payload.error.code ?? "unknown"})`)
    }
    if (payload.result === undefined) {
      throw new Error("RPC 未返回有效结果")
    }
    return payload.result
  } finally {
    window.clearTimeout(timer)
  }
}

export async function checkDownloaderBridge(
  config: DownloaderBridgeConfig,
): Promise<{ online: true; version: string } | { online: false; reason: string }> {
  try {
    const res = await callJsonRpc<{ version?: string }>(config, "aria2.getVersion", [], 2500)
    return { online: true, version: res.version || "ready" }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "无法连接本地下载器 RPC 端口"
    return { online: false, reason }
  }
}

export async function dispatchBilibiliRoute(
  descriptor: DownloadRouteDescriptor,
  config: DownloaderBridgeConfig,
): Promise<string> {
  const options: Record<string, string> = {
    out: descriptor.rpcTemplate.suggestedOut,
    referer: descriptor.rpcTemplate.referer,
  }
  return callJsonRpc<string>(
    config,
    "aria2.addUri",
    [[descriptor.rpcTemplate.targetUrl], options],
    4000,
  )
}

interface Aria2StatusResult {
  gid?: string
  status?: string
  totalLength?: string
  completedLength?: string
  downloadSpeed?: string
  errorMessage?: string
}

export async function queryRouteStatus(
  gid: string,
  config: DownloaderBridgeConfig,
): Promise<RouteProgressSnapshot> {
  const res = await callJsonRpc<Aria2StatusResult>(
    config,
    "aria2.tellStatus",
    [gid, ["gid", "status", "totalLength", "completedLength", "downloadSpeed", "errorMessage"]],
    3000,
  )
  const totalBytes = Number(res.totalLength || 0)
  const completedBytes = Number(res.completedLength || 0)
  const speedBytesPerSec = Number(res.downloadSpeed || 0)
  const progressPercent = totalBytes > 0
    ? Math.min(100, Math.round((completedBytes / totalBytes) * 100))
    : res.status === "complete" ? 100 : 0

  let state: RouteTaskState = "ACTIVE"
  if (res.status === "complete") state = "COMPLETE"
  else if (res.status === "paused") state = "PAUSED"
  else if (res.status === "error" || res.status === "removed") state = "ERROR"

  return {
    gid: res.gid || gid,
    state,
    completedBytes,
    totalBytes,
    speedBytesPerSec,
    progressPercent,
    errorMessage: res.errorMessage || undefined,
  }
}

export async function pauseRouteTask(gid: string, config: DownloaderBridgeConfig): Promise<void> {
  await callJsonRpc<string>(config, "aria2.pause", [gid], 3000)
}

export async function resumeRouteTask(gid: string, config: DownloaderBridgeConfig): Promise<void> {
  await callJsonRpc<string>(config, "aria2.unpause", [gid], 3000)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}
