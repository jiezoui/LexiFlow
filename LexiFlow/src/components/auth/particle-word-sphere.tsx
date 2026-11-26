"use client"

import React, { useEffect, useRef, useCallback } from "react"

export interface ParticleWordSphereProps {
  className?: string
  heroWord?: string
  density?: number
  /** 表单输入时词云进入更沉稳的聚焦节奏 */
  isTyping?: boolean
  /** 密码输入隐私态（密码隐藏中）时，粒子微弱收敛 */
  isPrivacyActive?: boolean
}

interface VocabItem {
  w: string
  tier: "hero" | "huge" | "large" | "mid" | "micro"
}

const VOCAB_DATABASE: VocabItem[] = [
  // Core Front Anchors
  { w: "context", tier: "huge" },
  { w: "fluency", tier: "huge" },
  { w: "immersion", tier: "huge" },
  { w: "retrieval", tier: "huge" },
  { w: "cadence", tier: "huge" },

  // Primary LexiFlow Concepts
  { w: "prosody", tier: "large" },
  { w: "eloquent", tier: "large" },
  { w: "nuance", tier: "large" },
  { w: "shadowing", tier: "large" },
  { w: "retention", tier: "large" },
  { w: "FSRS", tier: "large" },
  { w: "resonance", tier: "large" },
  { w: "lexicon", tier: "large" },
  { w: "articulate", tier: "large" },
  { w: "cognition", tier: "large" },
  { w: "intuition", tier: "large" },
  { w: "comprehend", tier: "large" },
  { w: "acoustic", tier: "large" },
  { w: "synthesis", tier: "large" },
  { w: "precision", tier: "large" },
  { w: "discern", tier: "large" },
  { w: "perceive", tier: "large" },
  { w: "transcend", tier: "large" },

  // Academic & Editorial Lexicon
  { w: "ephemeral", tier: "mid" },
  { w: "serendipity", tier: "mid" },
  { w: "neuroplasticity", tier: "mid" },
  { w: "ubiquitous", tier: "mid" },
  { w: "equilibrium", tier: "mid" },
  { w: "catalyst", tier: "mid" },
  { w: "lucid", tier: "mid" },
  { w: "paradigm", tier: "mid" },
  { w: "trajectory", tier: "mid" },
  { w: "mnemonic", tier: "mid" },
  { w: "polyglot", tier: "mid" },
  { w: "vernacular", tier: "mid" },
  { w: "perception", tier: "mid" },
  { w: "waveform", tier: "mid" },
  { w: "stability", tier: "mid" },
  { w: "difficulty", tier: "mid" },
  { w: "half-life", tier: "mid" },
  { w: "collocation", tier: "mid" },
  { w: "semantics", tier: "mid" },
  { w: "syntax", tier: "mid" },
  { w: "inflection", tier: "mid" },
  { w: "subtlety", tier: "mid" },
  { w: "inference", tier: "mid" },
  { w: "discourse", tier: "mid" },
  { w: "rhetoric", tier: "mid" },
  { w: "idiomatic", tier: "mid" },
  { w: "clarity", tier: "mid" },
  { w: "coherence", tier: "mid" },
  { w: "momentum", tier: "mid" },

  // Phonetics & Memory Telemetry
  { w: "/æ/", tier: "micro" },
  { w: "/ə/", tier: "micro" },
  { w: "/θ/", tier: "micro" },
  { w: "/ð/", tier: "micro" },
  { w: "/ŋ/", tier: "micro" },
  { w: "/ʃ/", tier: "micro" },
  { w: "/ˈrɪðəm/", tier: "micro" },
  { w: "FSRS-5", tier: "micro" },
  { w: "R=e^(-t/S)", tier: "micro" },
  { w: "interval", tier: "micro" },
  { w: "synapse", tier: "micro" },
  { w: "pitch", tier: "micro" },
  { w: "timbre", tier: "micro" },
  { w: "λ", tier: "micro" },
  { w: "Δt", tier: "micro" },
  { w: "Hz", tier: "micro" },
]

// Deterministic PRNG so sphere structure stays balanced across renders
function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class SphereWordNode {
  data: VocabItem
  text: string
  isFixedHero: boolean
  phi: number
  theta: number
  radialRatio: number
  baseSize: number
  weight: string
  tilt: number
  isMonospace: boolean

  x = 0
  y = 0
  z = 0
  screenX = 0
  screenY = 0
  scale = 1
  cosAngle = 1
  squashX = 1
  contourAngle = 0

  constructor(
    data: VocabItem,
    phi: number,
    theta: number,
    radialRatio: number,
    rand: () => number,
    isFixedHero = false,
    heroLabel = "LexiFlow"
  ) {
    this.data = data
    this.text = isFixedHero ? heroLabel : data.w
    this.isFixedHero = isFixedHero
    this.phi = phi
    this.theta = theta
    this.radialRatio = radialRatio
    this.isMonospace = data.tier === "micro"

    if (this.isFixedHero || data.tier === "hero") {
      this.baseSize = 46
      this.weight = "800"
      this.tilt = 0
    } else if (data.tier === "huge") {
      this.baseSize = 24 + Math.floor(rand() * 10)
      this.weight = "700"
      this.tilt = (rand() - 0.5) * 0.26
    } else if (data.tier === "large") {
      this.baseSize = 15 + Math.floor(rand() * 8)
      this.weight = "600"
      this.tilt = (rand() - 0.5) * 0.22
    } else if (data.tier === "mid") {
      this.baseSize = 11 + Math.floor(rand() * 5)
      this.weight = rand() < 0.5 ? "600" : "500"
      this.tilt = (rand() - 0.5) * 0.18
    } else {
      this.baseSize = 9 + Math.floor(rand() * 3)
      this.weight = "400"
      this.tilt = (rand() - 0.5) * 0.14
    }
  }

  update(
    cosX: number,
    sinX: number,
    cosY: number,
    sinY: number,
    nominalRadius: number,
    fov: number,
    cameraZ: number,
    cx: number,
    cy: number
  ) {
    const r = nominalRadius * this.radialRatio

    const sinPhi = Math.sin(this.phi)
    const x0 = r * Math.cos(this.theta) * sinPhi
    const y0 = r * Math.sin(this.theta) * sinPhi
    const z0 = r * Math.cos(this.phi)

    const x1 = x0 * cosY - z0 * sinY
    const z1 = x0 * sinY + z0 * cosY

    const y2 = y0 * cosX - z1 * sinX
    const z2 = y0 * sinX + z1 * cosX

    this.x = x1
    this.y = y2
    this.z = z2

    const zDist = z2 + cameraZ
    this.scale = fov / (fov + zDist)
    this.screenX = cx + x1 * this.scale
    this.screenY = cy + y2 * this.scale

    const cosView = z2 / r
    this.cosAngle = cosView

    this.squashX = Math.max(0.28, Math.min(1.0, 0.34 + 0.66 * Math.abs(cosView)))

    const distNorm = Math.min(1.0, Math.hypot(x1, y2) / nominalRadius)
    if (distNorm > 0.38 && !this.isFixedHero) {
      const radialAngle = Math.atan2(y2, x1)
      this.contourAngle = Math.sin(radialAngle * 2) * 0.22 * Math.pow(distNorm, 1.8)
    } else {
      this.contourAngle = 0
    }
  }
}

class FloatingDust {
  x0 = 0
  y0 = 0
  z0 = 0
  size = 1.6
  alpha = 0.35
  phase = 0

  constructor(baseRadius: number, rand: () => number) {
    const r = baseRadius * (1.1 + rand() * 0.48)
    const theta = rand() * Math.PI * 2
    const phi = Math.acos(rand() * 2 - 1)

    this.x0 = r * Math.sin(phi) * Math.cos(theta)
    this.y0 = r * Math.sin(phi) * Math.sin(theta)
    this.z0 = r * Math.cos(phi)
    this.size = 1.0 + rand() * 1.8
    this.alpha = 0.18 + rand() * 0.45
    this.phase = rand() * Math.PI * 2
  }

  render(
    ctx: CanvasRenderingContext2D,
    cosX: number,
    sinX: number,
    cosY: number,
    sinY: number,
    fov: number,
    cameraZ: number,
    cx: number,
    cy: number,
    timeSec: number
  ) {
    const x1 = this.x0 * cosY - this.z0 * sinY
    const z1 = this.x0 * sinY + this.z0 * cosY
    const y2 = this.y0 * cosX - z1 * sinX
    const z2 = this.y0 * sinX + z1 * cosX

    const zDist = z2 + cameraZ
    if (zDist < 30) return

    const scale = fov / (fov + zDist)
    const sx = cx + x1 * scale
    const sy = cy + y2 * scale
    const twinkle = 0.72 + 0.28 * Math.sin(timeSec * 1.1 + this.phase)

    ctx.fillStyle = `rgba(244, 244, 245, ${(this.alpha * twinkle).toFixed(3)})`
    ctx.beginPath()
    ctx.arc(sx, sy, this.size * scale, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function ParticleWordSphere({
  className = "",
  heroWord = "LexiFlow",
  density = 520,
  isTyping = false,
  isPrivacyActive = false,
}: ParticleWordSphereProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const nodesRef = useRef<SphereWordNode[]>([])
  const dustRef = useRef<FloatingDust[]>([])
  const interactionRef = useRef({
    hoverX: 0,
    hoverY: 0,
    isHovered: false,
    isDragging: false,
    lastPointerX: 0,
    lastPointerY: 0,
    velX: 0,
    velY: 0,
  })
  const stateRef = useRef({ isTyping, isPrivacyActive })

  useEffect(() => {
    stateRef.current = { isTyping, isPrivacyActive }
  }, [isTyping, isPrivacyActive])

  const buildSphere = useCallback(() => {
    const rand = mulberry32(42071)
    const nodes: SphereWordNode[] = []

    const pool: VocabItem[] = []
    while (pool.length < density + 60) {
      pool.push(...VOCAB_DATABASE)
    }

    // 1. Center Hero Anchor
    const heroData: VocabItem = { w: heroWord, tier: "hero" }
    nodes.push(new SphereWordNode(heroData, Math.PI / 2, 0, 1.03, rand, true, heroWord))

    // 2. Balanced Front Anchors
    const frontAnchors = [
      { w: "context", tier: "huge" as const, phi: Math.PI / 2 - 0.34, theta: 0.38, rRatio: 1.05 },
      { w: "fluency", tier: "huge" as const, phi: Math.PI / 2 - 0.42, theta: -0.22, rRatio: 1.01 },
      { w: "immersion", tier: "huge" as const, phi: Math.PI / 2 + 0.28, theta: -0.44, rRatio: 1.02 },
      { w: "retrieval", tier: "huge" as const, phi: Math.PI / 2 + 0.32, theta: 0.42, rRatio: 1.03 },
      { w: "cadence", tier: "huge" as const, phi: Math.PI / 2 - 0.08, theta: -0.62, rRatio: 0.99 },
      { w: "prosody", tier: "large" as const, phi: Math.PI / 2 + 0.14, theta: 0.72, rRatio: 1.01 },
      { w: "shadowing", tier: "large" as const, phi: Math.PI / 2 + 0.56, theta: 0.12, rRatio: 0.98 },
      { w: "FSRS", tier: "large" as const, phi: Math.PI / 2 - 0.58, theta: 0.14, rRatio: 1.0 },
      { w: "nuance", tier: "large" as const, phi: Math.PI / 2 - 0.22, theta: 0.78, rRatio: 0.97 },
      { w: "resonance", tier: "large" as const, phi: Math.PI / 2 + 0.52, theta: -0.24, rRatio: 0.99 },
    ]

    frontAnchors.forEach((anc) => {
      const matched = VOCAB_DATABASE.find(
        (w) => w.w.toLowerCase() === anc.w.toLowerCase()
      ) || { w: anc.w, tier: anc.tier }
      nodes.push(
        new SphereWordNode(matched, anc.phi, anc.theta, anc.rRatio, rand, false, heroWord)
      )
    })

    // 3. Fibonacci Spiral Distribution for remaining words
    const remainingCount = Math.max(0, density - nodes.length)
    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < remainingCount; i++) {
      const y = 1 - (2 * (i + 0.5)) / (remainingCount + 1)
      const phi = Math.acos(Math.max(-1, Math.min(1, y)))
      const theta = goldenAngle * i
      const rSpread = 0.88 + ((i * 13) % 24) / 100
      nodes.push(
        new SphereWordNode(pool[i % pool.length], phi, theta, rSpread, rand, false, heroWord)
      )
    }

    nodesRef.current = nodes
    dustRef.current = Array.from({ length: 72 }, () => new FloatingDust(240, rand))
  }, [heroWord, density])

  useEffect(() => {
    buildSphere()
  }, [buildSphere])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

    let animId = 0
    let width = 0
    let height = 0
    let cx = 0
    let cy = 0
    let dpr = 1
    let timeSec = 0
    let lastTime = performance.now()
    let rotY = 0
    let rotX = 0.08
    let orbitPhase = 0
    let radiusEase = 1.0

    const handleResize = () => {
      if (!canvas || !container) return
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = container.clientWidth
      height = container.clientHeight
      cx = width / 2
      cy = height / 2

      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    handleResize()
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(handleResize) : null
    resizeObserver?.observe(container)
    window.addEventListener("resize", handleResize)

    const FOV = 540
    const CAMERA_Z = 560

    function drawOrbitRing(
      baseRadius: number,
      rX: number,
      rY: number,
      tiltDeg: number,
      inclCos: number,
      inclSin: number,
      ringScale: number,
      isFront: boolean,
      phaseOffset: number
    ) {
      if (!ctx) return
      const ringRadius = baseRadius * ringScale
      const SEGMENTS = 140
      const tiltZ = tiltDeg * (Math.PI / 180)
      const cosTiltZ = Math.cos(tiltZ)
      const sinTiltZ = Math.sin(tiltZ)

      const cosY = Math.cos(rY * 0.78)
      const sinY = Math.sin(rY * 0.78)
      const cosX = Math.cos(rX * 0.78)
      const sinX = Math.sin(rX * 0.78)

      const pts: { sx: number; sy: number; z3: number }[] = []
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = (i / SEGMENTS) * Math.PI * 2
        const u = ringRadius * Math.cos(t)
        const v = ringRadius * Math.sin(t)

        const rx0 = u
        const ry0 = v * inclCos
        const rz0 = v * inclSin

        const rx1 = rx0 * cosTiltZ - ry0 * sinTiltZ
        const ry1 = rx0 * sinTiltZ + ry0 * cosTiltZ
        const rz1 = rz0

        const x2 = rx1 * cosY - rz1 * sinY
        const z2 = rx1 * sinY + rz1 * cosY

        const y3 = ry1 * cosX - z2 * sinX
        const z3 = ry1 * sinX + z2 * cosX

        const zDist = z3 + CAMERA_Z
        const scale = FOV / (FOV + zDist)
        pts.push({
          sx: cx + x2 * scale,
          sy: cy + y3 * scale,
          z3,
        })
      }

      ctx.beginPath()
      let started = false
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        const matches = isFront ? p.z3 >= 0 : p.z3 < 0
        if (matches) {
          if (!started) {
            ctx.moveTo(p.sx, p.sy)
            started = true
          } else {
            ctx.lineTo(p.sx, p.sy)
          }
        } else {
          started = false
        }
      }

      if (isFront) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.52)"
        ctx.lineWidth = 1.15
        ctx.stroke()

        // Traveling pulse nodes along the front arc
        const photonCount = 2
        for (let p = 0; p < photonCount; p++) {
          const phase = (orbitPhase + phaseOffset + (p / photonCount) * Math.PI * 2) % (Math.PI * 2)
          const idx = Math.floor((phase / (Math.PI * 2)) * SEGMENTS)
          const pt = pts[idx]
          if (pt && pt.z3 >= 0) {
            ctx.fillStyle = "rgba(255, 255, 255, 0.26)"
            ctx.beginPath()
            ctx.arc(pt.sx, pt.sy, 5.2, 0, Math.PI * 2)
            ctx.fill()

            ctx.fillStyle = "#ffffff"
            ctx.beginPath()
            ctx.arc(pt.sx, pt.sy, 2.0, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      } else {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.12)"
        ctx.lineWidth = 0.85
        ctx.stroke()
      }
    }

    const renderFrame = (now: number) => {
      const delta = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      if (!prefersReducedMotion) {
        timeSec += delta
      }

      const inter = interactionRef.current
      const { isTyping: typing, isPrivacyActive: privacy } = stateRef.current

      // Target radius contracts subtly when typing a hidden password
      const targetRadiusEase = privacy ? 0.95 : typing ? 0.985 : 1.0
      radiusEase += (targetRadiusEase - radiusEase) * 0.08

      // Smooth auto rotation + inertial drag velocity + gentle hover drift
      const baseAutoSpeed = typing ? 0.09 : 0.16
      if (!prefersReducedMotion && !inter.isDragging) {
        rotY += (baseAutoSpeed + inter.velX) * delta
        rotX += inter.velY * delta
      }

      // Exponential damping on inertia
      inter.velX *= Math.pow(0.08, delta)
      inter.velY *= Math.pow(0.08, delta)

      const targetTiltX = 0.08 + (inter.isHovered ? inter.hoverY * 0.14 : Math.sin(timeSec * 0.32) * 0.05)
      if (!inter.isDragging) {
        rotX += (targetTiltX - rotX) * 0.05
      }
      rotX = Math.max(-0.55, Math.min(0.55, rotX))

      if (!prefersReducedMotion) {
        orbitPhase += delta * (typing ? 0.42 : 0.65)
      }

      ctx.clearRect(0, 0, width, height)

      const baseRadius = Math.min(width, height) * (width < 640 ? 0.43 : 0.41) * radiusEase

      // Soft monochrome radial core glow
      const ambientGlow = ctx.createRadialGradient(cx, cy, baseRadius * 0.12, cx, cy, baseRadius * 1.38)
      ambientGlow.addColorStop(0, "rgba(255, 255, 255, 0.08)")
      ambientGlow.addColorStop(0.45, "rgba(161, 161, 170, 0.03)")
      ambientGlow.addColorStop(1, "transparent")
      ctx.fillStyle = ambientGlow
      ctx.beginPath()
      ctx.arc(cx, cy, baseRadius * 1.38, 0, Math.PI * 2)
      ctx.fill()

      const cosY = Math.cos(rotY)
      const sinY = Math.sin(rotY)
      const cosX = Math.cos(rotX)
      const sinX = Math.sin(rotX)

      const nodes = nodesRef.current
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].update(cosX, sinX, cosY, sinY, baseRadius, FOV, CAMERA_Z, cx, cy)
      }
      nodes.sort((a, b) => a.z - b.z)

      // 1. Back Orbital Rings
      drawOrbitRing(baseRadius, rotX, rotY, -22, 0.30, 0.95, 1.30, false, 0)
      drawOrbitRing(baseRadius, rotX, rotY, 26, 0.42, 0.91, 1.22, false, 2.1)

      // 2. Render Words
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"

      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]
        const { screenX, screenY, scale, cosAngle, squashX, contourAngle, isFixedHero, data, tilt } = node

        const depthMultiplier = 0.74 + (cosAngle > 0 ? cosAngle * 0.56 : 0)
        const finalFontSize = Math.round(node.baseSize * scale * depthMultiplier)
        if (finalFontSize < 6) continue

        const fontFam = node.isMonospace
          ? "var(--font-dm-mono), 'DM Mono', monospace"
          : "var(--font-manrope), 'Manrope Variable', -apple-system, sans-serif"
        ctx.font = `${node.weight} ${finalFontSize}px ${fontFam}`

        ctx.save()
        ctx.translate(screenX, screenY)
        ctx.scale(squashX, 1.0)
        ctx.rotate(tilt + contourAngle)

        if (cosAngle > 0.15) {
          if (isFixedHero || data.tier === "hero") {
            ctx.fillStyle = "#ffffff"
          } else if (data.tier === "huge") {
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.84 + 0.16 * cosAngle).toFixed(2)})`
          } else if (data.tier === "large") {
            ctx.fillStyle = `rgba(244, 244, 245, ${(0.72 + 0.22 * cosAngle).toFixed(2)})`
          } else if (data.tier === "mid") {
            ctx.fillStyle = `rgba(212, 212, 216, ${(0.58 + 0.26 * cosAngle).toFixed(2)})`
          } else {
            ctx.fillStyle = `rgba(161, 161, 170, ${(0.55 + 0.28 * cosAngle).toFixed(2)})`
          }
        } else if (cosAngle >= -0.15) {
          ctx.fillStyle = "rgba(161, 161, 170, 0.52)"
        } else {
          ctx.fillStyle = "rgba(82, 82, 91, 0.34)"
        }

        ctx.fillText(node.text, 0, 0)
        ctx.restore()
      }

      // 3. Front Orbital Rings
      drawOrbitRing(baseRadius, rotX, rotY, -22, 0.30, 0.95, 1.30, true, 0)
      drawOrbitRing(baseRadius, rotX, rotY, 26, 0.42, 0.91, 1.22, true, 2.1)

      // 4. Floating Ambient Dust
      const dustCosX = Math.cos(rotX * 0.72)
      const dustSinX = Math.sin(rotX * 0.72)
      const dustCosY = Math.cos(rotY * 0.72)
      const dustSinY = Math.sin(rotY * 0.72)
      const dust = dustRef.current
      for (let i = 0; i < dust.length; i++) {
        dust[i].render(
          ctx,
          dustCosX,
          dustSinX,
          dustCosY,
          dustSinY,
          FOV,
          CAMERA_Z,
          cx,
          cy,
          timeSec
        )
      }

      if (!prefersReducedMotion) {
        animId = requestAnimationFrame(renderFrame)
      }
    }

    animId = requestAnimationFrame(renderFrame)

    return () => {
      cancelAnimationFrame(animId)
      resizeObserver?.disconnect()
      window.removeEventListener("resize", handleResize)
    }
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const inter = interactionRef.current
    inter.isDragging = true
    inter.lastPointerX = e.clientX
    inter.lastPointerY = e.clientY
    inter.velX = 0
    inter.velY = 0
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const inter = interactionRef.current

    inter.isHovered = true
    if (rect.width && rect.height) {
      inter.hoverX = ((e.clientX - rect.left) / rect.width) * 2 - 1
      inter.hoverY = ((e.clientY - rect.top) / rect.height) * 2 - 1
    }

    if (inter.isDragging) {
      const dx = e.clientX - inter.lastPointerX
      const dy = e.clientY - inter.lastPointerY
      inter.lastPointerX = e.clientX
      inter.lastPointerY = e.clientY
      // Apply direct velocity feedback
      inter.velX = dx * 0.065
      inter.velY = dy * 0.045
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    interactionRef.current.isDragging = false
    e.currentTarget.releasePointerCapture?.(e.pointerId)
  }

  const handlePointerLeave = () => {
    interactionRef.current.isHovered = false
    interactionRef.current.isDragging = false
  }

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      className={`relative h-full w-full cursor-grab overflow-hidden bg-black select-none active:cursor-grabbing ${className}`}
    >
      {/* Subtle deep monochrome vignette */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(255,255,255,0.06)_0%,rgba(0,0,0,0.94)_72%)]" />
      <canvas ref={canvasRef} className="absolute inset-0 z-10 block h-full w-full" />
    </div>
  )
}
