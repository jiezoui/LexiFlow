"use client"

import { AnimatePresence, motion } from "motion/react"

export interface CapsuleQueueItem {
  cardId: number
  lemma: string
  pos?: string
  definitionCn: string
  source?: string
  mediaTitle?: string | null
}

interface CapsuleProgressRailProps {
  items: CapsuleQueueItem[]
  currentIndex: number
  completedCardIds: number[]
  onJumpTo: (index: number) => void
}

function sourceLabel(source?: string, mediaTitle?: string | null): string {
  if (mediaTitle) return mediaTitle
  if (source === "VIDEO") return "视频精听"
  if (source === "READING") return "外刊阅读"
  if (source === "WORDBOOK") return "词书计划"
  if (source === "MANUAL") return "手动收藏"
  return "生词本"
}

export function CapsuleProgressRail({
  items,
  currentIndex,
  completedCardIds,
  onJumpTo,
}: CapsuleProgressRailProps) {
  const completedSet = new Set(completedCardIds)
  const remaining = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !completedSet.has(item.cardId))

  return (
    <div
      aria-label="本轮待学单词胶囊进度条"
      className="flex h-9 w-full items-center gap-2 overflow-hidden rounded-xl border border-border/70 bg-card/60 px-2.5 backdrop-blur-xs"
    >
      <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
        余 {remaining.length}/{items.length}
      </span>

      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {remaining.length === 0 ? (
          <span className="text-[11px] text-muted-foreground">
            本轮队列已全部完成
          </span>
        ) : (
          <AnimatePresence initial={false} mode="popLayout">
            {remaining.map(({ item, index }) => {
              const isCurrent = index === currentIndex
              const tip = `${item.lemma}${item.pos ? ` (${item.pos})` : ""} · ${item.definitionCn} · ${sourceLabel(item.source, item.mediaTitle)}`

              return (
                <motion.button
                  key={item.cardId}
                  layout
                  type="button"
                  title={tip}
                  initial={{ opacity: 0, scale: 0.9, x: 14 }}
                  animate={{ opacity: 1, scale: 1, x: 0 }}
                  exit={{ opacity: 0, scale: 0.85, x: -24 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                  onClick={() => onJumpTo(index)}
                  className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap ${
                    isCurrent
                      ? "bg-foreground font-semibold text-background shadow-2xs"
                      : "border border-border/80 bg-background/80 text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                  }`}
                >
                  {isCurrent && (
                    <span className="size-1.5 rounded-full bg-primary animate-pulse" />
                  )}
                  <span>{item.lemma}</span>
                </motion.button>
              )
            })}
          </AnimatePresence>
        )}
      </div>
    </div>
  )
}
