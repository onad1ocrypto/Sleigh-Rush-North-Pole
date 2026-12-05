import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CourseItem } from '../shared/gameCore';
import {
  LEVEL10_AURORA_START_DISTANCE,
  LEVEL10_CONFIG,
  LEVEL10_FINISH_DISTANCE,
  LEVEL10_RAMP_APPROACH_START,
  LEVEL10_RAMP_LIP_DISTANCE,
  type Level10WindSample,
  isLevel10SkyHazardKind,
  level10AltitudeToOffsetY,
  level10LaneToWorldX,
  level10PathElevationAt,
} from '../shared/level10Core';
import { FLIGHT_CAMERA_CONFIG } from '../shared/flightCamera';
import { type EntityTextureInputs, createCourseEntities } from './entities';
import { chromaKeyCloudMagentaRgba } from './level2CloudKeying';
import type { ProceduralTexturePack } from './textures';

const LEVEL10_SKY_CLOUD_URL = '/assets/aistudio/level2-cloud-background_6e2c9adb.jpg';

export interface Level10SceneController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (
    distance: number,
    playerBaseY: number,
    playerLocalY: number,
    wind: Level10WindSample,
    elapsedSec: number,
    dt: number,
  ) => void;
  dispose: () => void;
}

interface PooledSkyEntity {
  id: number;
  item: CourseItem;
  mesh: THREE.Group;
  resolved: boolean;
  collectAnim: number;
  baseY: number;
}

interface WindStreakParticle {
  x: number;
  y: number;
  z: number;
  speed: number;
  len: number;
  phase: number;
}

class Level10GeometryBatcher {
  private readonly buckets = new Map<string, THREE.BufferGeometry[]>();
  private readonly materials = new Map<string, THREE.Material>();

  registerMaterial(key: string, material: THREE.Material): void {
    this.materials.set(key, material);
  }

  add(key: string, sourceGeo: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
    const cloned = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
    cloned.applyMatrix4(matrix);
    if (!cloned.attributes.normal) {
      cloned.computeVertexNormals();
    }
    if (!cloned.attributes.uv) {
      const count = cloned.attributes.position.count;
      cloned.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(cloned.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        cloned.deleteAttribute(attrName);
      }
    }
    const list = this.buckets.get(key);
    if (list) list.push(cloned);
    else this.buckets.set(key, [cloned]);
  }

  buildGroup(trackGeo: <T extends THREE.BufferGeometry>(g: T) => T): THREE.Group {
    const group = new THREE.Group();
    for (const [key, geos] of this.buckets.entries()) {
      const mat = this.materials.get(key);
      if (!mat || geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      trackGeo(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

interface Level10AlpineRangeConfig {
  radius: number;
  radialDepth: number;
  baseY: number;
  maxHeight: number;
  angleSegments: number;
  slopeSegments: number;
  seedOffset: number;
  snowLine: number;
  mistColor: THREE.Color;
  rockDark: THREE.Color;
  rockLit: THREE.Color;
  snowShadow: THREE.Color;
  snowLit: THREE.Color;
  moonDir: THREE.Vector3;
}

function createLevel10AlpineMountainGeometry(cfg: Level10AlpineRangeConfig): THREE.BufferGeometry {
  const {
    radius,
    radialDepth,
    baseY,
    maxHeight,
    angleSegments,
    slopeSegments,
    seedOffset,
    snowLine,
    mistColor,
    rockDark,
    rockLit,
    snowShadow,
    snowLit,
    moonDir,
  } = cfg;

  const ridgeSample = (a: number, freq: number, ph: number, power = 1.65): number => {
    const v = 1.0 - Math.abs(Math.sin(a * freq + ph));
    return Math.pow(v, power);
  };

  const sharpPeak = (d: number, center: number, width: number, height: number): number => {
    const t = Math.abs(d - center) / width;
    if (t >= 1.35) return 0;
    return Math.pow(Math.max(0, 1 - t / 1.35), 1.52) * height;
  };

  const sampleRidgeProfile = (theta: number): number => {
    let h =
      ridgeSample(theta, 4.0, seedOffset + 0.55, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.3, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.5, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.9, 1.8) * 0.09 +
      ridgeSample(theta, 53.0, seedOffset * 4.7 + 2.0, 1.6) * 0.05;

    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.58, 0.23, 0.56) +
      sharpPeak(dF, -0.36, 0.15, 0.36) +
      sharpPeak(dF, -0.14, 0.14, 0.31) +
      sharpPeak(dF, 0.06, 0.16, 0.34) +
      sharpPeak(dF, 0.24, 0.14, 0.28) +
      sharpPeak(dF, 0.44, 0.22, 0.54) +
      sharpPeak(dF, 0.64, 0.16, 0.38) +
      sharpPeak(dF, -0.82, 0.25, 0.46) +
      sharpPeak(dF, 0.84, 0.25, 0.44);

    const centerSaddle = Math.exp(-Math.pow((dF + 0.03) / 0.17, 2)) * 0.08;
    const moonSaddle = Math.exp(-Math.pow((dF + 0.22) / 0.11, 2)) * 0.11;
    h = Math.max(0.24, h - centerSaddle - moonSaddle);
    return Math.min(1.24, h);
  };

  const cols = angleSegments + 1;
  const rows = slopeSegments + 1;
  const vertCount = cols * rows;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const u = i / angleSegments;
    const theta = u * Math.PI * 2;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const peakProfile = sampleRidgeProfile(theta);

    for (let j = 0; j < rows; j++) {
      const v = j / slopeSegments;
      const ridgeT = v <= 0.5 ? v / 0.5 : (1.0 - v) / 0.5;
      const slopeShape = Math.pow(Math.max(0, ridgeT), 1.46);

      const flankWeight = Math.sin(Math.min(1, ridgeT) * Math.PI);
      const sharpRibA = 1.0 - Math.abs(Math.sin(theta * 24.0 + v * 9.5 + seedOffset));
      const sharpRibB = 1.0 - Math.abs(Math.cos(theta * 43.0 - v * 14.0 + seedOffset * 1.4));
      const cragNoise =
        ((sharpRibA * sharpRibA - 0.36) * 0.65 + (sharpRibB - 0.5) * 0.55) * flankWeight;
      const ridgeCrestShift = Math.sin(theta * 18.0 + seedOffset) * 5.4 * Math.pow(ridgeT, 0.75);

      const y =
        baseY + Math.max(0, peakProfile * slopeShape * maxHeight + cragNoise * maxHeight * 0.14);
      const r = radius + (v - 0.5) * radialDepth + ridgeCrestShift + cragNoise * 6.8;

      const idx = i * rows + j;
      positions[idx * 3] = sinT * r;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = cosT * r;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let i = 0; i < angleSegments; i++) {
    for (let j = 0; j < slopeSegments; j++) {
      const a = i * rows + j;
      const b = (i + 1) * rows + j;
      const c = (i + 1) * rows + (j + 1);
      const d = i * rows + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const normals = geo.attributes.normal;
  const tmpNormal = new THREE.Vector3();
  const rockCol = new THREE.Color();
  const snowCol = new THREE.Color();
  const finalCol = new THREE.Color();

  for (let idx = 0; idx < vertCount; idx++) {
    const px = positions[idx * 3];
    const py = positions[idx * 3 + 1];
    const pz = positions[idx * 3 + 2];
    tmpNormal.fromBufferAttribute(normals, idx).normalize();

    const hNorm = Math.max(0, Math.min(1, (py - baseY) / maxHeight));
    const upness = Math.max(0, Math.min(1, tmpNormal.y));
    const moonDot = Math.max(0, Math.min(1, tmpNormal.dot(moonDir) * 0.85 + 0.24));

    const cragPatch =
      Math.sin(px * 0.085 + py * 0.12 + seedOffset) * 0.14 +
      Math.cos(pz * 0.095 - px * 0.06 + seedOffset * 1.7) * 0.1;
    const summitSnow = Math.max(0, Math.min(1, (hNorm - (snowLine + cragPatch)) / 0.22));
    const slopeSnow = Math.max(0, Math.min(1, (upness - (0.64 + cragPatch * 0.45)) / 0.18));
    const steepGraniteCut = upness < 0.66 ? (0.66 - upness) * 2.15 : 0;
    const moonSnowBoost = hNorm > 0.34 ? moonDot * 0.38 : 0;
    const snowMask = Math.max(
      0,
      Math.min(1, Math.max(summitSnow * 0.88, slopeSnow * 0.92) + moonSnowBoost - steepGraniteCut),
    );

    rockCol.lerpColors(rockDark, rockLit, Math.pow(moonDot, 0.9));
    snowCol.lerpColors(snowShadow, snowLit, Math.pow(moonDot, 0.72));
    finalCol.lerpColors(rockCol, snowCol, snowMask);

    if (hNorm > 0.64 && snowMask > 0.42) {
      finalCol.lerp(snowLit, (hNorm - 0.64) * 0.92 * moonDot);
    }

    const mistBlend = Math.pow(1.0 - Math.min(1, hNorm / 0.46), 1.65);
    finalCol.lerp(mistColor, mistBlend * 0.92);

    colors[idx * 3] = finalCol.r;
    colors[idx * 3 + 1] = finalCol.g;
    colors[idx * 3 + 2] = finalCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function loadChromaKeyedCloudTexture(onReady: (tex: THREE.CanvasTexture) => void): void {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const maxW = 1024;
    const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    const wCtx = work.getContext('2d');
    if (!wCtx) return;
    wCtx.drawImage(img, 0, 0, w, h);

    const imgData = wCtx.getImageData(0, 0, w, h);
    const bounds = chromaKeyCloudMagentaRgba(imgData.data, w, h);
    wCtx.putImageData(imgData, 0, 0);

    const pad = 4;
    const sx = Math.max(0, bounds.minX - pad);
    const sy = Math.max(0, bounds.minY - pad);
    const sw = Math.min(w - sx, bounds.width + pad * 2);
    const sh = Math.min(h - sy, bounds.height + pad * 2);

    const out = document.createElement('canvas');
    out.width = Math.max(1, sw);
    out.height = Math.max(1, sh);
    const oCtx = out.getContext('2d');
    if (!oCtx) return;
    oCtx.drawImage(work, sx, sy, sw, sh, 0, 0, sw, sh);

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    onReady(tex);
  };
  img.src = LEVEL10_SKY_CLOUD_URL;
}

function createAuroraCurtainTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  for (let x = 0; x < 512; x += 2) {
    const u = x / 512;
    const wave =
      0.55 +
      0.3 * Math.sin(u * Math.PI * 6) +
      0.15 * Math.cos(u * Math.PI * 14 + 1.2);
    const edgeFade = Math.sin(u * Math.PI);
    const colAlpha = Math.max(0, edgeFade * wave);

    const grad = ctx.createLinearGradient(x, 0, x, 256);
    grad.addColorStop(0.0, 'rgba(130, 110, 255, 0)');
    grad.addColorStop(0.24, `rgba(148, 118, 255, ${(colAlpha * 0.44).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(68, 238, 232, ${(colAlpha * 0.68).toFixed(3)})`);
    grad.addColorStop(0.82, `rgba(72, 245, 168, ${(colAlpha * 0.74).toFixed(3)})`);
    grad.addColorStop(1.0, 'rgba(62, 235, 165, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 2, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createWindRibbonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);

  const strands: Array<{ y: number; amp: number; width: number; alpha: number; color: string }> = [
    { y: 64, amp: 14, width: 12, alpha: 0.76, color: 'rgba(182, 242, 255, 0.88)' },
    { y: 46, amp: 18, width: 7, alpha: 0.62, color: 'rgba(225, 250, 255, 0.84)' },
    { y: 82, amp: 16, width: 7, alpha: 0.58, color: 'rgba(130, 224, 255, 0.82)' },
    { y: 32, amp: 10, width: 4, alpha: 0.45, color: 'rgba(245, 253, 255, 0.75)' },
    { y: 98, amp: 11, width: 4, alpha: 0.42, color: 'rgba(148, 235, 255, 0.72)' },
  ];

  for (const s of strands) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = s.width;
    const grad = ctx.createLinearGradient(0, 0, 512, 0);
    grad.addColorStop(0.0, 'rgba(160, 236, 255, 0)');
    grad.addColorStop(0.18, s.color);
    grad.addColorStop(0.65, 'rgba(240, 252, 255, 0.94)');
    grad.addColorStop(0.88, s.color);
    grad.addColorStop(1.0, 'rgba(160, 236, 255, 0)');
    ctx.strokeStyle = grad;
    ctx.globalAlpha = s.alpha;
    ctx.beginPath();
    for (let x = 0; x <= 512; x += 8) {
      const u = x / 512;
      const py = s.y + Math.sin(u * Math.PI * 2.5 + s.y * 0.08) * s.amp;
      if (x === 0) ctx.moveTo(x, py);
      else ctx.lineTo(x, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  for (let i = 0; i < 24; i++) {
    const fx = 36 + ((i * 89) % 440);
    const fy = 22 + ((i * 47) % 84);
    ctx.beginPath();
    ctx.ellipse(fx, fy, 4.5, 1.6, 0.12, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createNetlifyIcePlaqueTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 0, 176);
  bg.addColorStop(0, '#dff5ff');
  bg.addColorStop(0.45, '#b6e2f8');
  bg.addColorStop(1, '#84bddc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 176);

  const sheen = ctx.createLinearGradient(0, 0, 512, 176);
  sheen.addColorStop(0, 'rgba(255,255,255,0.45)');
  sheen.addColorStop(0.35, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(0.55, 'rgba(255,255,255,0.28)');
  sheen.addColorStop(1, 'rgba(130,220,255,0.12)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 176);

  ctx.strokeStyle = '#effaff';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 156);
  ctx.strokeStyle = '#5c9ec2';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 476, 140);

  ctx.fillStyle = '#ffffff';
  for (const [cx, cy] of [
    [36, 36],
    [476, 36],
    [36, 140],
    [476, 140],
  ]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.font = '900 84px "Trebuchet MS", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = 'rgba(12, 46, 72, 0.45)';
  ctx.fillText('NETLIFY', 258, 95);

  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#d8bc78';
  ctx.strokeText('NETLIFY', 256, 91);

  const letterGrad = ctx.createLinearGradient(0, 46, 0, 136);
  letterGrad.addColorStop(0, '#36a878');
  letterGrad.addColorStop(0.5, '#1d7857');
  letterGrad.addColorStop(1, '#12543e');
  ctx.fillStyle = letterGrad;
  ctx.fillText('NETLIFY', 256, 91);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTealGiftTexture(isGolden: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  if (isGolden) {
    grad.addColorStop(0, '#ffe066');
    grad.addColorStop(0.5, '#f2b82c');
    grad.addColorStop(1, '#c88912');
  } else {
    grad.addColorStop(0, '#27b0c2');
    grad.addColorStop(0.5, '#178a9c');
    grad.addColorStop(1, '#0e6374');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = isGolden ? 'rgba(255, 252, 232, 0.72)' : 'rgba(218, 252, 255, 0.45)';
  const pts: Array<[number, number, number]> = [
    [42, 54, 8],
    [194, 48, 7],
    [76, 178, 9],
    [206, 188, 8],
    [130, 118, 6],
  ];
  for (const [x, y, r] of pts) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBillowyPuffGeometry(detail: number, seedOffset: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n1 = Math.sin(vx * 3.1 + seedOffset) * Math.cos(vy * 2.9 - seedOffset * 0.7);
    const n2 = Math.sin(vz * 3.7 + vx * 2.1 + seedOffset * 1.3);
    const scale = 1 + n1 * 0.13 + n2 * 0.08;
    pos.setXYZ(i, vx * scale, vy * scale * 0.82, vz * scale);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the complete 3D Level 10 ("Final Aurora Delivery") scene strictly reusing existing project
 * geometries, textures, and hazard mechanics:
 * 1. Escape (~15s): Opens in Level 9's blizzard village road (snowy deck, fences, warm-lit cottages,
 *    street-lamp markers, pines, peripheral blizzard flakes) climbing smoothly onto the timber/snow launch ramp.
 * 2. Final Flight (~60s): Blasts above the storm cloud sea into the highest-stakes sky gauntlet combining
 *    storm clouds, hanging icicles, floating gifts, and crosswind gusts.
 * 3. Aurora Finish (~15s): Blooms into radiant emerald/cyan/violet Aurora curtains guiding Santa
 *    through the celebratory gift arc and Carved-Ice NETLIFY Finish Gate.
 */
export function createLevel10Scene(
  textures: ProceduralTexturePack,
  entityTextures: EntityTextureInputs,
  isSoftwareGl: boolean,
): Level10SceneController {
  const root = new THREE.Group();
  root.name = 'Level10FinalAuroraDeliveryScene';
  root.visible = false;
  let disposed = false;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  // Shared North Pole materials
  const snowDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.roadAlbedo,
      bumpMap: textures.roadBump,
      bumpScale: 0.085,
      roughness: 0.72,
      metalness: 0.04,
      envMapIntensity: 0.48,
    }),
  );
  const snowSlopeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.snowBankAlbedo,
      roughness: 0.84,
      metalness: 0.02,
      envMapIntensity: 0.38,
    }),
  );
  const snowRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f1f8ff',
      roughness: 0.66,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );
  const snowBankMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#e4f0fc',
      roughness: 0.78,
      metalness: 0.02,
      envMapIntensity: 0.42,
    }),
  );
  const snowBankShadeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#b4cee6',
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.34,
    }),
  );
  const cliffRockMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.mountainTexture,
      color: '#4e5d73',
      roughness: 0.92,
      metalness: 0.05,
      flatShading: true,
    }),
  );
  const fenceWoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#6b4d38',
      map: textures.fenceWoodAlbedo,
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.28,
    }),
  );
  const rampTimberMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.fenceWoodAlbedo,
      color: '#78573f',
      roughness: 0.88,
      metalness: 0.03,
      envMapIntensity: 0.28,
    }),
  );
  const cottageWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#7f5236',
      map: textures.barkAlbedo,
      roughness: 0.88,
      metalness: 0.03,
    }),
  );
  const cottageRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#a3292f',
      roughness: 0.78,
      metalness: 0.04,
    }),
  );
  const cottageGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ffe099',
    }),
  );
  const lampPostMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#25354f',
      roughness: 0.6,
      metalness: 0.32,
    }),
  );
  const lampBulbMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ffdf8c',
    }),
  );
  const pineTrunkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#613f29',
      map: textures.barkAlbedo,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.25,
    }),
  );
  const pinePlainMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#21513b',
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.3,
    }),
  );
  const pineMidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#2b6144',
      roughness: 0.84,
      metalness: 0.02,
      envMapIntensity: 0.32,
    }),
  );
  const pineDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#193f2d',
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.28,
    }),
  );
  const giftSparkleMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.warmGlowSprite,
      color: '#ffe89a',
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const auroraStarMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.fairyGlowSprite,
      color: '#d8fff4',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  // ---------------------------------------------------------------------------
  // 1. Blizzard Dusk -> Brooding Storm -> Radiant Glowing Aurora Sky Backdrop
  // ---------------------------------------------------------------------------
  const stormSkyTint = new THREE.Color('#667cad');
  const auroraSkyTint = new THREE.Color('#ffffff');
  const skyDomeMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.skyTexture,
      color: stormSkyTint.clone(),
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    }),
  );
  const skyDome = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(285, 28, 18)), skyDomeMat);
  root.add(skyDome);

  const moonPos = new THREE.Vector3(-46, 58, -230);
  const moonHaloMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.fairyGlowSprite,
      color: '#8ee6ff',
      transparent: true,
      opacity: 0.16,
      fog: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const moonHalo = new THREE.Sprite(moonHaloMat);
  moonHalo.position.copy(moonPos);
  moonHalo.scale.set(112, 112, 1);
  root.add(moonHalo);

  const moonDiscMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.moonTexture,
      color: '#d9ebff',
      transparent: true,
      opacity: 0.44,
      fog: false,
      depthWrite: false,
    }),
  );
  const moonDisc = new THREE.Sprite(moonDiscMat);
  moonDisc.position.copy(moonPos).add(new THREE.Vector3(0, 0, 2));
  moonDisc.scale.set(24, 24, 1);
  root.add(moonDisc);

  const auroraTex = trackTex(createAuroraCurtainTexture());
  const auroraCurtains: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];
  const auroraCurtainMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: auroraTex,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  const curtainConfigs = [
    { x: -16, y: 24, z: -135, w: 195, h: 38, rotY: 0.14, phase: 0.0 },
    { x: 24, y: 31, z: -158, w: 225, h: 44, rotY: -0.17, phase: 2.1 },
    { x: 0, y: 18, z: -118, w: 175, h: 30, rotY: 0.05, phase: 4.2 },
  ];
  for (const cfg of curtainConfigs) {
    const geo = trackGeo(new THREE.PlaneGeometry(cfg.w, cfg.h, 24, 1));
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i);
      const curveZ = Math.sin((px / cfg.w) * Math.PI * 2.5 + cfg.phase) * 14;
      posAttr.setZ(i, curveZ);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, auroraCurtainMat);
    mesh.position.set(cfg.x, cfg.y, cfg.z);
    mesh.rotation.y = cfg.rotY;
    root.add(mesh);
    auroraCurtains.push({ mesh, baseY: cfg.y, phase: cfg.phase });
  }

  // ---------------------------------------------------------------------------
  // 2. Sky Clouds & Below-Flight Storm Cloud Sea -> Silvery Aurora Cloud Sea
  // ---------------------------------------------------------------------------
  const keyedCloudMats: THREE.SpriteMaterial[] = [];
  const skyClouds: Array<{
    sprite: THREE.Sprite;
    stormColor: THREE.Color;
    auroraColor: THREE.Color;
    baseOpacity: number;
    baseX: number;
    baseY: number;
    speed: number;
    amp: number;
    phase: number;
  }> = [];

  const skyCloudSpecs: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    stormColor: string;
    auroraColor: string;
    opacity: number;
    speed: number;
    amp: number;
    phase: number;
  }> = [
    { x: -124, y: 60, z: -222, sx: 96, sy: 37, stormColor: '#6f87ad', auroraColor: '#d4e8ff', opacity: 0.9, speed: 0.032, amp: 12, phase: 0.4 },
    { x: -70, y: 46, z: -212, sx: 84, sy: 33, stormColor: '#7b94ba', auroraColor: '#e4f2ff', opacity: 0.86, speed: 0.04, amp: 11, phase: 2.1 },
    { x: -12, y: 69, z: -226, sx: 88, sy: 35, stormColor: '#869fc4', auroraColor: '#eef6ff', opacity: 0.84, speed: 0.037, amp: 13, phase: 1.3 },
    { x: 58, y: 63, z: -224, sx: 98, sy: 38, stormColor: '#6d85aa', auroraColor: '#d4e8ff', opacity: 0.9, speed: 0.035, amp: 14, phase: 3.1 },
    { x: 124, y: 54, z: -218, sx: 92, sy: 35, stormColor: '#627aa0', auroraColor: '#bfd8f5', opacity: 0.88, speed: 0.032, amp: 11, phase: 4.5 },
    { x: -148, y: 36, z: -210, sx: 84, sy: 32, stormColor: '#5c7498', auroraColor: '#b4d0f0', opacity: 0.82, speed: 0.029, amp: 10, phase: 5.2 },
    { x: 24, y: 44, z: -210, sx: 78, sy: 30, stormColor: '#6f88ae', auroraColor: '#cde2f8', opacity: 0.78, speed: 0.042, amp: 11, phase: 1.8 },
    { x: 96, y: 36, z: -206, sx: 82, sy: 31, stormColor: '#637ca1', auroraColor: '#bed8f4', opacity: 0.8, speed: 0.036, amp: 12, phase: 2.9 },
    { x: -34, y: 55, z: -218, sx: 82, sy: 31, stormColor: '#5b7296', auroraColor: '#c8e2fc', opacity: 0.78, speed: 0.033, amp: 10, phase: 0.9 },
    { x: 78, y: 50, z: -216, sx: 84, sy: 32, stormColor: '#6880a6', auroraColor: '#d2e8ff', opacity: 0.82, speed: 0.038, amp: 11, phase: 3.8 },
  ];

  for (const cs of skyCloudSpecs) {
    const stormColor = new THREE.Color(cs.stormColor);
    const auroraColor = new THREE.Color(cs.auroraColor);
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: textures.cloudTexture,
        color: stormColor.clone(),
        transparent: true,
        opacity: cs.opacity,
        fog: false,
        depthWrite: false,
      }),
    );
    keyedCloudMats.push(mat);
    const sp = new THREE.Sprite(mat);
    sp.position.set(cs.x, cs.y, cs.z);
    sp.scale.set(cs.sx, cs.sy, 1);
    root.add(sp);
    skyClouds.push({
      sprite: sp,
      stormColor,
      auroraColor,
      baseOpacity: cs.opacity,
      baseX: cs.x,
      baseY: cs.y,
      speed: cs.speed,
      amp: cs.amp,
      phase: cs.phase,
    });
  }

  const CLOUD_SEA_COUNT = isSoftwareGl ? 36 : 48;
  const flightCloudSea: Array<{
    sprite: THREE.Sprite;
    stormColor: THREE.Color;
    auroraColor: THREE.Color;
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    baseOpacity: number;
  }> = [];
  let cSeed = 101026;
  const cRand = () => {
    cSeed = (cSeed * 16807) % 2147483647;
    return (cSeed - 1) / 2147483646;
  };
  const stormSeaPalette = ['#728db3', '#607ba1', '#546d91', '#819cc2'];
  const auroraSeaPalette = ['#cce2fa', '#b4d2f2', '#9ec0e8', '#dcecfc'];
  for (let i = 0; i < CLOUD_SEA_COUNT; i++) {
    const sx = 42 + cRand() * 34;
    const sy = sx * (0.37 + cRand() * 0.04);
    const baseOpacity = 0.62 + cRand() * 0.26;
    const stormColor = new THREE.Color(stormSeaPalette[i % stormSeaPalette.length]);
    const auroraColor = new THREE.Color(auroraSeaPalette[i % auroraSeaPalette.length]);
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: textures.cloudTexture,
        color: stormColor.clone(),
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
      }),
    );
    keyedCloudMats.push(mat);
    const sp = new THREE.Sprite(mat);
    sp.scale.set(sx, sy, 1);
    const band = i % 3;
    const x =
      band === 0
        ? -98 + cRand() * 70
        : band === 1
          ? -36 + cRand() * 72
          : 28 + cRand() * 70;
    const y = -8.2 - cRand() * 11.5;
    const z = -175 + (i / CLOUD_SEA_COUNT) * 192 + (cRand() - 0.5) * 10;
    sp.position.set(x, y, z);
    root.add(sp);
    flightCloudSea.push({ sprite: sp, stormColor, auroraColor, x, y, z, sx, sy, baseOpacity });
  }

  loadChromaKeyedCloudTexture((cloudTex) => {
    if (disposed) {
      cloudTex.dispose();
      return;
    }
    trackTex(cloudTex);
    for (const mat of keyedCloudMats) {
      mat.map = cloudTex;
      mat.needsUpdate = true;
    }
  });

  // ---------------------------------------------------------------------------
  // 2b. 360° Snow-Capped Alpine Mountain Panorama
  // ---------------------------------------------------------------------------
  const moonDir = moonPos.clone().normalize();
  const alpinePanoramaGroup = new THREE.Group();
  root.add(alpinePanoramaGroup);

  const valleyFloorMesh = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(245, 48)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: '#1b385e',
        fog: false,
      }),
    ),
  );
  valleyFloorMesh.rotation.x = -Math.PI / 2;
  valleyFloorMesh.position.y = -48;
  alpinePanoramaGroup.add(valleyFloorMesh);

  const farAlpineGeo = trackGeo(
    createLevel10AlpineMountainGeometry({
      radius: 206,
      radialDepth: 68,
      baseY: -50,
      maxHeight: 102,
      angleSegments: isSoftwareGl ? 180 : 240,
      slopeSegments: isSoftwareGl ? 16 : 20,
      seedOffset: 4.1,
      snowLine: 0.48,
      mistColor: new THREE.Color('#1d3d66'),
      rockDark: new THREE.Color('#111f38'),
      rockLit: new THREE.Color('#2d4973'),
      snowShadow: new THREE.Color('#5a80ad'),
      snowLit: new THREE.Color('#dfeeff'),
      moonDir,
    }),
  );
  alpinePanoramaGroup.add(
    new THREE.Mesh(
      farAlpineGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          map: textures.mountainTexture,
          fog: false,
        }),
      ),
    ),
  );

  const midAlpineGeo = trackGeo(
    createLevel10AlpineMountainGeometry({
      radius: 152,
      radialDepth: 50,
      baseY: -48,
      maxHeight: 74,
      angleSegments: isSoftwareGl ? 148 : 196,
      slopeSegments: isSoftwareGl ? 14 : 16,
      seedOffset: 7.4,
      snowLine: 0.54,
      mistColor: new THREE.Color('#19365c'),
      rockDark: new THREE.Color('#0e1b30'),
      rockLit: new THREE.Color('#274066'),
      snowShadow: new THREE.Color('#4a6e99'),
      snowLit: new THREE.Color('#cfe4fa'),
      moonDir,
    }),
  );
  alpinePanoramaGroup.add(
    new THREE.Mesh(
      midAlpineGeo,
      trackMat(
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          map: textures.mountainTexture,
          fog: false,
        }),
      ),
    ),
  );

  // ---------------------------------------------------------------------------
  // 3. Blizzard Village Escape Road -> Summit Launch Ramp (0..377.25m)
  // ---------------------------------------------------------------------------
  const worldGroup = new THREE.Group();
  root.add(worldGroup);

  const escapeGroup = new THREE.Group();
  worldGroup.add(escapeGroup);

  const deckWidth = 11.4;
  const pathStartZ = -18;
  const pathEndZ = LEVEL10_RAMP_LIP_DISTANCE;
  const pathSegments = 128;

  const buildEscapeRoadGeometry = () => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= pathSegments; i++) {
      const courseZ = pathStartZ + ((pathEndZ - pathStartZ) * i) / pathSegments;
      const { y } = level10PathElevationAt(Math.max(0, courseZ));
      const wz = -courseZ;
      const v = courseZ / 11.5;

      positions.push(-deckWidth * 0.5, y, wz);
      uvs.push(0, v);
      positions.push(deckWidth * 0.5, y, wz);
      uvs.push(1, v);

      if (i < pathSegments) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  };
  escapeGroup.add(new THREE.Mesh(buildEscapeRoadGeometry(), snowDeckMat));

  const buildSnowyHillsideGeometry = (side: -1 | 1) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const hillEndZ = LEVEL10_RAMP_APPROACH_START + 8;
    const segs = 92;
    const cols = 4;

    for (let i = 0; i <= segs; i++) {
      const courseZ = pathStartZ + ((hillEndZ - pathStartZ) * i) / segs;
      const { y } = level10PathElevationAt(Math.max(0, courseZ));
      const wz = -courseZ;
      const v = courseZ / 18;
      const dropT = Math.max(0, Math.min(1, (courseZ - (LEVEL10_RAMP_APPROACH_START - 12)) / 20));
      const cliffDrop = dropT * dropT * 9.5;

      const xOffsets = [deckWidth * 0.5 - 0.1, deckWidth * 0.5 + 8.5, deckWidth * 0.5 + 26, deckWidth * 0.5 + 68];
      const yOffsets = [
        -0.06 - cliffDrop * 0.15,
        0.25 + Math.sin(courseZ * 0.08 + side) * 0.45 - cliffDrop * 0.55,
        -2.2 + Math.cos(courseZ * 0.06 + side * 2) * 1.4 - cliffDrop * 0.85,
        -13.5 - cliffDrop,
      ];

      for (let c = 0; c < cols; c++) {
        positions.push(side * xOffsets[c], y + yOffsets[c], wz);
        uvs.push(c * 2.2, v);
      }

      if (i < segs) {
        for (let c = 0; c < cols - 1; c++) {
          const a = i * cols + c;
          const b = a + 1;
          const d = a + cols;
          const e = d + 1;
          if (side === 1) {
            indices.push(a, b, d, b, e, d);
          } else {
            indices.push(a, d, b, b, d, e);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  };
  escapeGroup.add(new THREE.Mesh(buildSnowyHillsideGeometry(-1), snowSlopeMat));
  escapeGroup.add(new THREE.Mesh(buildSnowyHillsideGeometry(1), snowSlopeMat));

  const buildRampFlankWallGeometry = (side: -1 | 1, isRockFace: boolean) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rampStartZ = LEVEL10_RAMP_APPROACH_START - 8;
    const segs = 28;

    for (let i = 0; i <= segs; i++) {
      const courseZ = rampStartZ + ((pathEndZ - rampStartZ) * i) / segs;
      const { y } = level10PathElevationAt(Math.max(0, courseZ));
      const wz = -courseZ;
      const v = courseZ / 14;

      if (isRockFace) {
        const topX = side * (deckWidth * 0.5 + 0.52);
        const botX = side * (deckWidth * 0.5 + 2.5);
        const botY = y - 14.5;
        positions.push(topX, y + 0.3, wz);
        uvs.push(0, v);
        positions.push(botX, botY, wz);
        uvs.push(1, v);
      } else {
        const innerX = side * (deckWidth * 0.5 - 0.12);
        const outerX = side * (deckWidth * 0.5 + 0.85);
        positions.push(innerX, y + 0.44, wz);
        uvs.push(0, v);
        positions.push(outerX, y + 0.1, wz);
        uvs.push(1, v);
      }

      if (i < segs) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (side === 1) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return trackGeo(geo);
  };
  escapeGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(-1, false), snowRoofMat));
  escapeGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(1, false), snowRoofMat));
  escapeGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(-1, true), cliffRockMat));
  escapeGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(1, true), cliffRockMat));

  // Batched snowbanks, 3-rail fences, blizzard village cottages, street lamps, and snow-laden pines
  const escapeBatcher = new Level10GeometryBatcher();
  escapeBatcher.registerMaterial('snowBank', snowBankMat);
  escapeBatcher.registerMaterial('snowBankShade', snowBankShadeMat);
  escapeBatcher.registerMaterial('snowRoof', snowRoofMat);
  escapeBatcher.registerMaterial('fenceWood', fenceWoodMat);
  escapeBatcher.registerMaterial('cottageWall', cottageWallMat);
  escapeBatcher.registerMaterial('cottageRoof', cottageRoofMat);
  escapeBatcher.registerMaterial('cottageGlow', cottageGlowMat);
  escapeBatcher.registerMaterial('lampPost', lampPostMat);
  escapeBatcher.registerMaterial('lampBulb', lampBulbMat);
  escapeBatcher.registerMaterial('trunk', pineTrunkMat);
  escapeBatcher.registerMaterial('pinePlain', pinePlainMat);
  escapeBatcher.registerMaterial('pineMid', pineMidMat);
  escapeBatcher.registerMaterial('pineDark', pineDarkMat);

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(0.75, 1.05, 1, 7);
  const unitCone = new THREE.ConeGeometry(1, 1, 7);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);

  const _m = new THREE.Matrix4();
  const _mParent = new THREE.Matrix4();
  const _mLocal = new THREE.Matrix4();
  const _mFinal = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3(1, 1, 1);

  const composeMat = (
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): THREE.Matrix4 => {
    _p.set(px, py, pz);
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _s.set(sx, sy, sz);
    return _mLocal.compose(_p, _q, _s);
  };

  // Roadside snowbanks along the entire Escape road
  const fenceEndZ = LEVEL10_RAMP_APPROACH_START - 2;
  let bankIdx = 0;
  for (let courseZ = -14; courseZ <= fenceEndZ; courseZ += 4.3) {
    const { y, pitchRad } = level10PathElevationAt(Math.max(0, courseZ));
    for (const side of [-1, 1] as const) {
      const wave = Math.sin(bankIdx * 1.35 + side * 1.15);
      const sx = 1.5 + (wave * 0.5 + 0.5) * 0.48;
      const sy = 0.5 + (Math.cos(bankIdx * 1.15) * 0.5 + 0.5) * 0.26;
      const sz = 2.85;
      escapeBatcher.add(
        'snowBankShade',
        unitSphere,
        composeMat(side * (6.26 + wave * 0.16), y + 0.04, -courseZ, pitchRad, 0, 0, sx * 0.95, sy * 0.56, sz * 1.04),
      );
      escapeBatcher.add(
        'snowBank',
        unitSphere,
        composeMat(side * (6.62 + wave * 0.2), y + 0.13, -courseZ, pitchRad, 0, 0, sx, sy, sz),
      );
    }
    bankIdx++;
  }

  // Rustic 3-rail snow-topped wooden fence
  const fenceSpan = 3.5;
  for (let courseZ = -14; courseZ <= fenceEndZ; courseZ += fenceSpan) {
    const { y: y0 } = level10PathElevationAt(Math.max(0, courseZ));
    const nextZ = Math.min(fenceEndZ, courseZ + fenceSpan);
    const { y: y1 } = level10PathElevationAt(Math.max(0, nextZ));
    const segLen = nextZ - courseZ;
    const midZ = (courseZ + nextZ) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const slopeAng = segLen > 0.01 ? Math.atan2(y1 - y0, segLen) : 0;
    const railLen = Math.hypot(segLen, y1 - y0) + 0.08;

    for (const side of [-1, 1] as const) {
      const fx = side * 6.52;
      escapeBatcher.add('fenceWood', unitBox, composeMat(fx, y0 + 0.56, -courseZ, 0, 0, 0, 0.21, 1.12, 0.21));
      escapeBatcher.add('snowRoof', unitBox, composeMat(fx, y0 + 1.15, -courseZ, 0, 0, 0, 0.23, 0.08, 0.23));

      if (segLen > 0.25) {
        for (const ry of [0.28, 0.62, 0.94]) {
          escapeBatcher.add('fenceWood', unitBox, composeMat(fx, midY + ry, -midZ, slopeAng, 0, 0, 0.11, 0.14, railLen));
          escapeBatcher.add(
            'snowRoof',
            unitBox,
            composeMat(fx, midY + ry + 0.085, -midZ, slopeAng, 0, 0, 0.105, 0.055, railLen - 0.14),
          );
        }
      }
    }
  }

  // Warm North Pole village cottages lining Escape road (continuity out of Level 9's Whiteout Village!)
  const villageCottages: Array<{ z: number; side: -1 | 1; yaw: number; scale: number }> = [
    { z: 12, side: -1, yaw: 0.16, scale: 1.05 },
    { z: 24, side: 1, yaw: -0.18, scale: 1.0 },
    { z: 48, side: -1, yaw: 0.14, scale: 0.98 },
    { z: 62, side: 1, yaw: -0.15, scale: 1.04 },
    { z: 96, side: -1, yaw: 0.16, scale: 1.0 },
    { z: 112, side: 1, yaw: -0.14, scale: 0.96 },
    { z: 150, side: -1, yaw: 0.15, scale: 1.02 },
    { z: 168, side: 1, yaw: -0.16, scale: 0.98 },
    { z: 208, side: -1, yaw: 0.14, scale: 1.0 },
    { z: 226, side: 1, yaw: -0.15, scale: 0.95 },
  ];
  for (const c of villageCottages) {
    const { y } = level10PathElevationAt(c.z);
    const cx = c.side * 12.6;
    const cz = -c.z;
    _p.set(cx, y - 0.15, cz);
    _e.set(0, c.yaw, 0);
    _q.setFromEuler(_e);
    _s.setScalar(c.scale);
    _mParent.compose(_p, _q, _s);

    const addPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
      _mFinal.multiplyMatrices(_mParent, localMat);
      escapeBatcher.add(key, geo, _mFinal);
    };

    addPart('cottageWall', unitBox, composeMat(0, 1.4, 0, 0, 0, 0, 3.6, 2.8, 3.2));
    addPart('cottageRoof', unitCone, composeMat(0, 3.55, 0, 0, Math.PI * 0.25, 0, 3.1, 2.1, 3.1));
    addPart('snowRoof', unitCone, composeMat(0, 3.74, 0, 0, Math.PI * 0.25, 0, 2.95, 1.9, 2.95));
    addPart('cottageWall', unitBox, composeMat(0.95, 3.9, 0.55, 0, 0, 0, 0.55, 1.4, 0.55));
    addPart('cottageGlow', unitBox, composeMat(-c.side * 1.82, 1.45, 0.6, 0, 0, 0, 0.08, 0.72, 0.68));
    addPart('cottageGlow', unitBox, composeMat(-c.side * 1.82, 1.45, -0.6, 0, 0, 0, 0.08, 0.72, 0.68));
    addPart('cottageGlow', unitBox, composeMat(0, 1.45, 1.62, 0, 0, 0, 0.78, 0.75, 0.08));
  }

  // Street lantern guide posts along Escape road for storm contrast
  for (let courseZ = 14; courseZ <= LEVEL10_RAMP_APPROACH_START - 10; courseZ += 28) {
    const { y } = level10PathElevationAt(courseZ);
    for (const side of [-1, 1] as const) {
      const lx = side * 6.95;
      escapeBatcher.add('lampPost', unitCyl, composeMat(lx, y + 1.8, -courseZ, 0, 0, 0, 0.13, 3.6, 0.13));
      escapeBatcher.add('lampPost', unitBox, composeMat(lx - side * 0.35, y + 3.55, -courseZ, 0, 0, 0, 0.85, 0.12, 0.14));
      escapeBatcher.add('lampBulb', unitBox, composeMat(lx - side * 0.68, y + 3.36, -courseZ, 0, 0, 0, 0.3, 0.32, 0.3));

      const glow = new THREE.Sprite(giftSparkleMat);
      glow.position.set(lx - side * 0.68, y + 3.36, -courseZ);
      glow.scale.set(3.2, 3.2, 1);
      escapeGroup.add(glow);
    }
  }

  // Snow-laden evergreen pine trees along Escape road -> ramp climb
  const batchNaturalPine = (treeMatrix: THREE.Matrix4, seed: number) => {
    const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
      _mFinal.multiplyMatrices(treeMatrix, localMat);
      escapeBatcher.add(key, geo, _mFinal);
    };

    pushPart('trunk', unitCyl, composeMat(0, 1.55, 0, 0, 0, 0, 0.22, 3.1, 0.22));
    for (let r = 0; r < 4; r++) {
      const rAng = (r / 4) * Math.PI * 2 + (seed % 5) * 0.35;
      pushPart(
        'trunk',
        unitCone,
        composeMat(
          Math.cos(rAng) * 0.38,
          0.16,
          Math.sin(rAng) * 0.38,
          Math.sin(rAng) * 1.15,
          0,
          -Math.cos(rAng) * 1.15,
          0.12,
          0.72,
          0.12,
        ),
      );
    }

    const foliageKey = seed % 2 === 0 ? 'pinePlain' : 'pineMid';
    const tiers = [
      { y: 1.55, r: 1.48, h: 1.38, branches: 5 },
      { y: 2.38, r: 1.24, h: 1.3, branches: 5 },
      { y: 3.15, r: 0.98, h: 1.2, branches: 4 },
      { y: 3.85, r: 0.72, h: 1.06, branches: 4 },
      { y: 4.46, r: 0.45, h: 0.92, branches: 0 },
    ];

    tiers.forEach((tier, tIdx) => {
      const rotBase = seed * 0.73 + tIdx * 0.85;
      pushPart(foliageKey, unitCone, composeMat(0, tier.y, 0, 0, rotBase, 0, tier.r * 0.88, tier.h, tier.r * 0.88));
      pushPart(
        'snowRoof',
        unitCone,
        composeMat(0, tier.y + tier.h * 0.26, 0, 0, rotBase + 0.2, 0, tier.r * 0.56, tier.h * 0.42, tier.r * 0.56),
      );

      for (let b = 0; b < tier.branches; b++) {
        const ang = (b / tier.branches) * Math.PI * 2 + rotBase;
        const reach = tier.r * 0.58;
        const bx = Math.cos(ang) * reach;
        const bz = Math.sin(ang) * reach;
        const bKey = (b + tIdx) % 2 === 0 ? foliageKey : 'pineDark';

        pushPart(
          bKey,
          unitCone,
          composeMat(
            bx,
            tier.y - tier.h * 0.16,
            bz,
            Math.sin(ang) * 0.92,
            ang,
            -Math.cos(ang) * 0.92,
            tier.r * 0.34,
            tier.r * 0.86,
            tier.r * 0.34,
          ),
        );

        if ((b + tIdx + seed) % 2 === 0 || tIdx >= 2) {
          pushPart(
            'snowRoof',
            unitSphere,
            composeMat(
              bx * 1.12,
              tier.y - tier.h * 0.04,
              bz * 1.12,
              0,
              ang,
              0,
              tier.r * 0.32,
              0.14,
              tier.r * 0.28,
            ),
          );
        }
      }
    });

    pushPart('snowRoof', unitSphere, composeMat(0, 4.94, 0, 0, 0, 0, 0.18, 0.16, 0.18));
  };

  let treeSeed = 31;
  for (let courseZ = -4; courseZ <= LEVEL10_RAMP_APPROACH_START + 2; courseZ += 11.4) {
    const { y } = level10PathElevationAt(Math.max(0, courseZ));
    for (const side of [-1, 1] as const) {
      for (let tier = 0; tier < 2; tier++) {
        const nearCottage = villageCottages.some(
          (c) => c.side === side && Math.abs(c.z - courseZ) < 11.5,
        );
        if (nearCottage && tier === 0) continue;
        const jitterX = ((treeSeed * 19) % 7) * 0.45;
        const tx = side * (9.8 + tier * 8.0 + jitterX);
        const dropOff = tier === 0 ? -0.15 : -1.5;
        const tz = -(courseZ + (tier === 1 ? 5.0 : 0));
        const sc = 0.96 + ((treeSeed * 11) % 5) * 0.12;
        _p.set(tx, y + dropOff, tz);
        _e.set(0, treeSeed * 1.37, 0);
        _q.setFromEuler(_e);
        _s.setScalar(sc);
        _mParent.compose(_p, _q, _s);
        batchNaturalPine(_mParent, treeSeed);
        treeSeed++;
      }
    }
  }

  escapeGroup.add(escapeBatcher.buildGroup(trackGeo));
  unitBox.dispose();
  unitCyl.dispose();
  unitCone.dispose();
  unitSphere.dispose();

  // Launch-ramp timber crib & rails
  const timberPostGeo = trackGeo(new THREE.BoxGeometry(0.42, 7.6, 0.42));
  const timberRailGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.36, 7.4));
  const timberBraceGeo = trackGeo(new THREE.BoxGeometry(0.24, 5.2, 0.24));
  const rampIcicleGeo = trackGeo(new THREE.ConeGeometry(0.16, 1.35, 5));
  const rampLipRockGeo = trackGeo(new THREE.BoxGeometry(deckWidth + 1.4, 9.5, 1.8));

  const postMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const braceMatrices: THREE.Matrix4[] = [];

  for (let courseZ = LEVEL10_RAMP_APPROACH_START - 4; courseZ <= pathEndZ; courseZ += 7.0) {
    const { y, pitchRad } = level10PathElevationAt(courseZ);
    for (const side of [-1, 1] as const) {
      const px = side * (deckWidth * 0.5 + 0.56);
      _p.set(px, y - 2.65, -courseZ);
      _q.setFromEuler(_e.set(0, 0, 0));
      _s.set(1, 1.12, 1);
      _m.compose(_p, _q, _s);
      postMatrices.push(_m.clone());

      if (courseZ + 7.0 <= pathEndZ + 1) {
        _p.set(px, y + 0.92, -(courseZ + 3.5));
        _q.setFromEuler(_e.set(pitchRad, 0, 0));
        _s.set(1, 1, 1);
        _m.compose(_p, _q, _s);
        railMatrices.push(_m.clone());

        _p.set(px + side * 0.14, y - 2.2, -(courseZ + 3.5));
        _q.setFromEuler(_e.set(0.68, 0, 0));
        _s.set(1, 1, 1);
        _m.compose(_p, _q, _s);
        braceMatrices.push(_m.clone());
      }
    }
  }

  const addInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => {
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.instanceMatrix.needsUpdate = true;
    escapeGroup.add(im);
  };
  addInstanced(timberPostGeo, rampTimberMat, postMatrices);
  addInstanced(timberRailGeo, rampTimberMat, railMatrices);
  addInstanced(timberBraceGeo, rampTimberMat, braceMatrices);

  // ---------------------------------------------------------------------------
  // 4. High-Contrast Reused Hazards, Presents & Aurora Finish Gate
  // ---------------------------------------------------------------------------
  const puffGeoA = trackGeo(createBillowyPuffGeometry(1, 0.4));
  const puffGeoB = trackGeo(createBillowyPuffGeometry(1, 2.3));

  const stormBaseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#13203a',
      emissive: '#091326',
      emissiveIntensity: 0.3,
      roughness: 0.96,
      metalness: 0.04,
      flatShading: true,
    }),
  );
  const stormMidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#3c547d',
      emissive: '#192d52',
      emissiveIntensity: 0.3,
      roughness: 0.86,
      metalness: 0.04,
      flatShading: true,
    }),
  );
  const stormCrownMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#d4e9ff',
      emissive: '#4573ab',
      emissiveIntensity: 0.46,
      roughness: 0.68,
      metalness: 0.04,
      flatShading: true,
    }),
  );

  const iceCapMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#cbeeff',
      emissive: '#3474a0',
      emissiveIntensity: 0.42,
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.9,
      clearcoatRoughness: 0.16,
      flatShading: true,
    }),
  );
  const icicleCrystalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#7ee2ff',
      emissive: '#238bc2',
      emissiveIntensity: 0.62,
      roughness: 0.12,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.94,
      flatShading: true,
    }),
  );
  const icicleSpireGeo = trackGeo(new THREE.ConeGeometry(0.11, 1.0, 6));
  icicleSpireGeo.rotateX(Math.PI);

  const lipElev = level10PathElevationAt(pathEndZ);
  const lipAbutment = new THREE.Mesh(rampLipRockGeo, cliffRockMat);
  lipAbutment.position.set(0, lipElev.y - 5.1, -(pathEndZ - 0.6));
  escapeGroup.add(lipAbutment);

  for (let k = -5; k <= 5; k++) {
    const ic = new THREE.Mesh(rampIcicleGeo, icicleCrystalMat);
    ic.rotation.x = Math.PI;
    ic.position.set(k * 1.15, lipElev.y - 0.55 - (Math.abs(k) % 2) * 0.2, -(pathEndZ + 0.15));
    ic.scale.setScalar(0.75 + (Math.abs(k * 3) % 4) * 0.18);
    escapeGroup.add(ic);
  }
  for (const side of [-1, 1] as const) {
    const beacon = new THREE.Sprite(giftSparkleMat);
    beacon.position.set(side * (deckWidth * 0.5 + 0.6), lipElev.y + 1.85, -pathEndZ);
    beacon.scale.set(4.8, 4.8, 1);
    escapeGroup.add(beacon);
  }

  // Airborne presents
  const tealWrapTex = trackTex(createTealGiftTexture(false));
  const goldWrapTex = trackTex(createTealGiftTexture(true));
  const tealBoxMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tealWrapTex,
      emissive: '#146a7d',
      emissiveIntensity: 0.42,
      roughness: 0.3,
      metalness: 0.12,
    }),
  );
  const goldBoxMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: goldWrapTex,
      emissive: '#a66d0c',
      emissiveIntensity: 0.5,
      roughness: 0.22,
      metalness: 0.48,
    }),
  );
  const crimsonRibbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#e62c3f',
      emissive: '#7e121e',
      emissiveIntensity: 0.32,
      roughness: 0.32,
      metalness: 0.14,
    }),
  );
  const goldBowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffd05c',
      emissive: '#8f5e0c',
      emissiveIntensity: 0.42,
      roughness: 0.22,
      metalness: 0.52,
    }),
  );
  const goldenHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ffe57a',
      transparent: true,
      opacity: 0.66,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  const giftBodyGeo = trackGeo(new THREE.BoxGeometry(1.16, 1.04, 1.16));
  const giftLidGeo = trackGeo(new THREE.BoxGeometry(1.26, 0.26, 1.26));
  const giftRibbonXGeo = trackGeo(new THREE.BoxGeometry(1.3, 1.2, 0.24));
  const giftRibbonZGeo = trackGeo(new THREE.BoxGeometry(0.24, 1.2, 1.3));
  const bowLoopGeo = trackGeo(new THREE.TorusGeometry(0.25, 0.082, 8, 14));
  const bowKnotGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
  const sparkleGeo = trackGeo(new THREE.OctahedronGeometry(0.085, 0));
  const haloRingGeo = trackGeo(new THREE.RingGeometry(0.95, 1.16, 24));

  function buildStormCloudMesh(colorIndex: number): THREE.Group {
    const group = new THREE.Group();
    const flip = colorIndex % 2 === 0 ? 1 : -1;

    const basePuffs: Array<[number, number, number, number, number, number]> = [
      [-0.85 * flip, -0.34, 0.15, 0.72, 0.48, 0.62],
      [0.0, -0.4, 0.22, 0.88, 0.52, 0.68],
      [0.88 * flip, -0.32, 0.1, 0.7, 0.46, 0.58],
      [-0.45 * flip, -0.28, -0.35, 0.75, 0.48, 0.62],
      [0.5 * flip, -0.26, -0.32, 0.72, 0.46, 0.6],
    ];
    for (const [x, y, z, sx, sy, sz] of basePuffs) {
      const m = new THREE.Mesh(puffGeoA, stormBaseMat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      group.add(m);
    }

    const midPuffs: Array<[number, number, number, number, number, number]> = [
      [-1.02 * flip, 0.08, 0.0, 0.68, 0.56, 0.58],
      [-0.36 * flip, 0.16, 0.24, 0.82, 0.66, 0.66],
      [0.42 * flip, 0.14, 0.22, 0.78, 0.64, 0.64],
      [1.04 * flip, 0.06, -0.04, 0.66, 0.54, 0.56],
      [0.0, 0.12, -0.28, 0.85, 0.62, 0.64],
    ];
    for (const [x, y, z, sx, sy, sz] of midPuffs) {
      const m = new THREE.Mesh(puffGeoB, stormMidMat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      group.add(m);
    }

    const crownPuffs: Array<[number, number, number, number, number, number]> = [
      [-0.62 * flip, 0.52, 0.06, 0.62, 0.52, 0.54],
      [0.14 * flip, 0.66, 0.08, 0.72, 0.58, 0.58],
      [0.74 * flip, 0.48, -0.02, 0.56, 0.46, 0.5],
    ];
    for (const [x, y, z, sx, sy, sz] of crownPuffs) {
      const m = new THREE.Mesh(puffGeoA, stormCrownMat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      group.add(m);
    }

    group.scale.setScalar(0.86);
    return group;
  }

  function buildIcicleCurtainMesh(colorIndex: number): THREE.Group {
    const group = new THREE.Group();
    const flip = colorIndex % 2 === 0 ? 1 : -1;

    const capPuffs: Array<[number, number, number, number, number, number]> = [
      [-0.92 * flip, 0.62, 0.04, 0.6, 0.4, 0.52],
      [-0.34 * flip, 0.74, 0.12, 0.74, 0.44, 0.58],
      [0.34 * flip, 0.76, 0.08, 0.76, 0.46, 0.58],
      [0.92 * flip, 0.6, 0.02, 0.58, 0.38, 0.5],
      [0.0, 0.58, -0.22, 0.84, 0.42, 0.54],
    ];
    for (const [x, y, z, sx, sy, sz] of capPuffs) {
      const m = new THREE.Mesh(puffGeoB, iceCapMat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      group.add(m);
    }

    const spireSpecs: Array<[number, number, number, number]> = [
      [-1.12, 0.12, 0.9, 0.9],
      [-0.92, -0.08, 1.22, 1.12],
      [-0.72, 0.16, 1.02, 0.95],
      [-0.52, 0.02, 1.42, 1.22],
      [-0.32, -0.14, 1.1, 1.0],
      [-0.12, 0.16, 1.48, 1.28],
      [0.08, -0.06, 1.3, 1.15],
      [0.28, 0.14, 1.46, 1.24],
      [0.48, -0.12, 1.16, 1.0],
      [0.68, 0.12, 1.38, 1.18],
      [0.86, -0.06, 1.06, 0.95],
      [1.04, 0.1, 1.2, 1.05],
      [1.16, -0.04, 0.86, 0.85],
    ];
    for (let i = 0; i < spireSpecs.length; i++) {
      const [sx, sz, len, radScale] = spireSpecs[i];
      const spire = new THREE.Mesh(icicleSpireGeo, icicleCrystalMat);
      spire.position.set(sx * flip, 0.48 - len * 0.5, sz);
      spire.scale.set(radScale, len, radScale);
      spire.rotation.y = i * 0.7;
      group.add(spire);
    }

    const glint = new THREE.Sprite(auroraStarMat);
    glint.position.set(0, 0.04, 0.48);
    glint.scale.set(2.0, 2.0, 1);
    group.add(glint);

    return group;
  }

  function buildAirbornePresentMesh(isGolden: boolean): THREE.Group {
    const group = new THREE.Group();
    const boxMat = isGolden ? goldBoxMat : tealBoxMat;

    const body = new THREE.Mesh(giftBodyGeo, boxMat);
    body.position.y = -0.06;
    group.add(body);

    const lid = new THREE.Mesh(giftLidGeo, boxMat);
    lid.position.y = 0.5;
    group.add(lid);

    const ribX = new THREE.Mesh(giftRibbonXGeo, crimsonRibbonMat);
    ribX.position.y = 0.02;
    group.add(ribX);

    const ribZ = new THREE.Mesh(giftRibbonZGeo, crimsonRibbonMat);
    ribZ.position.y = 0.02;
    group.add(ribZ);

    const knot = new THREE.Mesh(bowKnotGeo, goldBowMat);
    knot.position.y = 0.72;
    group.add(knot);

    const loopAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    for (const ang of loopAngles) {
      const loop = new THREE.Mesh(bowLoopGeo, goldBowMat);
      loop.position.set(Math.cos(ang) * 0.24, 0.84, Math.sin(ang) * 0.24);
      loop.rotation.y = -ang;
      loop.rotation.x = Math.PI * 0.22;
      group.add(loop);
    }

    const sparkleMat = isGolden ? goldBowMat : goldenHaloMat;
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(sparkleGeo, sparkleMat);
      const a = (i / 4) * Math.PI * 2 + 0.4;
      sp.position.set(Math.cos(a) * 0.92, i % 2 === 0 ? 0.35 : -0.25, Math.sin(a) * 0.92);
      group.add(sp);
    }

    const halo = new THREE.Sprite(giftSparkleMat);
    halo.scale.set(isGolden ? 3.4 : 2.5, isGolden ? 3.4 : 2.5, 1);
    group.add(halo);

    if (isGolden) {
      const ring = new THREE.Mesh(haloRingGeo, goldenHaloMat);
      ring.rotation.x = Math.PI * 0.12;
      group.add(ring);
      group.scale.setScalar(1.16);
    }

    return group;
  }

  // Carved-Ice NETLIFY Aurora Finish Gate
  const finishGateGroup = new THREE.Group();
  finishGateGroup.position.set(0, LEVEL10_CONFIG.CRUISE_ALTITUDE_Y, -LEVEL10_FINISH_DISTANCE);

  const gateIceStoneMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#cde9fa',
      emissive: '#1e4a6e',
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.1,
      clearcoat: 0.82,
      clearcoatRoughness: 0.18,
    }),
  );
  const gateTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#eaf7ff',
      emissive: '#3c7da8',
      emissiveIntensity: 0.4,
      roughness: 0.22,
      metalness: 0.18,
    }),
  );
  const gateCrystalGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#7ef3ff',
      transparent: true,
      opacity: 0.88,
    }),
  );

  const innerHalfSpan = 7.4;
  const pillarBaseY = -5.6;
  const pillarHeight = 11.2;

  for (const side of [-1, 1] as const) {
    const px = side * innerHalfSpan;
    const basePlinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.2, 1.3, 3.2)), gateIceStoneMat);
    basePlinth.position.set(px, pillarBaseY + 0.65, 0);
    finishGateGroup.add(basePlinth);

    const shaft = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.25, pillarHeight, 2.25)), gateIceStoneMat);
    shaft.position.set(px, pillarBaseY + 1.3 + pillarHeight * 0.5, 0);
    finishGateGroup.add(shaft);

    const inset = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, pillarHeight * 0.68, 2.38)), gateCrystalGlowMat);
    inset.position.set(px, pillarBaseY + 1.3 + pillarHeight * 0.5, 0);
    finishGateGroup.add(inset);

    const capital = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.15, 1.15, 3.15)), gateTrimMat);
    capital.position.set(px, pillarBaseY + 1.3 + pillarHeight + 0.45, 0);
    finishGateGroup.add(capital);
  }

  const archCenterY = pillarBaseY + 1.3 + pillarHeight + 0.65;
  const archMesh = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(innerHalfSpan, 1.12, 10, 28, Math.PI)),
    gateIceStoneMat,
  );
  archMesh.position.set(0, archCenterY, 0);
  finishGateGroup.add(archMesh);

  const innerArchMesh = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(innerHalfSpan - 0.92, 0.24, 8, 26, Math.PI)),
    gateCrystalGlowMat,
  );
  innerArchMesh.position.set(0, archCenterY, 0);
  finishGateGroup.add(innerArchMesh);

  const plaqueTex = trackTex(createNetlifyIcePlaqueTexture());
  const plaqueBacking = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.8, 3.5, 1.15)), gateTrimMat);
  plaqueBacking.position.set(0, archCenterY + innerHalfSpan - 0.25, 0.55);
  finishGateGroup.add(plaqueBacking);

  const plaqueFace = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(9.2, 3.1)),
    trackMat(new THREE.MeshBasicMaterial({ map: plaqueTex })),
  );
  plaqueFace.position.set(0, archCenterY + innerHalfSpan - 0.25, 1.16);
  finishGateGroup.add(plaqueFace);

  const gateRibbonDefs: Array<{ color: string; side: -1 | 1; phase: number; radiusOff: number }> = [
    { color: '#45f5a8', side: -1, phase: 0.0, radiusOff: 0.0 },
    { color: '#5ce4ff', side: 1, phase: 1.5, radiusOff: 0.35 },
    { color: '#9c78ff', side: -1, phase: 2.8, radiusOff: 0.65 },
    { color: '#49f0c8', side: 1, phase: 4.1, radiusOff: 0.9 },
  ];
  const gateAuroraMeshes: THREE.Mesh[] = [];
  for (const def of gateRibbonDefs) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      if (u < 0.36) {
        const t = u / 0.36;
        const ang = t * Math.PI * 2.5 + def.phase;
        const r = 1.85 + def.radiusOff * 0.4;
        pts.push(
          new THREE.Vector3(
            def.side * innerHalfSpan + Math.cos(ang) * r,
            pillarBaseY + 1.0 + t * (pillarHeight + 1.2),
            Math.sin(ang) * r,
          ),
        );
      } else {
        const t = (u - 0.36) / 0.64;
        const archAng = def.side === -1 ? Math.PI * (1 - t) : Math.PI * t;
        const r =
          innerHalfSpan +
          0.65 +
          Math.sin(t * Math.PI * 3 + def.phase) * 0.95 +
          def.radiusOff * 0.45;
        pts.push(
          new THREE.Vector3(
            Math.cos(archAng) * r,
            archCenterY + Math.sin(archAng) * r,
            Math.sin(t * Math.PI * 4 + def.phase) * 1.45,
          ),
        );
      }
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tubeMesh = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(curve, 44, 0.36, 7, false)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: def.color,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    finishGateGroup.add(tubeMesh);
    gateAuroraMeshes.push(tubeMesh);
  }

  for (const side of [-1, 1] as const) {
    const glow = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: textures.warmGlowSprite,
          color: side === -1 ? '#52f5c0' : '#80bfff',
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    glow.position.set(side * (innerHalfSpan + 0.5), archCenterY + 2.8, 0.8);
    glow.scale.set(16, 16, 1);
    finishGateGroup.add(glow);
  }

  worldGroup.add(finishGateGroup);

  // ---------------------------------------------------------------------------
  // 4b. Peripheral Blizzard Streaks During Escape (clears out as Santa climbs!)
  // ---------------------------------------------------------------------------
  const blizzardCount = isSoftwareGl ? 220 : 380;
  const blizzardGeo = trackGeo(new THREE.SphereGeometry(0.055, 5, 4));
  const blizzardMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#edf5ff',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      fog: false,
    }),
  );
  const blizzardMesh = new THREE.InstancedMesh(blizzardGeo, blizzardMat, blizzardCount);
  blizzardMesh.frustumCulled = false;

  const bPos = new Float32Array(blizzardCount * 3);
  const bVel = new Float32Array(blizzardCount * 3);
  const bScale = new Float32Array(blizzardCount);

  const respawnBlizzardFlake = (idx: number, randomZ: boolean) => {
    const band = idx % 3;
    let x: number;
    let y: number;
    if (band === 0) {
      x = -5.2 - ((idx * 17 % 100) / 100) * 14.5;
      y = 0.4 + ((idx * 31 % 100) / 100) * 10.5;
    } else if (band === 1) {
      x = 5.2 + ((idx * 23 % 100) / 100) * 14.5;
      y = 0.4 + ((idx * 37 % 100) / 100) * 10.5;
    } else {
      x = (((idx * 43) % 200) / 100 - 1.0) * 16.5;
      y = 4.35 + ((idx * 19 % 100) / 100) * 7.5;
    }
    const z = randomZ ? -48 + ((idx * 61) % 58) : -48 - ((idx * 13) % 10);
    bPos[idx * 3] = x;
    bPos[idx * 3 + 1] = y;
    bPos[idx * 3 + 2] = z;
    bVel[idx * 3] = 5.5 + ((idx * 11) % 7) * 0.6;
    bVel[idx * 3 + 1] = -3.8 - ((idx * 7) % 5) * 0.45;
    bVel[idx * 3 + 2] = 28.0 + ((idx * 13) % 11) * 1.4;
    bScale[idx] = 0.85 + ((idx * 19) % 5) * 0.25;
  };
  for (let i = 0; i < blizzardCount; i++) {
    respawnBlizzardFlake(i, true);
  }
  root.add(blizzardMesh);

  // ---------------------------------------------------------------------------
  // 4c. Crosswind Gust VFX System (reused from Level 4 & 6)
  // ---------------------------------------------------------------------------
  const crosswindGroup = new THREE.Group();
  crosswindGroup.visible = false;
  root.add(crosswindGroup);

  const windRibbonTex = trackTex(createWindRibbonTexture());
  const windRibbonMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: windRibbonTex,
      color: '#d2f6ff',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );

  const windRibbonGeo = trackGeo(new THREE.PlaneGeometry(16.5, 2.35, 14, 1));
  const rwPos = windRibbonGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rwPos.count; i++) {
    const rx = rwPos.getX(i);
    rwPos.setY(i, rwPos.getY(i) + Math.sin((rx / 16.5) * Math.PI * 2.2) * 0.52);
  }
  windRibbonGeo.computeVertexNormals();

  const windRibbons: Array<{ mesh: THREE.Mesh; baseY: number; z: number; speed: number; offsetX: number }> = [];
  for (let i = 0; i < 9; i++) {
    const mesh = new THREE.Mesh(windRibbonGeo, windRibbonMat);
    const baseY = -3.4 + (i % 3) * 3.1 + Math.sin(i * 2.1) * 0.65;
    const z = -9 - i * 4.6;
    const offsetX = (((i * 37) % 100) / 100 - 0.5) * 26;
    mesh.position.set(offsetX, baseY, z);
    crosswindGroup.add(mesh);
    windRibbons.push({ mesh, baseY, z, speed: 15 + (i % 4) * 3.5, offsetX });
  }

  const windStreakCount = 44;
  const windStreakGeo = trackGeo(new THREE.BoxGeometry(1.15, 0.045, 0.045));
  const windStreakMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#e6f9ff',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const windStreakInst = new THREE.InstancedMesh(windStreakGeo, windStreakMat, windStreakCount);
  windStreakInst.frustumCulled = false;
  const windStreaks: WindStreakParticle[] = [];
  for (let i = 0; i < windStreakCount; i++) {
    windStreaks.push({
      x: (Math.random() - 0.5) * 28,
      y: (Math.random() - 0.5) * 9.5,
      z: -4 - Math.random() * 44,
      speed: 22 + Math.random() * 18,
      len: 0.75 + Math.random() * 1.1,
      phase: Math.random() * Math.PI * 2,
    });
  }
  crosswindGroup.add(windStreakInst);

  // ---------------------------------------------------------------------------
  // 5. Hybrid Course Entities: Escape Ground Entities + Airborne Sky Entities
  // ---------------------------------------------------------------------------
  const escapeEntities = createCourseEntities(entityTextures, {
    hideFinishArch: true,
    curveFrameAt: (z) => {
      const e = level10PathElevationAt(Math.max(0, z));
      return {
        centerX: 0,
        yaw: 0,
        rightX: 1,
        rightZ: 0,
        elevationY: e.y,
        pitchRad: e.pitchRad,
      };
    },
  });
  worldGroup.add(escapeEntities.root);

  const skyEntitiesGroup = new THREE.Group();
  worldGroup.add(skyEntitiesGroup);

  const skyEntityMap = new Map<number, PooledSkyEntity>();
  let skyEntityList: PooledSkyEntity[] = [];

  function clearSkyEntities(): void {
    for (const entry of skyEntityList) {
      skyEntitiesGroup.remove(entry.mesh);
    }
    skyEntityMap.clear();
    skyEntityList = [];
  }

  function syncCourse(course: CourseItem[]): void {
    clearSkyEntities();
    const groundItems: CourseItem[] = [];

    for (const item of course) {
      if (item.z < LEVEL10_RAMP_LIP_DISTANCE && !isLevel10SkyHazardKind(item.kind)) {
        groundItems.push(item);
        continue;
      }

      let mesh: THREE.Group;
      if (item.kind === 'cloud_bank') {
        mesh = buildStormCloudMesh(item.colorIndex);
      } else if (item.kind === 'hanging_icicles') {
        mesh = buildIcicleCurtainMesh(item.colorIndex);
      } else {
        mesh = buildAirbornePresentMesh(item.kind === 'golden_gift');
      }

      const x = level10LaneToWorldX(item.lane, item.z);
      const basePathY = level10PathElevationAt(item.z).y;
      const altOffset = level10AltitudeToOffsetY(item.altitude ?? 1);
      const baseY = basePathY + altOffset;

      mesh.position.set(x, baseY, -item.z);
      mesh.visible = false;
      skyEntitiesGroup.add(mesh);

      const pooled: PooledSkyEntity = {
        id: item.id,
        item,
        mesh,
        resolved: false,
        collectAnim: 0,
        baseY,
      };
      skyEntityMap.set(item.id, pooled);
      skyEntityList.push(pooled);
    }

    escapeEntities.syncCourse(groundItems);
  }

  function markResolved(itemId: number): void {
    escapeEntities.markResolved(itemId);
    const entry = skyEntityMap.get(itemId);
    if (!entry || entry.resolved) return;
    entry.resolved = true;
    if (entry.item.kind === 'gift' || entry.item.kind === 'golden_gift') {
      entry.collectAnim = 0.001;
    } else {
      entry.mesh.visible = false;
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Per-Frame Zero-GC Update (Blizzard Escape -> Final Flight -> Aurora Finale)
  // ---------------------------------------------------------------------------
  function update(
    distance: number,
    playerBaseY: number,
    playerLocalY: number,
    wind: Level10WindSample,
    elapsedSec: number,
    dt: number,
  ): void {
    worldGroup.position.set(0, -playerBaseY, distance);

    // Smooth atmospheric transition: blizzard twilight -> flight storm -> radiant Aurora finish
    const auroraBlendRaw =
      (distance - (LEVEL10_AURORA_START_DISTANCE - 110)) / 160;
    const auroraBlend = THREE.MathUtils.clamp(auroraBlendRaw, 0, 1);
    const smoothAurora = auroraBlend * auroraBlend * (3 - 2 * auroraBlend);

    skyDome.rotation.y = Math.sin(elapsedSec * 0.03) * 0.05;
    skyDomeMat.color.lerpColors(stormSkyTint, auroraSkyTint, smoothAurora);

    moonDiscMat.opacity = THREE.MathUtils.lerp(0.42, 0.98, smoothAurora);
    moonHaloMat.opacity = THREE.MathUtils.lerp(0.14, 0.4, smoothAurora);

    auroraTex.offset.x = (elapsedSec * 0.032) % 1;
    auroraCurtainMat.opacity = THREE.MathUtils.lerp(0.14, 0.94, smoothAurora);
    for (const c of auroraCurtains) {
      c.mesh.position.y = c.baseY + Math.sin(elapsedSec * 0.7 + c.phase) * 1.4;
    }

    for (const sc of skyClouds) {
      const mat = sc.sprite.material as THREE.SpriteMaterial;
      mat.color.lerpColors(sc.stormColor, sc.auroraColor, smoothAurora);
      mat.opacity = sc.baseOpacity * THREE.MathUtils.lerp(1.0, 0.78, smoothAurora);
      sc.sprite.position.x = sc.baseX + Math.sin(elapsedSec * sc.speed + sc.phase) * sc.amp;
      sc.sprite.position.y = sc.baseY - playerBaseY * 0.14;
    }

    alpinePanoramaGroup.position.y = -playerBaseY * 0.44;
    alpinePanoramaGroup.rotation.y = Math.sin(distance * 0.0007) * 0.04;

    const cloudSpan = 195;
    const flightReveal = Math.min(1, Math.max(0, (playerBaseY - 11) / 10));
    for (let i = 0; i < CLOUD_SEA_COUNT; i++) {
      const c = flightCloudSea[i];
      c.sprite.visible = flightReveal > 0.02;
      if (!c.sprite.visible) continue;
      const mat = c.sprite.material as THREE.SpriteMaterial;
      mat.color.lerpColors(c.stormColor, c.auroraColor, smoothAurora);
      mat.opacity = c.baseOpacity * flightReveal;
      const relZ = ((c.z + distance * 0.38 + 175) % cloudSpan) - 175;
      const relY = c.y - playerBaseY * 0.28;
      c.sprite.position.set(c.x, relY, relZ);
    }

    escapeGroup.visible = distance < LEVEL10_RAMP_LIP_DISTANCE + 78;
    if (escapeGroup.visible) {
      escapeEntities.update(distance, elapsedSec, dt);
    }

    // Peripheral blizzard snow streaks during Escape, fading cleanly after ramp launch
    const blizzardFade = THREE.MathUtils.clamp(
      1 - (distance - LEVEL10_RAMP_LIP_DISTANCE) / 48,
      0,
      1,
    );
    blizzardMesh.visible = blizzardFade > 0.01;
    if (blizzardMesh.visible) {
      blizzardMat.opacity = 0.72 * blizzardFade;
      const stepDt = Math.min(0.05, Math.max(0.004, dt));
      const windGust = Math.sin(elapsedSec * 0.85) * 1.4 + 0.8;
      for (let i = 0; i < blizzardCount; i++) {
        let x = bPos[i * 3] + (bVel[i * 3] + windGust) * stepDt;
        let y = bPos[i * 3 + 1] + bVel[i * 3 + 1] * stepDt;
        let z = bPos[i * 3 + 2] + bVel[i * 3 + 2] * stepDt;
        if (z > 10 || y < 0.1 || x > 22) {
          respawnBlizzardFlake(i, false);
          x = bPos[i * 3];
          y = bPos[i * 3 + 1];
          z = bPos[i * 3 + 2];
        } else if (Math.abs(x) < 5.0 && y < 4.1) {
          x = x >= 0 ? 5.15 : -5.15;
        }
        bPos[i * 3] = x;
        bPos[i * 3 + 1] = y;
        bPos[i * 3 + 2] = z;
        const s = bScale[i];
        _mLocal.copy(composeMat(x, y, z, -0.18, 0, -0.34, s * 2.2, s * 0.8, s * 2.8));
        blizzardMesh.setMatrixAt(i, _mLocal);
      }
      blizzardMesh.instanceMatrix.needsUpdate = true;
    }

    const distToFinish = LEVEL10_FINISH_DISTANCE - distance;
    finishGateGroup.visible = distToFinish < 225 && distToFinish > -32;
    if (finishGateGroup.visible) {
      for (let i = 0; i < gateAuroraMeshes.length; i++) {
        const mat = gateAuroraMeshes[i].material as THREE.MeshBasicMaterial;
        mat.opacity = 0.56 + Math.sin(elapsedSec * 2.2 + i * 1.4) * 0.2;
      }
    }

    const windStrength = Math.max(wind.telegraphStrength * 0.52, wind.activeStrength);
    const hasWind = wind.direction !== 0 && windStrength > 0.02;
    crosswindGroup.visible = hasWind;
    if (hasWind) {
      crosswindGroup.position.y = playerLocalY;
      windRibbonMat.opacity = Math.min(0.76, windStrength * 0.78);
      windStreakMat.opacity = Math.min(0.88, windStrength * 0.92);
      windRibbonTex.offset.x =
        (windRibbonTex.offset.x - wind.direction * dt * (1.2 + windStrength * 2.2)) % 1;

      for (const r of windRibbons) {
        r.offsetX += wind.direction * r.speed * (0.65 + windStrength * 0.95) * dt;
        if (r.offsetX > 18) r.offsetX -= 36;
        if (r.offsetX < -18) r.offsetX += 36;
        r.mesh.position.set(
          r.offsetX,
          r.baseY + Math.sin(elapsedSec * 2.8 + r.z * 0.2) * 0.35,
          r.z,
        );
        r.mesh.scale.x = wind.direction >= 0 ? 1 : -1;
      }

      for (let i = 0; i < windStreakCount; i++) {
        const s = windStreaks[i];
        s.x += wind.direction * s.speed * (0.7 + windStrength * 1.1) * dt;
        s.z += 16 * dt;
        if (s.x > 16) s.x = -16;
        if (s.x < -16) s.x = 16;
        if (s.z > 6) s.z = -46;

        _p.set(s.x, s.y + Math.sin(elapsedSec * 4 + s.phase) * 0.25, s.z);
        _q.identity();
        _s.set(s.len * (0.7 + windStrength * 0.9), 1, 1);
        _m.compose(_p, _q, _s);
        windStreakInst.setMatrixAt(i, _m);
      }
      windStreakInst.instanceMatrix.needsUpdate = true;
    }

    const minVisZ = distance - FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_BEHIND_M;
    const maxVisZ = distance + FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_AHEAD_M;

    for (let i = 0; i < skyEntityList.length; i++) {
      const e = skyEntityList[i];
      const itemZ = e.item.z;

      if (e.collectAnim > 0) {
        e.collectAnim += dt * 4.8;
        if (e.collectAnim >= 1) {
          e.collectAnim = 0;
          e.mesh.visible = false;
        } else {
          e.mesh.visible = true;
          const sc = (1 + e.collectAnim * 0.55) * (1 - e.collectAnim);
          e.mesh.scale.setScalar(Math.max(0.001, sc));
          e.mesh.position.y = e.baseY + e.collectAnim * 1.9;
          e.mesh.rotation.y += dt * 8.5;
        }
        continue;
      }

      if (e.resolved || itemZ < minVisZ || itemZ > maxVisZ) {
        if (e.mesh.visible) e.mesh.visible = false;
        continue;
      }

      e.mesh.visible = true;
      if (e.item.kind === 'gift' || e.item.kind === 'golden_gift') {
        e.mesh.rotation.y = elapsedSec * 2.0 + e.id * 0.6;
        e.mesh.position.y = e.baseY + Math.sin(elapsedSec * 3.1 + e.id * 0.85) * 0.18;
      } else if (e.item.kind === 'cloud_bank') {
        e.mesh.position.y = e.baseY + Math.sin(elapsedSec * 1.3 + e.id * 0.7) * 0.1;
        e.mesh.rotation.y = Math.sin(elapsedSec * 0.45 + e.id) * 0.05;
      }
    }
  }

  function dispose(): void {
    disposed = true;
    clearSkyEntities();
    escapeEntities.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of ownedTextures) t.dispose();
  }

  return {
    root,
    syncCourse,
    markResolved,
    update,
    dispose,
  };
}
