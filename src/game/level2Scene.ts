import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CourseItem } from '../shared/gameCore';
import {
  LEVEL2_CONFIG,
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_RAMP_APPROACH_START,
  LEVEL2_RAMP_LIP_DISTANCE,
  level2AltitudeToOffsetY,
  level2LaneToWorldX,
  level2PathElevationAt,
} from '../shared/level2Core';
import { FLIGHT_CAMERA_CONFIG } from '../shared/flightCamera';
import { chromaKeyCloudMagentaRgba } from './level2CloudKeying';
import type { ProceduralTexturePack } from './textures';

const LEVEL2_SKY_CLOUD_URL = '/assets/aistudio/level2-cloud-background_6e2c9adb.jpg';

export interface Level2SceneController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (distance: number, playerBaseY: number, elapsedSec: number, dt: number) => void;
  dispose: () => void;
}

interface PooledEntity {
  id: number;
  item: CourseItem;
  mesh: THREE.Group;
  resolved: boolean;
  collectAnim: number;
  baseY: number;
}

/**
 * Procedural crimson-and-gold embossed star & filigree wrapping paper texture
 * inspired by level2-floating-present.jpg (zero JPG texture used).
 */
function createStarGiftWrapTexture(isGolden: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 256, 256);
  if (isGolden) {
    bg.addColorStop(0, '#ffd452');
    bg.addColorStop(0.5, '#f4b728');
    bg.addColorStop(1, '#cf8f14');
  } else {
    bg.addColorStop(0, '#d82636');
    bg.addColorStop(0.5, '#b81a28');
    bg.addColorStop(1, '#8f111c');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle metallic filigree swirls
  ctx.strokeStyle = isGolden ? 'rgba(255, 250, 224, 0.45)' : 'rgba(255, 214, 102, 0.55)';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 12; i++) {
    const cx = ((i * 67 + 28) % 230) + 12;
    const cy = ((i * 93 + 22) % 230) + 12;
    ctx.beginPath();
    ctx.arc(cx, cy, 18 + (i % 3) * 8, 0.2 * i, 0.2 * i + Math.PI * 1.25);
    ctx.stroke();
  }

  // Embossed 5-point gold stars
  const drawStar = (x: number, y: number, r: number) => {
    ctx.beginPath();
    for (let p = 0; p < 10; p++) {
      const ang = (p * Math.PI) / 5 - Math.PI / 2;
      const rad = p % 2 === 0 ? r : r * 0.44;
      const sx = x + Math.cos(ang) * rad;
      const sy = y + Math.sin(ang) * rad;
      if (p === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
  };

  ctx.fillStyle = isGolden ? '#fff8d4' : '#f7cb56';
  const starCoords: Array<[number, number, number]> = [
    [36, 40, 12],
    [118, 28, 9],
    [206, 46, 13],
    [66, 118, 10],
    [186, 112, 11],
    [32, 198, 13],
    [126, 178, 10],
    [214, 206, 12],
    [92, 232, 8],
    [164, 68, 7],
  ];
  for (const [x, y, r] of starCoords) {
    drawStar(x, y, r);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Procedural translucent vertical Aurora Borealis curtain texture (emerald, cyan, violet).
 */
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
    grad.addColorStop(0.24, `rgba(148, 118, 255, ${(colAlpha * 0.42).toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(68, 238, 232, ${(colAlpha * 0.65).toFixed(3)})`);
    grad.addColorStop(0.82, `rgba(72, 245, 168, ${(colAlpha * 0.72).toFixed(3)})`);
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

/**
 * Lightweight geometry batcher for Level 2 ascent pines, fences, and roadside snowbanks
 * (identical material-batched technique as Level 1 for minimal draw calls).
 */
class Level2GeometryBatcher {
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

interface Level2AlpineRangeConfig {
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

/**
 * Generates a realistic 360-degree sculpted snow-capped alpine mountain panorama for Level 2:
 * jagged Matterhorn-style summits, craggy glacial ribs/couloirs, directional moonlight shading,
 * exposed dark granite cliff faces, luminous snow cornices, and misty alpine valley depth.
 */
function createLevel2AlpineMountainGeometry(cfg: Level2AlpineRangeConfig): THREE.BufferGeometry {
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
      ridgeSample(theta, 4.0, seedOffset + 0.45, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.25, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.6, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.9, 1.8) * 0.09 +
      ridgeSample(theta, 53.0, seedOffset * 4.7 + 2.1, 1.6) * 0.05;

    // Dramatic alpine massif framing the forward Aurora mountain pass (-Z => theta = PI)
    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.56, 0.23, 0.56) + // Towering left alpine massif
      sharpPeak(dF, -0.35, 0.14, 0.36) + // Left glacial spur
      sharpPeak(dF, -0.15, 0.14, 0.32) + // Inner-left snow peak
      sharpPeak(dF, 0.04, 0.16, 0.34) + // Majestic distant central horizon peak
      sharpPeak(dF, 0.22, 0.13, 0.28) + // Inner-right snow ridge
      sharpPeak(dF, 0.42, 0.22, 0.54) + // Towering right Matterhorn peak
      sharpPeak(dF, 0.62, 0.16, 0.38) + // Far-right jagged shoulder
      sharpPeak(dF, -0.82, 0.25, 0.46) + // Outer-left range
      sharpPeak(dF, 0.84, 0.25, 0.44); // Outer-right range

    // Gentle glacial pass dip so the launch ramp, moon & aurora stay framed cleanly
    const centerSaddle = Math.exp(-Math.pow((dF + 0.03) / 0.17, 2)) * 0.07;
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
      const ridgeT = v <= 0.50 ? v / 0.50 : (1.0 - v) / 0.50;
      const slopeShape = Math.pow(Math.max(0, ridgeT), 1.46);

      const flankWeight = Math.sin(Math.min(1, ridgeT) * Math.PI);
      const sharpRibA = 1.0 - Math.abs(Math.sin(theta * 24.0 + v * 9.5 + seedOffset));
      const sharpRibB = 1.0 - Math.abs(Math.cos(theta * 43.0 - v * 14.0 + seedOffset * 1.4));
      const cragNoise =
        ((sharpRibA * sharpRibA - 0.36) * 0.65 + (sharpRibB - 0.5) * 0.55) * flankWeight;
      const ridgeCrestShift = Math.sin(theta * 18.0 + seedOffset) * 5.4 * Math.pow(ridgeT, 0.75);

      const y =
        baseY + Math.max(0, peakProfile * slopeShape * maxHeight + cragNoise * maxHeight * 0.14);
      const r = radius + (v - 0.50) * radialDepth + ridgeCrestShift + cragNoise * 6.8;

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
    const moonDot = Math.max(0, Math.min(1, tmpNormal.dot(moonDir) * 0.85 + 0.26));

    const cragPatch =
      Math.sin(px * 0.085 + py * 0.12 + seedOffset) * 0.14 +
      Math.cos(pz * 0.095 - px * 0.06 + seedOffset * 1.7) * 0.10;
    const summitSnow = Math.max(0, Math.min(1, (hNorm - (snowLine + cragPatch)) / 0.22));
    const slopeSnow = Math.max(0, Math.min(1, (upness - (0.64 + cragPatch * 0.45)) / 0.18));
    const steepGraniteCut = upness < 0.66 ? (0.66 - upness) * 2.15 : 0;
    const moonSnowBoost = hNorm > 0.34 ? moonDot * 0.4 : 0;
    const snowMask = Math.max(
      0,
      Math.min(1, Math.max(summitSnow * 0.88, slopeSnow * 0.92) + moonSnowBoost - steepGraniteCut),
    );

    rockCol.lerpColors(rockDark, rockLit, Math.pow(moonDot, 0.9));
    snowCol.lerpColors(snowShadow, snowLit, Math.pow(moonDot, 0.72));
    finalCol.lerpColors(rockCol, snowCol, snowMask);

    if (hNorm > 0.64 && snowMask > 0.42) {
      finalCol.lerp(snowLit, (hNorm - 0.64) * 0.95 * moonDot);
    }

    // Soft atmospheric alpine valley haze blending lower foothills seamlessly into the mist/cloud sea
    const mistBlend = Math.pow(1.0 - Math.min(1, hNorm / 0.46), 1.65);
    finalCol.lerp(mistColor, mistBlend * 0.92);

    colors[idx * 3] = finalCol.r;
    colors[idx * 3 + 1] = finalCol.g;
    colors[idx * 3 + 2] = finalCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Loads the user-supplied Level 2 cumulus cloud image, removes its magenta background via
 * chromaKeyCloudMagentaRgba with zero pink edge halo, crops tightly, and builds a CanvasTexture.
 */
function loadChromaKeyedLevel2CloudTexture(
  onReady: (tex: THREE.CanvasTexture) => void,
): void {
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
  img.src = LEVEL2_SKY_CLOUD_URL;
}

/**
 * Builds the complete, self-contained 3D Level 2 ("Aurora Sky Run") scene:
 * - High-altitude starry sky dome + full moon + sweeping animated Aurora Borealis curtains
 * - Chroma-keyed cumulus sky clouds & below-flight cloud sea from level2-cloud-background_6e2c9adb.jpg
 * - Realistic dual-layer 360° snow-capped alpine mountain panorama
 * - Level 1-harmonized snowy mountain ascent (road, sculpted snowbanks, 3-rail snow fences,
 *   natural snow-laden evergreen pine trees) transitioning into the summit launch ramp
 * - Pooled 3D floating presents, billowing storm-cloud hazards, and hanging icicle hazards
 * - Monumental carved frost-ice & glowing Aurora Finish Arch at LEVEL2_FINISH_DISTANCE
 */
export function createLevel2Scene(
  textures: ProceduralTexturePack,
  isSoftwareGl: boolean,
): Level2SceneController {
  const root = new THREE.Group();
  root.visible = false;
  let disposed = false;

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTexs.push(t);
    return t;
  };

  // Procedural Level 2 textures (zero JPG billboards)
  const giftRedTex = trackTex(createStarGiftWrapTexture(false));
  const giftGoldTex = trackTex(createStarGiftWrapTexture(true));
  const auroraTex = trackTex(createAuroraCurtainTexture());

  // Shared PBR materials matched directly to Level 1's exact snow, road, fence, and pine palette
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
  const snowPureMat = snowRoofMat;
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

  // Cloud hazard materials (high-contrast deep storm-slate belly + frosty silver body + bright backlit rim)
  const cloudBaseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#344c73',
      emissive: '#132440',
      emissiveIntensity: 0.22,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
    }),
  );
  const cloudMidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#a8c7e8',
      emissive: '#223e68',
      emissiveIntensity: 0.2,
      roughness: 0.84,
      metalness: 0.03,
      flatShading: true,
    }),
  );
  const cloudTopMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f5faff',
      emissive: '#4d7cb8',
      emissiveIntensity: 0.28,
      roughness: 0.72,
      metalness: 0.02,
      flatShading: true,
    }),
  );

  // Hanging icicle hazard materials (frosted stone ledge + crisp glowing cyan-ice spikes)
  const iceLedgeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#c9e4f5',
      roughness: 0.65,
      metalness: 0.08,
      flatShading: true,
    }),
  );
  const icicleCrystalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#8ee6ff',
      emissive: '#2280ad',
      emissiveIntensity: 0.52,
      roughness: 0.16,
      metalness: 0.18,
      transparent: true,
      opacity: 0.92,
      flatShading: true,
    }),
  );

  // Floating present materials
  const giftRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: giftRedTex,
      roughness: 0.42,
      metalness: 0.12,
      emissive: '#4d0a12',
      emissiveIntensity: 0.25,
    }),
  );
  const giftGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: giftGoldTex,
      roughness: 0.28,
      metalness: 0.45,
      emissive: '#7a520a',
      emissiveIntensity: 0.35,
    }),
  );
  const ribbonGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f9cd54',
      roughness: 0.24,
      metalness: 0.62,
      emissive: '#6e4908',
      emissiveIntensity: 0.25,
    }),
  );
  const ribbonRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#e02838',
      roughness: 0.34,
      metalness: 0.18,
      emissive: '#4f0c14',
      emissiveIntensity: 0.22,
    }),
  );
  const giftSparkleMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.warmGlowSprite,
      color: '#ffe494',
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  // Aurora Finish Arch materials
  const iceArchStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#cfe7fa',
      emissive: '#2c5885',
      emissiveIntensity: 0.28,
      roughness: 0.36,
      metalness: 0.16,
      flatShading: true,
    }),
  );
  const auroraEmeraldMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#46f5a8',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const auroraCyanMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#5ae6ff',
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const auroraVioletMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#b47eff',
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const auroraStarMat = trackMat(
    new THREE.SpriteMaterial({
      map: textures.fairyGlowSprite,
      color: '#d8fff4',
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  // 1. Sky backdrop: starry alpine zenith + full moon + sweeping animated Aurora Borealis curtains
  const skyDome = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(285, 28, 18)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.skyTexture,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    ),
  );
  root.add(skyDome);

  const moonPos = new THREE.Vector3(-46, 58, -230);
  const moonHalo = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: textures.fairyGlowSprite,
        color: '#8ee6ff',
        transparent: true,
        opacity: 0.34,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
  );
  moonHalo.position.copy(moonPos);
  moonHalo.scale.set(112, 112, 1);
  root.add(moonHalo);

  const moonDisc = new THREE.Sprite(
    trackMat(
      new THREE.SpriteMaterial({
        map: textures.moonTexture,
        color: '#ffffff',
        transparent: true,
        opacity: 0.98,
        fog: false,
        depthWrite: false,
      }),
    ),
  );
  moonDisc.position.copy(moonPos).add(new THREE.Vector3(0, 0, 2));
  moonDisc.scale.set(24, 24, 1);
  root.add(moonDisc);

  // Sweeping animated 3D Aurora Borealis sky curtains prominently arcing across the high sky
  const auroraCurtains: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];
  const auroraCurtainMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: auroraTex,
      transparent: true,
      opacity: 0.78,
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

  // 2. Chroma-keyed Level 2 Sky Clouds & Below-Flight Cloud Sea (level2-cloud-background_6e2c9adb.jpg)
  const level2CloudMats: THREE.SpriteMaterial[] = [];

  const skyClouds: Array<{
    sprite: THREE.Sprite;
    baseX: number;
    baseY: number;
    speed: number;
    amp: number;
    phase: number;
  }> = [];

  // Drifting volumetric moonlit clouds across the Level 2 night sky framing the moon, aurora & alpine peaks
  const skyCloudSpecs: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    color: string;
    opacity: number;
    speed: number;
    amp: number;
    phase: number;
  }> = [
    { x: -122, y: 60, z: -222, sx: 88, sy: 34, color: '#d8eaff', opacity: 0.84, speed: 0.028, amp: 11, phase: 0.4 },
    { x: -72, y: 46, z: -214, sx: 74, sy: 29, color: '#eaf4ff', opacity: 0.78, speed: 0.036, amp: 10, phase: 2.1 },
    { x: -12, y: 69, z: -226, sx: 80, sy: 31, color: '#fff6e6', opacity: 0.76, speed: 0.034, amp: 12, phase: 1.3 },
    { x: 58, y: 63, z: -224, sx: 92, sy: 36, color: '#d4e8ff', opacity: 0.84, speed: 0.031, amp: 13, phase: 3.1 },
    { x: 124, y: 54, z: -220, sx: 86, sy: 33, color: '#bfd8f5', opacity: 0.82, speed: 0.029, amp: 11, phase: 4.5 },
    { x: -148, y: 36, z: -212, sx: 78, sy: 30, color: '#b4d0f0', opacity: 0.72, speed: 0.026, amp: 9, phase: 5.2 },
    { x: 24, y: 44, z: -212, sx: 68, sy: 26, color: '#cde2f8', opacity: 0.64, speed: 0.039, amp: 10, phase: 1.8 },
    { x: 96, y: 36, z: -206, sx: 74, sy: 28, color: '#bed8f4', opacity: 0.68, speed: 0.033, amp: 11, phase: 2.9 },
  ];

  for (const cs of skyCloudSpecs) {
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: textures.cloudTexture,
        color: cs.color,
        transparent: true,
        opacity: cs.opacity,
        fog: false,
        depthWrite: false,
      }),
    );
    level2CloudMats.push(mat);
    const sp = new THREE.Sprite(mat);
    sp.position.set(cs.x, cs.y, cs.z);
    sp.scale.set(cs.sx, cs.sy, 1);
    root.add(sp);
    skyClouds.push({
      sprite: sp,
      baseX: cs.x,
      baseY: cs.y,
      speed: cs.speed,
      amp: cs.amp,
      phase: cs.phase,
    });
  }

  // Soft volumetric cloud-sea banks gliding serenely beneath Santa during high-altitude Aurora flight
  const CLOUD_SEA_COUNT = isSoftwareGl ? 32 : 44;
  const flightCloudSea: Array<{
    sprite: THREE.Sprite;
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    baseOpacity: number;
  }> = [];
  let cSeed = 20262;
  const cRand = () => {
    cSeed = (cSeed * 16807) % 2147483647;
    return (cSeed - 1) / 2147483646;
  };
  const seaPalette = ['#cce2fa', '#b4d2f2', '#9ec0e8', '#dcecfc'];
  for (let i = 0; i < CLOUD_SEA_COUNT; i++) {
    const sx = 40 + cRand() * 32;
    const sy = sx * (0.37 + cRand() * 0.04);
    const baseOpacity = 0.56 + cRand() * 0.26;
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: textures.cloudTexture,
        color: seaPalette[i % seaPalette.length],
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
      }),
    );
    level2CloudMats.push(mat);
    const sp = new THREE.Sprite(mat);
    sp.scale.set(sx, sy, 1);
    // Distribute evenly across left, center, and right beneath the flight path for a continuous cloud sea
    const band = i % 3;
    const x =
      band === 0
        ? -95 + cRand() * 68
        : band === 1
          ? -36 + cRand() * 72
          : 27 + cRand() * 68;
    const y = -8.2 - cRand() * 11.5;
    const z = -175 + (i / CLOUD_SEA_COUNT) * 192 + (cRand() - 0.5) * 10;
    sp.position.set(x, y, z);
    root.add(sp);
    flightCloudSea.push({ sprite: sp, x, y, z, sx, sy, baseOpacity });
  }

  // Swap chroma-keyed cumulus cloud texture onto all sky & cloud-sea sprites once loaded
  loadChromaKeyedLevel2CloudTexture((cloudTex) => {
    if (disposed) {
      cloudTex.dispose();
      return;
    }
    trackTex(cloudTex);
    for (const mat of level2CloudMats) {
      mat.map = cloudTex;
      mat.needsUpdate = true;
    }
  });

  // 2b. Realistic Dual-Layer 360° Snow-Capped Alpine Mountain Panorama (same realistic craft as Level 1!)
  const moonDir = moonPos.clone().normalize();
  const alpinePanoramaGroup = new THREE.Group();
  root.add(alpinePanoramaGroup);

  // Deep alpine valley floor mist plane beneath the mountain rings so flight never sees a cut-off horizon seam
  const valleyFloorMesh = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(245, 48)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: '#254a78',
        fog: false,
      }),
    ),
  );
  valleyFloorMesh.rotation.x = -Math.PI / 2;
  valleyFloorMesh.position.y = -48;
  alpinePanoramaGroup.add(valleyFloorMesh);

  const farAlpineGeo = trackGeo(
    createLevel2AlpineMountainGeometry({
      radius: 206,
      radialDepth: 68,
      baseY: -50,
      maxHeight: 102,
      angleSegments: isSoftwareGl ? 180 : 240,
      slopeSegments: isSoftwareGl ? 16 : 20,
      seedOffset: 1.45,
      snowLine: 0.48,
      mistColor: new THREE.Color('#274e7e'),
      rockDark: new THREE.Color('#162742'),
      rockLit: new THREE.Color('#3b5b88'),
      snowShadow: new THREE.Color('#6f96c5'),
      snowLit: new THREE.Color('#f4f9ff'),
      moonDir,
    }),
  );
  const farAlpineMat = trackMat(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      map: textures.mountainTexture,
      fog: false,
    }),
  );
  alpinePanoramaGroup.add(new THREE.Mesh(farAlpineGeo, farAlpineMat));

  const midAlpineGeo = trackGeo(
    createLevel2AlpineMountainGeometry({
      radius: 152,
      radialDepth: 50,
      baseY: -48,
      maxHeight: 74,
      angleSegments: isSoftwareGl ? 148 : 196,
      slopeSegments: isSoftwareGl ? 14 : 16,
      seedOffset: 4.2,
      snowLine: 0.54,
      mistColor: new THREE.Color('#234672'),
      rockDark: new THREE.Color('#111f38'),
      rockLit: new THREE.Color('#2f4c76'),
      snowShadow: new THREE.Color('#5a81b0'),
      snowLit: new THREE.Color('#e0effe'),
      moonDir,
    }),
  );
  const midAlpineMat = trackMat(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      map: textures.mountainTexture,
      fog: false,
    }),
  );
  alpinePanoramaGroup.add(new THREE.Mesh(midAlpineGeo, midAlpineMat));

  // 3. World-scroll group anchored at (0, -playerBaseY, distance)
  const worldScrollGroup = new THREE.Group();
  root.add(worldScrollGroup);

  // 3a. Phase 1 Mountain Ascent Path + Level 1-Harmonized Snow, Fences & Natural Pines + Summit Launch Ramp
  const ascentGroup = new THREE.Group();
  worldScrollGroup.add(ascentGroup);

  const deckWidth = 11.4; // Exact same packed-snow road width as Level 1
  const pathStartZ = -18;
  const pathEndZ = LEVEL2_RAMP_LIP_DISTANCE;
  const pathSegments = 76;

  // Continuous sloped packed-snow roadbed matching Level 1's sleigh-tracked road
  const buildMountainRoadGeometry = () => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= pathSegments; i++) {
      const courseZ = pathStartZ + ((pathEndZ - pathStartZ) * i) / pathSegments;
      const { y } = level2PathElevationAt(Math.max(0, courseZ));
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
  ascentGroup.add(new THREE.Mesh(buildMountainRoadGeometry(), snowDeckMat));

  // Broad snow-covered alpine hillsides flanking the ascent path (same snowBankAlbedo art as Level 1)
  const buildSnowyHillsideGeometry = (side: -1 | 1) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const hillEndZ = LEVEL2_RAMP_APPROACH_START + 8;
    const segs = 56;
    const cols = 4;

    for (let i = 0; i <= segs; i++) {
      const courseZ = pathStartZ + ((hillEndZ - pathStartZ) * i) / segs;
      const { y } = level2PathElevationAt(Math.max(0, courseZ));
      const wz = -courseZ;
      const v = courseZ / 18;
      // Gently taper hillside downward near the launch ramp drop-off so the ramp projects dramatically over the cliff!
      const dropT = Math.max(0, Math.min(1, (courseZ - (LEVEL2_RAMP_APPROACH_START - 12)) / 20));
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
  ascentGroup.add(new THREE.Mesh(buildSnowyHillsideGeometry(-1), snowSlopeMat));
  ascentGroup.add(new THREE.Mesh(buildSnowyHillsideGeometry(1), snowSlopeMat));

  // Raised snowy curbs & dark alpine cliff rock retaining walls specifically along the summit launch ramp
  const buildRampFlankWallGeometry = (side: -1 | 1, isRockFace: boolean) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rampStartZ = LEVEL2_RAMP_APPROACH_START - 8;
    const segs = 28;

    for (let i = 0; i <= segs; i++) {
      const courseZ = rampStartZ + ((pathEndZ - rampStartZ) * i) / segs;
      const { y } = level2PathElevationAt(Math.max(0, courseZ));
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

  ascentGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(-1, false), snowRoofMat));
  ascentGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(1, false), snowRoofMat));
  ascentGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(-1, true), cliffRockMat));
  ascentGroup.add(new THREE.Mesh(buildRampFlankWallGeometry(1, true), cliffRockMat));

  // Batched Level 1-style Roadside Snowbanks, Rustic 3-Rail Snow-Topped Fences & Natural Snow-Laden Pine Trees!
  const ascentBatcher = new Level2GeometryBatcher();
  ascentBatcher.registerMaterial('snowBank', snowBankMat);
  ascentBatcher.registerMaterial('snowBankShade', snowBankShadeMat);
  ascentBatcher.registerMaterial('snowRoof', snowRoofMat);
  ascentBatcher.registerMaterial('fenceWood', fenceWoodMat);
  ascentBatcher.registerMaterial('trunk', pineTrunkMat);
  ascentBatcher.registerMaterial('pinePlain', pinePlainMat);
  ascentBatcher.registerMaterial('pineMid', pineMidMat);
  ascentBatcher.registerMaterial('pineDark', pineDarkMat);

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

  // (i) Sculpted undulating pillowy roadside snowbanks (exact Level 1 snowbank art!)
  const fenceEndZ = LEVEL2_RAMP_APPROACH_START - 2;
  let bankIdx = 0;
  for (let courseZ = -14; courseZ <= fenceEndZ; courseZ += 4.3) {
    const { y, pitchRad } = level2PathElevationAt(Math.max(0, courseZ));
    for (const side of [-1, 1] as const) {
      const wave = Math.sin(bankIdx * 1.35 + side * 1.15);
      const sx = 1.5 + (wave * 0.5 + 0.5) * 0.48;
      const sy = 0.5 + (Math.cos(bankIdx * 1.15) * 0.5 + 0.5) * 0.26;
      const sz = 2.85;
      ascentBatcher.add(
        'snowBankShade',
        unitSphere,
        composeMat(side * (6.26 + wave * 0.16), y + 0.04, -courseZ, pitchRad, 0, 0, sx * 0.95, sy * 0.56, sz * 1.04),
      );
      ascentBatcher.add(
        'snowBank',
        unitSphere,
        composeMat(side * (6.62 + wave * 0.2), y + 0.13, -courseZ, pitchRad, 0, 0, sx, sy, sz),
      );
    }
    bankIdx++;
  }

  // (ii) Exact Level 1 Rustic 3-Rail Snow-Topped Wooden Fence following the rising mountain climb!
  const fenceSpan = 3.5;
  for (let courseZ = -14; courseZ <= fenceEndZ; courseZ += fenceSpan) {
    const { y: y0 } = level2PathElevationAt(Math.max(0, courseZ));
    const nextZ = Math.min(fenceEndZ, courseZ + fenceSpan);
    const { y: y1 } = level2PathElevationAt(Math.max(0, nextZ));
    const segLen = nextZ - courseZ;
    const midZ = (courseZ + nextZ) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const slopeAng = segLen > 0.01 ? Math.atan2(y1 - y0, segLen) : 0;
    const railLen = Math.hypot(segLen, y1 - y0) + 0.08;

    for (const side of [-1, 1] as const) {
      const fx = side * 6.52;
      // Square weathered timber post + crisp white snow cap (identical to Level 1 batchSnowFence!)
      ascentBatcher.add('fenceWood', unitBox, composeMat(fx, y0 + 0.56, -courseZ, 0, 0, 0, 0.21, 1.12, 0.21));
      ascentBatcher.add('snowRoof', unitBox, composeMat(fx, y0 + 1.15, -courseZ, 0, 0, 0, 0.23, 0.08, 0.23));

      // Three parallel split wooden rails + white snow ridges along top of each rail
      if (segLen > 0.25) {
        for (const ry of [0.28, 0.62, 0.94]) {
          ascentBatcher.add('fenceWood', unitBox, composeMat(fx, midY + ry, -midZ, slopeAng, 0, 0, 0.11, 0.14, railLen));
          ascentBatcher.add(
            'snowRoof',
            unitBox,
            composeMat(fx, midY + ry + 0.085, -midZ, slopeAng, 0, 0, 0.105, 0.055, railLen - 0.14),
          );
        }
      }
    }
  }

  // (iii) Exact Level 1 Natural Snow-Laden Alpine Pine Trees (multi-tiered organic evergreen boughs + snow tufts!)
  const batchLevel2NaturalPine = (treeMatrix: THREE.Matrix4, seed: number) => {
    const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
      _mFinal.multiplyMatrices(treeMatrix, localMat);
      ascentBatcher.add(key, geo, _mFinal);
    };

    // Exposed rugged bark trunk + 4 gnarled flared roots anchoring into the mountain snow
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
      { y: 2.38, r: 1.24, h: 1.30, branches: 5 },
      { y: 3.15, r: 0.98, h: 1.20, branches: 4 },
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

  let treeSeed = 1;
  for (let courseZ = -4; courseZ <= LEVEL2_RAMP_APPROACH_START + 2; courseZ += 11.5) {
    const { y } = level2PathElevationAt(Math.max(0, courseZ));
    for (const side of [-1, 1] as const) {
      // Foreground roadside pine row + deeper hillside forest pine row
      for (let tier = 0; tier < 2; tier++) {
        const jitterX = ((treeSeed * 19) % 7) * 0.45;
        const tx = side * (9.8 + tier * 7.8 + jitterX);
        const dropOff = tier === 0 ? -0.15 : -1.5;
        const tz = -(courseZ + (tier === 1 ? 5.2 : 0));
        const sc = 0.96 + ((treeSeed * 11) % 5) * 0.12;
        _p.set(tx, y + dropOff, tz);
        _e.set(0, treeSeed * 1.37, 0);
        _q.setFromEuler(_e);
        _s.setScalar(sc);
        _mParent.compose(_p, _q, _s);
        batchLevel2NaturalPine(_mParent, treeSeed);
        treeSeed++;
      }
    }
  }

  ascentGroup.add(ascentBatcher.buildGroup(trackGeo));
  unitBox.dispose();
  unitCyl.dispose();
  unitCone.dispose();
  unitSphere.dispose();

  // Heavy summit launch-ramp timber crib, sloped side guide rails, X-braces & lip icicles
  const timberPostGeo = trackGeo(new THREE.BoxGeometry(0.42, 7.6, 0.42));
  const timberRailGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.36, 7.4));
  const timberBraceGeo = trackGeo(new THREE.BoxGeometry(0.24, 5.2, 0.24));
  const rampIcicleGeo = trackGeo(new THREE.ConeGeometry(0.16, 1.35, 5));
  const rampLipRockGeo = trackGeo(new THREE.BoxGeometry(deckWidth + 1.4, 9.5, 1.8));

  const postMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const braceMatrices: THREE.Matrix4[] = [];

  for (let courseZ = LEVEL2_RAMP_APPROACH_START - 4; courseZ <= pathEndZ; courseZ += 7.0) {
    const { y, pitchRad } = level2PathElevationAt(courseZ);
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
    ascentGroup.add(im);
  };
  addInstanced(timberPostGeo, rampTimberMat, postMatrices);
  addInstanced(timberRailGeo, rampTimberMat, railMatrices);
  addInstanced(timberBraceGeo, rampTimberMat, braceMatrices);

  // Solid rock cliff abutment & dangling icicles right beneath the launch ramp crest lip
  const lipElev = level2PathElevationAt(pathEndZ);
  const lipAbutment = new THREE.Mesh(rampLipRockGeo, cliffRockMat);
  lipAbutment.position.set(0, lipElev.y - 5.1, -(pathEndZ - 0.6));
  ascentGroup.add(lipAbutment);

  for (let k = -5; k <= 5; k++) {
    const ic = new THREE.Mesh(rampIcicleGeo, icicleCrystalMat);
    ic.rotation.x = Math.PI;
    ic.position.set(k * 1.15, lipElev.y - 0.55 - (Math.abs(k) % 2) * 0.2, -(pathEndZ + 0.15));
    ic.scale.setScalar(0.75 + (Math.abs(k * 3) % 4) * 0.18);
    ascentGroup.add(ic);
  }

  // Twin warm golden crest beacons flanking the launch ramp lip so players spot takeoff early
  for (const side of [-1, 1] as const) {
    const beacon = new THREE.Sprite(giftSparkleMat);
    beacon.position.set(side * (deckWidth * 0.5 + 0.6), lipElev.y + 1.85, -pathEndZ);
    beacon.scale.set(4.8, 4.8, 1);
    ascentGroup.add(beacon);
  }

  // 3b. Monumental Aurora Finish Arch at LEVEL2_FINISH_DISTANCE (level2-aurora-finish-gate.jpg likeness)
  const finishArchGroup = new THREE.Group();
  finishArchGroup.position.set(0, LEVEL2_CONFIG.CRUISE_ALTITUDE_Y, -LEVEL2_FINISH_DISTANCE);
  worldScrollGroup.add(finishArchGroup);

  const archGlowSprites: THREE.Sprite[] = [];
  const archAuroraMeshes: THREE.Mesh[] = [];

  const buildAuroraFinishArch = () => {
    const clearHalfW = 6.9; // 13.8m clear center opening across all 3 flight lanes!
    const pillarBaseY = -5.6;
    const pillarTopY = 4.2;
    const peakY = 10.6;

    // Carved frosted-ice inner & outer gothic pillars
    const pillarGeo = trackGeo(new THREE.BoxGeometry(1.55, pillarTopY - pillarBaseY, 1.55));
    const plinthGeo = trackGeo(new THREE.BoxGeometry(2.35, 0.85, 2.35));
    const capGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.6, 2.1));

    for (const side of [-1, 1] as const) {
      const innerX = side * clearHalfW;
      const outerX = side * (clearHalfW + 4.8);

      // Inner main pillar + plinth + capital
      const pIn = new THREE.Mesh(pillarGeo, iceArchStoneMat);
      pIn.position.set(innerX, (pillarBaseY + pillarTopY) * 0.5, 0);
      finishArchGroup.add(pIn);

      const baseIn = new THREE.Mesh(plinthGeo, snowPureMat);
      baseIn.position.set(innerX, pillarBaseY, 0);
      finishArchGroup.add(baseIn);

      const capIn = new THREE.Mesh(capGeo, snowPureMat);
      capIn.position.set(innerX, pillarTopY + 0.25, 0);
      finishArchGroup.add(capIn);

      // Outer flank pillar + twin side gothic pointed arch
      const pOut = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.35, (pillarTopY - pillarBaseY) * 0.72, 1.35)),
        iceArchStoneMat,
      );
      pOut.position.set(outerX, pillarBaseY + (pillarTopY - pillarBaseY) * 0.36, 0);
      finishArchGroup.add(pOut);

      const baseOut = new THREE.Mesh(plinthGeo, snowPureMat);
      baseOut.position.set(outerX, pillarBaseY, 0);
      finishArchGroup.add(baseOut);

      const sideArchCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(innerX, pillarTopY - 0.9, 0),
        new THREE.Vector3(side * (clearHalfW + 2.4), pillarTopY + 2.0, 0),
        new THREE.Vector3(outerX, pillarBaseY + (pillarTopY - pillarBaseY) * 0.7, 0),
      ]);
      const sideArchMesh = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(sideArchCurve, 14, 0.55, 6, false)),
        iceArchStoneMat,
      );
      finishArchGroup.add(sideArchMesh);

      const sideSnowMesh = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(sideArchCurve, 14, 0.42, 6, false)),
        snowPureMat,
      );
      sideSnowMesh.position.y = 0.36;
      finishArchGroup.add(sideSnowMesh);
    }

    // Grand central pointed gothic arch + snow-draped triangular gable crest
    const mainArchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-clearHalfW, pillarTopY, 0),
      new THREE.Vector3(-clearHalfW * 0.62, pillarTopY + 4.0, 0),
      new THREE.Vector3(0, peakY - 0.5, 0),
      new THREE.Vector3(clearHalfW * 0.62, pillarTopY + 4.0, 0),
      new THREE.Vector3(clearHalfW, pillarTopY, 0),
    ]);
    const mainArchTube = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(mainArchCurve, 24, 0.85, 7, false)),
      iceArchStoneMat,
    );
    finishArchGroup.add(mainArchTube);

    const snowCrestTube = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(mainArchCurve, 24, 0.62, 6, false)),
      snowPureMat,
    );
    snowCrestTube.position.y = 0.58;
    finishArchGroup.add(snowCrestTube);

    // Carved frosted scroll banner across the upper gothic arch
    const scrollBanner = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.2, 1.55, 0.72)),
      iceArchStoneMat,
    );
    scrollBanner.position.set(0, pillarTopY + 3.45, 0.35);
    finishArchGroup.add(scrollBanner);

    // Hanging translucent icicles under the gothic arch eaves
    const archIcicleGeo = trackGeo(new THREE.ConeGeometry(0.18, 1.3, 5));
    const icicleOffsets: Array<[number, number]> = [
      [-5.2, pillarTopY + 1.9],
      [-3.1, pillarTopY + 2.6],
      [0, pillarTopY + 2.45],
      [3.1, pillarTopY + 2.6],
      [5.2, pillarTopY + 1.9],
      [-9.3, pillarTopY + 0.55],
      [9.3, pillarTopY + 0.55],
    ];
    for (const [ix, iy] of icicleOffsets) {
      const ic = new THREE.Mesh(archIcicleGeo, icicleCrystalMat);
      ic.rotation.x = Math.PI;
      ic.position.set(ix, iy, 0.25);
      finishArchGroup.add(ic);
    }

    // Flowing luminous emerald, aqua-cyan, and electric-violet 3D Aurora Borealis ribbons weaving around the arch!
    const ribbonSpecs: Array<{
      pts: Array<[number, number, number]>;
      mat: THREE.Material;
      radius: number;
    }> = [
      {
        pts: [
          [-12.6, 1.5, 0.8],
          [-9.8, 5.4, -0.7],
          [-4.2, 6.9, 1.1],
          [0, 8.8, 0.6],
          [4.6, 7.2, -0.8],
          [10.2, 5.1, 0.9],
          [12.8, 1.2, -0.5],
        ],
        mat: auroraEmeraldMat,
        radius: 0.52,
      },
      {
        pts: [
          [-13.0, -0.4, -0.5],
          [-8.6, 3.6, 1.1],
          [-3.4, 5.8, -0.8],
          [0, 7.8, 1.0],
          [3.9, 5.6, 0.9],
          [8.8, 3.8, -0.9],
          [12.9, -0.2, 0.7],
        ],
        mat: auroraCyanMat,
        radius: 0.44,
      },
      {
        pts: [
          [-12.2, 2.8, -0.9],
          [-7.6, 6.2, 0.9],
          [-2.8, 4.9, 0.8],
          [2.8, 6.3, -0.9],
          [7.8, 4.6, 1.0],
          [12.4, 2.6, -0.7],
        ],
        mat: auroraVioletMat,
        radius: 0.4,
      },
    ];
    for (const spec of ribbonSpecs) {
      const curve = new THREE.CatmullRomCurve3(spec.pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      const ribbon = new THREE.Mesh(
        trackGeo(new THREE.TubeGeometry(curve, 32, spec.radius, 6, false)),
        spec.mat,
      );
      finishArchGroup.add(ribbon);
      archAuroraMeshes.push(ribbon);
    }

    // Sparkling star motes embedded along the gothic arch & aurora swirls
    const starSpots: Array<[number, number, number, number]> = [
      [0, peakY - 1.1, 0.6, 3.4],
      [-5.2, pillarTopY + 3.4, 0.8, 2.5],
      [5.2, pillarTopY + 3.4, 0.8, 2.5],
      [-9.5, pillarTopY + 1.4, 0.7, 2.2],
      [9.5, pillarTopY + 1.4, 0.7, 2.2],
      [-clearHalfW, 1.2, 0.9, 2.0],
      [clearHalfW, 1.2, 0.9, 2.0],
    ];
    for (let i = 0; i < starSpots.length; i++) {
      const [sx, sy, sz, sc] = starSpots[i];
      const sp = new THREE.Sprite(auroraStarMat);
      sp.position.set(sx, sy, sz);
      sp.scale.set(sc, sc, 1);
      sp.userData.baseScale = sc;
      sp.userData.phase = i * 1.15;
      finishArchGroup.add(sp);
      archGlowSprites.push(sp);
    }
  };
  buildAuroraFinishArch();

  // 4. Shared geometries for Level 2 course entities (storm cloud bank, hanging icicles, floating presents)
  const cloudPuffGeo = trackGeo(new THREE.IcosahedronGeometry(1, 1));
  const ledgeGeo = trackGeo(new THREE.DodecahedronGeometry(1, 1));
  const icicleSpikeGeo = trackGeo(new THREE.ConeGeometry(0.22, 1.0, 5));
  const giftBoxGeo = trackGeo(new THREE.BoxGeometry(1.12, 1.02, 1.12));
  const giftLidGeo = trackGeo(new THREE.BoxGeometry(1.2, 0.24, 1.2));
  const giftRibAGeo = trackGeo(new THREE.BoxGeometry(1.24, 1.1, 0.22));
  const giftRibBGeo = trackGeo(new THREE.BoxGeometry(0.22, 1.1, 1.24));
  const giftBowGeo = trackGeo(new THREE.TorusGeometry(0.24, 0.08, 6, 10));

  const buildCloudBankMesh = (variant: number): THREE.Group => {
    const g = new THREE.Group();
    const puffs: Array<[number, number, number, number, number, number, THREE.Material]> = [
      // Dark slate storm base puffs for bold sky silhouette contrast
      [-0.78, -0.34, 0.08, 0.92, 0.54, 0.74, cloudBaseMat],
      [0.12, -0.38, -0.06, 1.08, 0.56, 0.8, cloudBaseMat],
      [0.84, -0.32, 0.1, 0.86, 0.5, 0.72, cloudBaseMat],
      // Billowing silver-blue mid-body lobes
      [-0.92, 0.04, 0.14, 0.72, 0.64, 0.68, cloudMidMat],
      [-0.22, 0.14, 0.2, 0.9, 0.74, 0.76, cloudMidMat],
      [0.62, 0.1, 0.16, 0.82, 0.7, 0.72, cloudMidMat],
      [0.0, 0.06, -0.28, 0.96, 0.68, 0.72, cloudMidMat],
      // Crisp frost-white backlit crest domes
      [-0.48, 0.52, 0.04, 0.64, 0.5, 0.62, cloudTopMat],
      [0.2, 0.62, 0.06, 0.76, 0.58, 0.66, cloudTopMat],
      [0.72, 0.44, -0.04, 0.58, 0.46, 0.56, cloudTopMat],
    ];
    for (const [x, y, z, sx, sy, sz, mat] of puffs) {
      const m = new THREE.Mesh(cloudPuffGeo, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.rotation.set(variant * 0.4, x * 0.7, y * 0.5);
      g.add(m);
    }
    g.scale.setScalar(0.84);
    return g;
  };

  const buildHangingIciclesMesh = (variant: number): THREE.Group => {
    const g = new THREE.Group();

    // Jagged frost-capped floating ice/stone overhang cleanly bounded inside its single altitude tier
    const ledgeOffsets: Array<[number, number, number, number, number, number]> = [
      [0, 0.84, 0, 1.28, 0.4, 0.76],
      [-0.72, 0.76, 0.06, 0.78, 0.34, 0.62],
      [0.74, 0.78, -0.05, 0.8, 0.36, 0.64],
    ];
    for (const [x, y, z, sx, sy, sz] of ledgeOffsets) {
      const ledge = new THREE.Mesh(ledgeGeo, iceLedgeMat);
      ledge.position.set(x, y, z);
      ledge.scale.set(sx, sy, sz);
      g.add(ledge);
    }

    // Crisp snow cap crowning the ice shelf
    const cap = new THREE.Mesh(ledgeGeo, snowPureMat);
    cap.position.set(0, 1.08, 0);
    cap.scale.set(1.22, 0.22, 0.72);
    g.add(cap);

    // 13 jagged downward-pointing translucent cyan icicle spears (terminating at y >= -1.04 so lower band is 100% clear)
    const spikeSpecs: Array<[number, number, number, number]> = [
      [-1.02, 0.12, 0.74, 0.92],
      [-0.78, -0.15, 0.82, 1.28],
      [-0.54, 0.18, 0.92, 1.48],
      [-0.3, -0.08, 0.98, 1.66],
      [-0.06, 0.14, 0.88, 1.38],
      [0.18, -0.18, 1.02, 1.72],
      [0.42, 0.12, 0.92, 1.44],
      [0.66, -0.12, 0.86, 1.54],
      [0.88, 0.14, 0.76, 1.14],
      [1.04, -0.06, 0.68, 0.88],
      [-0.42, -0.22, 0.78, 1.2],
      [0.02, -0.24, 0.84, 1.32],
      [0.52, -0.2, 0.76, 1.12],
    ];
    for (let i = 0; i < spikeSpecs.length; i++) {
      const [sx, sz, radScale, len] = spikeSpecs[i];
      const sp = new THREE.Mesh(icicleSpikeGeo, icicleCrystalMat);
      sp.rotation.x = Math.PI;
      sp.rotation.y = variant * 0.6 + i * 0.9;
      sp.scale.set(radScale, len, radScale);
      sp.position.set(sx, 0.72 - len * 0.5, sz);
      g.add(sp);
    }

    // Subtle icy glint sprite near the hanging cluster so danger reads cleanly early
    const glint = new THREE.Sprite(auroraStarMat);
    glint.position.set(0, 0.05, 0.48);
    glint.scale.set(1.9, 1.9, 1);
    g.add(glint);

    return g;
  };

  const buildFloatingPresentMesh = (isGolden: boolean): THREE.Group => {
    const g = new THREE.Group();
    const box = new THREE.Mesh(giftBoxGeo, isGolden ? giftGoldMat : giftRedMat);
    g.add(box);

    const lid = new THREE.Mesh(giftLidGeo, isGolden ? giftGoldMat : giftRedMat);
    lid.position.y = 0.54;
    g.add(lid);

    const ribMat = isGolden ? ribbonRedMat : ribbonGoldMat;
    g.add(new THREE.Mesh(giftRibAGeo, ribMat));
    g.add(new THREE.Mesh(giftRibBGeo, ribMat));

    // Sculpted 4-loop festive top bow
    for (let b = 0; b < 4; b++) {
      const loop = new THREE.Mesh(giftBowGeo, b % 2 === 0 ? ribbonRedMat : ribbonGoldMat);
      const ang = (b * Math.PI) / 2 + Math.PI / 4;
      loop.position.set(Math.cos(ang) * 0.2, 0.78, Math.sin(ang) * 0.2);
      loop.rotation.set(0.45, ang, 0.35);
      g.add(loop);
    }

    const halo = new THREE.Sprite(giftSparkleMat);
    halo.scale.set(isGolden ? 3.2 : 2.3, isGolden ? 3.2 : 2.3, 1);
    g.add(halo);

    if (isGolden) {
      g.scale.setScalar(1.16);
    }
    return g;
  };

  const entityGroup = new THREE.Group();
  worldScrollGroup.add(entityGroup);
  let activeEntities: PooledEntity[] = [];

  const clearEntities = () => {
    for (const ent of activeEntities) {
      entityGroup.remove(ent.mesh);
    }
    activeEntities = [];
  };

  const syncCourse = (course: CourseItem[]) => {
    clearEntities();
    for (const item of course) {
      let mesh: THREE.Group;
      if (item.kind === 'cloud_bank') {
        mesh = buildCloudBankMesh(item.colorIndex);
      } else if (item.kind === 'hanging_icicles') {
        mesh = buildHangingIciclesMesh(item.colorIndex);
      } else {
        mesh = buildFloatingPresentMesh(item.kind === 'golden_gift');
      }

      const x = level2LaneToWorldX(item.lane);
      let y: number;
      if (item.z < LEVEL2_RAMP_LIP_DISTANCE) {
        y = level2PathElevationAt(item.z).y + 1.15;
      } else {
        const alt = item.altitude ?? 1;
        y = LEVEL2_CONFIG.CRUISE_ALTITUDE_Y + level2AltitudeToOffsetY(alt);
      }
      mesh.position.set(x, y, -item.z);
      mesh.visible = false;
      entityGroup.add(mesh);

      activeEntities.push({
        id: item.id,
        item,
        mesh,
        resolved: false,
        collectAnim: 0,
        baseY: y,
      });
    }
  };

  const markResolved = (itemId: number) => {
    for (const ent of activeEntities) {
      if (ent.id === itemId && !ent.resolved) {
        ent.resolved = true;
        if (ent.item.kind === 'gift' || ent.item.kind === 'golden_gift') {
          ent.collectAnim = 0.001;
        } else {
          ent.mesh.visible = false;
        }
        break;
      }
    }
  };

  const update = (distance: number, playerBaseY: number, elapsedSec: number, dt: number) => {
    // Scroll world cleanly underneath & past Santa's sleigh
    worldScrollGroup.position.set(0, -playerBaseY, distance);

    // Subtle living sky & Aurora Borealis curtain undulation
    skyDome.rotation.y = Math.sin(elapsedSec * 0.03) * 0.05;
    auroraTex.offset.x = (elapsedSec * 0.032) % 1;
    const progress = Math.min(1, distance / LEVEL2_FINISH_DISTANCE);
    auroraCurtainMat.opacity = 0.62 + progress * 0.34;
    for (const c of auroraCurtains) {
      c.mesh.position.y = c.baseY + Math.sin(elapsedSec * 0.7 + c.phase) * 1.4;
    }

    // Gently drift volumetric sky clouds across the moonlit Aurora horizon
    for (const sc of skyClouds) {
      sc.sprite.position.x = sc.baseX + Math.sin(elapsedSec * sc.speed + sc.phase) * sc.amp;
      sc.sprite.position.y = sc.baseY - playerBaseY * 0.14;
    }

    // Smoothly parallax the dual-layer realistic alpine mountain range downward as Santa climbs & launches
    alpinePanoramaGroup.position.y = -playerBaseY * 0.44;
    alpinePanoramaGroup.rotation.y = Math.sin(distance * 0.0007) * 0.04;

    // Glide volumetric below-flight cloud sea smoothly beneath Santa's airborne corridor
    const cloudSpan = 195;
    const flightReveal = Math.min(1, Math.max(0, (playerBaseY - 11) / 10));
    for (let i = 0; i < CLOUD_SEA_COUNT; i++) {
      const c = flightCloudSea[i];
      c.sprite.visible = flightReveal > 0.02;
      if (!c.sprite.visible) continue;
      (c.sprite.material as THREE.SpriteMaterial).opacity = c.baseOpacity * flightReveal;
      const relZ = ((c.z + distance * 0.36 + 175) % cloudSpan) - 175;
      const relY = c.y - playerBaseY * 0.28;
      c.sprite.position.set(c.x, relY, relZ);
    }

    // Cull ascent ramp once well behind Santa in mid-flight
    ascentGroup.visible = distance < LEVEL2_RAMP_LIP_DISTANCE + 75;

    // Show and gently animate the monumental Aurora Finish Arch as Santa approaches
    const distToFinish = LEVEL2_FINISH_DISTANCE - distance;
    finishArchGroup.visible = distToFinish < 210 && distToFinish > -28;
    if (finishArchGroup.visible) {
      for (let i = 0; i < archAuroraMeshes.length; i++) {
        const rib = archAuroraMeshes[i];
        rib.position.y = Math.sin(elapsedSec * 1.9 + i * 1.5) * 0.22;
      }
      for (const sp of archGlowSprites) {
        const base = sp.userData.baseScale as number;
        const phase = sp.userData.phase as number;
        const pulse = 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.6 + phase));
        sp.scale.set(base * pulse, base * pulse, 1);
      }
    }

    // Update visible flight & ascent course entities (presents, cloud banks, hanging icicles)
    for (let i = 0; i < activeEntities.length; i++) {
      const ent = activeEntities[i];
      const dz = ent.item.z - distance;

      if (ent.collectAnim > 0) {
        ent.collectAnim += dt * 4.5;
        if (ent.collectAnim >= 1) {
          ent.collectAnim = 0;
          ent.mesh.visible = false;
        } else {
          ent.mesh.visible = true;
          const s = 1 + ent.collectAnim * 0.65;
          ent.mesh.scale.setScalar(s * (1 - ent.collectAnim));
          ent.mesh.position.y = ent.baseY + ent.collectAnim * 2.1;
          ent.mesh.rotation.y += dt * 8;
        }
        continue;
      }

      if (
        ent.resolved ||
        dz < -FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_BEHIND_M ||
        dz > FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_AHEAD_M
      ) {
        ent.mesh.visible = false;
        continue;
      }

      ent.mesh.visible = true;
      if (ent.item.kind === 'gift' || ent.item.kind === 'golden_gift') {
        ent.mesh.rotation.y = elapsedSec * 2.0 + ent.id * 0.5;
        ent.mesh.position.y = ent.baseY + Math.sin(elapsedSec * 3.1 + ent.id) * 0.18;
      } else if (ent.item.kind === 'cloud_bank') {
        ent.mesh.position.y = ent.baseY + Math.sin(elapsedSec * 1.3 + ent.id) * 0.1;
        ent.mesh.rotation.y = Math.sin(elapsedSec * 0.45 + ent.id) * 0.06;
      }
    }
  };

  const dispose = () => {
    disposed = true;
    clearEntities();
    for (const g of disposableGeos) g.dispose();
    for (const m of disposableMats) m.dispose();
    for (const t of disposableTexs) t.dispose();
  };

  return { root, syncCourse, markResolved, update, dispose };
}
