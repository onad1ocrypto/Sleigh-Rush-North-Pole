import { FLIGHT_CAMERA_CONFIG } from '../shared/flightCamera';
import {
  COURSE_FINISH_DISTANCE,
  type CourseItem,
  GAME_CONFIG,
  type LaneIndex,
  type LevelId,
  laneToWorldX,
} from '../shared/gameCore';
import {
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_RAMP_LIP_DISTANCE,
  level2AltitudeToOffsetY,
  level2PathElevationAt,
} from '../shared/level2Core';
import {
  LEVEL3_FINISH_DISTANCE,
  level3LandingElevationAt,
  level3RoadFrameAt,
} from '../shared/level3Core';
import {
  LEVEL4_FINISH_DISTANCE,
  LEVEL4_RAMP_LIP_DISTANCE,
  level4AltitudeToOffsetY,
  level4PathElevationAt,
} from '../shared/level4Core';
import {
  LEVEL5_FINISH_DISTANCE,
  level5LandingElevationAt,
  level5RoadFrameAt,
} from '../shared/level5Core';
import {
  LEVEL6_AURORA_START_DISTANCE,
  LEVEL6_FINISH_DISTANCE,
  LEVEL6_RAMP_LIP_DISTANCE,
  level6AltitudeToOffsetY,
  level6PathElevationAt,
} from '../shared/level6Core';
import {
  LEVEL7_FINISH_DISTANCE,
  level7LandingElevationAt,
  level7RoadFrameAt,
} from '../shared/level7Core';
import {
  LEVEL8_FINISH_DISTANCE,
  level8ElevationAt,
  level8RoadFrameAt,
} from '../shared/level8Core';
import {
  LEVEL9_FINISH_DISTANCE,
  level9RoadFrameAt,
} from '../shared/level9Core';
import {
  LEVEL10_AURORA_START_DISTANCE,
  LEVEL10_FINISH_DISTANCE,
  LEVEL10_RAMP_APPROACH_START,
  LEVEL10_RAMP_LIP_DISTANCE,
  isLevel10SkyHazardKind,
  level10AltitudeToOffsetY,
  level10LaneToWorldX,
  level10PathElevationAt,
} from '../shared/level10Core';

export interface FallbackRenderState {
  level: LevelId;
  screen: 'title' | 'playing' | 'paused' | 'gameover';
  outcome: 'none' | 'completed' | 'failed';
  distance: number;
  visualX: number;
  visualY: number;
  visualPitch: number;
  duckFactor: number;
  gallopPhase: number;
  hitFlash: number;
  slipping: boolean;
  activeGustDirection: -1 | 0 | 1;
  gustWarningDirection: -1 | 0 | 1;
  clockSec: number;
  course: readonly CourseItem[];
  resolvedIds: ReadonlySet<number>;
  snowPositions: Float32Array;
}

export interface Canvas2DFallbackController {
  domElement: HTMLCanvasElement;
  resize: (width: number, height: number) => void;
  render: (state: FallbackRenderState) => void;
  dispose: () => void;
}

const GIFT_COLORS = ['#e53935', '#1e88e5', '#43a047', '#8e24aa'] as const;

function sampleTrackSample(
  level: LevelId,
  z: number,
  baseDist: number,
  baseCenterX: number,
  baseYaw: number,
  baseElevY: number,
): { relX: number; relY: number } {
  if (level === 3 || level === 5 || level === 7 || level === 8 || level === 9) {
    const f =
      level === 9
        ? level9RoadFrameAt(z)
        : level === 8
          ? level8RoadFrameAt(z)
          : level === 7
            ? level7RoadFrameAt(z)
            : level === 5
              ? level5RoadFrameAt(z)
              : level3RoadFrameAt(z);
    const elevY =
      level === 9
        ? 0
        : level === 8
          ? level8ElevationAt(z).y
          : level === 7
            ? level7LandingElevationAt(z).y
            : level === 5
              ? level5LandingElevationAt(z).y
              : level3LandingElevationAt(z).y;
    const relDx = f.centerX - baseCenterX;
    const relDz = -(z - baseDist);
    const cosY = Math.cos(-baseYaw);
    const sinY = Math.sin(-baseYaw);
    // Exact tangent-space lateral offset matching the 3D road frames
    return {
      relX: relDx * cosY + relDz * sinY,
      relY: elevY - baseElevY,
    };
  }
  const elevY =
    level === 10
      ? level10PathElevationAt(z).y
      : level === 6
        ? level6PathElevationAt(z).y
        : level === 4
          ? level4PathElevationAt(z).y
          : level === 2
            ? level2PathElevationAt(z).y
            : 0;
  return {
    relX: 0,
    relY: elevY - baseElevY,
  };
}

function getFinishDistance(level: LevelId): number {
  if (level === 10) return LEVEL10_FINISH_DISTANCE;
  if (level === 9) return LEVEL9_FINISH_DISTANCE;
  if (level === 8) return LEVEL8_FINISH_DISTANCE;
  if (level === 7) return LEVEL7_FINISH_DISTANCE;
  if (level === 6) return LEVEL6_FINISH_DISTANCE;
  if (level === 5) return LEVEL5_FINISH_DISTANCE;
  if (level === 4) return LEVEL4_FINISH_DISTANCE;
  if (level === 3) return LEVEL3_FINISH_DISTANCE;
  if (level === 2) return LEVEL2_FINISH_DISTANCE;
  return COURSE_FINISH_DISTANCE;
}

function isFlightModeAt(level: LevelId, dist: number): boolean {
  return (
    (level === 2 && dist >= LEVEL2_RAMP_LIP_DISTANCE) ||
    (level === 4 && dist >= LEVEL4_RAMP_LIP_DISTANCE) ||
    (level === 6 && dist >= LEVEL6_RAMP_LIP_DISTANCE) ||
    (level === 10 && dist >= LEVEL10_RAMP_LIP_DISTANCE)
  );
}

function itemOffsetY(level: LevelId, item: CourseItem, clockSec: number): number {
  const alt = (item.altitude ?? 1) as 0 | 1 | 2;
  if (level === 10) {
    if (item.z >= LEVEL10_RAMP_LIP_DISTANCE || isLevel10SkyHazardKind(item.kind)) {
      return (
        level10AltitudeToOffsetY(alt) +
        (item.kind === 'gift' || item.kind === 'golden_gift'
          ? Math.sin(clockSec * 3.4 + item.id) * 0.16
          : 0)
      );
    }
    if (item.kind === 'gift' || item.kind === 'golden_gift') {
      return 0.78 + Math.sin(clockSec * 3.6 + item.id * 0.7) * 0.14;
    }
    if (item.kind === 'pine_branch') return 2.15;
    if (item.kind === 'ice_patch') return 0.03;
    return 0;
  }
  if (level === 2) {
    return (item.z >= LEVEL2_RAMP_LIP_DISTANCE ? level2AltitudeToOffsetY(alt) : 0.75) +
      (item.kind === 'gift' || item.kind === 'golden_gift'
        ? Math.sin(clockSec * 3.4 + item.id) * 0.16
        : 0);
  }
  if (level === 4) {
    return (item.z >= LEVEL4_RAMP_LIP_DISTANCE ? level4AltitudeToOffsetY(alt) : 0.75) +
      (item.kind === 'gift' || item.kind === 'golden_gift'
        ? Math.sin(clockSec * 3.4 + item.id) * 0.16
        : 0);
  }
  if (level === 6) {
    return (item.z >= LEVEL6_RAMP_LIP_DISTANCE ? level6AltitudeToOffsetY(alt) : 0.75) +
      (item.kind === 'gift' || item.kind === 'golden_gift'
        ? Math.sin(clockSec * 3.4 + item.id) * 0.16
        : 0);
  }
  if (item.kind === 'gift' || item.kind === 'golden_gift') {
    return 0.78 + Math.sin(clockSec * 3.6 + item.id * 0.7) * 0.14;
  }
  if (item.kind === 'pine_branch') return 2.15;
  if (item.kind === 'ice_patch') return 0.03;
  return 0;
}

export function createCanvas2DFallback(container: HTMLElement): Canvas2DFallbackController {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  let viewW = 1280;
  let viewH = 800;

  const resize = (width: number, height: number) => {
    viewW = Math.max(1, Math.floor(width));
    viewH = Math.max(1, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(viewW * dpr));
    canvas.height = Math.max(1, Math.floor(viewH * dpr));
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  };

  const rect = container.getBoundingClientRect();
  resize(rect.width || window.innerWidth, rect.height || window.innerHeight);

  const render = (st: FallbackRenderState) => {
    if (!ctx) return;
    const w = viewW;
    const h = viewH;
    const fovScale = (w < h ? 0.56 : 0.72) * h;

    const baseFrame =
      st.level === 9
        ? level9RoadFrameAt(st.distance)
        : st.level === 8
          ? level8RoadFrameAt(st.distance)
          : st.level === 7
            ? level7RoadFrameAt(st.distance)
            : st.level === 5
              ? level5RoadFrameAt(st.distance)
              : st.level === 3
                ? level3RoadFrameAt(st.distance)
                : { centerX: 0, yaw: 0 };

    const baseElevY =
      st.level === 10
        ? level10PathElevationAt(st.distance).y
        : st.level === 9
          ? 0
          : st.level === 8
            ? level8ElevationAt(st.distance).y
            : st.level === 7
              ? level7LandingElevationAt(st.distance).y
              : st.level === 6
                ? level6PathElevationAt(st.distance).y
                : st.level === 5
                  ? level5LandingElevationAt(st.distance).y
                  : st.level === 4
                    ? level4PathElevationAt(st.distance).y
                    : st.level === 3
                      ? level3LandingElevationAt(st.distance).y
                      : st.level === 2
                        ? level2PathElevationAt(st.distance).y
                        : 0;

    const airborne = isFlightModeAt(st.level, st.distance);
    const camX = st.visualX * (airborne ? FLIGHT_CAMERA_CONFIG.CAM_X_FOLLOW : 0.58);
    const camY =
      (airborne ? 4.25 : 4.2) +
      st.visualY * (airborne ? FLIGHT_CAMERA_CONFIG.CAM_Y_ALT_PARALLAX : 0.3);
    const camZOffset = airborne ? 9.6 : 8.4;
    const horizonY = h * (airborne ? 0.41 : 0.36) - st.visualPitch * h * 0.38;

    const project = (worldX: number, worldY: number, dzFromPlayer: number) => {
      const depth = dzFromPlayer + camZOffset;
      if (depth <= 0.4) return null;
      const s = fovScale / depth;
      return {
        x: w * 0.5 + (worldX - camX) * s,
        y: horizonY + (camY - worldY) * s,
        s,
        depth,
      };
    };

    // 1. Sky backdrop gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(h * 0.56, horizonY + 80));
    if (st.level === 9) {
      skyGrad.addColorStop(0, '#132548');
      skyGrad.addColorStop(0.6, '#274473');
      skyGrad.addColorStop(1, '#4c6d9c');
    } else if (st.level === 7) {
      skyGrad.addColorStop(0, '#132248');
      skyGrad.addColorStop(0.6, '#2b4478');
      skyGrad.addColorStop(1, '#4b5a8a');
    } else if (st.level === 8) {
      skyGrad.addColorStop(0, '#0c1c3b');
      skyGrad.addColorStop(0.65, '#193361');
      skyGrad.addColorStop(1, '#294c7a');
    } else if (st.level === 10 && st.distance < LEVEL10_RAMP_LIP_DISTANCE) {
      skyGrad.addColorStop(0, '#132548');
      skyGrad.addColorStop(0.6, '#274473');
      skyGrad.addColorStop(1, '#4c6d9c');
    } else if (
      (st.level === 6 && st.distance < LEVEL6_AURORA_START_DISTANCE) ||
      (st.level === 10 && st.distance < LEVEL10_AURORA_START_DISTANCE)
    ) {
      skyGrad.addColorStop(0, '#091529');
      skyGrad.addColorStop(0.7, '#152c4e');
      skyGrad.addColorStop(1, '#203b63');
    } else if (st.level === 2 || st.level === 4 || st.level === 6 || st.level === 10) {
      skyGrad.addColorStop(0, '#07142b');
      skyGrad.addColorStop(0.55, '#112a4f');
      skyGrad.addColorStop(1, '#183d64');
    } else {
      skyGrad.addColorStop(0, '#0d1f3f');
      skyGrad.addColorStop(0.65, '#1d3966');
      skyGrad.addColorStop(1, '#2b4e82');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle Aurora ribbon on sky levels
    if (st.level === 2 || st.level === 4 || st.level === 6 || st.level === 10) {
      ctx.save();
      ctx.globalAlpha =
        (st.level === 6 && st.distance < LEVEL6_AURORA_START_DISTANCE) ||
        (st.level === 10 && st.distance < LEVEL10_AURORA_START_DISTANCE)
          ? 0.25
          : 0.45;
      const aurGrad = ctx.createLinearGradient(0, h * 0.08, w, h * 0.28);
      aurGrad.addColorStop(0, 'rgba(62, 240, 195, 0)');
      aurGrad.addColorStop(0.35, 'rgba(72, 245, 200, 0.55)');
      aurGrad.addColorStop(0.7, 'rgba(105, 175, 255, 0.5)');
      aurGrad.addColorStop(1, 'rgba(105, 175, 255, 0)');
      ctx.fillStyle = aurGrad;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.22);
      for (let x = 0; x <= w; x += 64) {
        const wave = Math.sin(x * 0.008 + st.clockSec * 0.9) * 18;
        ctx.lineTo(x, h * 0.14 + wave);
      }
      ctx.lineTo(w, h * 0.3);
      ctx.lineTo(0, h * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Moon
    const moonX = w * 0.72 - baseFrame.yaw * 120;
    const moonY = Math.max(44, horizonY * 0.42);
    const moonGlow = ctx.createRadialGradient(moonX, moonY, 6, moonX, moonY, 64);
    moonGlow.addColorStop(0, 'rgba(255, 250, 224, 0.95)');
    moonGlow.addColorStop(0.35, 'rgba(220, 238, 255, 0.38)');
    moonGlow.addColorStop(1, 'rgba(220, 238, 255, 0)');
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 64, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff9e0';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 20, 0, Math.PI * 2);
    ctx.fill();

    // Distant Alpine Mountains
    ctx.fillStyle = '#192d52';
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 18);
    const mShift = (baseFrame.yaw * 220) % 240;
    for (let i = -2; i <= Math.ceil(w / 140) + 2; i++) {
      const px = i * 140 - mShift;
      const peakH = 44 + ((Math.abs(i * 37) % 5) * 14);
      ctx.lineTo(px, horizonY - peakH);
      ctx.lineTo(px + 70, horizonY + 6);
    }
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Lower snowfield floor (ground & landing levels)
    if (!airborne) {
      const snowGrad = ctx.createLinearGradient(0, horizonY, 0, h);
      snowGrad.addColorStop(0, '#9fbbe0');
      snowGrad.addColorStop(0.35, '#c7ddf6');
      snowGrad.addColorStop(1, '#dcebfa');
      ctx.fillStyle = snowGrad;
      ctx.fillRect(0, horizonY, w, h - horizonY);
    } else {
      const cloudFloorGrad = ctx.createLinearGradient(0, horizonY + 20, 0, h);
      cloudFloorGrad.addColorStop(0, 'rgba(22, 46, 86, 0.1)');
      cloudFloorGrad.addColorStop(1, 'rgba(13, 30, 61, 0.72)');
      ctx.fillStyle = cloudFloorGrad;
      ctx.fillRect(0, horizonY + 20, w, h - horizonY);
    }

    // 2. Curved & sloped 3-lane track segments from far (135m) to near (-4m)
    const sliceCount = 34;
    const maxSight = airborne ? FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_AHEAD_M : 135;
    const halfRoadW = GAME_CONFIG.LANE_WIDTH * 1.5 + 0.55; // ~5.5m

    const getSampleAtOffset = (dz: number) => {
      const z = st.distance + dz;
      const s = sampleTrackSample(st.level, z, st.distance, baseFrame.centerX, baseFrame.yaw, baseElevY);
      return { z, relX: s.relX, relY: s.relY };
    };

    for (let i = sliceCount - 1; i >= 0; i--) {
      const dz0 = (i / sliceCount) * maxSight - 4;
      const dz1 = ((i + 1) / sliceCount) * maxSight - 4;
      const t0 = getSampleAtOffset(dz0);
      const t1 = getSampleAtOffset(dz1);

      const flightSeg = isFlightModeAt(st.level, t0.z);
      const roadBaseY0 = flightSeg ? t0.relY - 1.5 : t0.relY;
      const roadBaseY1 = flightSeg ? t1.relY - 1.5 : t1.relY;

      const p0L = project(t0.relX - halfRoadW, roadBaseY0, dz0);
      const p0R = project(t0.relX + halfRoadW, roadBaseY0, dz0);
      const p1L = project(t1.relX - halfRoadW, roadBaseY1, dz1);
      const p1R = project(t1.relX + halfRoadW, roadBaseY1, dz1);
      if (!p0L || !p0R || !p1L || !p1R) continue;

      if (!flightSeg) {
        // Packed snow roadbed
        const stripeAlt = Math.floor(t0.z / 8) % 2 === 0;
        ctx.fillStyle = stripeAlt ? '#eaf3fd' : '#e0ecfa';
        ctx.beginPath();
        ctx.moveTo(p0L.x, p0L.y);
        ctx.lineTo(p0R.x, p0R.y);
        ctx.lineTo(p1R.x, p1R.y);
        ctx.lineTo(p1L.x, p1L.y);
        ctx.closePath();
        ctx.fill();

        // Snowbank border shoulders
        const bankW = 1.6;
        const b0L = project(t0.relX - halfRoadW - bankW, roadBaseY0 + 0.35, dz0);
        const b1L = project(t1.relX - halfRoadW - bankW, roadBaseY1 + 0.35, dz1);
        const b0R = project(t0.relX + halfRoadW + bankW, roadBaseY0 + 0.35, dz0);
        const b1R = project(t1.relX + halfRoadW + bankW, roadBaseY1 + 0.35, dz1);
        if (b0L && b1L && b0R && b1R) {
          ctx.fillStyle = '#c9def5';
          ctx.beginPath();
          ctx.moveTo(b0L.x, b0L.y);
          ctx.lineTo(p0L.x, p0L.y);
          ctx.lineTo(p1L.x, p1L.y);
          ctx.lineTo(b1L.x, b1L.y);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(p0R.x, p0R.y);
          ctx.lineTo(b0R.x, b0R.y);
          ctx.lineTo(b1R.x, b1R.y);
          ctx.lineTo(p1R.x, p1R.y);
          ctx.closePath();
          ctx.fill();
        }

        // Lane divider tracks (-1.65m and +1.65m)
        for (const divX of [-GAME_CONFIG.LANE_WIDTH * 0.5, GAME_CONFIG.LANE_WIDTH * 0.5]) {
          const d0 = project(t0.relX + divX, roadBaseY0 + 0.02, dz0);
          const d1 = project(t1.relX + divX, roadBaseY1 + 0.02, dz1);
          if (d0 && d1) {
            ctx.strokeStyle = 'rgba(138, 178, 224, 0.72)';
            ctx.lineWidth = Math.max(1, d0.s * 0.08);
            ctx.beginPath();
            ctx.moveTo(d0.x, d0.y);
            ctx.lineTo(d1.x, d1.y);
            ctx.stroke();
          }
        }
      } else {
        // Luminous sky flight corridor guide rails
        ctx.fillStyle = 'rgba(104, 225, 212, 0.14)';
        ctx.beginPath();
        ctx.moveTo(p0L.x, p0L.y);
        ctx.lineTo(p0R.x, p0R.y);
        ctx.lineTo(p1R.x, p1R.y);
        ctx.lineTo(p1L.x, p1L.y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(122, 245, 216, 0.5)';
        ctx.lineWidth = Math.max(1.5, p0L.s * 0.08);
        ctx.beginPath();
        ctx.moveTo(p0L.x, p0L.y);
        ctx.lineTo(p1L.x, p1L.y);
        ctx.moveTo(p0R.x, p0R.y);
        ctx.lineTo(p1R.x, p1R.y);
        ctx.stroke();
      }
    }

    // 3. Roadside props: snow-laden pines, street lamps, cottages, and Level 3/8 decorative snowmen
    if (!airborne) {
      const startPropZ = Math.floor((st.distance + 4) / 14) * 14;
      for (let pz = startPropZ + 126; pz >= startPropZ - 2; pz -= 14) {
        if (pz < 4) continue;
        const dz = pz - st.distance;
        const ts = sampleTrackSample(st.level, pz, st.distance, baseFrame.centerX, baseFrame.yaw, baseElevY);
        const slot = Math.round(pz / 14);

        for (const side of [-1, 1] as const) {
          // Pine trees on both sides
          const treeLat = side * (9.2 + ((slot * 7 + (side > 0 ? 3 : 0)) % 3) * 1.4);
          const tp = project(ts.relX + treeLat, ts.relY, dz);
          if (tp) {
            const tw = tp.s * 2.2;
            const th = tp.s * 4.6;
            // Trunk
            ctx.fillStyle = '#4a2f1d';
            ctx.fillRect(tp.x - tw * 0.09, tp.y - th * 0.2, tw * 0.18, th * 0.2);
            // Layered green pine cones
            ctx.fillStyle = st.level === 8 ? '#1b4a33' : '#24593e';
            for (let tier = 0; tier < 3; tier++) {
              const tierW = tw * (1.0 - tier * 0.22);
              const baseTy = tp.y - th * (0.16 + tier * 0.24);
              const tipTy = baseTy - th * 0.36;
              ctx.beginPath();
              ctx.moveTo(tp.x, tipTy);
              ctx.lineTo(tp.x - tierW * 0.5, baseTy);
              ctx.lineTo(tp.x + tierW * 0.5, baseTy);
              ctx.closePath();
              ctx.fill();

              // Snow cap highlight
              ctx.fillStyle = '#e8f3ff';
              ctx.beginPath();
              ctx.moveTo(tp.x, tipTy);
              ctx.lineTo(tp.x - tierW * 0.24, tipTy + (baseTy - tipTy) * 0.42);
              ctx.lineTo(tp.x + tierW * 0.24, tipTy + (baseTy - tipTy) * 0.42);
              ctx.closePath();
              ctx.fill();
              ctx.fillStyle = st.level === 8 ? '#1b4a33' : '#24593e';
            }
          }

          // Street lamp markers every 28m
          if (slot % 2 === 0) {
            const lampPos = project(ts.relX + side * 6.9, ts.relY, dz);
            if (lampPos) {
              const lh = lampPos.s * 3.1;
              ctx.strokeStyle = '#25354f';
              ctx.lineWidth = Math.max(1.5, lampPos.s * 0.14);
              ctx.beginPath();
              ctx.moveTo(lampPos.x, lampPos.y);
              ctx.lineTo(lampPos.x, lampPos.y - lh);
              ctx.stroke();

              const glowR = Math.max(4, lampPos.s * 0.9);
              const lGrad = ctx.createRadialGradient(
                lampPos.x,
                lampPos.y - lh,
                1,
                lampPos.x,
                lampPos.y - lh,
                glowR,
              );
              lGrad.addColorStop(0, 'rgba(255, 232, 148, 0.95)');
              lGrad.addColorStop(1, 'rgba(255, 200, 90, 0)');
              ctx.fillStyle = lGrad;
              ctx.beginPath();
              ctx.arc(lampPos.x, lampPos.y - lh, glowR, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Cozy village cottages (Level 1, 5, 7, Level 8 departure <= 75m, Level 9 village >= 65m, and Level 10 Escape < ramp)
          const showCottage =
            (st.level === 1 ||
              st.level === 5 ||
              st.level === 7 ||
              (st.level === 8 && pz <= 75) ||
              (st.level === 9 && pz >= 65) ||
              (st.level === 10 && pz <= LEVEL10_RAMP_APPROACH_START - 35)) &&
            slot % 3 === (side > 0 ? 1 : 2);
          if (showCottage) {
            const cp = project(ts.relX + side * 12.2, ts.relY, dz);
            if (cp) {
              const cw = cp.s * 4.4;
              const ch = cp.s * 3.2;
              ctx.fillStyle = '#5c3c28';
              ctx.fillRect(cp.x - cw * 0.5, cp.y - ch, cw, ch);
              // Snowy roof
              ctx.fillStyle = '#eef5ff';
              ctx.beginPath();
              ctx.moveTo(cp.x, cp.y - ch * 1.48);
              ctx.lineTo(cp.x - cw * 0.6, cp.y - ch * 0.94);
              ctx.lineTo(cp.x + cw * 0.6, cp.y - ch * 0.94);
              ctx.closePath();
              ctx.fill();
              // Warm lit window
              ctx.fillStyle = '#ffd56b';
              ctx.fillRect(cp.x - cw * 0.18, cp.y - ch * 0.62, cw * 0.36, ch * 0.34);
            }
          }

          // Off-road Level 3/8/9 decorative lighted snowman
          if ((st.level === 3 || st.level === 8 || (st.level === 9 && pz >= 96)) && slot % 4 === (side > 0 ? 1 : 3)) {
            const sp = project(ts.relX + side * 9.5, ts.relY, dz);
            if (sp) {
              const r = Math.max(2, sp.s * 0.55);
              ctx.fillStyle = '#f2f7ff';
              ctx.beginPath();
              ctx.arc(sp.x, sp.y - r, r, 0, Math.PI * 2);
              ctx.arc(sp.x, sp.y - r * 2.3, r * 0.72, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = side > 0 ? '#2e9e5b' : '#d63b3b';
              ctx.fillRect(sp.x - r * 0.65, sp.y - r * 2.05, r * 1.3, Math.max(2, r * 0.3));
            }
          }
        }
      }
    }

    // 4. Finish Gate Arch if visible ahead
    const finishDist = getFinishDistance(st.level);
    const finishDz = finishDist - st.distance;
    if (finishDz > -4 && finishDz < maxSight) {
      const fSample = sampleTrackSample(st.level, finishDist, st.distance, baseFrame.centerX, baseFrame.yaw, baseElevY);
      const archBaseY = isFlightModeAt(st.level, finishDist) ? fSample.relY - 1.5 : fSample.relY;
      const pL = project(fSample.relX - 5.6, archBaseY, finishDz);
      const pR = project(fSample.relX + 5.6, archBaseY, finishDz);
      const pTop = project(fSample.relX, archBaseY + 5.4, finishDz);
      if (pL && pR && pTop) {
        const pillarW = Math.max(6, pL.s * 0.9);
        ctx.fillStyle = '#d62828';
        ctx.fillRect(pL.x - pillarW * 0.5, pTop.y, pillarW, pL.y - pTop.y);
        ctx.fillRect(pR.x - pillarW * 0.5, pTop.y, pillarW, pR.y - pTop.y);

        ctx.fillStyle = '#183a69';
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = Math.max(2, pTop.s * 0.16);
        const bannerH = Math.max(12, pTop.s * 1.5);
        ctx.fillRect(pL.x - pillarW * 0.5, pTop.y - bannerH * 0.3, pR.x - pL.x + pillarW, bannerH);
        ctx.strokeRect(pL.x - pillarW * 0.5, pTop.y - bannerH * 0.3, pR.x - pL.x + pillarW, bannerH);

        if (pTop.s > 8) {
          ctx.fillStyle = '#fff3c4';
          ctx.font = `700 ${Math.round(Math.max(10, pTop.s * 0.72))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('NORTH POLE FINISH', pTop.x, pTop.y + bannerH * 0.38);
        }
      }
    }

    // 5. Course Items (sorted far-to-near)
    const visibleItems: CourseItem[] = [];
    for (let i = 0; i < st.course.length; i++) {
      const item = st.course[i];
      if (st.resolvedIds.has(item.id)) continue;
      const dz = item.z - st.distance;
      if (dz >= -2 && dz <= maxSight) {
        visibleItems.push(item);
      }
    }
    visibleItems.sort((a, b) => b.z - a.z);

    for (const item of visibleItems) {
      const dz = item.z - st.distance;
      const ts = sampleTrackSample(st.level, item.z, st.distance, baseFrame.centerX, baseFrame.yaw, baseElevY);
      const laneX =
        st.level === 10
          ? level10LaneToWorldX(item.lane as LaneIndex, item.z)
          : laneToWorldX(item.lane as LaneIndex);
      const wx = ts.relX + (item.kind === 'fallen_pine' ? 0 : laneX);
      const wy = ts.relY + itemOffsetY(st.level, item, st.clockSec);
      const p = project(wx, wy, dz);
      if (!p) continue;
      const s = p.s;

      if (item.kind === 'gift' || item.kind === 'golden_gift') {
        const isGold = item.kind === 'golden_gift';
        const boxS = Math.max(6, s * (isGold ? 1.15 : 0.92));
        if (isGold) {
          const gGlow = ctx.createRadialGradient(p.x, p.y - boxS * 0.5, 2, p.x, p.y - boxS * 0.5, boxS * 1.2);
          gGlow.addColorStop(0, 'rgba(255, 226, 110, 0.75)');
          gGlow.addColorStop(1, 'rgba(255, 226, 110, 0)');
          ctx.fillStyle = gGlow;
          ctx.beginPath();
          ctx.arc(p.x, p.y - boxS * 0.5, boxS * 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = isGold ? '#f4b400' : GIFT_COLORS[item.id % GIFT_COLORS.length];
        ctx.fillRect(p.x - boxS * 0.5, p.y - boxS, boxS, boxS);
        ctx.fillStyle = isGold ? '#fff8d6' : '#ffe082';
        ctx.fillRect(p.x - boxS * 0.1, p.y - boxS, boxS * 0.2, boxS);
        ctx.fillRect(p.x - boxS * 0.5, p.y - boxS * 0.58, boxS, boxS * 0.18);
      } else if (item.kind === 'snowman') {
        const r = Math.max(4, s * 0.65);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y - r * 0.95, r, 0, Math.PI * 2);
        ctx.arc(p.x, p.y - r * 2.25, r * 0.72, 0, Math.PI * 2);
        ctx.arc(p.x, p.y - r * 3.2, r * 0.52, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e53935';
        ctx.fillRect(p.x - r * 0.6, p.y - r * 2.75, r * 1.2, Math.max(2, r * 0.25));
        ctx.fillStyle = '#fb8c00';
        ctx.beginPath();
        ctx.arc(p.x, p.y - r * 3.2, Math.max(1.5, r * 0.18), 0, Math.PI * 2);
        ctx.fill();
      } else if (item.kind === 'snowdrift') {
        const mw = Math.max(10, s * 2.3);
        const mh = Math.max(5, s * 1.05);
        ctx.fillStyle = '#dcebfa';
        ctx.strokeStyle = '#89b4e0';
        ctx.lineWidth = Math.max(1, s * 0.06);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y - mh * 0.25, mw * 0.5, mh * 0.6, 0, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Candy cane hazard stakes
        ctx.fillStyle = '#e53935';
        ctx.fillRect(p.x - mw * 0.38, p.y - mh * 1.1, Math.max(2, s * 0.12), mh);
        ctx.fillRect(p.x + mw * 0.34, p.y - mh * 1.1, Math.max(2, s * 0.12), mh);
      } else if (item.kind === 'ice_patch') {
        const iw = Math.max(10, s * 2.35);
        const ih = Math.max(4, s * 0.62);
        ctx.fillStyle = 'rgba(130, 224, 255, 0.78)';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1, s * 0.06);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, iw * 0.5, ih * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (item.kind === 'pine_branch') {
        const bw = Math.max(12, s * 2.7);
        const bh = Math.max(6, s * 0.95);
        ctx.fillStyle = '#1b4d34';
        ctx.fillRect(p.x - bw * 0.5, p.y - bh, bw, bh * 0.72);
        ctx.fillStyle = '#eef6ff';
        ctx.fillRect(p.x - bw * 0.48, p.y - bh, bw * 0.96, bh * 0.24);
      } else if (item.kind === 'fallen_pine') {
        const fw = Math.max(24, s * 9.8);
        const fh = Math.max(6, s * 1.15);
        ctx.fillStyle = '#5c3821';
        ctx.fillRect(p.x - fw * 0.5, p.y - fh, fw, fh);
        ctx.fillStyle = '#e8f3ff';
        ctx.fillRect(p.x - fw * 0.48, p.y - fh, fw * 0.96, fh * 0.28);
        ctx.fillStyle = '#24593e';
        ctx.beginPath();
        ctx.arc(p.x - fw * 0.45, p.y - fh * 0.5, fh * 0.72, 0, Math.PI * 2);
        ctx.arc(p.x + fw * 0.45, p.y - fh * 0.5, fh * 0.72, 0, Math.PI * 2);
        ctx.fill();
      } else if (item.kind === 'cloud_bank') {
        const cw = Math.max(12, s * 2.6);
        const ch = Math.max(8, s * 1.35);
        ctx.fillStyle = 'rgba(216, 232, 250, 0.92)';
        ctx.beginPath();
        ctx.arc(p.x, p.y - ch * 0.45, cw * 0.28, 0, Math.PI * 2);
        ctx.arc(p.x - cw * 0.24, p.y - ch * 0.28, cw * 0.22, 0, Math.PI * 2);
        ctx.arc(p.x + cw * 0.24, p.y - ch * 0.28, cw * 0.22, 0, Math.PI * 2);
        ctx.fill();
      } else if (item.kind === 'hanging_icicles') {
        const iw = Math.max(10, s * 2.4);
        const ih = Math.max(10, s * 1.85);
        ctx.fillStyle = '#9be8ff';
        for (let k = -2; k <= 2; k++) {
          const ix = p.x + k * (iw * 0.18);
          ctx.beginPath();
          ctx.moveTo(ix - iw * 0.1, p.y - ih);
          ctx.lineTo(ix + iw * 0.1, p.y - ih);
          ctx.lineTo(ix, p.y + ih * 0.15);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 6. Santa & 4-Reindeer Sleigh player rig (reindeer projected ahead in 3D perspective, then sleigh)
    const playerP = project(st.visualX, st.visualY, 0.2);
    if (playerP) {
      const ps = Math.max(24, playerP.s * 0.85);
      const bob = Math.sin(st.gallopPhase * 2) * 3;
      const py = playerP.y + bob;
      const squashY = 1 - st.duckFactor * 0.34;

      // Reindeer team projected forward along track (-z)
      const harnessPts: Array<{ x: number; y: number }> = [];
      for (let rowIdx = 1; rowIdx >= 0; rowIdx--) {
        const dzReindeer = rowIdx === 1 ? 5.2 : 2.7;
        const rSample = sampleTrackSample(
          st.level,
          st.distance + dzReindeer,
          st.distance,
          baseFrame.centerX,
          baseFrame.yaw,
          baseElevY,
        );
        const hopY = Math.max(0, Math.sin(st.gallopPhase + rowIdx * 1.4)) * 0.22;
        for (const side of [-1, 1] as const) {
          const rp = project(
            st.visualX + rSample.relX * 0.35 + side * 0.72,
            st.visualY + rSample.relY + hopY,
            dzReindeer,
          );
          if (!rp) continue;
          const rs = Math.max(10, rp.s * 0.42);
          harnessPts.push({ x: rp.x, y: rp.y - rs * 0.6 });

          ctx.save();
          if (st.hitFlash > 0.05) {
            ctx.globalAlpha = 0.65 + 0.35 * Math.sin(st.clockSec * 36);
          }
          // Soft hoof shadow
          ctx.fillStyle = 'rgba(16, 36, 68, 0.24)';
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y + rs * 0.15, rs * 0.52, rs * 0.2, 0, 0, Math.PI * 2);
          ctx.fill();

          // Reindeer body + neck + head
          ctx.fillStyle = '#8b572a';
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y - rs * 0.5, rs * 0.36, rs * 0.56, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#a06838';
          ctx.beginPath();
          ctx.arc(rp.x, rp.y - rs * 1.08, rs * 0.28, 0, Math.PI * 2);
          ctx.fill();

          // Antlers
          ctx.strokeStyle = '#4e2f16';
          ctx.lineWidth = Math.max(1.5, rs * 0.1);
          ctx.beginPath();
          ctx.moveTo(rp.x - rs * 0.12, rp.y - rs * 1.28);
          ctx.lineTo(rp.x - rs * 0.34, rp.y - rs * 1.66);
          ctx.moveTo(rp.x + rs * 0.12, rp.y - rs * 1.28);
          ctx.lineTo(rp.x + rs * 0.34, rp.y - rs * 1.66);
          ctx.stroke();

          // Festive red collar & nose
          ctx.fillStyle = '#d62828';
          ctx.fillRect(rp.x - rs * 0.26, rp.y - rs * 0.88, rs * 0.52, Math.max(2, rs * 0.14));
          ctx.beginPath();
          ctx.arc(rp.x, rp.y - rs * 1.06, Math.max(2, rs * 0.09), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Golden reins connecting reindeer back to sleigh
      if (harnessPts.length > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 214, 102, 0.72)';
        ctx.lineWidth = 2;
        for (const pt of harnessPts) {
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(playerP.x + (pt.x > playerP.x ? ps * 0.28 : -ps * 0.28), py - ps * 0.45);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.translate(playerP.x, py);
      ctx.scale(1, squashY);

      if (st.hitFlash > 0.05) {
        ctx.globalAlpha = 0.65 + 0.35 * Math.sin(st.clockSec * 36);
      }

      // Soft contact shadow on track
      ctx.fillStyle = st.slipping ? 'rgba(110, 210, 255, 0.42)' : 'rgba(16, 36, 68, 0.32)';
      ctx.beginPath();
      ctx.ellipse(0, 6, ps * 1.1, ps * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Gold runners & red sleigh hull
      ctx.fillStyle = '#f2c14e';
      ctx.fillRect(-ps * 0.72, -ps * 0.16, ps * 0.12, ps * 0.32);
      ctx.fillRect(ps * 0.6, -ps * 0.16, ps * 0.12, ps * 0.32);

      ctx.fillStyle = '#d61f2c';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-ps * 0.68, -ps * 0.62, ps * 1.36, ps * 0.68, 10);
      ctx.fill();
      ctx.stroke();

      // Santa suit & hat
      ctx.fillStyle = '#c62828';
      ctx.beginPath();
      ctx.arc(0, -ps * 0.66, ps * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffe0bd';
      ctx.beginPath();
      ctx.arc(0, -ps * 0.94, ps * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, -ps * 0.86, ps * 0.17, 0, Math.PI);
      ctx.fill();
      ctx.fillStyle = '#d61f2c';
      ctx.beginPath();
      ctx.moveTo(-ps * 0.22, -ps * 1.0);
      ctx.lineTo(ps * 0.22, -ps * 1.0);
      ctx.lineTo(0, -ps * 1.28);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    // 7. Crosswind warning / active streaks on Level 4, 6 & 10
    const windDir = st.activeGustDirection !== 0 ? st.activeGustDirection : st.gustWarningDirection;
    if (windDir !== 0 && (st.level === 4 || st.level === 6 || st.level === 10)) {
      ctx.save();
      ctx.strokeStyle =
        st.activeGustDirection !== 0
          ? 'rgba(130, 232, 255, 0.55)'
          : 'rgba(255, 224, 130, 0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 12; i++) {
        const sy = ((i * 67 + st.clockSec * 120) % h);
        const sx = ((i * 193 + windDir * st.clockSec * 420) % w + w) % w;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + windDir * 58, sy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 8. Ambient falling snowflakes & peripheral Level 9 / Level 10 Escape blizzard streaks
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    for (let i = 0; i < st.snowPositions.length; i += 3) {
      const fx = (((st.snowPositions[i] + 17) / 34) * w) % w;
      const fy = ((1 - st.snowPositions[i + 1] / 14) * h * 0.92 + h) % h;
      const fr = 1.6 + ((i / 3) % 3) * 0.8;
      ctx.beginPath();
      ctx.arc(fx < 0 ? fx + w : fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }
    if (st.level === 9 || (st.level === 10 && st.distance < LEVEL10_RAMP_LIP_DISTANCE + 25)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 244, 255, 0.52)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 24; i++) {
        const edgeBand = i % 2 === 0 ? 0.24 : -0.24;
        const bx = ((i * 137 + st.clockSec * 360) % (w * 0.26));
        const sx = edgeBand < 0 ? bx : w - bx;
        const sy = ((i * 89 + st.clockSec * 190) % (h * 0.86));
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 18, sy + 12);
        ctx.stroke();
      }
      ctx.restore();
    }
  };

  const dispose = () => {
    if (canvas.parentNode === container) {
      container.removeChild(canvas);
    }
  };

  return { domElement: canvas, resize, render, dispose };
}
