"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  LockIcon,
  MailIcon,
} from "lucide-react"
import { AuthField } from "@/components/login/auth-field"
import { useAuthVisual } from "@/components/login/auth-shell"
import { authApi, clearToken, getToken, setToken } from "@/lib/api-client"

const subscribeToClient = () => () => {}

function resolveSafeRedirect(): string {
  if (typeof window === "undefined") return "/dashboard"
  const raw = new URLSearchParams(window.location.search).get("redirect")
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) {
    return raw
  }
  return "/dashboard"
}

export default function SignInPage() {
  const router = useRouter()
  const isReady = React.useSyncExternalStore(subscribeToClient, () => true, () => false)
  const { setIsTyping, setIsPrivacyActive } = useAuthVisual()

  const [showPassword, setShowPassword] = React.useState(false)
  const [account, setAccount] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [isLoading, setIsLoading] = React.useState(false)
  const [isSuccess, setIsSuccess] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  // 支持从注册回跳预填账号，并在已有有效 Token 时自动进入工作台
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const prefill = params.get("account")
    if (prefill) {
      setAccount(prefill)
    }

    const existingToken = getToken()
    if (!existingToken) return

    let cancelled = false
    void authApi
      .getMe()
      .then(() => {
        if (!cancelled) {
          router.replace(resolveSafeRedirect())
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearToken()
        }
      })

    return () => {
      cancelled = true
    }
  }, [router])

  React.useEffect(() => {
    setIsPrivacyActive(password.length > 0 && !showPassword)
  }, [password, showPassword, setIsPrivacyActive])

  React.useEffect(() => {
    return () => {
      setIsTyping(false)
      setIsPrivacyActive(false)
    }
  }, [setIsTyping, setIsPrivacyActive])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const trimmedAccount = account.trim()
    if (!trimmedAccount || !password) {
      setError("请输入账号和密码")
      return
    }

    setError(null)
    setIsLoading(true)

    try {
      const result = await authApi.login(trimmedAccount, password)
      setToken(result.token)
      setIsSuccess(true)
      const target = resolveSafeRedirect()
      setTimeout(() => {
        router.replace(target)
      }, 280)
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法连接服务，请稍后重试")
      setIsLoading(false)
    }
  }

  return (
    <div className="space-y-8">
      {/* 标题与引导 */}
      <div className="space-y-2">
        <div className="inline-flex items-center rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          SIGN IN
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          登录语脉工作台
        </h1>
        <p className="text-sm text-muted-foreground">
          使用用户名或注册邮箱继续今日 FSRS 记忆与语境研习。
        </p>
      </div>

      {/* 登录表单 */}
      <form method="post" onSubmit={handleSubmit} className="space-y-4">
        <AuthField
          id="account"
          name="account"
          type="text"
          autoComplete="username"
          autoFocus
          disabled={!isReady || isLoading || isSuccess}
          label="账号"
          placeholder="用户名或 name@example.com"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          hasError={Boolean(error)}
          icon={<MailIcon className="size-4" />}
          required
        />

        <AuthField
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          disabled={!isReady || isLoading || isSuccess}
          label="密码"
          placeholder="请输入登录密码"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          hasError={Boolean(error)}
          icon={<LockIcon className="size-4" />}
          required
          rightElement={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {showPassword ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
            </button>
          }
        />

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-sm text-destructive"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={!isReady || isLoading || isSuccess}
          className="mt-2 inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-all hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-65"
        >
          {isLoading ? (
            <>
              <Loader2Icon className="size-4 animate-spin" />
              <span>正在验证凭据…</span>
            </>
          ) : isSuccess ? (
            <>
              <CheckIcon className="size-4" />
              <span>登入成功，正在进入…</span>
            </>
          ) : (
            <>
              <span>登入工作台</span>
              <ArrowRightIcon className="size-4" />
            </>
          )}
        </button>
      </form>

      {/* 注册切换 */}
      <div className="border-t border-border/70 pt-6 text-center text-sm text-muted-foreground">
        还没有账号？{" "}
        <Link
          href="/sign-up"
          className="font-semibold text-foreground underline-offset-4 transition-colors hover:underline"
        >
          创建新账号
        </Link>
      </div>
    </div>
  )
}
