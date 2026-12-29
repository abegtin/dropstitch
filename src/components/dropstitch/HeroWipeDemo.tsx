import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

type DemoMode = "drop" | "freeze" | "cadence";

const MODES: { id: DemoMode; label: string; stat: string; glitchTag: string }[] = [
  {
    id: "drop",
    label: "Dropped frame",
    stat: "f36 rebuilt · sharp 0.97×",
    glitchTag: "SKIPPED",
  },
  {
    id: "freeze",
    label: "Freeze hold",
    stat: "6-frame hold rebuilt",
    glitchTag: "FROZEN",
  },
  {
    id: "cadence",
    label: "AI stutter",
    stat: "Mod-5 rhythm smoothed",
    glitchTag: "STUTTER",
  },
];

const TOTAL_FRAMES = 72;
const FPS = 24;

/** Map smooth continuous frame time to the broken "Before" coordinate for each defect archetype. */
function brokenFrameFor(smoothF: number, mode: DemoMode): { f: number; hit: boolean } {
  const idx = Math.floor(smoothF);
  if (mode === "drop") {
    // 2 dropped frames right at f35-36 -> sudden forward jump
    if (idx === 34 || idx === 35) return { f: smoothF + 2.6, hit: true };
    if (idx === 68 || idx === 69) return { f: smoothF + 2.6, hit: true };
    return { f: smoothF, hit: false };
  }
  if (mode === "freeze") {
    // Hard 6-frame duplicate hold during high-speed tracking shot
    if (idx >= 30 && idx <= 36) return { f: 30, hit: true };
    return { f: smoothF, hit: false };
  }
  // Mod-5 AI cadence pulsation: 2 stalled frames then catch-up lunge
  const phase = idx % 5;
  if (phase === 1 || phase === 2) {
    return { f: idx - phase, hit: true };
  }
  if (phase === 3) {
    return { f: smoothF + 0.85, hit: false };
  }
  return { f: smoothF, hit: false };
}

/**
 * Draw a sleek, studio-grade 24fps night-viaduct automotive tracking shot purely on 2D Canvas (0 KB assets):
 * - 3-layer parallax (twilight skyline + suspension bridge, architectural viaduct columns with overhead warm sodium/LED lamps, wet asphalt road dashes)
 * - Stylized modern GT fastback silhouette with smooth Bezier bodywork, animated sweeping roof reflections synced to passing lights,
 *   rotating multi-spoke wheels, subtle suspension travel, volumetric headlamp cone, ruby LED taillight & wet-asphalt specular reflections.
 */
function drawAutomotiveScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frameTime: number,
  isHit: boolean,
) {
  const t = frameTime / TOTAL_FRAMES; // [0..1) continuous loop
  const horizonY = h * 0.635;

  // 1. Deep blue-hour atmospheric sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, "#06080d");
  sky.addColorStop(0.5, "#0d131f");
  sky.addColorStop(0.84, "#171f2c");
  sky.addColorStop(1, "#26252a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + 2);

  // Subtle warm horizon haze
  const haze = ctx.createRadialGradient(w * 0.68, horizonY, 10, w * 0.68, horizonY, w * 0.55);
  haze.addColorStop(0, "rgba(229, 164, 82, 0.16)");
  haze.addColorStop(0.45, "rgba(116, 146, 184, 0.08)");
  haze.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, w, horizonY + 2);

  // 2. Far parallax: distant bridge towers & subtle city ridge
  const farShift = (t * 260) % 260;
  ctx.fillStyle = "#0b0f17";
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  for (let x = -260; x <= w + 260; x += 260) {
    const bx = x - farShift;
    ctx.lineTo(bx, horizonY - 22);
    ctx.lineTo(bx + 36, horizonY - 38);
    ctx.lineTo(bx + 84, horizonY - 26);
    ctx.lineTo(bx + 128, horizonY - 54);
    ctx.lineTo(bx + 168, horizonY - 46);
    ctx.lineTo(bx + 214, horizonY - 24);
    ctx.lineTo(bx + 260, horizonY - 22);
  }
  ctx.lineTo(w, horizonY);
  ctx.closePath();
  ctx.fill();

  // Distant bridge suspension cables & subtle skyline window pinpoints
  ctx.strokeStyle = "rgba(130, 152, 186, 0.14)";
  ctx.lineWidth = 1;
  for (let i = -1; i <= 4; i++) {
    const tx = i * 260 - farShift + 128;
    ctx.beginPath();
    ctx.moveTo(tx, horizonY - 94);
    ctx.lineTo(tx, horizonY - 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tx, horizonY - 90);
    ctx.quadraticCurveTo(tx + 130, horizonY - 30, tx + 260, horizonY - 90);
    ctx.stroke();

    // Warm distant harbor lights
    ctx.fillStyle = "rgba(236, 184, 108, 0.35)";
    ctx.fillRect(tx - 60, horizonY - 14, 2, 2);
    ctx.fillRect(tx - 32, horizonY - 22, 2, 2);
    ctx.fillRect(tx + 44, horizonY - 18, 2, 2);
    ctx.fillRect(tx + 88, horizonY - 12, 2, 2);
  }

  // 3. Midground architectural viaduct wall + rhythmic light portals (crystal-clear motion reference)
  const portalSpacing = 220;
  const midShift = (t * portalSpacing * 3) % portalSpacing;

  // Low concrete guardrail along viaduct edge
  const railGrad = ctx.createLinearGradient(0, horizonY - 18, 0, horizonY + 8);
  railGrad.addColorStop(0, "#1c212c");
  railGrad.addColorStop(0.5, "#141820");
  railGrad.addColorStop(1, "#0d1016");
  ctx.fillStyle = railGrad;
  ctx.fillRect(0, horizonY - 16, w, 24);
  ctx.fillStyle = "rgba(236, 236, 230, 0.08)";
  ctx.fillRect(0, horizonY - 16, w, 1);

  // Rhythmic slender lamp masts & overhead warm light pools
  const lampXs: number[] = [];
  for (let x = -portalSpacing; x < w + portalSpacing; x += portalSpacing) {
    const lx = x - midShift;
    lampXs.push(lx);

    // Architectural dark steel column
    ctx.fillStyle = "#161a23";
    ctx.fillRect(lx - 2, h * 0.16, 4.5, horizonY - h * 0.16 + 4);
    // Cantilever arm
    ctx.fillStyle = "#1f2532";
    ctx.fillRect(lx - 2, h * 0.16, 36, 3.5);

    // Overhead LED fixture bar
    ctx.fillStyle = "#f6dfb2";
    ctx.fillRect(lx + 16, h * 0.16 + 3, 18, 2.5);

    // Soft feathered atmospheric lamp halo (no hard geometric edges)
    const halo = ctx.createRadialGradient(lx + 25, h * 0.175, 2, lx + 25, h * 0.25, 115);
    halo.addColorStop(0, "rgba(255, 224, 168, 0.34)");
    halo.addColorStop(0.28, "rgba(245, 206, 140, 0.12)");
    halo.addColorStop(0.65, "rgba(245, 206, 140, 0.03)");
    halo.addColorStop(1, "rgba(245, 206, 140, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(lx - 95, h * 0.06, 240, h * 0.56);

    // Subtle ground light pool directly below lamp on wet road
    const pool = ctx.createRadialGradient(lx + 25, horizonY + 18, 4, lx + 25, horizonY + 34, 96);
    pool.addColorStop(0, "rgba(245, 206, 140, 0.14)");
    pool.addColorStop(0.55, "rgba(245, 206, 140, 0.04)");
    pool.addColorStop(1, "rgba(245, 206, 140, 0)");
    ctx.fillStyle = pool;
    ctx.fillRect(lx - 75, horizonY - 12, 200, 120);
  }

  // 4. Wet dark asphalt road surface
  const roadGrad = ctx.createLinearGradient(0, horizonY + 6, 0, h);
  roadGrad.addColorStop(0, "#0b0d12");
  roadGrad.addColorStop(0.45, "#0e1118");
  roadGrad.addColorStop(1, "#07080c");
  ctx.fillStyle = roadGrad;
  ctx.fillRect(0, horizonY + 6, w, h - horizonY);

  // Specular wet-asphalt reflections from overhead lamps
  for (const lx of lampXs) {
    const refl = ctx.createRadialGradient(lx + 25, h * 0.78, 4, lx + 25, h * 0.80, 62);
    refl.addColorStop(0, "rgba(240, 202, 138, 0.13)");
    refl.addColorStop(1, "rgba(240, 202, 138, 0)");
    ctx.fillStyle = refl;
    ctx.fillRect(lx - 45, horizonY + 12, 140, h - horizonY);
  }

  // Fast-moving crisp road dashes (foreground motion anchor)
  const dashStep = 112;
  const roadShift = (t * dashStep * 9) % dashStep;
  ctx.fillStyle = "rgba(236, 236, 230, 0.24)";
  for (let x = -dashStep; x < w + dashStep; x += dashStep) {
    ctx.fillRect(x - roadShift, h * 0.855, 54, 3);
  }
  ctx.fillStyle = "rgba(236, 236, 230, 0.08)";
  ctx.fillRect(0, h * 0.70, w, 1);

  // 5. Sleek Modern Low-Slung GT Fastback Coupe (refined sports proportions + live light sweep)
  const bounce = Math.sin(t * Math.PI * 6) * 0.85;
  const carW = w * 0.47;
  const carX = w * 0.26;
  const wheelY = h * 0.775;
  const wheelR = carW * 0.086;
  const carBaseY = wheelY + bounce;

  // Volumetric headlamp cone illuminating wet asphalt ahead
  const beamX = carX + carW * 0.965;
  const beamY = carBaseY - carW * 0.095;
  const headBeam = ctx.createLinearGradient(beamX, beamY, beamX + w * 0.34, beamY + 42);
  headBeam.addColorStop(0, "rgba(235, 244, 255, 0.36)");
  headBeam.addColorStop(0.45, "rgba(215, 232, 255, 0.10)");
  headBeam.addColorStop(1, "rgba(215, 232, 255, 0)");
  ctx.fillStyle = headBeam;
  ctx.beginPath();
  ctx.moveTo(beamX, beamY - 4);
  ctx.lineTo(beamX + w * 0.34, beamY - 10);
  ctx.lineTo(beamX + w * 0.34, h * 0.94);
  ctx.lineTo(beamX - 8, wheelY + wheelR * 0.6);
  ctx.closePath();
  ctx.fill();

  // Ruby taillight glow trailing onto wet asphalt
  const tailX = carX + carW * 0.022;
  const tailY = carBaseY - carW * 0.125;
  const tailGlow = ctx.createRadialGradient(tailX - 6, tailY + 4, 2, tailX - 24, tailY + 24, 76);
  tailGlow.addColorStop(0, "rgba(228, 72, 62, 0.44)");
  tailGlow.addColorStop(0.5, "rgba(228, 72, 62, 0.10)");
  tailGlow.addColorStop(1, "rgba(228, 72, 62, 0)");
  ctx.fillStyle = tailGlow;
  ctx.fillRect(tailX - 110, tailY - 40, 140, 130);

  // Ground contact shadow + wet underbody reflection
  const underShadow = ctx.createRadialGradient(
    carX + carW * 0.5,
    wheelY + wheelR * 0.92,
    carW * 0.08,
    carX + carW * 0.5,
    wheelY + wheelR * 0.92,
    carW * 0.58,
  );
  underShadow.addColorStop(0, "rgba(0, 0, 0, 0.94)");
  underShadow.addColorStop(0.72, "rgba(0, 0, 0, 0.65)");
  underShadow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = underShadow;
  ctx.beginPath();
  ctx.ellipse(carX + carW * 0.5, wheelY + wheelR * 0.92, carW * 0.56, wheelR * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle mirrored reflection smear below car on wet tarmac
  const tarmacRefl = ctx.createLinearGradient(carX, wheelY + wheelR, carX + carW, wheelY + wheelR);
  tarmacRefl.addColorStop(0, "rgba(228, 72, 62, 0.14)");
  tarmacRefl.addColorStop(0.35, "rgba(180, 195, 220, 0.07)");
  tarmacRefl.addColorStop(0.85, "rgba(210, 224, 245, 0.08)");
  tarmacRefl.addColorStop(1, "rgba(235, 244, 255, 0.16)");
  ctx.fillStyle = tarmacRefl;
  ctx.fillRect(carX + carW * 0.02, wheelY + wheelR * 0.9, carW * 0.96, 18);

  // Main Low-Slung GT Coupe Bodywork Path
  const buildBodyPath = () => {
    ctx.beginPath();
    // Rear lower diffuser corner
    ctx.moveTo(carX + carW * 0.028, carBaseY - carW * 0.015);
    // Crisp sculpted rear & integrated ducktail lip
    ctx.quadraticCurveTo(carX, carBaseY - carW * 0.075, carX + carW * 0.015, carBaseY - carW * 0.138);
    ctx.lineTo(carX + carW * 0.055, carBaseY - carW * 0.152);
    // Low sweeping GT fastback roofline
    ctx.bezierCurveTo(
      carX + carW * 0.21,
      carBaseY - carW * 0.242,
      carX + carW * 0.43,
      carBaseY - carW * 0.248,
      carX + carW * 0.585,
      carBaseY - carW * 0.215,
    );
    // Raked windshield flowing into long sculpted hood
    ctx.bezierCurveTo(
      carX + carW * 0.66,
      carBaseY - carW * 0.188,
      carX + carW * 0.71,
      carBaseY - carW * 0.150,
      carX + carW * 0.755,
      carBaseY - carW * 0.142,
    );
    // Long aggressive low hood down to aerodynamic nose
    ctx.bezierCurveTo(
      carX + carW * 0.875,
      carBaseY - carW * 0.132,
      carX + carW * 0.965,
      carBaseY - carW * 0.114,
      carX + carW * 0.994,
      carBaseY - carW * 0.068,
    );
    // Front splitter & chin
    ctx.quadraticCurveTo(carX + carW * 1.0, carBaseY - carW * 0.015, carX + carW * 0.955, carBaseY + carW * 0.006);
    // Lower sill back to rear
    ctx.lineTo(carX + carW * 0.055, carBaseY + carW * 0.008);
    ctx.closePath();
  };

  // Metallic graphite bodywork fill
  buildBodyPath();
  const bodyGrad = ctx.createLinearGradient(carX, carBaseY - carW * 0.25, carX, carBaseY + carW * 0.02);
  bodyGrad.addColorStop(0, "#3d4556");
  bodyGrad.addColorStop(0.32, "#252a35");
  bodyGrad.addColorStop(0.56, "#151921");
  bodyGrad.addColorStop(0.76, "#232833");
  bodyGrad.addColorStop(1, "#0c0f15");
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Dynamic specular reflection sweep gliding across bodywork as lamps pass overhead!
  ctx.save();
  buildBodyPath();
  ctx.clip();
  for (const lx of lampXs) {
    const sheenX = lx + 25;
    if (sheenX > carX - 90 && sheenX < carX + carW + 90) {
      const sheen = ctx.createLinearGradient(sheenX - 65, 0, sheenX + 65, 0);
      sheen.addColorStop(0, "rgba(255, 232, 188, 0)");
      sheen.addColorStop(0.5, "rgba(255, 232, 188, 0.22)");
      sheen.addColorStop(1, "rgba(255, 232, 188, 0)");
      ctx.fillStyle = sheen;
      ctx.fillRect(sheenX - 65, carBaseY - carW * 0.28, 130, carW * 0.30);
    }
  }
  // Crisp sculpted shoulder crease running along car side
  ctx.strokeStyle = "rgba(236, 240, 248, 0.24)";
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(carX + carW * 0.05, carBaseY - carW * 0.128);
  ctx.bezierCurveTo(
    carX + carW * 0.32,
    carBaseY - carW * 0.142,
    carX + carW * 0.66,
    carBaseY - carW * 0.135,
    carX + carW * 0.94,
    carBaseY - carW * 0.098,
  );
  ctx.stroke();

  // Subtle lower skirt highlight
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(carX + carW * 0.29, carBaseY - carW * 0.015);
  ctx.lineTo(carX + carW * 0.72, carBaseY - carW * 0.015);
  ctx.stroke();
  ctx.restore();

  // Roofline rim stroke (studio backlight edge)
  ctx.strokeStyle = "rgba(242, 236, 224, 0.38)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(carX + carW * 0.055, carBaseY - carW * 0.152);
  ctx.bezierCurveTo(
    carX + carW * 0.21,
    carBaseY - carW * 0.242,
    carX + carW * 0.43,
    carBaseY - carW * 0.248,
    carX + carW * 0.585,
    carBaseY - carW * 0.215,
  );
  ctx.stroke();

  // Sleek low-profile tinted cabin greenhouse
  ctx.beginPath();
  ctx.moveTo(carX + carW * 0.19, carBaseY - carW * 0.150);
  ctx.bezierCurveTo(
    carX + carW * 0.28,
    carBaseY - carW * 0.218,
    carX + carW * 0.44,
    carBaseY - carW * 0.222,
    carX + carW * 0.575,
    carBaseY - carW * 0.198,
  );
  ctx.lineTo(carX + carW * 0.695, carBaseY - carW * 0.146);
  ctx.lineTo(carX + carW * 0.19, carBaseY - carW * 0.142);
  ctx.closePath();
  const glassGrad = ctx.createLinearGradient(0, carBaseY - carW * 0.225, 0, carBaseY - carW * 0.14);
  glassGrad.addColorStop(0, "#0f1521");
  glassGrad.addColorStop(0.55, "#1b2536");
  glassGrad.addColorStop(1, "#0b0f16");
  ctx.fillStyle = glassGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(210, 222, 240, 0.22)";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Slim B-pillar divider inside glass
  ctx.strokeStyle = "#0c0f16";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(carX + carW * 0.435, carBaseY - carW * 0.218);
  ctx.lineTo(carX + carW * 0.422, carBaseY - carW * 0.142);
  ctx.stroke();

  // Razor-thin ruby taillight blade & crisp LED DRL headlamp
  ctx.fillStyle = "#f25749";
  ctx.beginPath();
  ctx.roundRect(carX + carW * 0.011, carBaseY - carW * 0.132, carW * 0.052, 4, 2);
  ctx.fill();

  ctx.fillStyle = "#eef5ff";
  ctx.beginPath();
  ctx.roundRect(carX + carW * 0.922, carBaseY - carW * 0.098, carW * 0.058, 3.8, 2);
  ctx.fill();

  // 6. Recessed wheel arches & rotating multi-spoke alloy wheels
  const wheelAngle = t * Math.PI * 18; // Fast crisp spin -> stutter stops spokes visibly!
  const wheelCenters = [carX + carW * 0.195, carX + carW * 0.805];

  for (const wx of wheelCenters) {
    // Dark wheel well arch
    ctx.fillStyle = "#060709";
    ctx.beginPath();
    ctx.arc(wx, wheelY, wheelR * 1.16, Math.PI * 0.98, Math.PI * 2.02);
    ctx.fill();

    // Tire outer wall
    ctx.fillStyle = "#0b0d11";
    ctx.beginPath();
    ctx.arc(wx, wheelY, wheelR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#222732";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Inner brake disc & subtle warm caliper
    ctx.fillStyle = "#181d26";
    ctx.beginPath();
    ctx.arc(wx, wheelY, wheelR * 0.66, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(212, 91, 75, 0.75)";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(wx, wheelY, wheelR * 0.50, -0.55, 0.45);
    ctx.stroke();

    // Rim lip
    ctx.strokeStyle = "#7e8798";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(wx, wheelY, wheelR * 0.69, 0, Math.PI * 2);
    ctx.stroke();

    // 7 rotating alloy spokes (super clear visual indicator of smooth vs frozen rotation!)
    ctx.save();
    ctx.translate(wx, wheelY);
    ctx.rotate(wheelAngle);
    ctx.strokeStyle = "#b5bdcb";
    ctx.lineWidth = 1.5;
    for (let s = 0; s < 7; s++) {
      const ang = (s / 7) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * wheelR * 0.16, Math.sin(ang) * wheelR * 0.16);
      ctx.lineTo(Math.cos(ang) * wheelR * 0.68, Math.sin(ang) * wheelR * 0.68);
      ctx.stroke();
    }
    ctx.fillStyle = "#cfd6e2";
    ctx.beginPath();
    ctx.arc(0, 0, wheelR * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 7. Subtle motion-speed air streaks / light mist particles flying past
  ctx.strokeStyle = "rgba(230, 236, 246, 0.13)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    const speed = 420 + (i % 3) * 140;
    const sx = w - ((t * speed + i * 97) % (w + 90)) + 45;
    const sy = h * 0.24 + ((i * 53) % Math.round(h * 0.56));
    const len = 14 + (i % 4) * 8;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + len, sy);
    ctx.stroke();
  }

  // Soft studio vignette
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.24, w * 0.5, h * 0.5, w * 0.72);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.34)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  // Subtle vermilion cue on the Before side at the exact hitch frame
  if (isHit) {
    ctx.fillStyle = "rgba(212, 91, 75, 0.12)";
    ctx.fillRect(0, 0, w, h);
  }
}

export function HeroWipeDemo() {
  const [mode, setMode] = useState<DemoMode>("drop");
  const [wipe, setWipe] = useState(0.5);
  const [playing, setPlaying] = useState(() =>
    typeof window !== "undefined"
      ? !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : true,
  );
  const [frameIdx, setFrameIdx] = useState(35);
  const [glitchNow, setGlitchNow] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  const wipeRef = useRef(wipe);
  const playingRef = useRef(playing);
  const visibleRef = useRef(true);
  const frameFloatRef = useRef(35);
  const draggingRef = useRef(false);

  modeRef.current = mode;
  wipeRef.current = wipe;
  playingRef.current = playing;

  // Automatically pause loop when scrolled off-screen or tab is hidden (0% idle CPU)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        visibleRef.current = Boolean(entries[0]?.isIntersecting);
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();
    let lastUiFrame = -1;
    let lastGlitch = false;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const hidden = typeof document !== "undefined" && document.hidden;
      if (playingRef.current && visibleRef.current && !hidden) {
        frameFloatRef.current = (frameFloatRef.current + dt * FPS) % TOTAL_FRAMES;
      }

      const canvas = canvasRef.current;
      if (canvas && visibleRef.current && !hidden) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const sx = w / 768;
          const sy = h / 432;
          const smoothF = frameFloatRef.current;
          const { f: brokenF, hit } = brokenFrameFor(smoothF, modeRef.current);
          const splitX = Math.round(w * wipeRef.current);

          // Left half: BEFORE (broken stutter / freeze / skipped frames)
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, splitX, h);
          ctx.clip();
          ctx.scale(sx, sy);
          drawAutomotiveScene(ctx, 768, 432, brokenF, hit);
          ctx.restore();

          // Right half: AFTER (repaired smooth 24fps motion)
          ctx.save();
          ctx.beginPath();
          ctx.rect(splitX, 0, w - splitX, h);
          ctx.clip();
          ctx.scale(sx, sy);
          drawAutomotiveScene(ctx, 768, 432, smoothF, false);
          ctx.restore();

          const curIdx = Math.floor(smoothF);
          if (curIdx !== lastUiFrame || hit !== lastGlitch) {
            lastUiFrame = curIdx;
            lastGlitch = hit;
            setFrameIdx(curIdx);
            setGlitchNow(hit);
          }
        }
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const updateWipeFromClientX = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = Math.max(0.08, Math.min(0.92, (clientX - rect.left) / rect.width));
    setWipe(next);
  };

  // Precompute dual-line motion curve for the mini scope
  const graphPaths = useMemo(() => {
    const n = 48;
    const before: string[] = [];
    const after: string[] = [];
    for (let i = 0; i < n; i++) {
      const f = (i / (n - 1)) * TOTAL_FRAMES;
      const x = (i / (n - 1)) * 560;
      let yb = 22;
      if (mode === "drop" && (Math.abs(f - 35) < 1.6 || Math.abs(f - 69) < 1.6)) yb = 5;
      else if (mode === "freeze" && f >= 30 && f <= 35.8) yb = 38;
      else if (mode === "freeze" && f > 35.8 && f <= 37.8) yb = 6;
      else if (mode === "cadence") {
        const ph = i % 5;
        yb = ph === 0 ? 7 : ph === 1 || ph === 2 ? 35 : 22;
      } else {
        yb = 22 + Math.sin(i * 0.55) * 1.4;
      }
      const ya = 22 + Math.sin(i * 0.45) * 1.1;
      before.push(`${x.toFixed(1)},${yb.toFixed(1)}`);
      after.push(`${x.toFixed(1)},${ya.toFixed(1)}`);
    }
    return { before: before.join(" "), after: after.join(" ") };
  }, [mode]);

  const activeMeta = MODES.find((m) => m.id === mode) ?? MODES[0]!;
  const sec = Math.floor(frameIdx / FPS);
  const ff = frameIdx % FPS;
  const tc = `00:00:${String(sec).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
  const playheadPct = ((frameIdx / TOTAL_FRAMES) * 100).toFixed(1);

  return (
    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface shadow-[var(--shadow-soft)]">
      {/* Top defect archetype selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3.5 py-2">
        <div
          className="inline-flex rounded-[8px] border border-border bg-bg p-0.5"
          role="tablist"
          aria-label="Hitch preview mode"
        >
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => {
                setMode(m.id);
                if (!playing) {
                  frameFloatRef.current = m.id === "drop" ? 34.5 : m.id === "freeze" ? 33 : 21;
                }
              }}
              className={cn(
                "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                mode === m.id
                  ? "ds-seg-active"
                  : "text-muted hover:text-fg",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-subtle sm:inline">{tc}</span>
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause preview" : "Play preview"}
            title={playing ? "Pause preview" : "Play preview"}
            className="inline-flex size-7 items-center justify-center rounded-[6px] border border-border bg-bg text-muted transition-colors hover:border-border-strong hover:text-fg"
          >
            {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          </button>
        </div>
      </div>

      {/* Live interactive A/B wipe stage — strictly 16:9 */}
      <div
        ref={stageRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateWipeFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) updateWipeFromClientX(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        className="relative aspect-[16/9] w-full cursor-ew-resize select-none touch-none overflow-hidden bg-[#0a0b0d]"
      >
        <canvas ref={canvasRef} width={1152} height={648} className="block h-full w-full" />

        {/* Clean corner labels */}
        <span
          className={cn(
            "pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium backdrop-blur-sm transition-colors",
            glitchNow
              ? "bg-danger/90 text-white"
              : "bg-black/70 text-white/90",
          )}
        >
          Before · {glitchNow ? activeMeta.glitchTag.toLowerCase() : "stutter"}
        </span>

        <span className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-[6px] bg-black/70 px-2.5 py-1 text-xs font-medium text-[#7fe0ab] backdrop-blur-sm">
          After · repaired
        </span>

        {/* Crisp white split line + clean handle */}
        <div
          className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_10px_rgba(0,0,0,0.45)]"
          style={{ left: `${(wipe * 100).toFixed(2)}%` }}
        >
          <button
            type="button"
            aria-label="Drag A/B wipe divider"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setWipe((w) => Math.max(0.08, w - 0.05));
              if (e.key === "ArrowRight") setWipe((w) => Math.min(0.92, w + 0.05));
            }}
            className="pointer-events-auto absolute left-1/2 top-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[#111214] shadow-[0_2px_10px_rgba(0,0,0,0.3)] focus:outline-none focus:ring-2 focus:ring-white"
          >
            <ArrowLeftRight className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Synchronized mini motion-rhythm scope */}
      <div className="border-t border-border bg-[var(--ds-well)] px-3.5 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-muted">
            Motion rhythm
            <span className="hidden sm:inline"> · only broken frames rebuilt</span>
          </span>
          <span className="shrink-0 font-medium text-ok">{activeMeta.stat}</span>
        </div>
        <div className="relative h-9 w-full">
          <svg
            className="block h-full w-full"
            viewBox="0 0 560 44"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line
              x1="0"
              y1="22"
              x2="560"
              y2="22"
              stroke="var(--ds-border-strong)"
              strokeDasharray="3 3"
            />
            <polyline
              fill="none"
              stroke="var(--ds-muted)"
              strokeOpacity="0.55"
              strokeWidth="1.5"
              points={graphPaths.before}
            />
            <polyline
              fill="none"
              stroke="var(--ds-ok)"
              strokeWidth="2"
              points={graphPaths.after}
            />
          </svg>
          <span
            className="pointer-events-none absolute inset-y-0 w-px bg-fg/45"
            style={{ left: `${playheadPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
