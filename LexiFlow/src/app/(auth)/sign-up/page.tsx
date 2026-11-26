"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  AtSignIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  LockIcon,
  MailIcon,
  UserIcon,
} from "lucide-react"
import { AuthField } from "@/components/login/auth-field"
import { useAuthVisual } from "@/components/login/auth-shell"
import { authApi, setToken } from "@/lib/api-client"

const subscribeToClient = () => () => {}
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,30}$/

export default function SignUpPage() {
  const router = useRouter()
  const isReady = React.useSyncExternalStore(subscribeToClient, () => true, () => false)
  const { setIsTyping, setIsPrivacyActive } = useAuthVisual()

  const [showPassword, setShowPassword] = React.useState(false)
  const [nickname, setNickname] = React.useState("")
  const [username, setUsername] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [isLoading, setIsLoading] = React.useState(false)
  const [isSuccess, setIsSuccess] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setIsPrivacyActive(password.length > 0 && !showPassword)
  }, [password, showPassword, setIsPrivacyActive])

  React.useEffect(() => {
    return () => {
      setIsTyping(false)
      setIsPrivacyActive(false)
    }
  }, [setIsTyping, setIsPrivacyActive])

  const trimmedUsername = username.trim()
  const isUsernameInvalid = trimmedUsername.length > 0 && !USERNAME_PATTERN.test(trimmedUsername)
  const isPasswordShort = password.length > 0 && password.length < 6

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)

    if (!USERNAME_PATTERN.test(trimmedUsername)) {
      setError("用户名需为 3-30 位的字母、数字或下划线")
      return
    }
    if (password.length < 6) {
      setError("密码长度不少于 6 位")
      return
    }

    setIsLoading(true)
    try {
      await authApi.register({
        username: trimmedUsername,
        email: email.trim(),
        password,
        nickname: nickname.trim() || undefined,
      })

      // 注册成功后自动换取令牌直达工作台，失败则携带账号回跳登录页
      try {
        const loginRes = await authApi.login(trimmedUsername, password)
        setToken(loginRes.token)
        setIsSuccess(true)
        setTimeout(() => {
          router.replace("/dashboard")
        }, 320)
      } catch {
        setIsSuccess(true)
        setTimeout(() => {
          router.replace(`/sign-in?account=${encodeURIComponent(trimmedUsername)}`)
        }, 450)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败，请稍后重试")
      setIsLoading(false)
    }
  }

  return (
    <div className="space-y-7">
      {/* 标题与引导 */}
      <div className="space-y-2">
        <div className="inline-flex items-center rounded-full border border-border/70 bg-muted/60 px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
          CREATE ACCOUNT
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          创建研习账号
        </h1>
        <p className="text-sm text-muted-foreground">
          建号即开通 FSRS 记忆调度，生词本与多模态语料库随账号同步。
        </p>
      </div>

      {/* 注册表单 */}
      <form method="post" onSubmit={handleSubmit} className="space-y-4">
        <AuthField
          id="nickname"
          name="nickname"
          type="text"
          autoComplete="nickname"
          disabled={!isReady || isLoading || isSuccess}
          label="昵称"
          hint="可选"
          placeholder="显示在工作台的名字"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          icon={<UserIcon className="size-4" />}
        />

        <AuthField
          id="username"
          name="username"
          type="text"
          autoComplete="username"
          disabled={!isReady || isLoading || isSuccess}
          label="用户名"
          hint={
            isUsernameInvalid ? (
              <span className="text-destructive">3-30 位字母/数字/下划线</span>
            ) : (
              "用于登录与唯一标识"
            )
          }
          placeholder="例如 alex_chen"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          hasError={isUsernameInvalid}
          icon={<AtSignIcon className="size-4" />}
          required
        />

        <AuthField
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          disabled={!isReady || isLoading || isSuccess}
          label="邮箱"
          placeholder="name@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          icon={<MailIcon className="size-4" />}
          required
        />

        <AuthField
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          disabled={!isReady || isLoading || isSuccess}
          label="密码"
          hint={
            isPasswordShort ? (
              <span className="text-destructive">至少 6 位（还差 {6 - password.length} 位）</span>
            ) : (
              "至少 6 位"
            )
          }
          placeholder="设置登录密码"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setIsTyping(true)}
          onBlur={() => setIsTyping(false)}
          hasError={isPasswordShort}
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
              <span>正在创建账号…</span>
            </>
          ) : isSuccess ? (
            <>
              <CheckIcon className="size-4" />
              <span>创建成功，正在进入工作台…</span>
            </>
          ) : (
            <>
              <span>创建账号并开始</span>
              <ArrowRightIcon className="size-4" />
            </>
          )}
        </button>
      </form>

      {/* 登录切换 */}
      <div className="border-t border-border/70 pt-6 text-center text-sm text-muted-foreground">
        已经有账号了？{" "}
        <Link
          href="/sign-in"
          className="font-semibold text-foreground underline-offset-4 transition-colors hover:underline"
        >
          直接登入
        </Link>
      </div>
    </div>
  )
}
