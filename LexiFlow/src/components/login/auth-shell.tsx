"use client"

import * as React from "react"
import Image from "next/image"
import { ShieldCheckIcon } from "lucide-react"
import { WiderYouGlobe } from "@/components/auth/wider-you-globe"

interface AuthVisualContextValue {
  setIsTyping: (typing: boolean) => void
  setIsPrivacyActive: (active: boolean) => void
}

const AuthVisualContext = React.createContext<AuthVisualContextValue | null>(null)

export function useAuthVisual() {
  const ctx = React.useContext(AuthVisualContext)
  return React.useMemo(
    () =>
      ctx ?? {
        setIsTyping: () => {},
        setIsPrivacyActive: () => {},
      },
    [ctx]
  )
}

/**
 * 认证路由共用外壳：
 * 左侧 3D 词云球保留在布局层，/sign-in 与 /sign-up 切换时不卸载、不重绘，
 * 右侧固定浅色作用域 (.auth-light)，确保与全局明暗模式隔离。
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  const [isTyping, setIsTyping] = React.useState(false)
  const [isPrivacyActive, setIsPrivacyActive] = React.useState(false)

  const contextValue = React.useMemo(
    () => ({ setIsTyping, setIsPrivacyActive }),
    []
  )

  return (
    <AuthVisualContext.Provider value={contextValue}>
      <div className="grid min-h-svh bg-white lg:grid-cols-[6fr_4fr]">
        {/* ── 左侧：纯享 3D 语境字母球展示区 ── */}
        <aside className="relative hidden overflow-hidden bg-black lg:block">
          <div className="absolute inset-0">
            <WiderYouGlobe
              isTyping={isTyping}
              isPrivacyActive={isPrivacyActive}
            />
          </div>
        </aside>

        {/* ── 右侧：固定浅色表单区 ── */}
        <main className="auth-light flex flex-col justify-between bg-background px-6 py-10 text-foreground sm:px-10">
          {/* 移动端品牌栏 */}
          <div className="flex items-center justify-center lg:hidden">
            <div className="inline-flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-background">
                <Image
                  src="/logo.png"
                  alt="LexiFlow Logo"
                  width={36}
                  height={36}
                  className="size-full object-cover"
                />
              </div>
              <span className="text-base font-bold tracking-tight text-foreground">
                语脉 · LexiFlow
              </span>
            </div>
          </div>

          <div className="mx-auto my-auto w-full max-w-[390px] py-8">
            {children}
          </div>

          <footer className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground/70">
            <ShieldCheckIcon className="size-3.5 shrink-0" />
            <span>凭据全程经后端安全校验与加密存储</span>
          </footer>
        </main>
      </div>
    </AuthVisualContext.Provider>
  )
}
