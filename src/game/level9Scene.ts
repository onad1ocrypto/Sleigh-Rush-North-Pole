import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CourseItem } from '../shared/gameCore';
import {
  LEVEL9_FINISH_DISTANCE,
  level9ForestExitAt,
  level9RoadFrameAt,
} from '../shared/level9Core';
import { FINISH_ARCH_OFFSET_M, chromaKeyMagentaRgba } from './archKeying';
import { type EntityTextureInputs, createCourseEntities } from './entities';
import type { ProceduralTexturePack } from './textures';

const ARCH_IMAGE_URL = '/assets/aistudio/north-pole-arch-netlify-embossed_2d04656e.jpg';

export interface Level9SceneController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (distance: number, elapsedSec: number, dt: number) => void;
  dispose: () => void;
}

class StaticGeometryBatcher {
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
    if (list) {
      list.push(cloned);
    } else {
      this.buckets.set(key, [cloned]);
    }
  }

  buildGroup(): THREE.Group {
    const group = new THREE.Group();
    for (const [key, geos] of this.buckets.entries()) {
      const mat = this.materials.get(key);
      if (!mat || geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

const _mParent = new THREE.Matrix4();
const _mLocal = new THREE.Matrix4();
const _mFinal = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

function composeMat(
  px: number,
  py: number,
  pz: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.Matrix4 {
  _pos.set(px, py, pz);
  _euler.set(rx, ry, rz);
  _quat.setFromEuler(_euler);
  _scale.set(sx, sy, sz);
  return _mLocal.compose(_pos, _quat, _scale);
}

interface TwinkleLightChannel {
  key: string;
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  dimColor: THREE.Color;
  speed: number;
  phase: number;
}

interface FairyLightPoint {
  pos: THREE.Vector3;
  color: THREE.Color;
  size: number;
  speed: number;
  phase: number;
}

function buildFairyGlowPoints(
  lights: FairyLightPoint[],
  material: THREE.ShaderMaterial,
): THREE.Points | null {
  if (lights.length === 0) return null;
  const count = lights.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const l = lights[i];
    positions[i * 3] = l.pos.x;
    positions[i * 3 + 1] = l.pos.y;
    positions[i * 3 + 2] = l.pos.z;
    colors[i * 3] = l.color.r;
    colors[i * 3 + 1] = l.color.g;
    colors[i * 3 + 2] = l.color.b;
    sizes[i] = l.size;
    speeds[i] = l.speed;
    phases[i] = l.phase;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return points;
}

interface AlpineRangeConfig {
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

function createAlpineMountainRangeGeometry(cfg: AlpineRangeConfig): THREE.BufferGeometry {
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
    return Math.pow(Math.max(0, 1 - t / 1.35), 1.55) * height;
  };

  const sampleRidgeProfile = (theta: number): number => {
    let h =
      ridgeSample(theta, 4.0, seedOffset + 0.42, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.2, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.0, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.8, 1.8) * 0.09 +
      ridgeSample(theta, 53.0, seedOffset * 4.7 + 1.6, 1.6) * 0.05;

    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.45, 0.2, 0.55) +
      sharpPeak(dF, -0.26, 0.12, 0.3) +
      sharpPeak(dF, -0.06, 0.15, 0.25) +
      sharpPeak(dF, 0.14, 0.14, 0.22) +
      sharpPeak(dF, 0.42, 0.21, 0.54) +
      sharpPeak(dF, 0.6, 0.14, 0.32) +
      sharpPeak(dF, -0.7, 0.22, 0.42) +
      sharpPeak(dF, 0.76, 0.22, 0.38);

    const moonSaddle = Math.exp(-Math.pow((dF - 0.22) / 0.12, 2)) * 0.2;
    h = Math.max(0.14, h - moonSaddle);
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
      const slopeShape = Math.pow(Math.max(0, ridgeT), 1.48);

      const flankWeight = Math.sin(Math.min(1, ridgeT) * Math.PI);
      const sharpRibA = 1.0 - Math.abs(Math.sin(theta * 24.0 + v * 9.5 + seedOffset));
      const sharpRibB = 1.0 - Math.abs(Math.cos(theta * 43.0 - v * 14.0 + seedOffset * 1.4));
      const cragNoise =
        ((sharpRibA * sharpRibA - 0.36) * 0.65 + (sharpRibB - 0.5) * 0.55) * flankWeight;
      const ridgeCrestShift = Math.sin(theta * 18.0 + seedOffset) * 5.2 * Math.pow(ridgeT, 0.75);

      const y = baseY + Math.max(0, peakProfile * slopeShape * maxHeight + cragNoise * maxHeight * 0.14);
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
    const moonDot = Math.max(0, Math.min(1, tmpNormal.dot(moonDir) * 0.85 + 0.25));

    const cragPatch =
      Math.sin(px * 0.085 + py * 0.12 + seedOffset) * 0.14 +
      Math.cos(pz * 0.095 - px * 0.06 + seedOffset * 1.7) * 0.1;
    const summitSnow = Math.max(0, Math.min(1, (hNorm - (snowLine + cragPatch)) / 0.22));
    const slopeSnow = Math.max(0, Math.min(1, (upness - (0.64 + cragPatch * 0.45)) / 0.18));
    const steepGraniteCut = upness < 0.66 ? (0.66 - upness) * 2.15 : 0;
    const moonSnowBoost = hNorm > 0.36 ? moonDot * 0.38 : 0;
    const snowMask = Math.max(
      0,
      Math.min(1, Math.max(summitSnow * 0.88, slopeSnow * 0.92) + moonSnowBoost - steepGraniteCut),
    );

    rockCol.lerpColors(rockDark, rockLit, Math.pow(moonDot, 0.9));
    snowCol.lerpColors(snowShadow, snowLit, Math.pow(moonDot, 0.72));
    finalCol.lerpColors(rockCol, snowCol, snowMask);

    if (hNorm > 0.68 && snowMask > 0.45) {
      finalCol.lerp(snowLit, (hNorm - 0.68) * 0.9 * moonDot);
    }

    const mistBlend = Math.pow(1.0 - Math.min(1, hNorm / 0.32), 1.85);
    finalCol.lerp(mistColor, mistBlend * 0.88);

    colors[idx * 3] = finalCol.r;
    colors[idx * 3 + 1] = finalCol.g;
    colors[idx * 3 + 2] = finalCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function buildCurvedRibbonGeometry(
  zStart: number,
  zEnd: number,
  stepZ: number,
  halfWidth: number,
  yOffset: number,
  uvRepeatU: number,
  uvTileLenZ: number,
): THREE.BufferGeometry {
  const steps = Math.max(2, Math.ceil((zEnd - zStart) / stepZ));
  const vertCount = (steps + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const z = zStart + ((zEnd - zStart) * i) / steps;
    const f = level9RoadFrameAt(z);
    const lx = f.centerX - halfWidth * f.rightX;
    const lz = -z - halfWidth * f.rightZ;
    const rx = f.centerX + halfWidth * f.rightX;
    const rz = -z + halfWidth * f.rightZ;

    const v0 = i * 2;
    const v1 = v0 + 1;
    positions[v0 * 3] = lx;
    positions[v0 * 3 + 1] = yOffset;
    positions[v0 * 3 + 2] = lz;
    positions[v1 * 3] = rx;
    positions[v1 * 3 + 1] = yOffset;
    positions[v1 * 3 + 2] = rz;

    normals[v0 * 3 + 1] = 1;
    normals[v1 * 3 + 1] = 1;

    const vCoord = (z - zStart) / uvTileLenZ;
    uvs[v0 * 2] = 0;
    uvs[v0 * 2 + 1] = vCoord;
    uvs[v1 * 2] = uvRepeatU;
    uvs[v1 * 2 + 1] = vCoord;
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function batchVillageHouse(
  batcher: StaticGeometryBatcher,
  houseMatrix: THREE.Matrix4,
  variant: number,
  roadSide: number,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  roofPrism: THREE.BufferGeometry,
): void {
  const wallKeys = ['wall0', 'wall1', 'wall2', 'wall3'];
  const wallKey = wallKeys[variant % wallKeys.length];

  const sizeMod = variant % 3;
  const width = sizeMod === 1 ? 5.25 : sizeMod === 2 ? 4.85 : 5.05;
  const height = sizeMod === 2 ? 3.28 : sizeMod === 1 ? 3.05 : 3.16;
  const depth = sizeMod === 1 ? 7.05 : sizeMod === 2 ? 6.35 : 6.75;
  const roofPeak = sizeMod === 2 ? 2.85 : sizeMod === 1 ? 2.55 : 2.72;

  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(houseMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushPart('stone', unitBox, composeMat(0, 0.21, 0, 0, 0, 0, width + 0.34, 0.42, depth + 0.34));
  pushPart('snowBank', unitBox, composeMat(0, 0.11, 0, 0, 0, 0, width + 0.96, 0.22, depth + 0.96));
  pushPart('timberTrim', unitBox, composeMat(0, 0.48, 0, 0, 0, 0, width + 0.56, 0.22, depth + 0.56));
  pushPart('snowRoof', unitBox, composeMat(0, 0.62, 0, 0, 0, 0, width + 0.52, 0.09, depth + 0.52));

  const wallBaseY = 0.58;
  pushPart(wallKey, unitBox, composeMat(0, wallBaseY + height / 2, 0, 0, 0, 0, width, height, depth));
  pushPart(
    'timberTrim',
    unitBox,
    composeMat(0, wallBaseY + height - 0.06, 0, 0, 0, 0, width + 0.24, 0.2, depth + 0.24),
  );

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushPart(
        'timberTrim',
        unitBox,
        composeMat(
          sx * (width / 2 + 0.05),
          wallBaseY + height / 2,
          sz * (depth / 2 + 0.05),
          0,
          0,
          0,
          0.32,
          height + 0.14,
          0.32,
        ),
      );
    }
  }

  const eaveY = wallBaseY + height;
  const roofY = eaveY + roofPeak * 0.48;
  const roofOverX = width + 1.56;
  const roofOverZ = depth + 1.32;
  const roofScaleX = roofOverX / 5.7;
  const roofScaleY = roofPeak / 2.2;
  const roofScaleZ = roofOverZ / 5.8;

  pushPart(
    wallKey,
    roofPrism,
    composeMat(0, roofY - 0.06, 0, 0, 0, 0, (width / 5.7) * 0.99, roofScaleY * 0.94, depth / 5.8),
  );
  pushPart(
    'roofShingle',
    roofPrism,
    composeMat(0, roofY - 0.07, 0, 0, 0, 0, roofScaleX * 1.03, roofScaleY * 0.98, roofScaleZ * 0.995),
  );
  pushPart(
    'snowRoof',
    roofPrism,
    composeMat(0, roofY + 0.1, 0, 0, 0, 0, roofScaleX * 0.985, roofScaleY * 0.96, roofScaleZ * 1.01),
  );
  for (let sr = -2; sr <= 2; sr++) {
    pushPart(
      'snowRoof',
      unitSphere,
      composeMat(0, eaveY + roofPeak + 0.04, sr * (depth * 0.22), 0, 0, 0, 0.52, 0.26, depth * 0.17),
    );
  }

  const halfSpanX = roofOverX * 0.5;
  const slopeAngle = Math.atan2(roofPeak, halfSpanX);
  const rafterLen = Math.hypot(halfSpanX + 0.12, roofPeak + 0.08);
  for (const gz of [-1, 1]) {
    const zPos = gz * (roofOverZ * 0.5 + 0.02);
    for (const sideX of [-1, 1]) {
      pushPart(
        'timberTrim',
        unitBox,
        composeMat(
          sideX * (halfSpanX * 0.5 + 0.04),
          eaveY + roofPeak * 0.48,
          zPos,
          0,
          0,
          -sideX * slopeAngle,
          rafterLen,
          0.22,
          0.2,
        ),
      );
    }
  }

  const dormerDepthX = width * 0.56;
  const dormerHalfZ = 1.48;
  const dormerPeakH = roofPeak * 0.86;
  const dormerCenterX = width * 0.28;
  const dormerBaseY = eaveY - 0.14;
  const dormerFrontX = dormerCenterX + dormerDepthX * 0.5;

  pushPart(
    wallKey,
    unitBox,
    composeMat(dormerCenterX, dormerBaseY + 0.52, 0, 0, 0, 0, dormerDepthX, 1.14, dormerHalfZ * 1.62),
  );
  pushPart(
    wallKey,
    roofPrism,
    composeMat(
      dormerCenterX - 0.04,
      dormerBaseY + 1.04 + dormerPeakH * 0.34,
      0,
      0,
      Math.PI / 2,
      0,
      (dormerHalfZ * 1.72) / 5.7,
      (dormerPeakH * 0.72) / 2.2,
      (dormerDepthX - 0.08) / 5.8,
    ),
  );

  const dormSlopeSpanZ = dormerHalfZ * 1.24;
  const dormSlopeRiseY = dormerPeakH * 0.76;
  const dormSlopeAng = Math.atan2(dormSlopeRiseY, dormSlopeSpanZ);
  const dormSlopeLen = Math.hypot(dormSlopeSpanZ, dormSlopeRiseY) + 0.14;
  const dormRoofDepthX = dormerDepthX + 0.76;
  const dormRoofCenterX = dormerCenterX + 0.16;
  const dormRidgeY = dormerBaseY + 1.04 + dormSlopeRiseY;

  for (const dz of [-1, 1]) {
    const slopeMidY = dormerBaseY + 1.04 + dormSlopeRiseY * 0.5;
    const slopeMidZ = dz * (dormSlopeSpanZ * 0.5);
    pushPart(
      'roofShingle',
      unitBox,
      composeMat(dormRoofCenterX, slopeMidY, slopeMidZ, dz * dormSlopeAng, 0, 0, dormRoofDepthX, 0.14, dormSlopeLen),
    );
    pushPart(
      'snowRoof',
      unitBox,
      composeMat(
        dormRoofCenterX + 0.02,
        slopeMidY + 0.13,
        slopeMidZ,
        dz * dormSlopeAng,
        0,
        0,
        dormRoofDepthX * 1.02,
        0.2,
        dormSlopeLen * 0.98,
      ),
    );
  }
  pushPart(
    'snowRoof',
    unitSphere,
    composeMat(dormRoofCenterX + 0.12, dormRidgeY + 0.12, 0, 0, 0, 0, dormRoofDepthX * 0.54, 0.26, 0.44),
  );

  const atticWinX = dormerFrontX + 0.04;
  const atticWinY = dormerBaseY + 1.24;
  pushPart('timberTrim', unitBox, composeMat(atticWinX, atticWinY, 0, 0, 0, 0, 0.18, 0.88, 0.88));
  pushPart('windowPane', unitBox, composeMat(atticWinX + 0.05, atticWinY, 0, 0, 0, 0, 0.14, 0.68, 0.68));
  pushPart('snowRoof', unitBox, composeMat(atticWinX + 0.1, atticWinY - 0.39, 0, 0, 0, 0, 0.2, 0.07, 0.96));

  const frontWallX = width / 2;
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, wallBaseY + 1.04, 0, 0, 0, 0, 0.2, 2.08, 1.24));
  pushPart('doorWood', unitBox, composeMat(frontWallX + 0.07, wallBaseY + 1.0, 0, 0, 0, 0, 0.16, 1.94, 0.98));
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.76, 0.44, 0, 0, 0, 0, 1.48, 0.24, 2.42));
  pushPart('stone', unitBox, composeMat(frontWallX + 0.74, 0.18, 0, 0, 0, 0, 1.44, 0.32, 2.38));

  for (const pz of [-1.06, 1.06]) {
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.32, 1.54, pz, 0, 0, 0, 0.22, 2.12, 0.22));
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.68, 1.18, pz, 0, 0, 0, 1.26, 0.11, 0.12));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.68, 1.25, pz, 0, 0, 0, 1.18, 0.055, 0.11));
  }
  const porchHeaderY = 2.62;
  const porchRiseY = 0.86;
  const porchSpanZ = 1.38;
  const porchSlopeAng = Math.atan2(porchRiseY, porchSpanZ);
  const porchSlopeLen = Math.hypot(porchSpanZ, porchRiseY) + 0.14;
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.32, porchHeaderY, 0, 0, 0, 0, 0.22, 0.18, 2.48));
  for (const pz of [-1, 1]) {
    const pMidY = porchHeaderY + porchRiseY * 0.5;
    const pMidZ = pz * (porchSpanZ * 0.5);
    pushPart('roofShingle', unitBox, composeMat(frontWallX + 0.78, pMidY + 0.05, pMidZ, pz * porchSlopeAng, 0, 0, 1.66, 0.11, porchSlopeLen));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.8, pMidY + 0.18, pMidZ, pz * porchSlopeAng, 0, 0, 1.72, 0.22, porchSlopeLen * 1.02));
  }

  const frontWinY = wallBaseY + height * 0.49;
  for (const wz of [-depth * 0.32, depth * 0.32]) {
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, frontWinY, wz, 0, 0, 0, 0.18, 1.54, 1.18));
    pushPart('windowPane', unitBox, composeMat(frontWallX + 0.08, frontWinY, wz, 0, 0, 0, 0.14, 1.34, 0.96));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.18, frontWinY - 0.68, wz, 0, 0, 0, 0.26, 0.11, 1.26));
  }
  for (const sideZ of [-1, 1]) {
    const sideWinX = width * 0.26;
    const wz = sideZ * (depth / 2 + 0.04);
    pushPart('timberTrim', unitBox, composeMat(sideWinX, frontWinY, wz, 0, 0, 0, 1.06, 1.5, 0.18));
    pushPart('windowPane', unitBox, composeMat(sideWinX, frontWinY, wz + sideZ * 0.04, 0, 0, 0, 0.86, 1.3, 0.14));
  }

  const towardPlayerZ = roadSide === -1 ? 1 : -1;
  const chimneySideZ = variant % 4 === 3 ? -towardPlayerZ : towardPlayerZ;
  const cz = chimneySideZ * (depth / 2 + 0.28);
  const cx = -width * 0.08;
  const chimneyTopY = eaveY + roofPeak + 0.85;
  pushPart('chimney', unitBox, composeMat(cx, 1.05, cz + chimneySideZ * 0.24, 0, 0, 0, 1.62, 2.1, 1.08));
  pushPart('snowRoof', unitBox, composeMat(cx, 2.16, cz + chimneySideZ * 0.28, 0, 0, 0, 1.56, 0.24, 0.98));
  pushPart('chimney', unitBox, composeMat(cx, chimneyTopY * 0.5 + 0.32, cz, 0, 0, 0, 0.96, chimneyTopY - 0.2, 0.88));
  pushPart('stone', unitBox, composeMat(cx, chimneyTopY + 0.26, cz, 0, 0, 0, 1.18, 0.24, 1.1));
  pushPart('snowRoof', unitBox, composeMat(cx, chimneyTopY + 0.42, cz, 0, 0, 0, 1.16, 0.14, 1.08));
  for (const potOff of [-0.22, 0.22]) {
    pushPart('chimneyPot', unitCyl, composeMat(cx + potOff, chimneyTopY + 0.62, cz, 0, 0, 0, 0.13, 0.34, 0.13));
  }

  for (const iz of [-depth * 0.34, -depth * 0.26, depth * 0.26, depth * 0.34]) {
    pushPart('icicle', unitCone, composeMat(width / 2 + 0.74, eaveY - 0.16, iz, Math.PI, 0, 0, 0.045, 0.32, 0.045));
  }
}

function batchNaturalPineTree(
  batcher: StaticGeometryBatcher,
  treeMatrix: THREE.Matrix4,
  seed: number,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(treeMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushPart('trunk', unitCyl, composeMat(0, 1.55, 0, 0, 0, 0, 0.22, 3.1, 0.22));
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
          composeMat(bx * 1.12, tier.y - tier.h * 0.04, bz * 1.12, 0, ang, 0, tier.r * 0.32, 0.14, tier.r * 0.28),
        );
      }
    }
  });
  pushPart('snowRoof', unitSphere, composeMat(0, 4.94, 0, 0, 0, 0, 0.18, 0.16, 0.18));
}

function batchChristmasTree(
  batcher: StaticGeometryBatcher,
  treeMatrix: THREE.Matrix4,
  treeSeed: number,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  unitOct: THREE.BufferGeometry,
  twinkleKeys: string[],
  fairyGlowColors: THREE.Color[],
  outFairyLights: FairyLightPoint[],
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(treeMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushPart('burlapSkirt', unitCone, composeMat(0, 0.18, 0, 0, 0, 0, 0.8, 0.38, 0.8));
  pushPart('trunk', unitCyl, composeMat(0, 0.76, 0, 0, 0, 0, 0.2, 1.38, 0.2));

  const tiers = [
    { y: 1.44, r: 1.5, h: 1.44, branches: 5, bulbs: 14, ornaments: 4 },
    { y: 2.26, r: 1.22, h: 1.34, branches: 5, bulbs: 12, ornaments: 4 },
    { y: 3.02, r: 0.94, h: 1.22, branches: 4, bulbs: 9, ornaments: 3 },
    { y: 3.7, r: 0.64, h: 1.04, branches: 3, bulbs: 6, ornaments: 2 },
  ];

  let bulbSeq = treeSeed * 7;
  tiers.forEach((tier, idx) => {
    const rot = idx * 0.62 + treeSeed * 0.45;
    pushPart('pineDecorated', unitCone, composeMat(0, tier.y, 0, 0, rot, 0, tier.r * 0.94, tier.h, tier.r * 0.94));
    pushPart(
      'snowRoof',
      unitCone,
      composeMat(0, tier.y + tier.h * 0.28, 0, 0, rot + 0.18, 0, tier.r * 0.58, tier.h * 0.38, tier.r * 0.58),
    );

    for (let br = 0; br < tier.branches; br++) {
      const bAng = (br / tier.branches) * Math.PI * 2 + rot;
      const reach = tier.r * 0.56;
      pushPart(
        'pineDecorated',
        unitCone,
        composeMat(
          Math.cos(bAng) * reach,
          tier.y - tier.h * 0.18,
          Math.sin(bAng) * reach,
          Math.sin(bAng) * 0.94,
          bAng,
          -Math.cos(bAng) * 0.94,
          tier.r * 0.3,
          tier.r * 0.78,
          tier.r * 0.3,
        ),
      );
    }

    for (let o = 0; o < tier.ornaments; o++) {
      const oAng = (o / tier.ornaments) * Math.PI * 2 + idx * 1.15 + 0.35;
      const oRad = tier.r * 0.88;
      pushPart(
        (o + idx) % 2 === 0 ? 'ornamentRed' : 'ornamentGold',
        unitSphere,
        composeMat(Math.cos(oAng) * oRad, tier.y - tier.h * 0.24, Math.sin(oAng) * oRad, 0, 0, 0, 0.11, 0.11, 0.11),
      );
    }

    for (let b = 0; b < tier.bulbs; b++) {
      const ang = (b / tier.bulbs) * Math.PI * 2 + idx * 0.42;
      const garlandDrop = Math.sin(b * 1.85 + idx * 1.1) * 0.09;
      const rowOffset = (b % 2) * (tier.h * 0.18);
      const by = tier.y - tier.h * 0.34 + rowOffset + garlandDrop;
      const heightRatio = Math.max(0.18, Math.min(0.98, 0.5 - (by - tier.y) / tier.h));
      const rad = tier.r * heightRatio + 0.16;

      const lx = Math.cos(ang) * rad;
      const lz = Math.sin(ang) * rad;
      const colorIdx = bulbSeq % fairyGlowColors.length;
      const key = twinkleKeys[bulbSeq % twinkleKeys.length];
      bulbSeq += 1;

      pushPart(key, unitSphere, composeMat(lx, by, lz, 0, 0, 0, 0.115, 0.145, 0.115));
      const worldBulbPos = new THREE.Vector3(lx, by, lz).applyMatrix4(treeMatrix);
      outFairyLights.push({
        pos: worldBulbPos,
        color: fairyGlowColors[colorIdx],
        size: 1.65 + ((bulbSeq * 17) % 5) * 0.18,
        speed: 1.55 + ((bulbSeq * 13 + idx * 7) % 9) * 0.26,
        phase: (bulbSeq * 2.39996 + treeSeed * 1.37) % (Math.PI * 2),
      });
    }
  });

  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, 0, 0, 0.29, 0.34, 0.15));
  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, Math.PI / 2, 0, 0.29, 0.34, 0.15));
  const starPos = new THREE.Vector3(0, 4.44, 0).applyMatrix4(treeMatrix);
  outFairyLights.push({
    pos: starPos,
    color: new THREE.Color('#ffe273'),
    size: 3.1,
    speed: 2.1,
    phase: treeSeed * 1.45,
  });
}

function batchLampPost(
  batcher: StaticGeometryBatcher,
  lampMatrix: THREE.Matrix4,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitLampCone: THREE.BufferGeometry,
  unitLampPool: THREE.BufferGeometry,
  outFairyLights: FairyLightPoint[],
  lampSeed: number,
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(lampMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushPart('ironPost', unitCyl, composeMat(0, 0.24, 0, 0, 0, 0, 0.24, 0.48, 0.24));
  pushPart('ironPost', unitCyl, composeMat(0, 1.95, 0, 0, 0, 0, 0.095, 3.85, 0.095));
  pushPart('ironPost', unitBox, composeMat(0.35, 3.72, 0, 0, 0, 0, 0.82, 0.09, 0.09));
  pushPart('ironPost', unitBox, composeMat(0.18, 3.46, 0, 0, 0, 0.72, 0.52, 0.06, 0.06));
  pushPart('lanternGlow', unitCyl, composeMat(0.68, 3.42, 0, 0, 0, 0, 0.2, 0.5, 0.2));
  pushPart('ironPost', unitCone, composeMat(0.68, 3.76, 0, 0, 0, 0, 0.3, 0.24, 0.3));
  pushPart('snowRoof', unitCone, composeMat(0.68, 3.86, 0, 0, 0, 0, 0.22, 0.14, 0.22));

  // Strong glowing roadside guidance beacons cutting cleanly through the blizzard
  pushPart('lampCone', unitLampCone, composeMat(0.68, 1.72, 0));
  pushPart('lampPool', unitLampPool, composeMat(0.68, 0.04, 0));

  const lanternWorld = new THREE.Vector3(0.68, 3.42, 0).applyMatrix4(lampMatrix);
  outFairyLights.push({
    pos: lanternWorld,
    color: new THREE.Color('#ffd46e'),
    size: 4.1,
    speed: 1.25,
    phase: lampSeed * 1.17,
  });
}

function batchSnowFenceSegment(
  batcher: StaticGeometryBatcher,
  fenceMatrix: THREE.Matrix4,
  length: number,
  unitBox: THREE.BufferGeometry,
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(fenceMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  const posts = Math.max(2, Math.round(length / 3.4) + 1);
  for (let i = 0; i < posts; i++) {
    const z = -length / 2 + (i / (posts - 1)) * length;
    pushPart('fenceWood', unitBox, composeMat(0, 0.56, z, 0, 0, 0, 0.21, 1.12, 0.21));
    pushPart('snowRoof', unitBox, composeMat(0, 1.15, z, 0, 0, 0, 0.23, 0.08, 0.23));
  }

  for (const ry of [0.28, 0.62, 0.94]) {
    pushPart('fenceWood', unitBox, composeMat(0, ry, 0, 0, 0, 0, 0.11, 0.14, length));
    pushPart('snowRoof', unitBox, composeMat(0, ry + 0.085, 0, 0, 0, 0, 0.105, 0.055, length - 0.16));
  }
}

function batchDecorativeLightedSnowman(
  batcher: StaticGeometryBatcher,
  smMatrix: THREE.Matrix4,
  seed: number,
  playful: boolean,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  twinkleKeys: string[],
  fairyGlowColors: THREE.Color[],
  outLights: FairyLightPoint[],
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(smMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushPart('snowRoof', unitSphere, composeMat(0, 0.68, 0, 0, 0, 0, 0.72, 0.68, 0.72));
  pushPart('snowRoof', unitSphere, composeMat(0, 1.5, 0, 0, 0, 0, 0.54, 0.52, 0.54));
  pushPart('snowRoof', unitSphere, composeMat(0, 2.16, 0, 0, 0, 0, 0.37, 0.36, 0.37));

  pushPart('trunk', unitCyl, composeMat(-0.68, 1.72, 0, 0, 0, 0.78, 0.05, 0.96, 0.05));
  pushPart('trunk', unitCyl, composeMat(0.68, 1.72, 0, 0, 0, -0.78, 0.05, 0.96, 0.05));

  pushPart('carrot', unitCone, composeMat(0, 2.15, 0.44, Math.PI / 2, 0, 0, 0.065, 0.28, 0.065));
  pushPart('coal', unitSphere, composeMat(-0.12, 2.24, 0.33, 0, 0, 0, 0.045, 0.045, 0.045));
  pushPart('coal', unitSphere, composeMat(0.12, 2.24, 0.33, 0, 0, 0, 0.045, 0.045, 0.045));
  pushPart('coal', unitSphere, composeMat(0, 1.62, 0.51, 0, 0, 0, 0.05, 0.05, 0.05));
  pushPart('coal', unitSphere, composeMat(0, 1.38, 0.52, 0, 0, 0, 0.05, 0.05, 0.05));

  if (playful) {
    pushPart('beanieBlue', unitSphere, composeMat(0, 2.4, 0, 0, 0, 0, 0.37, 0.32, 0.37));
    pushPart('beanieBlue', unitSphere, composeMat(0, 2.74, 0, 0, 0, 0, 0.12, 0.12, 0.12));
    pushPart('scarfRed', unitCyl, composeMat(0, 1.88, 0, 0, 0, 0, 0.42, 0.16, 0.42));
    pushPart('scarfRed', unitBox, composeMat(0.22, 1.62, 0.4, 0.14, 0, -0.1, 0.16, 0.46, 0.08));
  } else {
    pushPart('hatBlack', unitCyl, composeMat(0, 2.46, 0, 0, 0, 0, 0.5, 0.07, 0.5));
    pushPart('scarfRed', unitCyl, composeMat(0, 2.55, 0, 0, 0, 0, 0.32, 0.12, 0.32));
    pushPart('hatBlack', unitCyl, composeMat(0, 2.78, 0, 0, 0, 0, 0.31, 0.46, 0.31));
    pushPart('scarfGreen', unitCyl, composeMat(0, 1.88, 0, 0, 0, 0, 0.42, 0.16, 0.42));
    pushPart('scarfGreen', unitBox, composeMat(0.22, 1.62, 0.4, 0.14, 0, -0.1, 0.16, 0.46, 0.08));
  }

  let bSeq = seed * 11;
  const rings = [
    { y: 0.68, rad: 0.76, count: 12 },
    { y: 1.46, rad: 0.58, count: 10 },
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.count; i++) {
      const ang = (i / ring.count) * Math.PI * 2 + seed * 0.4;
      const lx = Math.cos(ang) * ring.rad;
      const lz = Math.sin(ang) * ring.rad;
      const ly = ring.y + Math.sin(ang * 2 + seed) * 0.09;
      const key = twinkleKeys[bSeq % twinkleKeys.length];
      const color = fairyGlowColors[bSeq % fairyGlowColors.length];
      bSeq += 1;
      pushPart(key, unitSphere, composeMat(lx, ly, lz, 0, 0, 0, 0.075, 0.095, 0.075));
      outLights.push({
        pos: new THREE.Vector3(lx, ly, lz).applyMatrix4(smMatrix),
        color,
        size: 1.4,
        speed: 1.9 + (bSeq % 6) * 0.28,
        phase: (bSeq * 2.09) % (Math.PI * 2),
      });
    }
  }
}

export function createLevel9Scene(
  textures: ProceduralTexturePack,
  entityTextures: EntityTextureInputs,
  isSoftwareGl: boolean,
): Level9SceneController {
  const root = new THREE.Group();

  const skyBackdropGroup = new THREE.Group();
  root.add(skyBackdropGroup);

  const curveAlignGroup = new THREE.Group();
  root.add(curveAlignGroup);
  const worldScrollGroup = new THREE.Group();
  curveAlignGroup.add(worldScrollGroup);

  // --- 1. Stormy Snowy Dusk Sky, Diffused Moonlight, Storm Clouds & Alpine Peaks ---
  const skyGeo = new THREE.SphereGeometry(265, 32, 20);
  const skyMat = new THREE.MeshBasicMaterial({
    map: textures.skyTexture,
    color: '#9bb4e4',
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(skyGeo, skyMat));

  // Cool silver-blue distant blizzard mist glow at horizon (never obscures track ahead)
  const horizonGlowMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#95b2de',
    transparent: true,
    opacity: 0.42,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const horizonGlow = new THREE.Sprite(horizonGlowMat);
  horizonGlow.position.set(0, 14, -232);
  horizonGlow.scale.set(390, 128, 1);
  skyBackdropGroup.add(horizonGlow);

  // Diffused winter moon veiled lightly behind snow clouds
  const moonPos = new THREE.Vector3(48, 56, -236);
  const moonDir = moonPos.clone().normalize();

  const moonOuterHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#a8c6f2',
    transparent: true,
    opacity: 0.34,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonOuterHalo = new THREE.Sprite(moonOuterHaloMat);
  moonOuterHalo.position.copy(moonPos);
  moonOuterHalo.scale.set(145, 145, 1);
  skyBackdropGroup.add(moonOuterHalo);

  const moonInnerHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#dce9ff',
    transparent: true,
    opacity: 0.48,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonInnerHalo = new THREE.Sprite(moonInnerHaloMat);
  moonInnerHalo.position.copy(moonPos);
  moonInnerHalo.scale.set(70, 70, 1);
  skyBackdropGroup.add(moonInnerHalo);

  const moonDiscMat = new THREE.SpriteMaterial({
    map: textures.moonTexture,
    color: '#f0f5ff',
    transparent: true,
    opacity: 0.84,
    fog: false,
    depthWrite: false,
  });
  const moonDisc = new THREE.Sprite(moonDiscMat);
  moonDisc.position.copy(moonPos).add(new THREE.Vector3(0, 0, 2));
  moonDisc.scale.set(25, 25, 1);
  skyBackdropGroup.add(moonDisc);

  // Fast-drifting storm snow-cloud deck across the upper dusk sky
  const cloudMats: THREE.SpriteMaterial[] = [];
  const driftingClouds: Array<{
    sprite: THREE.Sprite;
    baseX: number;
    baseY: number;
    speed: number;
    amp: number;
    phase: number;
  }> = [];
  const cloudSpecs = [
    { x: -84, y: 46, z: -220, sx: 98, sy: 34, color: '#9ab4df', opacity: 0.72, speed: 0.085, amp: 16, phase: 0.5 },
    { x: -20, y: 40, z: -214, sx: 88, sy: 28, color: '#b4c9ec', opacity: 0.66, speed: 0.095, amp: 14, phase: 2.0 },
    { x: 38, y: 48, z: -222, sx: 96, sy: 34, color: '#c4d6f4', opacity: 0.7, speed: 0.082, amp: 16, phase: 1.4 },
    { x: 102, y: 52, z: -224, sx: 100, sy: 36, color: '#92addb', opacity: 0.72, speed: 0.075, amp: 15, phase: 3.4 },
    { x: -126, y: 50, z: -218, sx: 96, sy: 34, color: '#8aa6d6', opacity: 0.68, speed: 0.078, amp: 14, phase: 4.7 },
    { x: 8, y: 32, z: -208, sx: 96, sy: 26, color: '#a9c1e8', opacity: 0.58, speed: 0.07, amp: 18, phase: 1.8 },
  ];
  for (const cs of cloudSpecs) {
    const cMat = new THREE.SpriteMaterial({
      map: textures.cloudTexture,
      color: cs.color,
      transparent: true,
      opacity: cs.opacity,
      fog: false,
      depthWrite: false,
    });
    cloudMats.push(cMat);
    const sp = new THREE.Sprite(cMat);
    sp.position.set(cs.x, cs.y, cs.z);
    sp.scale.set(cs.sx, cs.sy, 1);
    skyBackdropGroup.add(sp);
    driftingClouds.push({
      sprite: sp,
      baseX: cs.x,
      baseY: cs.y,
      speed: cs.speed,
      amp: cs.amp,
      phase: cs.phase,
    });
  }

  // Dual-layer alpine mountains veiled in snowy storm haze
  const farAlpineGeo = createAlpineMountainRangeGeometry({
    radius: 196,
    radialDepth: 58,
    baseY: -4,
    maxHeight: 54,
    angleSegments: isSoftwareGl ? 140 : 220,
    slopeSegments: isSoftwareGl ? 14 : 20,
    seedOffset: 4.18,
    snowLine: 0.28,
    mistColor: new THREE.Color('#39568a'),
    rockDark: new THREE.Color('#213257'),
    rockLit: new THREE.Color('#4d689c'),
    snowShadow: new THREE.Color('#809fd2'),
    snowLit: new THREE.Color('#edf4ff'),
    moonDir,
  });
  const farAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(farAlpineGeo, farAlpineMat));

  const midAlpineGeo = createAlpineMountainRangeGeometry({
    radius: 146,
    radialDepth: 42,
    baseY: -5,
    maxHeight: 34,
    angleSegments: isSoftwareGl ? 120 : 180,
    slopeSegments: isSoftwareGl ? 12 : 16,
    seedOffset: 7.05,
    snowLine: 0.34,
    mistColor: new THREE.Color('#3c5b90'),
    rockDark: new THREE.Color('#253961'),
    rockLit: new THREE.Color('#5674a8'),
    snowShadow: new THREE.Color('#8aa9db'),
    snowLit: new THREE.Color('#eaf3ff'),
    moonDir,
  });
  const midAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(midAlpineGeo, midAlpineMat));

  // --- 2. Shared Existing Village Materials Tuned for Blizzard Contrast & Warm Beacon Readability ---
  const sharedMaterials: Record<string, THREE.Material> = {
    stone: new THREE.MeshStandardMaterial({ color: '#7e8694', map: textures.chimneyBrickAlbedo, roughness: 0.92, metalness: 0.03, envMapIntensity: 0.32 }),
    wall0: new THREE.MeshStandardMaterial({ color: '#c4b19b', map: textures.woodAlbedo, roughness: 0.86, metalness: 0.02, envMapIntensity: 0.3 }),
    wall1: new THREE.MeshStandardMaterial({ color: '#b49f8b', map: textures.woodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.3 }),
    wall2: new THREE.MeshStandardMaterial({ color: '#cbb7a2', map: textures.woodAlbedo, roughness: 0.85, metalness: 0.02, envMapIntensity: 0.3 }),
    wall3: new THREE.MeshStandardMaterial({ color: '#a89889', map: textures.woodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.3 }),
    timberTrim: new THREE.MeshStandardMaterial({ color: '#8f7a68', map: textures.fenceWoodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.3 }),
    roofShingle: new THREE.MeshStandardMaterial({ color: '#867e7a', map: textures.roofShingleAlbedo, roughness: 0.9, metalness: 0.02, envMapIntensity: 0.3 }),
    snowRoof: new THREE.MeshStandardMaterial({ color: '#eef5ff', roughness: 0.68, metalness: 0.02, envMapIntensity: 0.45 }),
    snowBank: new THREE.MeshStandardMaterial({ color: '#dceafa', roughness: 0.8, metalness: 0.02, envMapIntensity: 0.4 }),
    snowBankShade: new THREE.MeshStandardMaterial({ color: '#9ebce0', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.34 }),
    chimney: new THREE.MeshStandardMaterial({ color: '#b2988c', map: textures.chimneyBrickAlbedo, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.28 }),
    chimneyPot: new THREE.MeshStandardMaterial({ color: '#9b6046', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.3 }),
    doorWood: new THREE.MeshStandardMaterial({ color: '#8b705a', map: textures.woodAlbedo, roughness: 0.78, metalness: 0.04, envMapIntensity: 0.34 }),
    fenceWood: new THREE.MeshStandardMaterial({ color: '#6b4d38', map: textures.fenceWoodAlbedo, roughness: 0.88, metalness: 0.03, envMapIntensity: 0.3 }),
    trunk: new THREE.MeshStandardMaterial({ color: '#5f3e29', map: textures.barkAlbedo, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.26 }),
    burlapSkirt: new THREE.MeshStandardMaterial({ color: '#a38968', roughness: 0.94, metalness: 0.02, envMapIntensity: 0.24 }),
    pineDecorated: new THREE.MeshStandardMaterial({ color: '#194f30', roughness: 0.82, metalness: 0.03, envMapIntensity: 0.32 }),
    pinePlain: new THREE.MeshStandardMaterial({ color: '#204f3a', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.32 }),
    pineMid: new THREE.MeshStandardMaterial({ color: '#295e44', roughness: 0.84, metalness: 0.02, envMapIntensity: 0.34 }),
    pineDark: new THREE.MeshStandardMaterial({ color: '#183d2c', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.3 }),
    icicle: new THREE.MeshStandardMaterial({ color: '#d4f2ff', roughness: 0.12, metalness: 0.15, envMapIntensity: 0.98 }),
    ornamentRed: new THREE.MeshStandardMaterial({ color: '#de2030', roughness: 0.22, metalness: 0.48, envMapIntensity: 0.9 }),
    ornamentGold: new THREE.MeshStandardMaterial({ color: '#f2c142', roughness: 0.2, metalness: 0.74, envMapIntensity: 0.96 }),
    ironPost: new THREE.MeshStandardMaterial({ color: '#223042', roughness: 0.38, metalness: 0.72, envMapIntensity: 0.7 }),
    // Bright warm glowing cottage windows & storm-beacon street lamps guiding all 3 lanes
    windowPane: new THREE.MeshBasicMaterial({ map: textures.windowPaneAlbedo, color: '#ffea9f' }),
    lanternGlow: new THREE.MeshBasicMaterial({ color: '#ffea92' }),
    lampCone: new THREE.MeshBasicMaterial({
      map: textures.lightBeam,
      color: '#ffcc66',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    lampPool: new THREE.MeshBasicMaterial({
      map: textures.warmGroundPool,
      color: '#ffba48',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
    hatBlack: new THREE.MeshStandardMaterial({ color: '#1d222b', roughness: 0.85, metalness: 0.05 }),
    beanieBlue: new THREE.MeshStandardMaterial({ color: '#2d68a8', roughness: 0.9, metalness: 0.02 }),
    scarfRed: new THREE.MeshStandardMaterial({ color: '#c42430', roughness: 0.88, metalness: 0.02 }),
    scarfGreen: new THREE.MeshStandardMaterial({ color: '#1e6e3e', roughness: 0.88, metalness: 0.02 }),
    carrot: new THREE.MeshStandardMaterial({ color: '#eb6c1e', roughness: 0.72, metalness: 0.02 }),
    coal: new THREE.MeshStandardMaterial({ color: '#161b24', roughness: 0.8, metalness: 0.06 }),
  };

  const twinklePalette = [
    { name: 'Red', bright: '#ff3044', dim: '#6b121b' },
    { name: 'Green', bright: '#2ef26d', dim: '#0f5c2b' },
    { name: 'Blue', bright: '#38aaff', dim: '#134278' },
    { name: 'Gold', bright: '#ffd242', dim: '#7a5612' },
  ];
  const twinkleChannels: TwinkleLightChannel[] = [];
  const twinkleKeys: string[] = [];

  for (let p = 0; p < 3; p++) {
    for (let cIdx = 0; cIdx < twinklePalette.length; cIdx++) {
      const pal = twinklePalette[cIdx];
      const key = `twinkle${pal.name}${p}`;
      const baseColor = new THREE.Color(pal.bright);
      const dimColor = new THREE.Color(pal.dim);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor.clone(),
        emissive: baseColor.clone(),
        emissiveIntensity: 2.0,
        roughness: 0.18,
        metalness: 0.05,
        envMapIntensity: 0.4,
      });
      sharedMaterials[key] = mat;
      twinkleKeys.push(key);
      twinkleChannels.push({
        key,
        material: mat,
        baseColor,
        dimColor,
        speed: 1.45 + ((p * 4 + cIdx) % 5) * 0.38 + p * 0.19,
        phase: (p * 2.31 + cIdx * 1.61) % (Math.PI * 2),
      });
    }
  }

  sharedMaterials.starGold = new THREE.MeshStandardMaterial({
    color: '#ffe26e',
    emissive: new THREE.Color('#ffbf36'),
    emissiveIntensity: 2.0,
    roughness: 0.18,
    metalness: 0.65,
    envMapIntensity: 0.95,
  });

  const fairyGlowColors = [
    new THREE.Color('#ff3d52'),
    new THREE.Color('#30ff80'),
    new THREE.Color('#42b8ff'),
    new THREE.Color('#ffda52'),
  ];

  const fairyGlowShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSprite: { value: textures.fairyGlowSprite },
    },
    vertexShader: `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aSpeed;
      attribute float aPhase;
      uniform float uTime;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        float raw = 0.5 + 0.5 * sin(uTime * aSpeed + aPhase);
        float smoothWave = raw * raw * (3.0 - 2.0 * raw);
        float sparkle = 0.5 + 0.5 * sin(uTime * (aSpeed * 2.07) + aPhase * 1.5);
        vTwinkle = 0.56 + 0.44 * smoothWave + 0.22 * sparkle * smoothWave;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        float pulseScale = 0.82 + 0.42 * smoothWave;
        gl_PointSize = clamp(aSize * pulseScale * (340.0 / dist), 5.0, 52.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uSprite;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        if (tex.a < 0.02) discard;
        vec3 col = mix(vColor, vec3(1.0, 0.97, 0.92), smoothstep(0.55, 0.98, tex.a) * 0.65);
        gl_FragColor = vec4(col * vTwinkle * 1.44, tex.a * min(1.0, vTwinkle));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // --- 3. Continuous Crisp 3-Lane Packed-Snow Road + Outer Blizzard Snowfield ---
  const finishArchCourseZ = LEVEL9_FINISH_DISTANCE + FINISH_ARCH_OFFSET_M;
  const courseEndZ = finishArchCourseZ + 120;

  const l9RoadAlbedo = textures.roadAlbedo.clone();
  l9RoadAlbedo.repeat.set(1, 1);
  l9RoadAlbedo.wrapS = THREE.RepeatWrapping;
  l9RoadAlbedo.wrapT = THREE.RepeatWrapping;
  l9RoadAlbedo.needsUpdate = true;

  const l9RoadBump = textures.roadBump.clone();
  l9RoadBump.repeat.set(1, 1);
  l9RoadBump.wrapS = THREE.RepeatWrapping;
  l9RoadBump.wrapT = THREE.RepeatWrapping;
  l9RoadBump.needsUpdate = true;

  const l9SnowFloorTex = textures.snowBankAlbedo.clone();
  l9SnowFloorTex.repeat.set(1, 1);
  l9SnowFloorTex.wrapS = THREE.RepeatWrapping;
  l9SnowFloorTex.wrapT = THREE.RepeatWrapping;
  l9SnowFloorTex.needsUpdate = true;

  const roadMat = new THREE.MeshStandardMaterial({
    map: l9RoadAlbedo,
    bumpMap: l9RoadBump,
    bumpScale: 0.06,
    roughness: 0.74,
    metalness: 0.02,
    envMapIntensity: 0.4,
  });
  const floorMat = new THREE.MeshStandardMaterial({
    map: l9SnowFloorTex,
    color: '#c3daf2',
    roughness: 0.88,
    metalness: 0.01,
    envMapIntensity: 0.34,
  });

  const roadGeo = buildCurvedRibbonGeometry(-40, courseEndZ, 4.0, 5.85, 0.015, 1, 22);
  const floorGeo = buildCurvedRibbonGeometry(-40, courseEndZ, 8.0, 68, -0.02, 16, 18);
  worldScrollGroup.add(new THREE.Mesh(floorGeo, floorMat));
  worldScrollGroup.add(new THREE.Mesh(roadGeo, roadMat));

  // --- 4. Forest-Exit Transition -> Whiteout Village Run Props ---
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(0.75, 1.05, 1, 7);
  const unitCone = new THREE.ConeGeometry(1, 1, 7);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);
  const unitOct = new THREE.OctahedronGeometry(1, 0);
  const unitLampCone = new THREE.CylinderGeometry(0.18, 1.85, 3.4, 10, 1, true);
  const unitLampPool = new THREE.PlaneGeometry(5.8, 5.8);
  unitLampPool.rotateX(-Math.PI / 2);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-2.85, 0);
  roofShape.lineTo(0, 2.2);
  roofShape.lineTo(2.85, 0);
  roofShape.closePath();
  const baseRoofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: 5.8,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 1,
  });
  baseRoofGeo.center();

  const CHUNK_LEN = 80;
  const chunks: Array<{ group: THREE.Group; zStart: number; zEnd: number }> = [];
  const totalChunks = Math.ceil((courseEndZ + 40) / CHUNK_LEN);

  const hash01 = (n: number): number => {
    const x = Math.sin(n * 173.7 + 509.3) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let c = 0; c < totalChunks; c++) {
    const zStart = -24 + c * CHUNK_LEN;
    const zEnd = zStart + CHUNK_LEN;
    const chunkGroup = new THREE.Group();
    const batcher = new StaticGeometryBatcher();
    for (const [k, mat] of Object.entries(sharedMaterials)) {
      batcher.registerMaterial(k, mat);
    }
    const chunkLights: FairyLightPoint[] = [];

    // 4a. Crisp snowbank lane boundaries along every straightaway & curve
    for (let s = zStart + 2; s < zEnd; s += 4.6) {
      const f = level9RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const wave = Math.sin(s * 0.25 + side * 1.45);
        const latShade = side * (6.36 + wave * 0.14);
        const latTop = side * (6.78 + wave * 0.18);
        const sx = 1.52 + (wave * 0.5 + 0.5) * 0.44;
        const sy = 0.52 + (Math.cos(s * 0.22) * 0.5 + 0.5) * 0.26;
        batcher.add(
          'snowBankShade',
          unitSphere,
          composeMat(
            f.centerX + latShade * f.rightX,
            0.05,
            -s + latShade * f.rightZ,
            0,
            f.yaw,
            0,
            sx * 0.95,
            sy * 0.56,
            2.9,
          ),
        );
        batcher.add(
          'snowBank',
          unitSphere,
          composeMat(
            f.centerX + latTop * f.rightX,
            0.14,
            -s + latTop * f.rightZ,
            0,
            f.yaw,
            0,
            sx,
            sy,
            2.9,
          ),
        );
      }
    }

    // 4b. Rustic wooden fences bordering village cottages (openings at forest exit & town squares)
    const fenceSegLen = 8.0;
    for (let s = zStart + fenceSegLen * 0.5; s < zEnd; s += fenceSegLen) {
      if (s < 56 || Math.abs(s - finishArchCourseZ) < 12) continue;
      const inSquare =
        Math.abs(s - 425) < 26 || Math.abs(s - 1055) < 28 || Math.abs(s - 1445) < 26;
      if (inSquare) continue;
      const f = level9RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        if (Math.floor((s + (side > 0 ? 10 : 22)) / 26) % 3 === 1) continue;
        const lat = side * 7.36;
        _mParent.copy(
          composeMat(
            f.centerX + lat * f.rightX,
            0,
            -s + lat * f.rightZ,
            0,
            f.yaw,
            0,
            1,
            1,
            1,
          ),
        );
        batchSnowFenceSegment(batcher, _mParent, fenceSegLen - 0.18, unitBox);
      }
    }

    // 4c. Frequent warm cast-iron storm lamps every 16m (paired on curves & squares to anchor 3-lane depth)
    for (let s = zStart + 8; s < zEnd; s += 16) {
      if (Math.abs(s - finishArchCourseZ) < 10) continue;
      const f = level9RoadFrameAt(s);
      const isCurve = Math.abs(f.curvature) > 0.001 || Math.abs(f.slopeDxDz) > 0.12;
      const inSquare =
        Math.abs(s - 425) < 34 || Math.abs(s - 1055) < 36 || Math.abs(s - 1445) < 34;
      const pairedHere = isCurve || inSquare || Math.floor(s / 16) % 3 === 0;
      const sides: Array<-1 | 1> = pairedHere
        ? [-1, 1]
        : [Math.floor(s / 16) % 2 === 0 ? 1 : -1];
      for (const side of sides) {
        const lat = side * 7.62;
        const lampYaw = side === -1 ? f.yaw : f.yaw + Math.PI;
        _mParent.copy(
          composeMat(
            f.centerX + lat * f.rightX,
            0,
            -s + lat * f.rightZ,
            0,
            lampYaw,
            0,
            1,
            1,
            1,
          ),
        );
        batchLampPost(
          batcher,
          _mParent,
          unitBox,
          unitCyl,
          unitCone,
          unitLampCone,
          unitLampPool,
          chunkLights,
          s + (side > 0 ? 7 : 0),
        );
      }
    }

    const occupiedProps: Array<{ side: -1 | 1; z: number; radius: number }> = [];
    const isSpotClear = (side: -1 | 1, zPos: number, radius: number): boolean => {
      if (Math.abs(zPos - finishArchCourseZ) < 15) return false;
      return !occupiedProps.some(
        (p) => p.side === side && Math.abs(p.z - zPos) < p.radius + radius,
      );
    };

    // 4d. Warmly lit village cottages emerging past the forest edge (s >= 64m)
    for (let s = zStart + 10; s < zEnd; s += 20) {
      if (s < 64) continue;
      const f = level9RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const isInnerCurve = side * f.curvature > 0.00085;
        if (isInnerCurve) continue;
        const h = hash01(s * 0.47 + side * 19.3);
        if (h > 0.66) continue;
        if (!isSpotClear(side, s, 6.2)) continue;

        const lat = side * (12.0 + hash01(s * 0.79 + side) * 2.8);
        const courtyardYawOffset = (hash01(s * 1.17 + side * 6.3) - 0.5) * 0.34;
        const houseYaw = (side === -1 ? f.yaw : f.yaw + Math.PI) + courtyardYawOffset;
        _mParent.copy(
          composeMat(
            f.centerX + lat * f.rightX,
            0,
            -s + lat * f.rightZ,
            0,
            houseYaw,
            0,
            1,
            1,
            1,
          ),
        );
        batchVillageHouse(
          batcher,
          _mParent,
          Math.floor(s * 0.5 + (side > 0 ? 3 : 1)),
          side,
          unitBox,
          unitCyl,
          unitCone,
          unitSphere,
          baseRoofGeo,
        );
        occupiedProps.push({ side, z: s, radius: 6.2 });
      }
    }

    // 4e. Festive Christmas trees in village squares & cozy cottage yards
    for (let s = zStart + 8; s < zEnd; s += 18) {
      if (s < 85) continue;
      const f = level9RoadFrameAt(s);
      const inSquare =
        Math.abs(s - 425) < 32 ||
        Math.abs(s - 1055) < 36 ||
        Math.abs(s - 1445) < 32 ||
        Math.abs(s - (finishArchCourseZ - 26)) < 26;
      for (const side of [-1, 1] as const) {
        const h = hash01(s * 0.81 + side * 11.7);
        if (!inSquare && h > 0.38) continue;
        if (!isSpotClear(side, s, 3.2)) continue;

        const isInnerCurve = side * f.curvature > 0.00055;
        const lat = side * ((isInnerCurve ? 10.6 : 9.15) + hash01(s + side * 4.5) * 1.5);
        const sc = (inSquare ? 1.06 : 0.94) + hash01(s * 1.39 + side) * 0.26;
        _mParent.copy(
          composeMat(
            f.centerX + lat * f.rightX,
            0,
            -s + lat * f.rightZ,
            0,
            f.yaw + h * 5,
            0,
            sc,
            sc,
            sc,
          ),
        );
        batchChristmasTree(
          batcher,
          _mParent,
          Math.floor(s) + (side > 0 ? 23 : 5),
          unitCyl,
          unitCone,
          unitSphere,
          unitOct,
          twinkleKeys,
          fairyGlowColors,
          chunkLights,
        );
        occupiedProps.push({ side, z: s, radius: 3.2 });
      }
    }

    // 4f. Decorative lighted snowmen strictly OUTSIDE snowbanks & fences (|lat| >= 9.3m, ZERO hitbox!)
    for (let s = zStart + 18; s < zEnd; s += 42) {
      if (s < 96) continue;
      const f = level9RoadFrameAt(s);
      const side: -1 | 1 = Math.floor(s / 42) % 2 === 0 ? -1 : 1;
      if (!isSpotClear(side, s, 2.4)) continue;
      const isInnerCurve = side * f.curvature > 0.0008;
      const lat = side * (isInnerCurve ? 10.5 : 9.35);
      const faceRoadYaw = f.yaw - side * 0.56;
      const sc = 1.0 + hash01(s * 0.53) * 0.14;
      _mParent.copy(
        composeMat(
          f.centerX + lat * f.rightX,
          0.02,
          -s + lat * f.rightZ,
          0,
          faceRoadYaw,
          0,
          sc,
          sc,
          sc,
        ),
      );
      batchDecorativeLightedSnowman(
        batcher,
        _mParent,
        Math.floor(s) + 13,
        Math.floor(s / 42) % 2 === 0,
        unitBox,
        unitCyl,
        unitCone,
        unitSphere,
        twinkleKeys,
        fairyGlowColors,
        chunkLights,
      );
      occupiedProps.push({ side, z: s, radius: 2.4 });
    }

    // 4g. Natural snow-laden pines: dense at forest-exit (0..110m), transitioning into village perimeter groves
    const treeStep = isSoftwareGl ? 9.0 : 7.0;
    for (let s = zStart + 3; s < zEnd; s += treeStep) {
      const f = level9RoadFrameAt(s);
      const forestFactor = level9ForestExitAt(s);
      const nearChance = 0.26 + forestFactor * 0.54;
      const backChance = (isSoftwareGl ? 0.36 : 0.54) + forestFactor * 0.32;

      for (const side of [-1, 1] as const) {
        const h1 = hash01(s * 0.67 + side * 13.7);
        const h2 = hash01(s * 1.29 + side * 6.1);
        const isInnerCurve = side * f.curvature > 0.0006;

        if (isSpotClear(side, s, 2.5) && h1 < nearChance) {
          const lat = side * ((isInnerCurve ? 11.4 : 9.65) + h2 * 4.0);
          const sc = 0.94 + h1 * 0.56;
          _mParent.copy(
            composeMat(
              f.centerX + lat * f.rightX,
              0,
              -s + lat * f.rightZ,
              0,
              s * 0.9 + side,
              0,
              sc,
              sc * (0.94 + h2 * 0.18),
              sc,
            ),
          );
          batchNaturalPineTree(batcher, _mParent, Math.floor(s) + side, unitCyl, unitCone, unitSphere);
        }

        if (h2 < backChance) {
          const latBack = side * (18.6 + h1 * 12.2);
          const scBack = 1.25 + h2 * 0.65;
          _mParent.copy(
            composeMat(
              f.centerX + latBack * f.rightX,
              0,
              -s + latBack * f.rightZ,
              0,
              s * 1.4 + side,
              0,
              scBack,
              scBack * 1.06,
              scBack,
            ),
          );
          batchNaturalPineTree(
            batcher,
            _mParent,
            Math.floor(s) + 11 + side,
            unitCyl,
            unitCone,
            unitSphere,
          );
        }
      }
    }

    chunkGroup.add(batcher.buildGroup());
    const fairyPoints = buildFairyGlowPoints(chunkLights, fairyGlowShaderMat);
    if (fairyPoints) {
      chunkGroup.add(fairyPoints);
    }

    chunkGroup.visible = false;
    worldScrollGroup.add(chunkGroup);
    chunks.push({ group: chunkGroup, zStart, zEnd });
  }

  unitBox.dispose();
  unitCyl.dispose();
  unitCone.dispose();
  unitSphere.dispose();
  unitOct.dispose();
  unitLampCone.dispose();
  unitLampPool.dispose();
  baseRoofGeo.dispose();

  // --- 5. Peripheral / Overhead Storm Snow Streaks (keeps center track & hazards unobstructed!) ---
  const blizzardCount = isSoftwareGl ? 240 : 420;
  const blizzardGeo = new THREE.SphereGeometry(0.055, 5, 4);
  const blizzardMat = new THREE.MeshBasicMaterial({
    color: '#edf5ff',
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: false,
  });
  const blizzardMesh = new THREE.InstancedMesh(blizzardGeo, blizzardMat, blizzardCount);
  blizzardMesh.frustumCulled = false;

  const bPos = new Float32Array(blizzardCount * 3);
  const bVel = new Float32Array(blizzardCount * 3);
  const bScale = new Float32Array(blizzardCount);

  const respawnBlizzardFlake = (idx: number, randomZ: boolean) => {
    // Strictly favor outer roadside wings (|x| >= 5.1m) or upper canopy (y >= 4.25m)
    // so central camera-to-track hazard sightline stays crystal clear.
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

  // --- 6. Level 9 Course Entities (STRICTLY Existing 5 Level 1 Obstacles + Gifts Along the Storm Road!) ---
  const curvedEntities = createCourseEntities(entityTextures, {
    hideFinishArch: true,
    curveFrameAt: (z) => level9RoadFrameAt(z),
  });
  worldScrollGroup.add(curvedEntities.root);

  // --- 7. Existing North Pole "NETLIFY" Wooden Finish Arch at End of Whiteout Village Run ---
  let archDisposed = false;
  let archReady = false;
  let archTexture: THREE.CanvasTexture | null = null;

  const archFaceMat = new THREE.MeshBasicMaterial({
    color: '#f5f2ff',
    transparent: true,
    alphaTest: 0.28,
    depthWrite: true,
    side: THREE.FrontSide,
    fog: true,
  });
  const archGlowMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#ffe094',
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
  });
  const archShadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    fog: true,
  });

  const archPlaneGeo = new THREE.PlaneGeometry(1, 1);
  const archCorePillarGeo = new THREE.CylinderGeometry(0.22, 0.25, 1, 8);
  const archCoreBeamGeo = new THREE.CylinderGeometry(0.18, 0.18, 1, 8);
  const archSnowMoundGeo = new THREE.SphereGeometry(1.15, 10, 7);
  const archShadowGeo = new THREE.PlaneGeometry(3.4, 2.2);

  const finishArchGroup = new THREE.Group();
  finishArchGroup.visible = false;
  const finishFrame = level9RoadFrameAt(finishArchCourseZ);
  finishArchGroup.position.set(finishFrame.centerX, 0, -finishArchCourseZ);
  finishArchGroup.rotation.y = finishFrame.yaw;

  const archFront = new THREE.Mesh(archPlaneGeo, archFaceMat);
  const archBack = new THREE.Mesh(archPlaneGeo, archFaceMat);
  archBack.rotation.y = Math.PI;
  const archLeftCore = new THREE.Mesh(archCorePillarGeo, sharedMaterials.trunk);
  const archRightCore = new THREE.Mesh(archCorePillarGeo, sharedMaterials.trunk);
  const archTopCore = new THREE.Mesh(archCoreBeamGeo, sharedMaterials.trunk);
  archTopCore.rotation.z = Math.PI / 2;
  const archLeftSnow = new THREE.Mesh(archSnowMoundGeo, sharedMaterials.snowRoof);
  archLeftSnow.scale.set(1.15, 0.34, 0.85);
  const archRightSnow = new THREE.Mesh(archSnowMoundGeo, sharedMaterials.snowRoof);
  archRightSnow.scale.set(1.15, 0.34, 0.85);
  const archLeftShadow = new THREE.Mesh(archShadowGeo, archShadowMat);
  archLeftShadow.rotation.x = -Math.PI / 2;
  archLeftShadow.position.y = 0.03;
  const archRightShadow = new THREE.Mesh(archShadowGeo, archShadowMat);
  archRightShadow.rotation.x = -Math.PI / 2;
  archRightShadow.position.y = 0.03;

  const archGlowSprites: THREE.Sprite[] = [];
  for (let g = 0; g < 3; g++) {
    const sp = new THREE.Sprite(archGlowMat);
    sp.userData.phase = g * 1.4 + 0.6;
    finishArchGroup.add(sp);
    archGlowSprites.push(sp);
  }
  finishArchGroup.add(
    archFront,
    archBack,
    archLeftCore,
    archRightCore,
    archTopCore,
    archLeftSnow,
    archRightSnow,
    archLeftShadow,
    archRightShadow,
  );
  worldScrollGroup.add(finishArchGroup);

  if (typeof Image !== 'undefined' && typeof document !== 'undefined') {
    const archImg = new Image();
    archImg.crossOrigin = 'anonymous';
    archImg.onload = () => {
      if (archDisposed) return;
      const srcW = archImg.naturalWidth || archImg.width;
      const srcH = archImg.naturalHeight || archImg.height;
      if (srcW <= 0 || srcH <= 0) return;

      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = srcW;
      srcCanvas.height = srcH;
      const srcCtx = srcCanvas.getContext('2d');
      if (!srcCtx) return;
      srcCtx.drawImage(archImg, 0, 0, srcW, srcH);

      const imgData = srcCtx.getImageData(0, 0, srcW, srcH);
      const bounds = chromaKeyMagentaRgba(imgData.data, srcW, srcH);
      srcCtx.putImageData(imgData, 0, 0);

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = bounds.width;
      cropCanvas.height = bounds.height;
      const cropCtx = cropCanvas.getContext('2d');
      if (!cropCtx) return;
      cropCtx.drawImage(
        srcCanvas,
        bounds.minX,
        bounds.minY,
        bounds.width,
        bounds.height,
        0,
        0,
        bounds.width,
        bounds.height,
      );

      const tex = new THREE.CanvasTexture(cropCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = isSoftwareGl ? 1 : 4;
      tex.needsUpdate = true;

      archTexture = tex;
      archFaceMat.map = tex;
      archFaceMat.needsUpdate = true;

      const aspect = bounds.width / Math.max(1, bounds.height);
      const innerSpanRatio = Math.max(0.42, bounds.innerRightRatio - bounds.innerLeftRatio);
      const worldW = THREE.MathUtils.clamp(9.7 / innerSpanRatio, 14.8, 16.4);
      const worldH = worldW / aspect;
      const leftX = (bounds.pillarLeftCenterRatio - 0.5) * worldW;
      const rightX = (bounds.pillarRightCenterRatio - 0.5) * worldW;
      const pillarH = worldH * 0.72;
      const beamY = worldH * 0.81;
      const beamSpan = Math.max(4, Math.abs(rightX - leftX) + 1.4);

      archFront.scale.set(worldW, worldH, 1);
      archFront.position.set(0, worldH * 0.5 - 0.06, 0.22);
      archBack.scale.set(worldW, worldH, 1);
      archBack.position.set(0, worldH * 0.5 - 0.06, -0.22);
      archLeftCore.scale.set(1, pillarH, 1);
      archLeftCore.position.set(leftX, pillarH * 0.5, 0);
      archRightCore.scale.set(1, pillarH, 1);
      archRightCore.position.set(rightX, pillarH * 0.5, 0);
      archTopCore.scale.set(1, beamSpan, 1);
      archTopCore.position.set((leftX + rightX) * 0.5, beamY, 0);
      archLeftSnow.position.set(leftX, 0.04, 0);
      archRightSnow.position.set(rightX, 0.04, 0);
      archLeftShadow.position.set(leftX, 0.03, 0);
      archRightShadow.position.set(rightX, 0.03, 0);

      archGlowSprites[0].position.set(leftX * 0.96, worldH * 0.67, 0.34);
      archGlowSprites[0].scale.set(2.4, 2.4, 1);
      archGlowSprites[1].position.set(0, worldH * 0.77, 0.36);
      archGlowSprites[1].scale.set(2.9, 2.9, 1);
      archGlowSprites[2].position.set(rightX * 0.96, worldH * 0.67, 0.34);
      archGlowSprites[2].scale.set(2.4, 2.4, 1);

      archReady = true;
    };
    archImg.src = ARCH_IMAGE_URL;
  }

  const syncCourse = (course: CourseItem[]) => {
    curvedEntities.syncCourse(course);
  };

  const markResolved = (itemId: number) => {
    curvedEntities.markResolved(itemId);
  };

  const update = (distance: number, elapsedSec: number, dt: number) => {
    const frame = level9RoadFrameAt(distance);

    worldScrollGroup.position.set(-frame.centerX, 0, distance);
    curveAlignGroup.rotation.y = -frame.yaw;
    skyBackdropGroup.rotation.y = -frame.yaw;

    const moonBreath = 1 + Math.sin(elapsedSec * 0.85) * 0.035;
    moonInnerHalo.scale.set(70 * moonBreath, 70 * moonBreath, 1);
    moonOuterHalo.scale.set(
      145 * (1 + Math.sin(elapsedSec * 0.55 + 1.4) * 0.04),
      145 * (1 + Math.sin(elapsedSec * 0.55 + 1.4) * 0.04),
      1,
    );

    for (let i = 0; i < driftingClouds.length; i++) {
      const c = driftingClouds[i];
      c.sprite.position.x = c.baseX + Math.sin(elapsedSec * c.speed + c.phase) * c.amp;
      c.sprite.position.y = c.baseY + Math.cos(elapsedSec * c.speed * 0.7 + c.phase) * 0.8;
    }

    // Update peripheral blizzard streak instances while keeping central 3-lane track clear
    const stepDt = Math.min(0.05, Math.max(0.004, dt));
    const windGust = Math.sin(elapsedSec * 0.85) * 1.4 + 0.8;
    for (let i = 0; i < blizzardCount; i++) {
      let x = bPos[i * 3] + (bVel[i * 3] + windGust) * stepDt;
      let y = bPos[i * 3 + 1] + bVel[i * 3 + 1] * stepDt;
      let z = bPos[i * 3 + 2] + bVel[i * 3 + 2] * stepDt;

      // Wrap around cleanly while skipping the center low obstacle sightline corridor
      if (z > 10 || y < 0.1 || x > 22) {
        respawnBlizzardFlake(i, false);
        x = bPos[i * 3];
        y = bPos[i * 3 + 1];
        z = bPos[i * 3 + 2];
      } else if (Math.abs(x) < 5.0 && y < 4.1) {
        // Gently skirt central lane cone so players never lose hazard silhouettes
        x = x >= 0 ? 5.15 : -5.15;
      }

      bPos[i * 3] = x;
      bPos[i * 3 + 1] = y;
      bPos[i * 3 + 2] = z;

      const s = bScale[i];
      // Elongated wind-swept blizzard streak along diagonal drift
      _mLocal.copy(composeMat(x, y, z, -0.18, 0, -0.34, s * 2.2, s * 0.8, s * 2.8));
      blizzardMesh.setMatrixAt(i, _mLocal);
    }
    blizzardMesh.instanceMatrix.needsUpdate = true;

    fairyGlowShaderMat.uniforms.uTime.value = elapsedSec;
    for (let i = 0; i < twinkleChannels.length; i++) {
      const ch = twinkleChannels[i];
      const raw = 0.5 + 0.5 * Math.sin(elapsedSec * ch.speed + ch.phase);
      const wave = raw * raw * (3 - 2 * raw);
      ch.material.emissiveIntensity = 0.65 + wave * 3.1;
      ch.material.color.lerpColors(ch.dimColor, ch.baseColor, 0.36 + wave * 0.64);
    }

    const visMin = distance - 28;
    const visMax = distance + 168;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      ch.group.visible = ch.zEnd >= visMin && ch.zStart <= visMax;
    }

    curvedEntities.update(distance, elapsedSec, dt);

    const archRelZ = distance - finishArchCourseZ;
    finishArchGroup.visible = archReady && archRelZ > -155 && archRelZ < 24;
    if (finishArchGroup.visible) {
      for (let g = 0; g < archGlowSprites.length; g++) {
        const sp = archGlowSprites[g];
        const baseS = g === 1 ? 2.9 : 2.4;
        const pulse =
          0.92 + 0.16 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.4 + (sp.userData.phase as number)));
        sp.scale.set(baseS * pulse, baseS * pulse, 1);
      }
    }
  };

  const dispose = () => {
    archDisposed = true;
    curvedEntities.dispose();
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints) {
        (obj as THREE.Mesh).geometry?.dispose();
      }
    });
    archTexture?.dispose();
    archFaceMat.dispose();
    archGlowMat.dispose();
    archShadowMat.dispose();
    horizonGlowMat.dispose();
    blizzardGeo.dispose();
    blizzardMat.dispose();
    l9RoadAlbedo.dispose();
    l9RoadBump.dispose();
    l9SnowFloorTex.dispose();
    roadMat.dispose();
    floorMat.dispose();
    skyMat.dispose();
    moonOuterHaloMat.dispose();
    moonInnerHaloMat.dispose();
    moonDiscMat.dispose();
    farAlpineMat.dispose();
    midAlpineMat.dispose();
    fairyGlowShaderMat.dispose();
    for (const cMat of cloudMats) cMat.dispose();
    for (const mat of Object.values(sharedMaterials)) mat.dispose();
  };

  return { root, syncCourse, markResolved, update, dispose };
}
