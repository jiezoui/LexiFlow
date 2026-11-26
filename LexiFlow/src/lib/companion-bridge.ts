/**
 * 本机媒体伴侣（media-worker 127.0.0.1 HTTP Range 流代理）浏览器端桥接器。
 * 第三方视频流直接由用户本机端口转发给原生 <video>，不经过服务端中转或落盘。
 */

export const DEFAULT_STREAM_COMPANION_URL = "http://127.0.0.1:18765"
const STORAGE_COMPANION_URL_KEY = "lexiflow.streamCompanion.url"

export type CompanionCheckResult =
  | {
      online: true
      baseUrl: string
      version: string
      platforms: string[]
      hls: boolean
      bilibiliSubtitles: boolean
    }
  | {
      online: false
      baseUrl: string
      reason: string
    }

export function normalizeCompanionUrl(raw?: string): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "")
  if (!trimmed) return DEFAULT_STREAM_COMPANION_URL
  try {
    const parsed = new URL(trimmed)
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]")
    ) {
      return `${parsed.protocol}//${parsed.host}`
    }
  } catch {
    // Fallback below when malformed
  }
  return DEFAULT_STREAM_COMPANION_URL
}

export function loadStreamCompanionUrl(): string {
  if (typeof window === "undefined") {
    return DEFAULT_STREAM_COMPANION_URL
  }
  return normalizeCompanionUrl(window.localStorage.getItem(STORAGE_COMPANION_URL_KEY) || "")
}

export function saveStreamCompanionUrl(rawUrl: string): string {
  const normalized = normalizeCompanionUrl(rawUrl)
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_COMPANION_URL_KEY, normalized)
  }
  return normalized
}

export async function checkStreamCompanion(
  rawUrl?: string,
  timeoutMs = 1500,
): Promise<CompanionCheckResult> {
  const baseUrl = normalizeCompanionUrl(rawUrl ?? loadStreamCompanionUrl())
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${baseUrl}/health`, {
      method: "GET",
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
    })
    if (!response.ok) {
      return { online: false, baseUrl, reason: `本地伴侣响应异常 (${response.status})` }
    }
    const payload = (await response.json()) as {
      ok?: boolean
      version?: string
      platforms?: string[]
      hls?: boolean
      bilibiliSubtitles?: boolean
    }
    if (!payload?.ok) {
      return { online: false, baseUrl, reason: "本地伴侣状态未就绪" }
    }
    return {
      online: true,
      baseUrl,
      version: payload.version || "1.0.0",
      platforms: Array.isArray(payload.platforms) ? payload.platforms : ["YOUTUBE", "BILIBILI"],
      hls: Boolean(payload.hls),
      bilibiliSubtitles: payload.bilibiliSubtitles === true,
    }
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "AbortError"
        ? "本地伴侣连接超时"
        : error instanceof Error
          ? error.message
          : "未检测到本机媒体伴侣"
    return { online: false, baseUrl, reason }
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchBilibiliCompanionSubtitle(
  baseUrl: string,
  externalId: string,
  captionOnly: boolean,
  signal?: AbortSignal,
): Promise<File> {
  const response = await fetch(`${normalizeCompanionUrl(baseUrl)}/subtitle/bilibili`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ externalId, captionOnly }),
    signal,
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error || `本机字幕请求失败 (${response.status})`)
  }
  const content = await response.blob()
  if (!content.size) throw new Error("本机伴侣未返回字幕")
  return new File([content], "bilibili.en.srt", { type: "application/x-subrip" })
}

function buildCompanionQuery(params: {
  platform: "YOUTUBE" | "BILIBILI"
  externalId?: string | null
  sourceUrl?: string | null
}): string {
  const search = new URLSearchParams()
  search.set("platform", params.platform)
  if (params.externalId) search.set("externalId", params.externalId)
  if (params.sourceUrl) search.set("sourceUrl", params.sourceUrl)
  return search.toString()
}

export function buildCompanionStreamUrl(
  baseUrl: string,
  params: {
    platform: "YOUTUBE" | "BILIBILI"
    externalId?: string | null
    sourceUrl?: string | null
  },
): string {
  const normalized = normalizeCompanionUrl(baseUrl)
  return `${normalized}/stream/play?${buildCompanionQuery(params)}`
}

export function buildCompanionHlsUrl(
  baseUrl: string,
  params: {
    platform: "YOUTUBE" | "BILIBILI"
    externalId?: string | null
    sourceUrl?: string | null
  },
): string {
  const normalized = normalizeCompanionUrl(baseUrl)
  return `${normalized}/stream/hls/master.m3u8?${buildCompanionQuery(params)}`
}

export function warmupCompanionStream(
  baseUrl: string,
  params: {
    platform: "YOUTUBE" | "BILIBILI"
    externalId?: string | null
    sourceUrl?: string | null
  },
): void {
  const normalized = normalizeCompanionUrl(baseUrl)
  void fetch(`${normalized}/stream/warmup?${buildCompanionQuery(params)}`, {
    method: "GET",
    mode: "cors",
    cache: "no-store",
  }).catch(() => {})
}
