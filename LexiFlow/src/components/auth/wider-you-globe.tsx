"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ORBITAL_WORDS,
  WiderYouGlobeCanvas,
  type WiderYouGlobeInteraction,
} from "./wider-you-globe-canvas";
import styles from "./wider-you-globe.module.css";

export interface WiderYouGlobeProps {
  className?: string;
  isTyping?: boolean;
  isPrivacyActive?: boolean;
}

export const WiderYouGlobe: React.FC<WiderYouGlobeProps> = ({
  className,
  isTyping = false,
  isPrivacyActive = false,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const centerCopyRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Array<HTMLDivElement | null>>([]);
  const interactionRef = useRef<WiderYouGlobeInteraction>({
    hoveredWordIdx: -1,
    targetRotX: 0,
    targetRotY: 0,
    dragRotX: 0,
    dragRotY: 0,
    isTyping,
    isPrivacyActive,
  });
  const dragSessionRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
  }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const [activeWordIdx, setActiveWordIdx] = useState<number>(-1);

  useEffect(() => {
    interactionRef.current.isTyping = isTyping;
    interactionRef.current.isPrivacyActive = isPrivacyActive;
  }, [isTyping, isPrivacyActive]);

  const setHoveredWord = useCallback((idx: number) => {
    interactionRef.current.hoveredWordIdx = idx;
    setActiveWordIdx(idx);
  }, []);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;

      if (dragSessionRef.current.active) {
        const dx = e.clientX - dragSessionRef.current.lastX;
        const dy = e.clientY - dragSessionRef.current.lastY;
        dragSessionRef.current.lastX = e.clientX;
        dragSessionRef.current.lastY = e.clientY;
        interactionRef.current.dragRotY += dx * 0.0055;
        interactionRef.current.dragRotX = Math.max(
          -0.85,
          Math.min(0.85, interactionRef.current.dragRotX + dy * 0.0055)
        );
        return;
      }

      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) return;

      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      interactionRef.current.targetRotY = nx * 0.14;
      interactionRef.current.targetRotX = ny * 0.09;
    };

    const handlePointerUp = () => {
      dragSessionRef.current.active = false;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  return (
    <div
      ref={stageRef}
      className={`${styles.stage}${className ? ` ${className}` : ""}`}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest("[data-orbital-word]") || target?.closest("button")) {
          return;
        }
        dragSessionRef.current.active = true;
        dragSessionRef.current.lastX = e.clientX;
        dragSessionRef.current.lastY = e.clientY;
      }}
      onPointerLeave={() => {
        if (!dragSessionRef.current.active) {
          interactionRef.current.targetRotX = 0;
          interactionRef.current.targetRotY = 0;
        }
      }}
      onClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (!target?.closest("[data-orbital-word]")) {
          setHoveredWord(-1);
        }
      }}
      onDoubleClick={() => {
        interactionRef.current.dragRotX = 0;
        interactionRef.current.dragRotY = 0;
        interactionRef.current.targetRotX = 0;
        interactionRef.current.targetRotY = 0;
      }}
    >
      <div className={styles.ambientVignette} aria-hidden="true" />

      <WiderYouGlobeCanvas
        stageRef={stageRef}
        centerCopyRef={centerCopyRef}
        wordRefs={wordRefs}
        interactionRef={interactionRef}
      />

      <div ref={centerCopyRef} className={styles.centerCopy} aria-hidden="true">
        <span>Words</span>
        <span>Create</span>
        <span>A Wider You.</span>
      </div>

      <div className={styles.wordLayer}>
        {ORBITAL_WORDS.map((item, idx) => {
          const isActive = activeWordIdx === idx;
          return (
            <div
              key={item.word}
              ref={(el) => {
                wordRefs.current[idx] = el;
              }}
              data-orbital-word="true"
              role="button"
              tabIndex={0}
              aria-label={`${item.word} ${item.phonetic} ${item.meaning}`}
              className={`${styles.orbitalWord}${isActive ? ` ${styles.orbitalWordActive}` : ""}`}
              onMouseEnter={() => setHoveredWord(idx)}
              onMouseLeave={() => {
                if (interactionRef.current.hoveredWordIdx === idx) {
                  setHoveredWord(-1);
                }
              }}
              onFocus={() => setHoveredWord(idx)}
              onBlur={() => {
                if (interactionRef.current.hoveredWordIdx === idx) {
                  setHoveredWord(-1);
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                setHoveredWord(activeWordIdx === idx ? -1 : idx);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setHoveredWord(activeWordIdx === idx ? -1 : idx);
                }
              }}
            >
              {item.word}
              <div className={styles.wordTooltip}>
                <span className={styles.phonetic}>{item.phonetic}</span>
                {item.meaning}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
