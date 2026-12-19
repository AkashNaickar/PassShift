import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Camera, CameraOff, Pause, Play, Wind } from "lucide-react";
import {
  CORRIDOR_CHECKPOINTS, ROAD_SURFACE_LABELS, classifyRoadSurface, corridorCheckpoint,
  evaluateCheckpointRisk, findHourPoint, formatIstClock, freezingLevelAtHour, getScenarioSummary,
  hourIso,
  type CorridorCheckpointId, type HourlyCorridorForecast, type ScenarioId, type VehicleClassId
} from "@passshift/shared";
import { STATUS_LABEL } from "./ScenarioExperience";
import "./lens.css";

type CameraState = "off" | "requesting" | "active" | "unavailable";

type Rgb = [number, number, number];

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

function hexToRgb(hex: string): Rgb {
  const raw = hex.replace("#", "");
  const full = raw.length === 3 ? raw.split("").map(ch => ch + ch).join("") : raw;
  const value = Number.parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function scaleRgb(rgb: Rgb, factor: number): Rgb {
  return [Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor)))];
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k)];
}

function rgbCss(rgb: Rgb) {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function rgbaCss(rgb: Rgb, alpha: number) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp01(alpha).toFixed(3)})`;
}

interface Particle {
  x: number; y: number; radius: number; vy: number; vx: number; phase: number; alpha: number;
}

function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeParticles(count: number, seed: number, snowRate: number, windKmh: number): Particle[] {
  const random = makeRandom(seed);
  const turbulence = Math.min(2.4, windKmh / 22);
  const radiusMax = snowRate >= 3 ? 3.8 : snowRate >= 1 ? 2.8 : 2.1;
  return Array.from({ length: count }, () => ({
    x: random(),
    y: random(),
    radius: 0.7 + random() * radiusMax,
    vy: 0.07 + random() * 0.16 + Math.min(0.22, snowRate * 0.035),
    vx: (windKmh / 70) * (0.28 + random() * 0.3) + (random() - 0.5) * 0.08 * turbulence,
    phase: random() * Math.PI * 2,
    alpha: 0.45 + random() * 0.48
  }));
}

export function SnowLens({ forecast, vehicleClass, hourOffset, setHourOffset, selectedCheckpoint,
  setSelectedCheckpoint }: {
  forecast: HourlyCorridorForecast;
  vehicleClass: VehicleClassId;
  hourOffset: number;
  setHourOffset: Dispatch<SetStateAction<number>>;
  selectedCheckpoint: CorridorCheckpointId;
  setSelectedCheckpoint: (next: CorridorCheckpointId) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [cameraState, setCameraState] = useState<CameraState>("off");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const summary = getScenarioSummary(forecast.id as ScenarioId);
  const point = findHourPoint(forecast, selectedCheckpoint, hourOffset);
  const risk = evaluateCheckpointRisk(point, vehicleClass);
  const freezing = freezingLevelAtHour(forecast, hourOffset);
  const surface = classifyRoadSurface(point);
  const surfaceLabel = ROAD_SURFACE_LABELS[surface];
  const pointLabel = corridorCheckpoint(selectedCheckpoint);
  const clock = formatIstClock(hourIso(forecast.baseTimeIso, hourOffset));
  const particleCount = point.snowCmPerHr > 0.02 ? Math.min(640, Math.round(45 + point.snowCmPerHr * 165)) : 0;
  const seed = useMemo(() => {
    const index = CORRIDOR_CHECKPOINTS.findIndex(item => item.id === selectedCheckpoint);
    return 9187 + index * 977 + Math.round(hourOffset * 31 + point.snowCmPerHr * 61);
  }, [selectedCheckpoint, hourOffset, point.snowCmPerHr]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState("off");
  }, []);

  async function toggleCamera() {
    if (cameraState === "active" || cameraState === "requesting") { stopCamera(); return; }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraState("unavailable");
      return;
    }
    setCameraState("requesting");
    let timedOut = false;
    const request = navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } }, audio: false
    });
    // Headless browsers may leave a permission prompt unanswered; never leave the UI stuck requesting.
    const timeout = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => { timedOut = true; reject(new Error("Camera permission prompt timed out")); }, 3200);
      request.finally(() => clearTimeout(timer)).catch(() => undefined);
    });
    try {
      const stream = await Promise.race([request, timeout]);
      if (timedOut) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraState("active");
    } catch {
      void request.then(stream => stream.getTracks().forEach(track => track.stop())).catch(() => undefined);
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      setCameraState("unavailable");
    }
  }

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setHourOffset(current => (current >= 35 ? 0 : current + 1));
    }, Math.round(950 / speed));
    return () => clearInterval(timer);
  }, [playing, speed, setHourOffset]);

  useEffect(() => {
    const canvasMaybe = canvasRef.current;
    if (!canvasMaybe) return;
    const ctxMaybe = canvasMaybe.getContext("2d");
    if (!ctxMaybe) return;
    const canvas: HTMLCanvasElement = canvasMaybe;
    const ctx: CanvasRenderingContext2D = ctxMaybe;
    const reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rate = point.snowCmPerHr;
    const wind = point.windKmh;
    const vis = point.visibilityM;
    const temp = point.tempC;
    const effectiveSnow = risk.effectiveSnowCm;
    const arActive = cameraState === "active";
    const isPortal = selectedCheckpoint === "south_portal" || selectedCheckpoint === "north_portal";
    const particles = makeParticles(particleCount, seed, rate, wind);
    const surfacePalette: Record<string, [string, string, string]> = {
      DRY_ASPHALT: ["#2a3440", "#39495a", "#1b232c"],
      WET_SLUSH: ["#2b3644", "#45576a", "#1a2330"],
      PACKED_SNOW: ["#3f4c59", "#5b6a78", "#26323e"],
      GLAZED_BLACK_ICE: ["#0e1925", "#1f3b52", "#060b12"]
    };
    const palette = surfacePalette[surface] ?? surfacePalette.DRY_ASPHALT!;
    // High-contrast alpine storm sky: #1E293B -> #475569 -> #94A3B8.
    const hourMatch = /(\d{1,2}):/.exec(clock);
    const hourOfDay = hourMatch ? Number(hourMatch[1]) % 24 : 12;
    const daylight = clamp01(Math.sin(((hourOfDay - 5.5) / 13) * Math.PI));
    const hourScale = 0.82 + daylight * 0.18;
    const visClamped = Math.max(40, Math.min(1000, vis));
    const visDepth = clamp01((1000 - visClamped) / (1000 - 40));
    const storm = clamp01((rate / 5.2) * 0.55 + (effectiveSnow / 42) * 0.25 + visDepth * 0.32);
    const skyTop = mixRgb(scaleRgb(hexToRgb("#1e293b"), hourScale), hexToRgb("#475569"), storm * 0.12);
    const skyMid = mixRgb(scaleRgb(hexToRgb("#475569"), hourScale), hexToRgb("#64748b"), storm * 0.16);
    const skyLow = mixRgb(scaleRgb(hexToRgb("#94a3b8"), hourScale), hexToRgb("#94a3b8"), storm * 0.2);
    const fogTopRgb = mixRgb(skyMid, hexToRgb("#475569"), 0.35);
    const fogMidRgb = mixRgb(skyLow, hexToRgb("#64748b"), 0.45);
    const fogLowRgb = mixRgb(skyLow, hexToRgb("#94a3b8"), 0.5);
    const fogT = clamp01(1 - Math.log(visClamped / 40) / Math.log(1000 / 40));
    const fogAmount = Math.min(0.82, Math.pow(fogT, 0.78));
    const snowLight = mixRgb(scaleRgb(hexToRgb("#e2edf5"), 0.82 + daylight * 0.18), fogMidRgb, storm * 0.18);
    const snowShadow = mixRgb(hexToRgb("#7b91a6"), fogMidRgb, storm * 0.25 + (1 - daylight) * 0.12);
    const snowBright = mixRgb(hexToRgb("#f1f7fc"), fogMidRgb, storm * 0.16);
    let width = 0, height = 0, dpr = 1, raf = 0, last = performance.now(), frames = 0, lastStamp = 0, alive = true;

    function resize() {
      const bounds = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(1, bounds.width);
      height = Math.max(1, bounds.height);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawBackdrop() {
      if (arActive) return;
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, rgbCss(skyTop));
      sky.addColorStop(0.54, rgbCss(skyMid));
      sky.addColorStop(1, rgbCss(skyLow));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      // low twilight glow on the horizon, never white
      const glowRgb = mixRgb(skyLow, hexToRgb("#cbd5e1"), 0.28);
      const glow = ctx.createRadialGradient(width * 0.68, height * 0.57, 4, width * 0.68, height * 0.57, width * 0.55);
      glow.addColorStop(0, rgbaCss(glowRgb, 0.24 * (1 - fogAmount * 0.55)));
      glow.addColorStop(1, rgbaCss(glowRgb, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      // Layered jagged Himalayan ridges, far to near, fading with depth fog at 1000/125/40 m visibility.
      const ridges: Array<{ depth: number; base: number; amp: number; peaks: number; rock: Rgb; offset: number }> = [
        { depth: 5200, base: 0.618, amp: 0.235, peaks: 20, rock: hexToRgb("#334155"), offset: 101 },
        { depth: 3900, base: 0.638, amp: 0.205, peaks: 24, rock: hexToRgb("#2b3a4e"), offset: 211 },
        { depth: 2700, base: 0.662, amp: 0.17, peaks: 28, rock: hexToRgb("#223044"), offset: 307 },
        { depth: 1600, base: 0.686, amp: 0.135, peaks: 32, rock: hexToRgb("#182536"), offset: 401 },
        { depth: 760, base: 0.708, amp: 0.095, peaks: 36, rock: hexToRgb("#0f1a2a"), offset: 503 }
      ];
      for (const ridge of ridges) {
        const near = 1 - (ridge.depth - 760) / (5200 - 760);
        const fade = Math.max(0.1 + near * 0.46, Math.exp(-ridge.depth / Math.max(420, visClamped * 7)));
        const rock = mixRgb(ridge.rock, fogMidRgb, 1 - fade);
        const snowTint = mixRgb(mixRgb(hexToRgb("#cbd5e1"), skyLow, 0.2), fogMidRgb, 1 - fade * 0.9);
        const rng = makeRandom(seed + ridge.offset);
        const points: Array<[number, number]> = [];
        const step = width / ridge.peaks;
        for (let i = 0; i <= ridge.peaks; i++) {
          const jitter = i === 0 || i === ridge.peaks ? 0 : (rng() - 0.5) * step * 0.5;
          const x = Math.max(0, Math.min(width, i * step + jitter));
          const jag = rng();
          const peak = i % 2 === 0 ? Math.pow(jag, 0.72) : Math.pow(jag, 1.5) * 0.42;
          const wave = 0.5 + 0.5 * Math.sin(i * 0.83 + ridge.offset);
          const y = height * ridge.base - height * ridge.amp * (0.16 + peak * 0.74 + wave * 0.1);
          points.push([x, y]);
        }
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, height);
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.globalAlpha = clamp01(0.24 + fade * 0.76);
        ctx.fillStyle = rgbCss(rock);
        ctx.fill();
        if (fade > 0.07) {
          ctx.globalAlpha = clamp01(fade * 0.58);
          ctx.fillStyle = rgbCss(snowTint);
          for (let i = 1; i < points.length - 1; i += 2) {
            const start = points[i]!;
            const end = points[i + 1]!;
            const drop = height * (0.028 + (i % 4) * 0.008);
            ctx.beginPath();
            ctx.moveTo(start[0], start[1]);
            ctx.lineTo(end[0], end[1]);
            ctx.lineTo(start[0] + (end[0] - start[0]) * 0.42, Math.min(start[1], end[1]) + drop);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      }
      // Valley haze pooling at the foot of the range.
      const haze = ctx.createLinearGradient(0, height * 0.54, 0, height * 0.74);
      haze.addColorStop(0, rgbaCss(fogMidRgb, 0));
      haze.addColorStop(0.68, rgbaCss(fogMidRgb, 0.2 + fogAmount * 0.44));
      haze.addColorStop(1, rgbaCss(fogLowRgb, 0.34 + fogAmount * 0.46));
      ctx.fillStyle = haze;
      ctx.fillRect(0, height * 0.54, width, height * 0.2);
    }

    function drawRoad() {
      const roadTop = height * 0.68;
      const bottom = height;
      const centerX = width * 0.5;
      const topHalf = width * 0.052;
      const bottomHalf = width * 0.62;
      const halfAt = (t: number) => topHalf + (bottomHalf - topHalf) * t;
      const snowCover = clamp01(0.26 + effectiveSnow / 24 + (surface === "PACKED_SNOW" ? 0.3 : surface === "WET_SLUSH" ? 0.17 : 0));
      // perspective road trapezoid
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(centerX - topHalf, roadTop);
      ctx.lineTo(centerX + topHalf, roadTop);
      ctx.lineTo(centerX + bottomHalf, bottom);
      ctx.lineTo(centerX - bottomHalf, bottom);
      ctx.closePath();
      const asphalt = ctx.createLinearGradient(0, roadTop, 0, bottom);
      asphalt.addColorStop(0, palette[2]);
      asphalt.addColorStop(0.4, palette[0]);
      asphalt.addColorStop(1, palette[1]);
      ctx.fillStyle = asphalt;
      ctx.globalAlpha = arActive ? 0.72 : 1;
      ctx.fill();
      ctx.save();
      ctx.clip();

      // wet / ice sheen
      if (surface === "WET_SLUSH" || surface === "GLAZED_BLACK_ICE" || surface === "PACKED_SNOW") {
        const sheen = ctx.createLinearGradient(width * 0.2, roadTop, width * 0.8, bottom);
        sheen.addColorStop(0, surface === "GLAZED_BLACK_ICE" ? "rgba(125, 211, 232, 0.22)" : "rgba(203, 225, 240, 0.16)");
        sheen.addColorStop(0.5, "rgba(203, 225, 240, 0.03)");
        sheen.addColorStop(1, surface === "PACKED_SNOW" ? "rgba(226, 238, 247, 0.2)" : "rgba(125, 211, 232, 0.14)");
        ctx.fillStyle = sheen;
        ctx.fillRect(0, roadTop, width, bottom - roadTop);
      }

      // snow-covered shoulders inside the carriageway
      const leftEdgeSnow = ctx.createLinearGradient(centerX - bottomHalf, 0, centerX - topHalf, 0);
      leftEdgeSnow.addColorStop(0, rgbaCss(snowLight, 0.5 * snowCover + 0.16));
      leftEdgeSnow.addColorStop(1, rgbaCss(snowLight, 0));
      ctx.fillStyle = leftEdgeSnow;
      ctx.beginPath();
      ctx.moveTo(centerX - topHalf, roadTop);
      ctx.lineTo(centerX - topHalf + topHalf * 0.9, roadTop);
      ctx.lineTo(centerX - bottomHalf + bottomHalf * 0.34, bottom);
      ctx.lineTo(centerX - bottomHalf, bottom);
      ctx.closePath();
      ctx.fill();
      const rightEdgeSnow = ctx.createLinearGradient(centerX + bottomHalf, 0, centerX + topHalf, 0);
      rightEdgeSnow.addColorStop(0, rgbaCss(snowLight, 0.5 * snowCover + 0.16));
      rightEdgeSnow.addColorStop(1, rgbaCss(snowLight, 0));
      ctx.fillStyle = rightEdgeSnow;
      ctx.beginPath();
      ctx.moveTo(centerX + topHalf, roadTop);
      ctx.lineTo(centerX + topHalf - topHalf * 0.9, roadTop);
      ctx.lineTo(centerX + bottomHalf - bottomHalf * 0.34, bottom);
      ctx.lineTo(centerX + bottomHalf, bottom);
      ctx.closePath();
      ctx.fill();

      // irregular snow patches over the asphalt
      const patchRng = makeRandom(seed + 6151);
      for (let i = 0; i < 18; i++) {
        const t = Math.pow(patchRng(), 1.25);
        const y = roadTop + (bottom - roadTop) * t;
        const bias = patchRng() < 0.5 ? -1 : 1;
        const x = centerX + halfAt(t) * (0.25 + patchRng() * 0.62) * bias;
        const rx = Math.min(width * 0.12, Math.max(3, halfAt(t) * (0.16 + patchRng() * 0.26)));
        const ry = Math.max(1.2, (bottom - roadTop) * (0.006 + t * 0.026));
        ctx.fillStyle = rgbaCss(i % 3 === 0 ? snowBright : snowLight, (0.12 + patchRng() * 0.22) * snowCover);
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // four wheel ruts converging in perspective
      for (const offset of [-0.7, -0.38, 0.38, 0.7]) {
        const topX = centerX + offset * topHalf * 0.8;
        const bottomX = centerX + offset * bottomHalf;
        const topW = Math.max(1.2, topHalf * 0.14);
        const bottomW = Math.max(5, bottomHalf * 0.075);
        ctx.beginPath();
        ctx.moveTo(topX - topW, roadTop);
        ctx.lineTo(topX + topW, roadTop);
        ctx.lineTo(bottomX + bottomW, bottom);
        ctx.lineTo(bottomX - bottomW, bottom);
        ctx.closePath();
        ctx.fillStyle = surface === "PACKED_SNOW" ? rgbaCss(hexToRgb("#334155"), 0.3) : rgbaCss(hexToRgb("#0b1320"), 0.24);
        ctx.fill();
      }

      // center dashed line in perspective
      ctx.fillStyle = surface === "PACKED_SNOW" ? rgbaCss(hexToRgb("#cbd5e1"), 0.42) : rgbaCss(hexToRgb("#e2e8f0"), 0.52);
      for (let i = 0; i < 6; i++) {
        const t0 = 0.02 + i * 0.165;
        const t1 = t0 + 0.085;
        const y0 = roadTop + (bottom - roadTop) * Math.pow(t0, 1.18);
        const y1 = roadTop + (bottom - roadTop) * Math.pow(t1, 1.18);
        const w0 = Math.max(0.8, halfAt(t0) * 0.035);
        const w1 = Math.max(1.5, halfAt(t1) * 0.04);
        ctx.beginPath();
        ctx.moveTo(centerX - w0, y0);
        ctx.lineTo(centerX + w0, y0);
        ctx.lineTo(centerX + w1, y1);
        ctx.lineTo(centerX - w1, y1);
        ctx.closePath();
        ctx.fill();
      }

      // black ice glints
      if (surface === "GLAZED_BLACK_ICE") {
        ctx.strokeStyle = "rgba(165, 232, 250, 0.62)";
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 7; i++) {
          const t = 0.14 + (i / 7) * 0.7;
          const y = roadTop + (bottom - roadTop) * t;
          const spread = halfAt(t);
          ctx.beginPath();
          ctx.moveTo(centerX - spread * 0.56, y);
          ctx.lineTo(centerX - spread * 0.24, y - Math.max(1, 3 * t));
          ctx.stroke();
        }
      }
      ctx.restore();
      ctx.restore();

      // flanking snowbanks
      const bankBase = Math.min(46, 12 + effectiveSnow * 1.35 + (surface === "PACKED_SNOW" ? 9 : 0));
      for (const side of [-1, 1] as const) {
        const rng = makeRandom(seed + (side < 0 ? 811 : 977));
        const steps = 24;
        const outer: Array<[number, number]> = [];
        const inner: Array<[number, number]> = [];
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const y = roadTop + (bottom - roadTop) * t;
          const edge = centerX + side * halfAt(t);
          const mound = 0.55 + 0.45 * Math.sin(i * 1.9 + side * 1.3) + (rng() - 0.5) * 0.25;
          const bankW = Math.max(4, (bankBase * (0.3 + t * 0.9) + (bottom - roadTop) * 0.1 * t) * mound);
          outer.push([edge + side * bankW, y]);
          inner.push([edge - side * Math.min(3, topHalf * 0.18), y]);
        }
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(outer[0]![0], outer[0]![1]);
        for (const [x, y] of outer) ctx.lineTo(x, y);
        for (let i = inner.length - 1; i >= 0; i--) ctx.lineTo(inner[i]![0], inner[i]![1]);
        ctx.closePath();
        const bankGrad = ctx.createLinearGradient(0, roadTop, 0, bottom);
        bankGrad.addColorStop(0, rgbaCss(mixRgb(snowLight, fogMidRgb, 0.25), 0.86));
        bankGrad.addColorStop(0.55, rgbaCss(snowLight, 0.95));
        bankGrad.addColorStop(1, rgbaCss(snowShadow, 0.95));
        ctx.fillStyle = bankGrad;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(inner[0]![0], inner[0]![1]);
        for (const [x, y] of inner) ctx.lineTo(x, y);
        ctx.strokeStyle = rgbaCss(snowShadow, 0.55);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      // orange/white delineator posts along both shoulders
      const posts = [0.055, 0.13, 0.225, 0.34, 0.475, 0.63];
      for (const side of [-1, 1] as const) {
        for (const t of posts) {
          const y = roadTop + (bottom - roadTop) * t;
          const x = centerX + side * (halfAt(t) + 2);
          const postH = Math.max(8, (bottom - roadTop) * (0.09 + t * 0.62));
          const postW = Math.max(1.5, postH * 0.15);
          ctx.save();
          ctx.globalAlpha = clamp01(0.5 + t * 0.6);
          ctx.fillStyle = "rgba(8, 15, 26, 0.4)";
          ctx.fillRect(x - postW * 0.8, y - 1.5, postW * 1.6, Math.max(1.5, postW * 0.35));
          ctx.fillStyle = "#e2e8f0";
          ctx.fillRect(x - postW / 2, y - postH, postW, postH);
          ctx.fillStyle = "#334155";
          ctx.fillRect(x - postW / 2, y - postH * 0.88, postW, postH * 0.24);
          ctx.fillRect(x - postW / 2, y - postH * 0.48, postW, postH * 0.14);
          ctx.fillStyle = "rgba(248, 250, 252, 0.92)";
          ctx.fillRect(x - postW / 2, y - postH, postW, Math.max(1, postH * 0.06));
          ctx.restore();
        }
      }
    }

    function traceArch(cx: number, baseY: number, archWidth: number, archHeight: number) {
      const radius = archWidth / 2;
      const sideHeight = Math.max(0, archHeight - radius);
      const springY = baseY - sideHeight;
      ctx.beginPath();
      ctx.moveTo(cx - radius, baseY);
      ctx.lineTo(cx - radius, springY);
      ctx.arc(cx, springY, radius, Math.PI, Math.PI * 2);
      ctx.lineTo(cx + radius, baseY);
      ctx.closePath();
    }

    function drawPortal() {
      if (!isPortal) return;
      const roadTop = height * 0.68;
      const baseY = roadTop + (height - roadTop) * 0.07;
      const outerW = Math.min(width * 0.24, height * 0.44);
      const outerH = outerW * 0.9;
      const wall = Math.max(4, outerW * 0.13);
      const innerW = outerW - wall * 2;
      const innerH = outerH - wall * 1.2;
      const cx = width * 0.5;
      ctx.save();
      // stone/concrete portal surround
      traceArch(cx, baseY, outerW, outerH);
      const face = ctx.createLinearGradient(cx - outerW / 2, baseY - outerH, cx + outerW / 2, baseY);
      face.addColorStop(0, "#64748b");
      face.addColorStop(0.45, "#475569");
      face.addColorStop(1, "#1e293b");
      ctx.fillStyle = face;
      ctx.fill();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.75)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // snow on the arch crown
      const outerR = outerW / 2;
      const outerSpringY = baseY - Math.max(0, outerH - outerR);
      ctx.beginPath();
      ctx.arc(cx, outerSpringY, Math.max(1, outerR - 1.2), Math.PI * 1.06, Math.PI * 1.94);
      ctx.strokeStyle = rgbaCss(snowLight, 0.85);
      ctx.lineWidth = Math.max(1.6, outerW * 0.03);
      ctx.lineCap = "round";
      ctx.stroke();
      // dark arched tunnel mouth
      traceArch(cx, baseY, innerW, innerH);
      const mouth = ctx.createLinearGradient(0, baseY - innerH, 0, baseY);
      mouth.addColorStop(0, "#020617");
      mouth.addColorStop(0.58, "#0a1424");
      mouth.addColorStop(1, "#101c2f");
      ctx.fillStyle = mouth;
      ctx.fill();
      ctx.strokeStyle = "rgba(100, 116, 139, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      // faint receding tunnel lamps
      const innerR = innerW / 2;
      const innerSpringY = baseY - Math.max(0, innerH - innerR);
      ctx.fillStyle = "rgba(226, 232, 240, 0.5)";
      for (let i = 0; i < 3; i++) {
        const scale = 1 - i * 0.24;
        const lampY = innerSpringY + innerR * (0.3 + i * 0.1);
        const lampR = Math.max(0.7, innerR * 0.055 * scale);
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(cx + side * innerR * 0.34 * scale, lampY, lampR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // shoulder wing walls
      ctx.fillStyle = "#243247";
      ctx.beginPath();
      ctx.moveTo(cx - outerW / 2, baseY);
      ctx.lineTo(cx - outerW / 2 - wall * 0.75, baseY + wall * 0.25);
      ctx.lineTo(cx - outerW / 2, baseY - outerH * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + outerW / 2, baseY);
      ctx.lineTo(cx + outerW / 2 + wall * 0.75, baseY + wall * 0.25);
      ctx.lineTo(cx + outerW / 2, baseY - outerH * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function drawFog() {
      if (fogAmount <= 0.01) return;
      const fog = ctx.createLinearGradient(0, height * 0.34, 0, height * 0.78);
      fog.addColorStop(0, rgbaCss(fogTopRgb, fogAmount * 0.24));
      fog.addColorStop(0.48, rgbaCss(fogMidRgb, fogAmount * 0.46));
      fog.addColorStop(1, rgbaCss(fogLowRgb, fogAmount * 0.58));
      ctx.fillStyle = fog;
      ctx.fillRect(0, 0, width, height * 0.78);
      // Low valley fog sits behind the road so asphalt, snowbanks and posts keep contrast.
      if (fogAmount > 0.45) {
        const bank = ctx.createLinearGradient(0, height * 0.52, 0, height * 0.72);
        bank.addColorStop(0, rgbaCss(fogLowRgb, 0));
        bank.addColorStop(0.6, rgbaCss(fogLowRgb, (fogAmount - 0.45) * 0.44));
        bank.addColorStop(1, rgbaCss(fogLowRgb, 0));
        ctx.fillStyle = bank;
        ctx.fillRect(0, height * 0.52, width, height * 0.2);
      }
    }

    function drawParticles(dt: number) {
      if (!particles.length) return;
      const elapsed = performance.now() / 1000;
      const driftBias = wind / 70;
      ctx.save();
      for (const particle of particles) {
        if (!reducedMotion) {
          particle.y += particle.vy * dt * (0.5 + rate * 0.16);
          particle.x += (particle.vx + Math.sin(elapsed * 1.4 + particle.phase) * 0.012 * (1 + wind / 30)) * dt * (0.6 + rate * 0.14);
          if (particle.y > 1.04) { particle.y = -0.05; particle.x = (particle.x + Math.random() * 0.8) % 1; }
          if (particle.x > 1.04) particle.x -= 1.08;
          if (particle.x < -0.04) particle.x += 1.08;
        }
        const px = particle.x * width;
        const py = particle.y * height;
        ctx.globalAlpha = Math.min(1, particle.alpha * (rate > 2 ? 1.05 : 0.9));
        ctx.fillStyle = "#f8fdff";
        if (wind > 32 && driftBias > 0.4) {
          ctx.strokeStyle = "rgba(248, 253, 255, 0.9)";
          ctx.lineWidth = Math.max(1, particle.radius * 0.85);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - particle.radius * (1.4 + driftBias * 3.2), py - particle.radius * 1.5);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(px, py, particle.radius * 0.72, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, particle.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    function drawVignette() {
      const vignette = ctx.createRadialGradient(width * 0.5, height * 0.46, width * 0.22, width * 0.5, height * 0.5, width * 0.8);
      vignette.addColorStop(0, "rgba(2, 6, 23, 0)");
      vignette.addColorStop(1, "rgba(2, 6, 23, 0.36)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    }

    function render(now: number, dt: number) {
      ctx.clearRect(0, 0, width, height);
      drawBackdrop();
      drawFog();
      drawRoad();
      drawPortal();
      drawParticles(dt);
      if (!arActive) drawVignette();
      // HUD-agnostic temperature cue: tiny frost sparkle dots when well below freezing
      if (temp <= -2 && !arActive) {
        ctx.fillStyle = "rgba(210, 243, 255, 0.5)";
        for (let i = 0; i < 22; i++) {
          const sx = ((i * 97 + 13) % 100) / 100 * width;
          const sy = ((i * 53 + 29) % 60) / 100 * height * 0.7;
          ctx.fillRect(sx, sy, 1.5, 1.5);
        }
      }
      frames += 1;
      if (now - lastStamp > 250) { canvas.dataset.frames = String(frames); lastStamp = now; }
    }

    resize();
    const observer = new ResizeObserver(() => {
      resize();
      if (reducedMotion) render(performance.now(), 0);
    });
    observer.observe(canvas);
    if (reducedMotion) {
      canvas.dataset.frames = "static";
      render(performance.now(), 0);
    } else {
      const loop = (now: number) => {
        if (!alive) return;
        const dt = Math.min(0.06, Math.max(0.001, (now - last) / 1000));
        last = now;
        render(now, dt);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [forecast.id, selectedCheckpoint, hourOffset, clock, particleCount, seed, point.snowCmPerHr, point.windKmh,
    point.visibilityM, point.tempC, risk.effectiveSnowCm, surface, cameraState]);

  const cameraMessage = cameraState === "requesting" ? "Requesting camera permission…"
    : cameraState === "active" ? "Camera AR active · snow and visibility composited over camera."
    : cameraState === "unavailable" ? "Camera unavailable — using the procedural alpine backdrop."
    : "";

  return <section className="panel snowLens" aria-label="Snow and visibility lens">
    <div className="lensHead">
      <div>
        <h2>Snow &amp; Visibility</h2>
        <p>{summary.label} · {pointLabel.shortName} · {clock} IST (+{hourOffset}h)</p>
      </div>
      <div className="lensHeadActions">
        <button type="button" className="cameraBtn" aria-pressed={cameraState === "active"}
          onClick={() => { if (cameraState === "active" || cameraState === "requesting") stopCamera(); else void toggleCamera(); }}>
          {cameraState === "active" ? <CameraOff size={15} aria-hidden="true"/> : <Camera size={15} aria-hidden="true"/>}
          {cameraState === "active" ? "Disable Camera AR" : "Enable Camera AR"}
        </button>
      </div>
    </div>
    {cameraMessage && <p className="cameraNotice" role="status" data-camera-state={cameraState}>{cameraMessage}</p>}

    <div className="lensStage" data-surface={surface} data-camera-state={cameraState}>
      <video ref={videoRef} className="lensCamera" data-active={cameraState === "active"} autoPlay muted playsInline aria-hidden="true" />
      <canvas ref={canvasRef} className="lensCanvas" data-engine="canvas-60fps" data-hour={hourOffset}
        data-snow-rate={point.snowCmPerHr} data-visible-m={point.visibilityM}
        aria-label={`Animated snow and visibility visualization at ${pointLabel.shortName}, +${hourOffset}h: snowfall ${point.snowCmPerHr.toFixed(1)} cm/hr, temperature ${point.tempC.toFixed(1)}°C, wind ${point.windKmh.toFixed(0)} km/h, visibility ${Math.round(point.visibilityM)} m, surface ${surfaceLabel}`} />
      <div className="lensHud" aria-label="Snow lens readouts">
        <div className="lensHudRow">
          <div className="hudCell" data-metric="snowfall"><small>Snow</small><b>{point.snowCmPerHr.toFixed(2)} <span>cm/hr</span></b></div>
          <div className="hudCell" data-metric="temperature"><small>Temp</small><b>{point.tempC.toFixed(1).replace("-", "−")} <span>°C</span></b></div>
          <div className="hudCell" data-metric="wind"><small><Wind size={10} aria-hidden="true"/> Wind</small><b>{point.windKmh.toFixed(0)} <span>km/h</span></b></div>
          <div className="hudCell" data-metric="visibility"><small>Vis</small><b>{Math.round(point.visibilityM).toLocaleString("en-US")} <span>m</span></b></div>
          <div className="hudCell" data-metric="surface" data-surface={surface}><small>Surface</small><b>{surfaceLabel}</b></div>
          <div className="hudCell" data-metric="verdict" data-status={risk.status}><small>Verdict</small><b>{STATUS_LABEL[risk.status]}</b></div>
        </div>
        <div className="lensHudMeta">
          <span>Black ice {risk.blackIceRisk === "LOW" ? "low" : risk.blackIceRisk.toLowerCase()}</span>
          <span>Depth cue {effectiveDepth(risk.effectiveSnowCm)}</span>
          <span data-metric="freezing">Freezing level <b>{freezing.kind === "level" ? `~${freezing.altitudeM!.toLocaleString("en-US")} m` : freezing.kind === "above" ? ">3,120 m" : "<2,050 m"}</b></span>
        </div>
      </div>
    </div>

    <div className="lensControls">
      <div className="lensCheckpoints" role="group" aria-label="Snow lens checkpoint">
        {CORRIDOR_CHECKPOINTS.map(checkpoint => <button key={checkpoint.id} type="button"
          aria-pressed={selectedCheckpoint === checkpoint.id} data-checkpoint={checkpoint.id}
          onClick={() => setSelectedCheckpoint(checkpoint.id)}>{checkpoint.shortName}</button>)}
      </div>
      <div className="lensPlayback">
        <button type="button" className="lensPlay" aria-label={playing ? "Pause 36-hour loop" : "Play 36-hour loop"}
          aria-pressed={playing} data-playing={playing} onClick={() => setPlaying(!playing)}>
          {playing ? <Pause size={16} aria-hidden="true"/> : <Play size={16} aria-hidden="true"/>}{playing ? "Pause" : "Play"}
        </button>
        <label className="lensScrubber">
          <span>36-hour scrubber · +{hourOffset}h</span>
          <input type="range" min={0} max={35} step={1} value={hourOffset} aria-label="Forecast hour scrubber"
            onChange={event => setHourOffset(Number(event.target.value))} />
        </label>
        <div className="lensSpeed" role="group" aria-label="Playback speed">
          {([1, 2] as const).map(value => <button key={value} type="button" aria-pressed={speed === value}
            onClick={() => setSpeed(value)}>{value}×</button>)}
        </div>
      </div>
    </div>
    <p className="sectionCaption">Simulated forecast visualization · not live camera or road telemetry.</p>
  </section>;
}

function effectiveDepth(value: number) {
  return value <= 0 ? "0 cm" : value.toFixed(1) + " cm";
}
