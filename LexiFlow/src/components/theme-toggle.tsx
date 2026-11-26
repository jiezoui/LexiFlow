"use client"

import { useSyncExternalStore } from "react"
import { useTheme } from "next-themes"
import { PixelToggle } from "@/components/leibox/pixel-toggle/PixelToggle"

const subscribeToMount = () => () => {}
const toggleSize = "h-[46px] w-[50px] shrink-0"

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(subscribeToMount, () => true, () => false)

  if (!mounted || !resolvedTheme) return <div className={toggleSize} aria-hidden="true" />

  return (
    <PixelToggle
      className={toggleSize}
      options={{
        checked: resolvedTheme !== "dark",
        onCheckedChange: (isDay) => setTheme(isDay ? "light" : "dark"),
        embedded: true,
        stationary: true,
      }}
    />
  )
}
