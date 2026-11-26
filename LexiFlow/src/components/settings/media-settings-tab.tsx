"use client"

import * as React from "react"
import { CaptionsIcon, CheckCircle2Icon, Loader2Icon, RadioIcon, RefreshCwIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { mediaApi, type BilibiliCredentialStatus } from "@/lib/api-client"
import {
  checkStreamCompanion,
  DEFAULT_STREAM_COMPANION_URL,
  loadStreamCompanionUrl,
  saveStreamCompanionUrl,
  type CompanionCheckResult,
} from "@/lib/companion-bridge"

export function MediaSettingsTab() {
  const [status, setStatus] = React.useState<BilibiliCredentialStatus | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [sessdataInput, setSessdataInput] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const [clearing, setClearing] = React.useState(false)
  const [message, setMessage] = React.useState<{ type: "ok" | "err"; text: string } | null>(null)
  const [companionUrl, setCompanionUrl] = React.useState(DEFAULT_STREAM_COMPANION_URL)
  const [companionStatus, setCompanionStatus] = React.useState<CompanionCheckResult | null>(null)
  const [probingCompanion, setProbingCompanion] = React.useState(false)

  const probeCompanion = React.useCallback(async (targetUrl?: string) => {
    setProbingCompanion(true)
    const res = await checkStreamCompanion(targetUrl)
    setCompanionStatus(res)
    setProbingCompanion(false)
  }, [])

  React.useEffect(() => {
    const saved = loadStreamCompanionUrl()
    setCompanionUrl(saved)
    void probeCompanion(saved)
  }, [probeCompanion])

  const handleSaveCompanionUrl = async (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = saveStreamCompanionUrl(companionUrl)
    setCompanionUrl(normalized)
    await probeCompanion(normalized)
  }

  const loadStatus = React.useCallback(async () => {
    setLoading(true)
    try {
      const res = await mediaApi.getBilibiliCredential()
      setStatus(res)
    } catch {
      setStatus(null)
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = sessdataInput.trim()
    if (!trimmed) return
    setSaving(true)
    setMessage(null)
    try {
      const updated = await mediaApi.saveBilibiliCredential(trimmed)
      setStatus(updated)
      setSessdataInput("")
      setMessage({ type: "ok", text: "已加密保存 B 站 SESSDATA，后续获取需要登录态的平台字幕将优先使用该凭据。" })
    } catch (error) {
      setMessage({
        type: "err",
        text: error instanceof Error ? error.message : "保存失败，请检查输入格式。",
      })
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    setClearing(true)
    setMessage(null)
    try {
      const updated = await mediaApi.deleteBilibiliCredential()
      setStatus(updated)
      setMessage({ type: "ok", text: "已清除当前账号保存的 B 站 SESSDATA。" })
    } catch (error) {
      setMessage({
        type: "err",
        text: error instanceof Error ? error.message : "清除失败，请稍后重试。",
      })
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <section className="rounded-xl border border-border/80 bg-card p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
              <CaptionsIcon className="size-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">B 站平台字幕 Cookie（可选 SESSDATA）</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                部分 B 站视频的 AI / 官方字幕接口要求登录态（need_login_subtitle）。填入你自己的浏览器 Cookie 中的{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">SESSDATA</code>{" "}
                后可直接秒抓平台字幕，无需下载音轨识别。
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2.5 text-xs">
          {loading ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              正在读取配置状态...
            </span>
          ) : status?.configured ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2Icon className="size-3.5" />
                当前账号已配置（尾号 {status.maskedTail || "****"}）
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleClear()}
                disabled={clearing}
                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              >
                {clearing ? <Loader2Icon className="size-3.5 animate-spin" /> : <Trash2Icon className="size-3.5" />}
                <span className="ml-1">清除</span>
              </Button>
            </div>
          ) : (
            <span className="text-muted-foreground">
              当前账号未单独配置
              {status?.hasServerDefault ? "（将回退使用服务端默认环境变量）" : "（未配置时仍可自动回退纯音轨语音识别）"}
            </span>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="bilibili-sessdata" className="text-xs font-medium text-foreground">
              {status?.configured ? "更新 SESSDATA" : "填入 SESSDATA"}
            </label>
            <Input
              id="bilibili-sessdata"
              type="password"
              value={sessdataInput}
              onChange={(e) => setSessdataInput(e.target.value)}
              placeholder="粘贴浏览器 Cookies 中的 SESSDATA 值..."
              autoComplete="off"
              disabled={saving}
            />
          </div>

          {message && (
            <p className={`text-xs ${message.type === "ok" ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
              {message.text}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheckIcon className="size-3.5 shrink-0" />
              服务端采用 AES-GCM 加密落库，不向前端回传明文、不写入任务日志。
            </span>
            <Button type="submit" size="sm" disabled={saving || !sessdataInput.trim()}>
              {saving && <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />}
              {saving ? "保存中" : "加密保存"}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-border/80 bg-card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
            <RadioIcon className="size-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground">本机无框播放伴侣（A2 回环流代理）</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              启动 <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">media-worker</code> 后，本机{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">127.0.0.1</code> 端口会将外部视频流直接透传给 LexiFlow 原生播放器，彻底隐藏第三方播放框并解锁 B 站精听循环。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3.5 py-2.5 text-xs">
          {probingCompanion ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              正在检测本机流媒体伴侣...
            </span>
          ) : companionStatus?.online ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2Icon className="size-3.5" />
              伴侣在线（{companionStatus.baseUrl} · v{companionStatus.version}）
            </span>
          ) : (
            <span className="text-muted-foreground">
              未检测到本机伴侣（{companionStatus?.baseUrl || companionUrl}）— 请在本地启动 <code className="font-mono">worker.py</code> 或 <code className="font-mono">local_stream_proxy.py</code>
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void probeCompanion(companionUrl)}
            disabled={probingCompanion}
            className="h-7 px-2 text-xs"
          >
            <RefreshCwIcon className={`mr-1 size-3.5 ${probingCompanion ? "animate-spin" : ""}`} />
            重新检测
          </Button>
        </div>

        <form onSubmit={handleSaveCompanionUrl} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="stream-companion-url" className="text-xs font-medium text-foreground">
              本机回环地址（仅限 127.0.0.1 / localhost）
            </label>
            <Input
              id="stream-companion-url"
              type="text"
              value={companionUrl}
              onChange={(e) => setCompanionUrl(e.target.value)}
              placeholder={DEFAULT_STREAM_COMPANION_URL}
            />
          </div>
          <Button type="submit" size="sm" variant="outline" disabled={probingCompanion}>
            保存并检测
          </Button>
        </form>
      </section>
    </div>
  )
}
