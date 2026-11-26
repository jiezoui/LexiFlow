"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import styles from "./wider-you-globe.module.css";

export interface OrbitalWordItem {
  word: string;
  phonetic: string;
  meaning: string;
  curveIdx: number;
  baseT: number;
  driftAmp: number;
  flowSpeed: number;
  offsetPx: { x: number; y: number };
  align: "left" | "right" | "center";
}

export const ORBITAL_WORDS: OrbitalWordItem[] = [
  {
    word: "context",
    phonetic: "/ˈkɒntekst/",
    meaning: "语境；上下文",
    curveIdx: 2,
    baseT: 0.39,
    driftAmp: 0.012,
    flowSpeed: 0.042,
    offsetPx: { x: -16, y: -6 },
    align: "right",
  },
  {
    word: "perceive",
    phonetic: "/pəˈsiːv/",
    meaning: "感知；察觉",
    curveIdx: 0,
    baseT: 0.555,
    driftAmp: 0.012,
    flowSpeed: 0.048,
    offsetPx: { x: -14, y: -4 },
    align: "right",
  },
  {
    word: "abandon",
    phonetic: "/əˈbændən/",
    meaning: "放弃；放纵",
    curveIdx: 1,
    baseT: 0.565,
    driftAmp: 0.012,
    flowSpeed: 0.045,
    offsetPx: { x: -16, y: -2 },
    align: "right",
  },
  {
    word: "significant",
    phonetic: "/sɪɡˈnɪfɪkənt/",
    meaning: "显著的；重要的",
    curveIdx: 1,
    baseT: 0.045,
    driftAmp: 0.012,
    flowSpeed: 0.045,
    offsetPx: { x: 6, y: -16 },
    align: "center",
  },
  {
    word: "retain",
    phonetic: "/rɪˈteɪn/",
    meaning: "记住；保留",
    curveIdx: 2,
    baseT: 0.965,
    driftAmp: 0.012,
    flowSpeed: 0.042,
    offsetPx: { x: 16, y: -4 },
    align: "left",
  },
  {
    word: "fluent",
    phonetic: "/ˈfluːənt/",
    meaning: "流利的；流畅的",
    curveIdx: 0,
    baseT: 0.945,
    driftAmp: 0.012,
    flowSpeed: 0.048,
    offsetPx: { x: 16, y: 2 },
    align: "left",
  },
];

export interface WiderYouGlobeInteraction {
  hoveredWordIdx: number;
  targetRotX: number;
  targetRotY: number;
  dragRotX: number;
  dragRotY: number;
  isTyping: boolean;
  isPrivacyActive: boolean;
}

interface WiderYouGlobeCanvasProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  centerCopyRef: React.RefObject<HTMLDivElement | null>;
  wordRefs: React.MutableRefObject<Array<HTMLDivElement | null>>;
  interactionRef: React.MutableRefObject<WiderYouGlobeInteraction>;
}

interface RibbonSpec {
  curve: THREE.CatmullRomCurve3;
  closed: boolean;
  widthPx: number;
  baseAlpha: number;
  fadeIn: number;
  fadeOut: number;
  pulseSpeed: number;
  pulseOffset: number;
  pulseAmp: number;
  breathAmp: number;
  breathFreq: number;
}

const SPHERE_RADIUS = 2.28;
const BASE_CAMERA_Z = 10.45;
const REFERENCE_SPHERE_PX = 285;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function terrainHeightJS(x: number, y: number, z: number): number {
  const b1 =
    Math.sin(x * 2.9 + y * 2.2 - z * 1.7) *
    Math.cos(z * 2.6 - x * 1.9 + y * 1.4);
  const b2 =
    Math.sin(y * 5.4 - z * 4.7 + x * 2.8) *
    Math.cos(x * 4.9 + y * 3.8 - z * 2.4);
  const b3 = Math.sin((x - y + z) * 8.6) * 0.5;
  const raw = b1 * 0.52 + b2 * 0.34 + b3 * 0.14;
  return Math.max(0, Math.min(1, raw * 0.55 + 0.48));
}

function ridgedVeinJS(x: number, y: number, z: number): number {
  const w1 =
    Math.sin(x * 4.2 + y * 3.1 - z * 2.5) *
    Math.cos(z * 3.8 - x * 2.7 + y * 2.1);
  const w2 =
    Math.sin(y * 7.2 - z * 6.1 + x * 3.6) *
    Math.cos(x * 6.4 + y * 4.9 - z * 3.2);
  const r1 = Math.pow(1.0 - Math.abs(w1), 3.4);
  const r2 = Math.pow(1.0 - Math.abs(w2), 4.0);
  return Math.min(1.0, r1 * 0.68 + r2 * 0.48);
}

function makeEllipseCurve(
  rx: number,
  ry: number,
  euler: THREE.Euler,
  offset: THREE.Vector3,
  samples: number
): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < samples; i++) {
    const ang = (i / samples) * Math.PI * 2;
    const v = new THREE.Vector3(Math.cos(ang) * rx, Math.sin(ang) * ry, 0);
    v.applyEuler(euler).add(offset);
    pts.push(v);
  }
  return new THREE.CatmullRomCurve3(pts, true);
}

function buildScreenSpaceRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  segments: number,
  closed: boolean
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    pts.push(curve.getPoint(closed ? t % 1.0 : t));
  }

  const vertCount = (segments + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const prevs = new Float32Array(vertCount * 3);
  const nexts = new Float32Array(vertCount * 3);
  const sides = new Float32Array(vertCount);
  const ts = new Float32Array(vertCount);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const p = pts[i];
    const pPrev =
      i > 0
        ? pts[i - 1]
        : closed
          ? pts[segments - 1]
          : pts[0].clone().multiplyScalar(2).sub(pts[1]);
    const pNext =
      i < segments
        ? pts[i + 1]
        : closed
          ? pts[1]
          : pts[segments].clone().multiplyScalar(2).sub(pts[segments - 1]);
    const t = i / segments;

    for (let s = 0; s < 2; s++) {
      const idx = i * 2 + s;
      const i3 = idx * 3;
      positions[i3] = p.x;
      positions[i3 + 1] = p.y;
      positions[i3 + 2] = p.z;

      prevs[i3] = pPrev.x;
      prevs[i3 + 1] = pPrev.y;
      prevs[i3 + 2] = pPrev.z;

      nexts[i3] = pNext.x;
      nexts[i3 + 1] = pNext.y;
      nexts[i3 + 2] = pNext.z;

      sides[idx] = s === 0 ? -1.0 : 1.0;
      ts[idx] = t;
    }

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aPrev", new THREE.BufferAttribute(prevs, 3));
  geo.setAttribute("aNext", new THREE.BufferAttribute(nexts, 3));
  geo.setAttribute("aSide", new THREE.BufferAttribute(sides, 1));
  geo.setAttribute("aT", new THREE.BufferAttribute(ts, 1));
  geo.setIndex(indices);
  return geo;
}

function createSilkRibbonMaterial(
  cfg: RibbonSpec,
  width: number,
  height: number,
  pixelRatio: number,
  camZ: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(width, height) },
      uPixelRatio: { value: pixelRatio },
      uWidthPx: { value: cfg.widthPx },
      uBaseAlpha: { value: cfg.baseAlpha },
      uFadeIn: { value: cfg.fadeIn },
      uFadeOut: { value: cfg.fadeOut },
      uClosed: { value: cfg.closed ? 1.0 : 0.0 },
      uPulseSpeed: { value: cfg.pulseSpeed },
      uPulseOffset: { value: cfg.pulseOffset },
      uPulseAmp: { value: cfg.pulseAmp },
      uHighlight: { value: 0.0 },
      uDim: { value: 1.0 },
      uSphereRadius: { value: SPHERE_RADIUS },
      uCamZ: { value: camZ },
    },
    vertexShader: `
      attribute vec3 aPrev;
      attribute vec3 aNext;
      attribute float aSide;
      attribute float aT;

      uniform vec2 uResolution;
      uniform float uPixelRatio;
      uniform float uWidthPx;

      varying float vSide;
      varying float vT;
      varying vec3 vMvPos;

      void main() {
        vec4 mvCurr = modelViewMatrix * vec4(position, 1.0);
        vec4 mvPrev = modelViewMatrix * vec4(aPrev, 1.0);
        vec4 mvNext = modelViewMatrix * vec4(aNext, 1.0);

        vec4 clipCurr = projectionMatrix * mvCurr;
        vec4 clipPrev = projectionMatrix * mvPrev;
        vec4 clipNext = projectionMatrix * mvNext;

        vec2 ndcCurr = clipCurr.xy / max(abs(clipCurr.w), 0.0001);
        vec2 ndcPrev = clipPrev.xy / max(abs(clipPrev.w), 0.0001);
        vec2 ndcNext = clipNext.xy / max(abs(clipNext.w), 0.0001);

        float aspect = uResolution.x / max(uResolution.y, 1.0);
        vec2 dir = (ndcNext - ndcPrev) * vec2(aspect, 1.0);
        float len = length(dir);
        vec2 tangent = len > 0.00001 ? (dir / len) : vec2(1.0, 0.0);
        vec2 normal = vec2(-tangent.y, tangent.x);

        vec2 offsetNdc = vec2(normal.x / aspect, normal.y) * (uWidthPx * 2.0 / max(uResolution.y, 1.0));
        clipCurr.xy += offsetNdc * aSide * clipCurr.w;

        vSide = aSide;
        vT = aT;
        vMvPos = mvCurr.xyz;
        gl_Position = clipCurr;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uBaseAlpha;
      uniform float uFadeIn;
      uniform float uFadeOut;
      uniform float uClosed;
      uniform float uPulseSpeed;
      uniform float uPulseOffset;
      uniform float uPulseAmp;
      uniform float uHighlight;
      uniform float uDim;
      uniform float uSphereRadius;
      uniform float uCamZ;

      varying float vSide;
      varying float vT;
      varying vec3 vMvPos;

      float wrapDist(float a, float b) {
        float d = abs(a - b);
        return min(d, 1.0 - d);
      }

      void main() {
        float d = abs(vSide);

        float core = exp(-d * d * 24.0);
        float glow = exp(-d * d * 3.6) * 0.28;
        float crossProfile = core + glow;

        float endEnv = mix(
          smoothstep(0.0, max(uFadeIn, 0.001), vT) * smoothstep(1.0, 1.0 - max(uFadeOut, 0.001), vT),
          1.0,
          uClosed
        );

        float relZ = vMvPos.z + uCamZ;
        float frontFactor = smoothstep(-1.8, 1.8, relZ);
        float depthFade = mix(0.11, 1.0, frontFactor);

        float isBehind = smoothstep(0.2, -0.8, relZ);
        float insideDisc = 1.0 - smoothstep(uSphereRadius * 0.88, uSphereRadius * 1.02, length(vMvPos.xy));
        float occ = 1.0 - isBehind * insideDisc * 0.86;

        float head = fract(uTime * uPulseSpeed + uPulseOffset);
        float distP = uClosed > 0.5 ? wrapDist(vT, head) : abs(vT - head);
        float pulse = exp(-distP * 14.0) * uPulseAmp;

        float alpha = (uBaseAlpha * depthFade + pulse * (0.4 + 0.6 * frontFactor)) * endEnv * crossProfile * occ;
        alpha *= mix(uDim, 1.85, uHighlight);
        alpha = clamp(alpha, 0.0, 0.98);

        vec3 col = mix(vec3(0.84, 0.88, 0.95), vec3(1.0, 1.0, 1.0), clamp(core * 0.7 + pulse + uHighlight, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export const WiderYouGlobeCanvas: React.FC<WiderYouGlobeCanvasProps> = ({
  stageRef,
  centerCopyRef,
  wordRefs,
  interactionRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const rand = mulberry32(20261124);
    const gaussRand = () => (rand() + rand() + rand() - 1.5) * 1.15;

    const initialW = Math.max(stage.clientWidth, 400);
    const initialH = Math.max(stage.clientHeight, 400);
    const initialPr = Math.min(window.devicePixelRatio || 1, 2);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, initialW / initialH, 0.1, 100);
    camera.position.set(0, 0, BASE_CAMERA_Z);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(initialPr);
    renderer.setSize(initialW, initialH, false);
    renderer.setClearColor(0x000000, 0);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const KEY_LIGHT_RIGHT = new THREE.Vector3(0.86, 0.42, 0.28).normalize();
    const KEY_LIGHT_LOWER_LEFT = new THREE.Vector3(-0.74, -0.60, 0.30).normalize();

    const sphereGroup = new THREE.Group();
    rootGroup.add(sphereGroup);

    // 1. Procedural 3D Bump-Mapped Relief + Micro-Filament Shell
    const reliefGeometry = new THREE.SphereGeometry(SPHERE_RADIUS * 0.985, 72, 72);
    const reliefMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uRightLight: { value: KEY_LIGHT_RIGHT },
        uLowerLeftLight: { value: KEY_LIGHT_LOWER_LEFT },
      },
      vertexShader: `
        varying vec3 vLocalPos;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;
        void main() {
          vLocalPos = normalize(position);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uRightLight;
        uniform vec3 uLowerLeftLight;

        varying vec3 vLocalPos;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;

        float hash31(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float noise3(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(
              mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
              f.y
            ),
            mix(
              mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
              f.y
            ),
            f.z
          );
        }

        float fbmRelief(vec3 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            v += a * noise3(p);
            p = p * 2.08 + vec3(13.7, -7.3, 5.1);
            a *= 0.5;
          }
          return v;
        }

        float microVeins(vec3 p) {
          vec3 warp = vec3(
            noise3(p * 2.2 + vec3(1.7, 9.2, 3.4)),
            noise3(p * 2.2 + vec3(8.3, 2.8, 6.1)),
            noise3(p * 2.2 + vec3(4.1, 5.9, 1.2))
          ) - 0.5;
          vec3 q = p * 4.4 + warp * 1.45;
          float n1 = abs(noise3(q) * 2.0 - 1.0);
          float n2 = abs(noise3(q * 1.85 + vec3(5.2, -3.1, 2.7)) * 2.0 - 1.0);
          float v1 = pow(clamp(1.0 - n1, 0.0, 1.0), 11.0);
          float v2 = pow(clamp(1.0 - n2, 0.0, 1.0), 13.0) * 0.72;
          return clamp(v1 + v2, 0.0, 1.0);
        }

        void main() {
          vec3 p = vLocalPos * 3.1;
          float h = fbmRelief(p);

          float eps = 0.055;
          float hx = fbmRelief(p + vec3(eps, 0.0, 0.0));
          float hy = fbmRelief(p + vec3(0.0, eps, 0.0));
          float hz = fbmRelief(p + vec3(0.0, 0.0, eps));
          vec3 grad = vec3(hx - h, hy - h, hz - h) / eps;

          vec3 bumpedWorldNormal = normalize(vWorldNormal - grad * 0.42);
          float ndv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(1.0 - ndv, 1.85);

          float diffRight = pow(max(dot(bumpedWorldNormal, uRightLight), 0.0), 1.45);
          float diffLeft  = pow(max(dot(bumpedWorldNormal, uLowerLeftLight), 0.0), 1.65);

          float ridgeMask = smoothstep(0.36, 0.76, h);
          float microGrain = noise3(vLocalPos * 46.0);
          float veins = microVeins(vLocalPos);
          float centerClear = smoothstep(0.18, 0.74, 1.0 - ndv);

          float litTerrain = (diffRight * 0.34 + diffLeft * 0.20 + 0.04) * ridgeMask * (0.65 + 0.35 * microGrain) * (0.35 + 0.65 * centerClear);
          float veinGlow = veins * (0.07 + diffRight * 0.30 + diffLeft * 0.18 + fresnel * 0.22) * (0.35 + 0.65 * centerClear);

          vec3 darkBase = vec3(0.008, 0.009, 0.013);
          vec3 silverCol = vec3(0.86, 0.89, 0.96);
          vec3 finalCol = darkBase + silverCol * (litTerrain + veinGlow);

          float alpha = clamp(mix(0.45, 0.86, pow(ndv, 0.65)) + litTerrain * 0.4 + veinGlow * 0.35, 0.0, 0.94);
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
    });
    const reliefMesh = new THREE.Mesh(reliefGeometry, reliefMaterial);
    reliefMesh.renderOrder = 2;
    sphereGroup.add(reliefMesh);

    // 2. Asymmetrical Dual-Crescent Rim Glow
    const rimGeometry = new THREE.SphereGeometry(SPHERE_RADIUS * 1.008, 96, 96);
    const rimMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uRightLight: { value: KEY_LIGHT_RIGHT },
        uLowerLeftLight: { value: KEY_LIGHT_LOWER_LEFT },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = normalize(position);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uRightLight;
        uniform vec3 uLowerLeftLight;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;
        varying vec3 vLocalPos;

        void main() {
          float ndv = clamp(dot(vNormal, vViewDir), 0.0, 1.0);
          float fresnelRazor = pow(1.0 - ndv, 6.2);
          float fresnelSharp = pow(1.0 - ndv, 3.5);
          float fresnelSoft  = pow(1.0 - ndv, 1.8);

          float rimVar = 0.80 + 0.20 * sin(vLocalPos.x * 11.0 + vLocalPos.y * 9.0) * cos(vLocalPos.z * 13.0);

          float rightDot = max(dot(vWorldNormal, uRightLight), 0.0);
          float rightArc = pow(rightDot, 2.35);

          float leftDot = max(dot(vWorldNormal, uLowerLeftLight), 0.0);
          float leftArc = pow(leftDot, 2.45);

          float pulse = 0.94 + 0.06 * sin(uTime * 0.65);

          float dualBoost = rightArc * 1.95 + leftArc * 1.30;
          float intensity = (
            fresnelRazor * (0.07 + dualBoost) +
            fresnelSharp * (0.03 + rightArc * 0.72 + leftArc * 0.46) +
            fresnelSoft  * (0.01 + rightArc * 0.20 + leftArc * 0.13)
          ) * rimVar * pulse;

          vec3 col = mix(vec3(0.84, 0.87, 0.94), vec3(1.0, 1.0, 1.0), clamp(dualBoost, 0.0, 1.0));
          gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
        }
      `,
    });
    const rimMesh = new THREE.Mesh(rimGeometry, rimMaterial);
    rimMesh.renderOrder = 4;
    sphereGroup.add(rimMesh);

    const auraGeometry = new THREE.SphereGeometry(SPHERE_RADIUS * 1.17, 64, 64);
    const auraMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      uniforms: {
        uRightLight: { value: KEY_LIGHT_RIGHT },
        uLowerLeftLight: { value: KEY_LIGHT_LOWER_LEFT },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uRightLight;
        uniform vec3 uLowerLeftLight;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vWorldNormal;
        void main() {
          float rim = clamp(dot(-vNormal, vViewDir), 0.0, 1.0);
          float glow = pow(rim, 3.6);
          float rightArc = pow(max(dot(vWorldNormal, uRightLight), 0.0), 2.0);
          float leftArc  = pow(max(dot(vWorldNormal, uLowerLeftLight), 0.0), 2.1);
          float alpha = glow * (0.02 + rightArc * 0.48 + leftArc * 0.32);
          gl_FragColor = vec4(vec3(0.94, 0.96, 1.0) * alpha, alpha);
        }
      `,
    });
    const auraMesh = new THREE.Mesh(auraGeometry, auraMaterial);
    auraMesh.renderOrder = 1;
    rootGroup.add(auraMesh);

    // 3. Clumpy + Displaced Filament Particle Sphere (36,000 grains)
    const PARTICLE_COUNT = 36000;
    const STREAM_PARTICLES = 11500;
    const pPositions = new Float32Array(PARTICLE_COUNT * 3);
    const pNormals = new Float32Array(PARTICLE_COUNT * 3);
    const pSizes = new Float32Array(PARTICLE_COUNT);
    const pBrightness = new Float32Array(PARTICLE_COUNT);
    const pPhase = new Float32Array(PARTICLE_COUNT);
    const pDrift = new Float32Array(PARTICLE_COUNT);
    const pHeight = new Float32Array(PARTICLE_COUNT);

    let placed = 0;
    const NUM_STREAMS = 24;
    const uVec = new THREE.Vector3();
    const vVec = new THREE.Vector3();
    const nVec = new THREE.Vector3();
    const ptVec = new THREE.Vector3();

    for (let s = 0; s < NUM_STREAMS && placed < STREAM_PARTICLES; s++) {
      nVec.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
      const ref =
        Math.abs(nVec.y) < 0.85
          ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(1, 0, 0);
      uVec.crossVectors(nVec, ref).normalize();
      vVec.crossVectors(nVec, uVec).normalize();

      const perStream = Math.floor(STREAM_PARTICLES / NUM_STREAMS);
      const waveFreq = 2.0 + Math.floor(rand() * 4);
      const waveAmp = 0.06 + rand() * 0.18;
      const wavePhase = rand() * Math.PI * 2;
      const ribbonWidth = 0.008 + rand() * 0.018;
      const arcStart = rand() * Math.PI * 2;
      const arcSpan = Math.PI * (0.65 + rand() * 0.95);
      const streamBright = 0.62 + rand() * 0.42;

      for (let k = 0; k < perStream && placed < STREAM_PARTICLES; k++) {
        const frac = rand();
        const ang = arcStart + frac * arcSpan;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const wave = Math.sin(ang * waveFreq + wavePhase) * waveAmp;
        const scatter = gaussRand() * ribbonWidth;

        ptVec
          .set(0, 0, 0)
          .addScaledVector(uVec, ca)
          .addScaledVector(vVec, sa)
          .addScaledVector(nVec, wave + scatter)
          .normalize();

        const hVal = terrainHeightJS(ptVec.x, ptVec.y, ptVec.z);
        const r = SPHERE_RADIUS * (0.968 + hVal * 0.062 + rand() * 0.015);
        const i3 = placed * 3;
        pPositions[i3] = ptVec.x * r;
        pPositions[i3 + 1] = ptVec.y * r;
        pPositions[i3 + 2] = ptVec.z * r;

        pNormals[i3] = ptVec.x;
        pNormals[i3 + 1] = ptVec.y;
        pNormals[i3 + 2] = ptVec.z;
        pHeight[placed] = 0.55 + hVal * 0.45;

        const roll = rand();
        if (roll < 0.76) {
          pSizes[placed] = 0.65 + rand() * 0.85;
          pBrightness[placed] = (0.38 + rand() * 0.42) * streamBright;
        } else if (roll < 0.95) {
          pSizes[placed] = 1.5 + rand() * 0.95;
          pBrightness[placed] = (0.64 + rand() * 0.34) * streamBright;
        } else {
          pSizes[placed] = 2.5 + rand() * 1.35;
          pBrightness[placed] = 0.92 + rand() * 0.18;
        }

        pPhase[placed] = rand() * Math.PI * 2.0;
        pDrift[placed] = 0.35 + rand() * 0.85;
        placed++;
      }
    }

    let attempts = 0;
    while (placed < PARTICLE_COUNT && attempts < PARTICLE_COUNT * 12) {
      attempts++;
      const u = rand();
      const v = rand();
      const theta = 2.0 * Math.PI * u;
      const phi = Math.acos(2.0 * v - 1.0);

      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);

      const hVal = terrainHeightJS(nx, ny, nz);
      const vVal = ridgedVeinJS(nx, ny, nz);
      const densitySignal = Math.min(1.0, hVal * 0.62 + vVal * 0.68);

      const keepProb = 0.025 + 0.975 * Math.pow(densitySignal, 2.75);
      if (rand() > keepProb) continue;

      const shellRoll = rand();
      let rMult: number;
      if (shellRoll < 0.78) {
        rMult = 0.952 + hVal * 0.078 + vVal * 0.024 + (rand() - 0.5) * 0.016;
      } else if (shellRoll < 0.93) {
        rMult = 0.82 + rand() * 0.14;
      } else {
        rMult = 1.015 + hVal * 0.048 + rand() * 0.032;
      }

      const r = SPHERE_RADIUS * rMult;
      const i3 = placed * 3;
      pPositions[i3] = nx * r;
      pPositions[i3 + 1] = ny * r;
      pPositions[i3 + 2] = nz * r;

      pNormals[i3] = nx;
      pNormals[i3 + 1] = ny;
      pNormals[i3 + 2] = nz;
      pHeight[placed] = densitySignal;

      const sizeRoll = rand();
      if (sizeRoll < 0.74) {
        pSizes[placed] = 0.62 + rand() * 0.88;
        pBrightness[placed] = 0.24 + rand() * 0.42;
      } else if (sizeRoll < 0.95) {
        pSizes[placed] = 1.48 + rand() * 1.08;
        pBrightness[placed] = 0.54 + rand() * 0.36;
      } else {
        pSizes[placed] = 2.6 + rand() * 1.45;
        pBrightness[placed] = 0.86 + rand() * 0.22;
      }

      pPhase[placed] = rand() * Math.PI * 2.0;
      pDrift[placed] = 0.4 + rand() * 1.1;
      placed++;
    }

    const sphereGeo = new THREE.BufferGeometry();
    sphereGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
    sphereGeo.setAttribute("aNormal", new THREE.BufferAttribute(pNormals, 3));
    sphereGeo.setAttribute("aSize", new THREE.BufferAttribute(pSizes, 1));
    sphereGeo.setAttribute("aBrightness", new THREE.BufferAttribute(pBrightness, 1));
    sphereGeo.setAttribute("aPhase", new THREE.BufferAttribute(pPhase, 1));
    sphereGeo.setAttribute("aDrift", new THREE.BufferAttribute(pDrift, 1));
    sphereGeo.setAttribute("aHeight", new THREE.BufferAttribute(pHeight, 1));

    const sphereMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: initialPr },
        uPrivacyGain: { value: 1.0 },
        uRightLight: { value: KEY_LIGHT_RIGHT },
        uLowerLeftLight: { value: KEY_LIGHT_LOWER_LEFT },
      },
      vertexShader: `
        attribute vec3 aNormal;
        attribute float aSize;
        attribute float aBrightness;
        attribute float aPhase;
        attribute float aDrift;
        attribute float aHeight;

        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uPrivacyGain;
        uniform vec3 uRightLight;
        uniform vec3 uLowerLeftLight;

        varying float vAlpha;
        varying float vHot;

        void main() {
          vec3 pos = position;
          float t = uTime * 0.24 * aDrift + aPhase;
          vec3 tangent = normalize(cross(aNormal, vec3(0.0, 1.0, 0.15)));
          vec3 bitangent = normalize(cross(aNormal, tangent));
          pos += (tangent * sin(t) + bitangent * cos(t * 0.83)) * 0.007;
          pos += aNormal * sin(t * 0.6) * 0.005;

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          vec3 viewDir = normalize(-mvPosition.xyz);
          vec3 viewNormal = normalize(normalMatrix * aNormal);
          vec3 worldNormal = normalize(mat3(modelMatrix) * aNormal);

          float ndv = abs(dot(viewNormal, viewDir));
          float fresnel = pow(1.0 - ndv, 1.35);

          float peakBoost = 0.55 + 0.75 * aHeight;
          float rightArc = pow(max(dot(worldNormal, uRightLight), 0.0), 1.85);
          float leftArc  = pow(max(dot(worldNormal, uLowerLeftLight), 0.0), 1.95);
          float rimBoost = (rightArc * 2.05 + leftArc * 1.40) * pow(1.0 - ndv, 1.30) * peakBoost;

          float frontMask = smoothstep(-0.35, 0.35, dot(viewNormal, viewDir));
          float depthDim = mix(0.22, 1.0, frontMask);

          float centerSoft = mix(0.54, 1.0, smoothstep(0.0, 0.54, 1.0 - ndv));
          float twinkle = 0.82 + 0.18 * sin(uTime * 1.25 * aDrift + aPhase * 3.1);

          float alpha = aBrightness * ((0.46 * centerSoft + 0.36 * fresnel) * peakBoost + rimBoost) * depthDim * twinkle * uPrivacyGain;
          vAlpha = clamp(alpha, 0.0, 1.0);
          vHot = clamp(rimBoost * 0.70 + aHeight * 0.22, 0.0, 1.0);

          float distScale = 12.2 / max(-mvPosition.z, 1.0);
          gl_PointSize = aSize * uPixelRatio * distScale;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        varying float vHot;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;

          float core = smoothstep(0.5, 0.06, d);
          float spark = pow(core, 1.65);
          vec3 color = mix(vec3(0.85, 0.88, 0.94), vec3(1.0, 1.0, 1.0), vHot);
          gl_FragColor = vec4(color, vAlpha * spark);
        }
      `,
    });
    const spherePoints = new THREE.Points(sphereGeo, sphereMat);
    spherePoints.renderOrder = 3;
    sphereGroup.add(spherePoints);

    // 4. Ambient Outer Starfield Dust
    const DUST_COUNT = 620;
    const dPos = new Float32Array(DUST_COUNT * 3);
    const dSize = new Float32Array(DUST_COUNT);
    const dAlpha = new Float32Array(DUST_COUNT);
    const dPhase = new Float32Array(DUST_COUNT);

    for (let i = 0; i < DUST_COUNT; i++) {
      const rad = SPHERE_RADIUS * (1.14 + Math.pow(rand(), 0.72) * 2.25);
      const angle = rand() * Math.PI * 2;
      const ySpread = (rand() - 0.5) * 2.0;
      dPos[i * 3] = Math.cos(angle) * rad * (1.12 + rand() * 0.35);
      dPos[i * 3 + 1] = ySpread * rad * 0.72;
      dPos[i * 3 + 2] = Math.sin(angle) * rad * 0.85;

      dSize[i] = 0.75 + rand() * 1.85;
      dAlpha[i] =
        (0.12 + rand() * 0.38) *
        Math.max(0.14, 1.0 - (rad - SPHERE_RADIUS) / (SPHERE_RADIUS * 2.6));
      dPhase[i] = rand() * Math.PI * 2;
    }

    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dPos, 3));
    dustGeo.setAttribute("aSize", new THREE.BufferAttribute(dSize, 1));
    dustGeo.setAttribute("aAlpha", new THREE.BufferAttribute(dAlpha, 1));
    dustGeo.setAttribute("aPhase", new THREE.BufferAttribute(dPhase, 1));

    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: initialPr },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vAlpha;
        void main() {
          vec3 pos = position;
          pos.y += sin(uTime * 0.22 + aPhase) * 0.04;
          pos.x += cos(uTime * 0.18 + aPhase) * 0.03;
          vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
          float twinkle = 0.65 + 0.35 * sin(uTime * 0.9 + aPhase * 2.3);
          vAlpha = aAlpha * twinkle;
          gl_PointSize = aSize * uPixelRatio * (10.5 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float s = pow(smoothstep(0.5, 0.0, d), 2.0);
          gl_FragColor = vec4(vec3(0.88, 0.9, 0.96), vAlpha * s);
        }
      `,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.renderOrder = 1;
    rootGroup.add(dustPoints);

    // 5. 4 Screen-Space Silk Elliptical Orbits
    const ribbonsGroup = new THREE.Group();
    rootGroup.add(ribbonsGroup);

    const ribbonSpecs: RibbonSpec[] = [
      {
        curve: makeEllipseCurve(
          4.56,
          2.72,
          new THREE.Euler(-1.24, 0.22, -0.46),
          new THREE.Vector3(-0.06, -0.06, 0.2),
          120
        ),
        closed: true,
        widthPx: 3.1,
        baseAlpha: 0.78,
        fadeIn: 0.0,
        fadeOut: 0.0,
        pulseSpeed: 0.088,
        pulseOffset: 0.12,
        pulseAmp: 0.55,
        breathAmp: 0.015,
        breathFreq: 0.22,
      },
      {
        curve: makeEllipseCurve(
          4.62,
          2.7,
          new THREE.Euler(-1.2, -0.22, 0.44),
          new THREE.Vector3(0.12, -0.14, 0.18),
          120
        ),
        closed: true,
        widthPx: 3.1,
        baseAlpha: 0.76,
        fadeIn: 0.0,
        fadeOut: 0.0,
        pulseSpeed: 0.082,
        pulseOffset: 0.58,
        pulseAmp: 0.55,
        breathAmp: 0.015,
        breathFreq: 0.24,
      },
      {
        curve: makeEllipseCurve(
          4.78,
          2.66,
          new THREE.Euler(1.24, -0.16, -0.18),
          new THREE.Vector3(0.04, 0.24, 0.2),
          120
        ),
        closed: true,
        widthPx: 3.1,
        baseAlpha: 0.72,
        fadeIn: 0.0,
        fadeOut: 0.0,
        pulseSpeed: 0.076,
        pulseOffset: 0.34,
        pulseAmp: 0.5,
        breathAmp: 0.014,
        breathFreq: 0.19,
      },
      {
        curve: makeEllipseCurve(
          4.36,
          2.58,
          new THREE.Euler(1.06, 0.36, 0.22),
          new THREE.Vector3(-0.22, -0.22, 0.08),
          120
        ),
        closed: true,
        widthPx: 2.5,
        baseAlpha: 0.26,
        fadeIn: 0.0,
        fadeOut: 0.0,
        pulseSpeed: 0.062,
        pulseOffset: 0.78,
        pulseAmp: 0.26,
        breathAmp: 0.014,
        breathFreq: 0.16,
      },
    ];

    const ribbonEntries = ribbonSpecs.map((spec) => {
      const group = new THREE.Group();
      const geo = buildScreenSpaceRibbonGeometry(spec.curve, 168, true);
      const mat = createSilkRibbonMaterial(
        spec,
        initialW,
        initialH,
        initialPr,
        camera.position.z
      );
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = spec.baseAlpha < 0.35 ? 5 : 6;
      group.add(mesh);
      ribbonsGroup.add(group);
      return {
        spec,
        group,
        geometry: geo,
        material: mat,
        currentHighlight: 0,
      };
    });

    // 6. Glowing Star Nodes (6 Word Nodes + 3 Subtle Decorative Stars)
    const minorStars = [
      { curveIdx: 3, baseT: 0.56, speed: 0.032, size: 16 },
      { curveIdx: 2, baseT: 0.16, speed: 0.036, size: 14 },
      { curveIdx: 0, baseT: 0.72, speed: 0.04, size: 14 },
    ];

    const totalNodes = ORBITAL_WORDS.length + minorStars.length;
    const nodePositions = new Float32Array(totalNodes * 3);
    const nodeSizes = new Float32Array(totalNodes);
    const nodeIntensity = new Float32Array(totalNodes);

    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute("position", new THREE.BufferAttribute(nodePositions, 3));
    nodeGeo.setAttribute("aSize", new THREE.BufferAttribute(nodeSizes, 1));
    nodeGeo.setAttribute("aIntensity", new THREE.BufferAttribute(nodeIntensity, 1));

    const nodeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: { value: initialPr },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aIntensity;
        uniform float uPixelRatio;
        varying float vIntensity;
        void main() {
          vIntensity = aIntensity;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (10.5 / max(-mvPos.z, 1.0));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying float vIntensity;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;

          float core = exp(-d * 11.5);
          float halo = exp(-d * 4.4) * 0.72;
          float ring = smoothstep(0.5, 0.0, d);
          float lum = (core + halo) * ring * vIntensity;

          vec3 col = mix(vec3(0.88, 0.91, 1.0), vec3(1.0, 1.0, 1.0), core);
          gl_FragColor = vec4(col * lum, clamp(lum, 0.0, 1.0));
        }
      `,
    });
    const nodePoints = new THREE.Points(nodeGeo, nodeMat);
    nodePoints.renderOrder = 7;
    ribbonsGroup.add(nodePoints);

    let stageWidth = initialW;
    let stageHeight = initialH;
    let uiScale = 1.0;

    const updateCameraFraming = () => {
      const w = Math.max(stage.clientWidth, 1);
      const h = Math.max(stage.clientHeight, 1);
      stageWidth = w;
      stageHeight = h;

      const aspect = w / h;
      camera.aspect = aspect;
      if (aspect < 1.5) {
        camera.position.z = BASE_CAMERA_Z * (1.5 / Math.max(aspect, 0.65));
      } else {
        camera.position.z = BASE_CAMERA_Z;
      }
      camera.updateProjectionMatrix();

      const pr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);

      const halfTan = Math.tan((38 * Math.PI) / 360);
      const sphereScreenRadius =
        (SPHERE_RADIUS / (camera.position.z * halfTan)) * (h * 0.5);
      uiScale = Math.max(0.55, Math.min(1.15, sphereScreenRadius / REFERENCE_SPHERE_PX));

      const centerCopySize = Math.round(Math.max(20, Math.min(43, 42 * uiScale)));
      const orbitalWordSize = Math.round(Math.max(15, Math.min(28, 28 * uiScale)));
      stage.style.setProperty("--center-copy-size", `${centerCopySize}px`);
      stage.style.setProperty("--orbital-word-size", `${orbitalWordSize}px`);

      sphereMat.uniforms.uPixelRatio.value = pr;
      dustMat.uniforms.uPixelRatio.value = pr;
      nodeMat.uniforms.uPixelRatio.value = pr;

      ribbonEntries.forEach((entry) => {
        entry.material.uniforms.uResolution.value.set(w, h);
        entry.material.uniforms.uPixelRatio.value = pr;
        entry.material.uniforms.uCamZ.value = camera.position.z;
      });
    };

    updateCameraFraming();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateCameraFraming);
      resizeObserver.observe(stage);
    }
    window.addEventListener("resize", updateCameraFraming);

    let currentRotX = 0;
    let currentRotY = 0;
    let privacyGain = 1.0;
    let elapsed = 0;
    let lastTime = performance.now();
    let rafId: number | null = null;

    const tmpVec = new THREE.Vector3();
    const projVec = new THREE.Vector3();

    const animate = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const interaction = interactionRef.current;
      const speedFactor = interaction.isTyping ? 0.62 : 1.0;
      if (!prefersReducedMotion) {
        elapsed += dt * speedFactor;
      }
      const t = elapsed;

      const targetPrivacy = interaction.isPrivacyActive ? 0.84 : 1.0;
      privacyGain += (targetPrivacy - privacyGain) * 0.08;
      sphereMat.uniforms.uPrivacyGain.value = privacyGain;

      const desiredY = interaction.dragRotY + interaction.targetRotY;
      const desiredX = interaction.dragRotX + interaction.targetRotX;
      currentRotY += (desiredY - currentRotY) * 0.065;
      currentRotX += (desiredX - currentRotX) * 0.065;

      rootGroup.rotation.y = currentRotY;
      rootGroup.rotation.x = currentRotX;

      if (centerCopyRef.current) {
        const copyShiftX = -currentRotY * 22 * uiScale;
        const copyShiftY = -currentRotX * 16 * uiScale;
        centerCopyRef.current.style.transform = `translate(calc(-50% + ${copyShiftX.toFixed(1)}px), calc(-50% + ${copyShiftY.toFixed(1)}px))`;
      }

      sphereGroup.rotation.y = t * 0.07;
      sphereGroup.rotation.x = Math.sin(t * 0.12) * 0.045;

      sphereMat.uniforms.uTime.value = t;
      reliefMaterial.uniforms.uTime.value = t;
      rimMaterial.uniforms.uTime.value = t;
      dustMat.uniforms.uTime.value = t;

      const hoveredCurve =
        interaction.hoveredWordIdx >= 0
          ? ORBITAL_WORDS[interaction.hoveredWordIdx].curveIdx
          : -1;

      ribbonEntries.forEach((entry, idx) => {
        entry.material.uniforms.uTime.value = t;
        entry.group.rotation.x =
          Math.sin(t * entry.spec.breathFreq + idx * 1.3) * entry.spec.breathAmp;
        entry.group.rotation.y =
          Math.cos(t * entry.spec.breathFreq * 0.85 + idx) * entry.spec.breathAmp;

        const targetHi = hoveredCurve === idx ? 1.0 : 0.0;
        entry.currentHighlight += (targetHi - entry.currentHighlight) * 0.1;
        entry.material.uniforms.uHighlight.value = entry.currentHighlight;

        const targetDim = hoveredCurve >= 0 && hoveredCurve !== idx ? 0.38 : 1.0;
        entry.material.uniforms.uDim.value +=
          (targetDim - entry.material.uniforms.uDim.value) * 0.1;
      });

      rootGroup.updateMatrixWorld(true);

      const posAttr = nodeGeo.attributes.position as THREE.BufferAttribute;
      const sizeAttr = nodeGeo.attributes.aSize as THREE.BufferAttribute;
      const intAttr = nodeGeo.attributes.aIntensity as THREE.BufferAttribute;

      ORBITAL_WORDS.forEach((item, idx) => {
        const entry = ribbonEntries[item.curveIdx];
        const spec = entry.spec;
        let uT = item.baseT + Math.sin(t * 0.44 + idx * 1.35) * item.driftAmp;
        uT = spec.closed ? ((uT % 1) + 1) % 1 : THREE.MathUtils.clamp(uT, 0.04, 0.96);

        spec.curve.getPoint(uT, tmpVec);
        tmpVec.applyEuler(entry.group.rotation);
        posAttr.setXYZ(idx, tmpVec.x, tmpVec.y, tmpVec.z);

        const pulseHead = (t * spec.pulseSpeed + spec.pulseOffset) % 1.0;
        const dPulse = spec.closed
          ? Math.min(Math.abs(uT - pulseHead), 1.0 - Math.abs(uT - pulseHead))
          : Math.abs(uT - pulseHead);
        const resonance = Math.exp(-dPulse * 14.0);

        const isHovered = interaction.hoveredWordIdx === idx;
        const otherHovered = interaction.hoveredWordIdx >= 0 && !isHovered;

        projVec.copy(tmpVec).applyMatrix4(ribbonsGroup.matrixWorld);
        const worldZ = projVec.z;
        const depthNorm = THREE.MathUtils.clamp((worldZ + 3.4) / 6.8, 0.0, 1.0);

        const baseStarSize = isHovered ? 30 : 22 + resonance * 9;
        sizeAttr.setX(idx, baseStarSize);

        let starIntensity = 1.05 + resonance * 0.6;
        if (isHovered) starIntensity = 1.75;
        else if (otherHovered) starIntensity *= 0.48;
        intAttr.setX(idx, starIntensity);

        projVec.project(camera);
        const screenX = (projVec.x * 0.5 + 0.5) * stageWidth;
        const screenY = (-projVec.y * 0.5 + 0.5) * stageHeight;

        const el = wordRefs.current[idx];
        if (el) {
          let translateAnchor = "-50%, -100%";
          if (item.align === "right") translateAnchor = "-100%, -50%";
          else if (item.align === "left") translateAnchor = "0%, -50%";

          const labelScale = 0.96 + 0.06 * depthNorm;
          let opacity = 0.88 + 0.12 * depthNorm;
          if (isHovered) opacity = 1.0;
          else if (otherHovered) opacity *= 0.42;

          const offsetScale = Math.max(0.65, Math.min(1.0, uiScale * 1.05));
          const ox = item.offsetPx.x * offsetScale;
          const oy = item.offsetPx.y * offsetScale;

          el.style.transform = `translate3d(${(screenX + ox).toFixed(1)}px, ${(screenY + oy).toFixed(1)}px, 0) translate(${translateAnchor}) scale(${labelScale.toFixed(3)})`;
          el.style.opacity = opacity.toFixed(3);
          el.style.zIndex = worldZ >= 0 ? "6" : "3";
        }
      });

      minorStars.forEach((star, mIdx) => {
        const slot = ORBITAL_WORDS.length + mIdx;
        const entry = ribbonEntries[star.curveIdx];
        const spec = entry.spec;
        const uT = (star.baseT + t * star.speed) % 1.0;

        spec.curve.getPoint(uT, tmpVec);
        tmpVec.applyEuler(entry.group.rotation);
        posAttr.setXYZ(slot, tmpVec.x, tmpVec.y, tmpVec.z);

        projVec.copy(tmpVec).applyMatrix4(ribbonsGroup.matrixWorld);
        const depthNorm = THREE.MathUtils.clamp((projVec.z + 3.4) / 6.8, 0.0, 1.0);
        const twinkle = 0.74 + 0.26 * Math.sin(t * 2.0 + mIdx * 2.1);

        sizeAttr.setX(slot, star.size * (0.75 + 0.35 * depthNorm));
        intAttr.setX(slot, (0.65 + 0.45 * depthNorm) * twinkle);
      });

      posAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      intAttr.needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener("resize", updateCameraFraming);

      reliefGeometry.dispose();
      reliefMaterial.dispose();
      rimGeometry.dispose();
      rimMaterial.dispose();
      auraGeometry.dispose();
      auraMaterial.dispose();
      sphereGeo.dispose();
      sphereMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      nodeGeo.dispose();
      nodeMat.dispose();
      ribbonEntries.forEach((entry) => {
        entry.geometry.dispose();
        entry.material.dispose();
      });
      renderer.dispose();
    };
  }, [stageRef, centerCopyRef, wordRefs, interactionRef]);

  return <canvas ref={canvasRef} className={styles.webglCanvas} />;
};
