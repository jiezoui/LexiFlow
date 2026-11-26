"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

interface AuthFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  id: string
  label: React.ReactNode
  icon: React.ReactNode
  rightElement?: React.ReactNode
  hint?: React.ReactNode
  hasError?: boolean
}

export const AuthField = React.forwardRef<HTMLInputElement, AuthFieldProps>(
  ({ id, label, icon, rightElement, hint, hasError, className, ...props }, ref) => {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id} className="text-sm font-medium text-foreground">
            {label}
          </label>
          {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
        </div>
        <div className="relative">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
            {icon}
          </span>
          <input
            ref={ref}
            id={id}
            className={cn(
              "h-11 w-full rounded-xl border bg-background pl-10 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground/55 focus:border-primary focus:ring-2 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60",
              rightElement ? "pr-11" : "pr-3.5",
              hasError ? "border-destructive/70 focus:border-destructive focus:ring-destructive/10" : "border-border/80",
              className
            )}
            {...props}
          />
          {rightElement}
        </div>
      </div>
    )
  }
)

AuthField.displayName = "AuthField"
