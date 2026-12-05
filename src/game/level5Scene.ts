import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CourseItem } from '../shared/gameCore';
import { LEVEL5_FINISH_DISTANCE, level5RoadFrameAt } from '../shared/level5Core';
import { FINISH_ARCH_OFFSET_M, chromaKeyMagentaRgba } from './archKeying';
import { type EntityTextureInputs, createCourseEntities } from './entities';
import type { ProceduralTexturePack } from './textures';

const ARCH_IMAGE_URL = '/assets/aistudio/north-pole-arch-netlify-embossed_2d04656e.jpg';

export interface Level5SceneController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (distance: number, landingY: number, elapsedSec: number, dt: number) => void;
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
      ridgeSample(theta, 4.0, seedOffset + 0.52, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.3, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.1, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.9, 1.8) * 0.09 +
      ridgeSample(theta, 53.0, seedOffset * 4.7 + 1.5, 1.6) * 0.05;

    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.46, 0.21, 0.56) +
      sharpPeak(dF, -0.28, 0.12, 0.30) +
      sharpPeak(dF, -0.08, 0.14, 0.24) +
      sharpPeak(dF, 0.14, 0.16, 0.26) +
      sharpPeak(dF, 0.40, 0.21, 0.54) +
      sharpPeak(dF, 0.58, 0.14, 0.32) +
      sharpPeak(dF, -0.72, 0.22, 0.42) +
      sharpPeak(dF, 0.74, 0.22, 0.40);

    // Keep an open scenic alpine saddle beneath the glowing full moon (~dF = -0.18)
    const moonSaddle = Math.exp(-Math.pow((dF + 0.18) / 0.12, 2)) * 0.20;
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
      Math.cos(pz * 0.095 - px * 0.06 + seedOffset * 1.7) * 0.10;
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

    const mistBlend = Math.pow(1.0 - Math.min(1, hNorm / 0.30), 1.9);
    finalCol.lerp(mistColor, mistBlend * 0.84);

    colors[idx * 3] = finalCol.r;
    colors[idx * 3 + 1] = finalCol.g;
    colors[idx * 3 + 2] = finalCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Builds a continuous curved flat ribbon mesh sweeping smoothly along level5RoadFrameAt(z).
 * Keeps all 3 snowy lanes crisp and distortion-free through every wide S-bend!
 */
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
    const f = level5RoadFrameAt(z);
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

/**
 * Reuses Level 1's iconic snow-covered North Pole timber cottage geometry & materials.
 */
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

  // Stone foundation + snow drift + perimeter timber sill
  pushPart('stone', unitBox, composeMat(0, 0.21, 0, 0, 0, 0, width + 0.34, 0.42, depth + 0.34));
  pushPart('snowBank', unitBox, composeMat(0, 0.11, 0, 0, 0, 0, width + 0.96, 0.22, depth + 0.96));
  pushPart('timberTrim', unitBox, composeMat(0, 0.48, 0, 0, 0, 0, width + 0.56, 0.22, depth + 0.56));
  pushPart('snowRoof', unitBox, composeMat(0, 0.62, 0, 0, 0, 0, width + 0.52, 0.09, depth + 0.52));

  // Main timber plank walls & corner posts
  const wallBaseY = 0.58;
  pushPart(wallKey, unitBox, composeMat(0, wallBaseY + height / 2, 0, 0, 0, 0, width, height, depth));
  pushPart(
    'timberTrim',
    unitBox,
    composeMat(0, wallBaseY + height - 0.06, 0, 0, 0, 0, width + 0.24, 0.20, depth + 0.24),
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

  // Steep pitched roof with exposed weathered cedar shingle underlay & thick sculpted snow roof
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
    composeMat(0, roofY + 0.10, 0, 0, 0, 0, roofScaleX * 0.985, roofScaleY * 0.96, roofScaleZ * 1.01),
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
          0.20,
        ),
      );
    }
  }

  // Front cross-gable dormer with glowing attic window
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
        0.20,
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
  pushPart('snowRoof', unitBox, composeMat(atticWinX + 0.10, atticWinY - 0.39, 0, 0, 0, 0, 0.20, 0.07, 0.96));

  // Covered rustic front porch facing the curved North Pole road
  const frontWallX = width / 2;
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, wallBaseY + 1.04, 0, 0, 0, 0, 0.20, 2.08, 1.24));
  pushPart('doorWood', unitBox, composeMat(frontWallX + 0.07, wallBaseY + 1.00, 0, 0, 0, 0, 0.16, 1.94, 0.98));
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
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.80, pMidY + 0.18, pMidZ, pz * porchSlopeAng, 0, 0, 1.72, 0.22, porchSlopeLen * 1.02));
  }

  // Tall glowing 6-pane front & gable cottage windows
  const frontWinY = wallBaseY + height * 0.49;
  for (const wz of [-depth * 0.32, depth * 0.32]) {
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, frontWinY, wz, 0, 0, 0, 0.18, 1.54, 1.18));
    pushPart('windowPane', unitBox, composeMat(frontWallX + 0.08, frontWinY, wz, 0, 0, 0, 0.14, 1.34, 0.96));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.18, frontWinY - 0.68, wz, 0, 0, 0, 0.26, 0.11, 1.26));
  }
  for (const sideZ of [-1, 1]) {
    const sideWinX = width * 0.26;
    const wz = sideZ * (depth / 2 + 0.04);
    pushPart('timberTrim', unitBox, composeMat(sideWinX, frontWinY, wz, 0, 0, 0, 1.06, 1.50, 0.18));
    pushPart('windowPane', unitBox, composeMat(sideWinX, frontWinY, wz + sideZ * 0.04, 0, 0, 0, 0.86, 1.30, 0.14));
  }

  // Exterior stepped brick fireplace chimney
  const towardPlayerZ = roadSide === -1 ? 1 : -1;
  const chimneySideZ = variant % 4 === 3 ? -towardPlayerZ : towardPlayerZ;
  const cz = chimneySideZ * (depth / 2 + 0.28);
  const cx = -width * 0.08;
  const chimneyTopY = eaveY + roofPeak + 0.85;
  pushPart('chimney', unitBox, composeMat(cx, 1.05, cz + chimneySideZ * 0.24, 0, 0, 0, 1.62, 2.10, 1.08));
  pushPart('snowRoof', unitBox, composeMat(cx, 2.16, cz + chimneySideZ * 0.28, 0, 0, 0, 1.56, 0.24, 0.98));
  pushPart('chimney', unitBox, composeMat(cx, chimneyTopY * 0.5 + 0.32, cz, 0, 0, 0, 0.96, chimneyTopY - 0.2, 0.88));
  pushPart('stone', unitBox, composeMat(cx, chimneyTopY + 0.26, cz, 0, 0, 0, 1.18, 0.24, 1.10));
  pushPart('snowRoof', unitBox, composeMat(cx, chimneyTopY + 0.42, cz, 0, 0, 0, 1.16, 0.14, 1.08));
  for (const potOff of [-0.22, 0.22]) {
    pushPart('chimneyPot', unitCyl, composeMat(cx + potOff, chimneyTopY + 0.62, cz, 0, 0, 0, 0.13, 0.34, 0.13));
  }

  // Glistening icicles along front eaves
  for (const iz of [-depth * 0.34, -depth * 0.26, depth * 0.26, depth * 0.34]) {
    pushPart('icicle', unitCone, composeMat(width / 2 + 0.74, eaveY - 0.16, iz, Math.PI, 0, 0, 0.045, 0.32, 0.045));
  }
}

/**
 * Reuses Level 1's natural snow-laden alpine pine tree.
 */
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
          composeMat(bx * 1.12, tier.y - tier.h * 0.04, bz * 1.12, 0, ang, 0, tier.r * 0.32, 0.14, tier.r * 0.28),
        );
      }
    }
  });
  pushPart('snowRoof', unitSphere, composeMat(0, 4.94, 0, 0, 0, 0, 0.18, 0.16, 0.18));
}

/**
 * Reuses Level 1's festive decorated Christmas tree with twinkling fairy lights & golden star topper.
 */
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

  pushPart('burlapSkirt', unitCone, composeMat(0, 0.18, 0, 0, 0, 0, 0.80, 0.38, 0.80));
  pushPart('trunk', unitCyl, composeMat(0, 0.76, 0, 0, 0, 0, 0.20, 1.38, 0.20));

  const tiers = [
    { y: 1.44, r: 1.50, h: 1.44, branches: 5, bulbs: 14, ornaments: 4 },
    { y: 2.26, r: 1.22, h: 1.34, branches: 5, bulbs: 12, ornaments: 4 },
    { y: 3.02, r: 0.94, h: 1.22, branches: 4, bulbs: 9, ornaments: 3 },
    { y: 3.70, r: 0.64, h: 1.04, branches: 3, bulbs: 6, ornaments: 2 },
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
          tier.r * 0.30,
          tier.r * 0.78,
          tier.r * 0.30,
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
        size: 1.55 + ((bulbSeq * 17) % 5) * 0.16,
        speed: 1.75 + ((bulbSeq * 13 + idx * 7) % 9) * 0.28,
        phase: (bulbSeq * 2.39996 + treeSeed * 1.17) % (Math.PI * 2),
      });
    }
  });

  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, 0, 0, 0.29, 0.34, 0.15));
  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, Math.PI / 2, 0, 0.29, 0.34, 0.15));
  const starPos = new THREE.Vector3(0, 4.44, 0).applyMatrix4(treeMatrix);
  outFairyLights.push({
    pos: starPos,
    color: new THREE.Color('#ffe06b'),
    size: 3.0,
    speed: 2.3,
    phase: treeSeed * 1.45,
  });
}

/**
 * Reuses Level 1's cast-iron North Pole street lamp + warm light cone & snow glow pool.
 */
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
  pushPart('lanternGlow', unitCyl, composeMat(0.68, 3.42, 0, 0, 0, 0, 0.20, 0.50, 0.20));
  pushPart('ironPost', unitCone, composeMat(0.68, 3.76, 0, 0, 0, 0, 0.30, 0.24, 0.30));
  pushPart('snowRoof', unitCone, composeMat(0.68, 3.86, 0, 0, 0, 0, 0.22, 0.14, 0.22));

  // Warm lantern light cone + snow glow pool (zero dynamic PointLights!)
  pushPart('lampCone', unitLampCone, composeMat(0.68, 1.72, 0));
  pushPart('lampPool', unitLampPool, composeMat(0.68, 0.04, 0));

  const lanternWorld = new THREE.Vector3(0.68, 3.42, 0).applyMatrix4(lampMatrix);
  outFairyLights.push({
    pos: lanternWorld,
    color: new THREE.Color('#ffd373'),
    size: 3.4,
    speed: 1.4,
    phase: lampSeed * 1.1,
  });
}

/**
 * Reuses Level 1's 3-rail snow-topped wooden fence, cleanly aligned parallel to the curved road shoulder.
 */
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

/**
 * Decorative lighted roadside snowman (strictly OUTSIDE fences/snowbanks, |lat| >= 9.1m, ZERO hitbox!).
 * Wrapped in twinkling multicolored fairy lights + festive top hat/beanie so it reads unmistakably
 * as joyful village decor and NEVER confuses players with on-road Level 1 snowman hazards.
 */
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

  // Three plump snowballs
  pushPart('snowRoof', unitSphere, composeMat(0, 0.68, 0, 0, 0, 0, 0.72, 0.68, 0.72));
  pushPart('snowRoof', unitSphere, composeMat(0, 1.50, 0, 0, 0, 0, 0.54, 0.52, 0.54));
  pushPart('snowRoof', unitSphere, composeMat(0, 2.16, 0, 0, 0, 0, 0.37, 0.36, 0.37));

  // Cheerful waving twig arms
  pushPart('trunk', unitCyl, composeMat(-0.68, 1.72, 0, 0, 0, 0.78, 0.05, 0.96, 0.05));
  pushPart('trunk', unitCyl, composeMat(0.68, 1.72, 0, 0, 0, -0.78, 0.05, 0.96, 0.05));

  // Carrot nose, coal eyes & buttons
  pushPart('carrot', unitCone, composeMat(0, 2.15, 0.44, Math.PI / 2, 0, 0, 0.065, 0.28, 0.065));
  pushPart('coal', unitSphere, composeMat(-0.12, 2.24, 0.33, 0, 0, 0, 0.045, 0.045, 0.045));
  pushPart('coal', unitSphere, composeMat(0.12, 2.24, 0.33, 0, 0, 0, 0.045, 0.045, 0.045));
  pushPart('coal', unitSphere, composeMat(0, 1.62, 0.51, 0, 0, 0, 0.05, 0.05, 0.05));
  pushPart('coal', unitSphere, composeMat(0, 1.38, 0.52, 0, 0, 0, 0.05, 0.05, 0.05));

  if (playful) {
    // Cozy blue knitted beanie + red scarf
    pushPart('beanieBlue', unitSphere, composeMat(0, 2.40, 0, 0, 0, 0, 0.37, 0.32, 0.37));
    pushPart('beanieBlue', unitSphere, composeMat(0, 2.74, 0, 0, 0, 0, 0.12, 0.12, 0.12));
    pushPart('scarfRed', unitCyl, composeMat(0, 1.88, 0, 0, 0, 0, 0.42, 0.16, 0.42));
    pushPart('scarfRed', unitBox, composeMat(0.22, 1.62, 0.40, 0.14, 0, -0.1, 0.16, 0.46, 0.08));
  } else {
    // Classic black top hat with crimson band + emerald scarf
    pushPart('hatBlack', unitCyl, composeMat(0, 2.46, 0, 0, 0, 0, 0.50, 0.07, 0.50));
    pushPart('scarfRed', unitCyl, composeMat(0, 2.55, 0, 0, 0, 0, 0.32, 0.12, 0.32));
    pushPart('hatBlack', unitCyl, composeMat(0, 2.78, 0, 0, 0, 0, 0.31, 0.46, 0.31));
    pushPart('scarfGreen', unitCyl, composeMat(0, 1.88, 0, 0, 0, 0, 0.42, 0.16, 0.42));
    pushPart('scarfGreen', unitBox, composeMat(0.22, 1.62, 0.40, 0.14, 0, -0.1, 0.16, 0.46, 0.08));
  }

  // Sparkling multicolored fairy-light garland wrapped around lower & middle snowballs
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
        size: 1.35,
        speed: 2.0 + (bSeq % 6) * 0.3,
        phase: (bSeq * 1.93) % (Math.PI * 2),
      });
    }
  }
}

export function createLevel5Scene(
  textures: ProceduralTexturePack,
  entityTextures: EntityTextureInputs,
  isSoftwareGl: boolean,
): Level5SceneController {
  const root = new THREE.Group();

  // Distant sky, moon, clouds & 360° snow-capped alpine mountains rotate smoothly with road heading
  const skyBackdropGroup = new THREE.Group();
  root.add(skyBackdropGroup);

  // Tangent-aligned container keeps Santa & camera cleanly facing -Z with ZERO involuntary drift
  const curveAlignGroup = new THREE.Group();
  root.add(curveAlignGroup);
  const worldScrollGroup = new THREE.Group();
  curveAlignGroup.add(worldScrollGroup);

  // --- 1. Christmas Eve Twilight Sky, Twinkling Stars, Moon, Clouds & Dual-Layer Alpine Mountains ---
  const skyGeo = new THREE.SphereGeometry(285, 32, 20);
  const skyMat = new THREE.MeshBasicMaterial({
    map: textures.skyTexture,
    color: '#ebe2ff', // Subtle festive indigo-twilight atmosphere variation (no new image!)
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(skyGeo, skyMat));

  // Luminous full moon placed slightly left-of-center above the valley pass for fresh Level 5 framing
  const moonPos = new THREE.Vector3(-44, 58, -236);
  const moonDir = moonPos.clone().normalize();

  const moonOuterHaloMat = new THREE.SpriteMaterial({
    map: textures.fairyGlowSprite,
    color: '#9ecaff',
    transparent: true,
    opacity: 0.34,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonOuterHalo = new THREE.Sprite(moonOuterHaloMat);
  moonOuterHalo.position.copy(moonPos);
  moonOuterHalo.scale.set(130, 130, 1);
  skyBackdropGroup.add(moonOuterHalo);

  const moonInnerHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#fff1cc',
    transparent: true,
    opacity: 0.52,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonInnerHalo = new THREE.Sprite(moonInnerHaloMat);
  moonInnerHalo.position.copy(moonPos);
  moonInnerHalo.scale.set(60, 60, 1);
  skyBackdropGroup.add(moonInnerHalo);

  const moonDiscMat = new THREE.SpriteMaterial({
    map: textures.moonTexture,
    color: '#ffffff',
    transparent: true,
    opacity: 0.99,
    fog: false,
    depthWrite: false,
  });
  const moonDisc = new THREE.Sprite(moonDiscMat);
  moonDisc.position.copy(moonPos).add(new THREE.Vector3(0, 0, 2));
  moonDisc.scale.set(27, 27, 1);
  skyBackdropGroup.add(moonDisc);

  // Drifting moonlit Christmas clouds (reusing textures.cloudTexture)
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
    { x: -68, y: 50, z: -224, sx: 78, sy: 30, color: '#edf6ff', opacity: 0.70, speed: 0.04, amp: 10, phase: 0.4 },
    { x: -24, y: 46, z: -222, sx: 64, sy: 22, color: '#fff3db', opacity: 0.56, speed: 0.046, amp: 8, phase: 2.6 },
    { x: 46, y: 58, z: -226, sx: 92, sy: 34, color: '#bcd6f5', opacity: 0.68, speed: 0.034, amp: 12, phase: 1.1 },
    { x: 102, y: 52, z: -224, sx: 86, sy: 31, color: '#a2c4ec', opacity: 0.64, speed: 0.032, amp: 11, phase: 3.4 },
    { x: -118, y: 48, z: -222, sx: 88, sy: 30, color: '#9abde8', opacity: 0.62, speed: 0.036, amp: 11, phase: 4.5 },
    { x: 8, y: 36, z: -216, sx: 82, sy: 22, color: '#aecdf2', opacity: 0.50, speed: 0.029, amp: 13, phase: 1.9 },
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

  // Dual-layer realistic 360° snow-capped alpine mountains
  const farAlpineGeo = createAlpineMountainRangeGeometry({
    radius: 196,
    radialDepth: 58,
    baseY: -4,
    maxHeight: 54,
    angleSegments: isSoftwareGl ? 140 : 220,
    slopeSegments: isSoftwareGl ? 14 : 20,
    seedOffset: 2.45,
    snowLine: 0.35,
    mistColor: new THREE.Color('#1f3b66'),
    rockDark: new THREE.Color('#13213a'),
    rockLit: new THREE.Color('#34507a'),
    snowShadow: new THREE.Color('#668cb8'),
    snowLit: new THREE.Color('#f2f8ff'),
    moonDir,
  });
  const farAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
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
    seedOffset: 5.15,
    snowLine: 0.42,
    mistColor: new THREE.Color('#22416e'),
    rockDark: new THREE.Color('#172946'),
    rockLit: new THREE.Color('#3c5b86'),
    snowShadow: new THREE.Color('#7398c2'),
    snowLit: new THREE.Color('#e6f2ff'),
    moonDir,
  });
  const midAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(midAlpineGeo, midAlpineMat));

  // --- 2. Shared Level 1 Village Materials & Twinkling Fairy-Light Channels ---
  const sharedMaterials: Record<string, THREE.Material> = {
    stone: new THREE.MeshStandardMaterial({ color: '#7e838a', map: textures.chimneyBrickAlbedo, roughness: 0.92, metalness: 0.03, envMapIntensity: 0.3 }),
    wall0: new THREE.MeshStandardMaterial({ color: '#c4b19d', map: textures.woodAlbedo, roughness: 0.86, metalness: 0.02, envMapIntensity: 0.28 }),
    wall1: new THREE.MeshStandardMaterial({ color: '#b4a08c', map: textures.woodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    wall2: new THREE.MeshStandardMaterial({ color: '#ccb8a2', map: textures.woodAlbedo, roughness: 0.85, metalness: 0.02, envMapIntensity: 0.28 }),
    wall3: new THREE.MeshStandardMaterial({ color: '#a89786', map: textures.woodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    timberTrim: new THREE.MeshStandardMaterial({ color: '#8f7b68', map: textures.fenceWoodAlbedo, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    roofShingle: new THREE.MeshStandardMaterial({ color: '#8a827b', map: textures.roofShingleAlbedo, roughness: 0.9, metalness: 0.02, envMapIntensity: 0.28 }),
    snowRoof: new THREE.MeshStandardMaterial({ color: '#f1f8ff', roughness: 0.66, metalness: 0.02, envMapIntensity: 0.45 }),
    snowBank: new THREE.MeshStandardMaterial({ color: '#e4f0fc', roughness: 0.78, metalness: 0.02, envMapIntensity: 0.42 }),
    snowBankShade: new THREE.MeshStandardMaterial({ color: '#b4cee6', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.34 }),
    chimney: new THREE.MeshStandardMaterial({ color: '#b59c8e', map: textures.chimneyBrickAlbedo, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.26 }),
    chimneyPot: new THREE.MeshStandardMaterial({ color: '#9c6248', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.28 }),
    doorWood: new THREE.MeshStandardMaterial({ color: '#8d725b', map: textures.woodAlbedo, roughness: 0.78, metalness: 0.04, envMapIntensity: 0.32 }),
    fenceWood: new THREE.MeshStandardMaterial({ color: '#6b4d38', map: textures.fenceWoodAlbedo, roughness: 0.88, metalness: 0.03, envMapIntensity: 0.28 }),
    trunk: new THREE.MeshStandardMaterial({ color: '#613f29', map: textures.barkAlbedo, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.25 }),
    burlapSkirt: new THREE.MeshStandardMaterial({ color: '#a68c68', roughness: 0.94, metalness: 0.02, envMapIntensity: 0.22 }),
    pineDecorated: new THREE.MeshStandardMaterial({ color: '#174d2e', roughness: 0.82, metalness: 0.03, envMapIntensity: 0.30 }),
    pinePlain: new THREE.MeshStandardMaterial({ color: '#21513b', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.3 }),
    pineMid: new THREE.MeshStandardMaterial({ color: '#2b6144', roughness: 0.84, metalness: 0.02, envMapIntensity: 0.32 }),
    pineDark: new THREE.MeshStandardMaterial({ color: '#193f2d', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    icicle: new THREE.MeshStandardMaterial({ color: '#d2f2ff', roughness: 0.12, metalness: 0.15, envMapIntensity: 0.98 }),
    ornamentRed: new THREE.MeshStandardMaterial({ color: '#d61e2e', roughness: 0.22, metalness: 0.48, envMapIntensity: 0.88 }),
    ornamentGold: new THREE.MeshStandardMaterial({ color: '#ebbd3d', roughness: 0.20, metalness: 0.74, envMapIntensity: 0.96 }),
    ironPost: new THREE.MeshStandardMaterial({ color: '#233142', roughness: 0.38, metalness: 0.72, envMapIntensity: 0.7 }),
    windowPane: new THREE.MeshBasicMaterial({ map: textures.windowPaneAlbedo }),
    lanternGlow: new THREE.MeshBasicMaterial({ color: '#fff4c4' }),
    lampCone: new THREE.MeshBasicMaterial({
      map: textures.lightBeam,
      color: '#ffd478',
      transparent: true,
      opacity: 0.70,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    lampPool: new THREE.MeshBasicMaterial({
      map: textures.warmGroundPool,
      color: '#ffc354',
      transparent: true,
      opacity: 0.56,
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
    { name: 'Red', bright: '#ff283c', dim: '#661018' },
    { name: 'Green', bright: '#24f066', dim: '#0d5928' },
    { name: 'Blue', bright: '#2ea2ff', dim: '#113e70' },
    { name: 'Gold', bright: '#ffcc36', dim: '#755210' },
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
        emissiveIntensity: 1.8,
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
        speed: 1.65 + ((p * 4 + cIdx) % 5) * 0.43 + p * 0.21,
        phase: (p * 2.17 + cIdx * 1.53) % (Math.PI * 2),
      });
    }
  }

  sharedMaterials.starGold = new THREE.MeshStandardMaterial({
    color: '#ffe066',
    emissive: new THREE.Color('#ffbd2e'),
    emissiveIntensity: 1.85,
    roughness: 0.18,
    metalness: 0.65,
    envMapIntensity: 0.95,
  });

  const fairyGlowColors = [
    new THREE.Color('#ff3648'),
    new THREE.Color('#2aff78'),
    new THREE.Color('#3cb4ff'),
    new THREE.Color('#ffd64a'),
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
        float sparkle = 0.5 + 0.5 * sin(uTime * (aSpeed * 2.13) + aPhase * 1.7);
        vTwinkle = 0.48 + 0.52 * smoothWave + 0.22 * sparkle * smoothWave;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        float pulseScale = 0.78 + 0.44 * smoothWave;
        gl_PointSize = clamp(aSize * pulseScale * (340.0 / dist), 5.0, 50.0);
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
        vec3 col = mix(vColor, vec3(1.0, 0.98, 0.94), smoothstep(0.55, 0.98, tex.a) * 0.65);
        gl_FragColor = vec4(col * vTwinkle * 1.32, tex.a * min(1.0, vTwinkle));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // --- 3. Continuous Curved 3-Lane Snow Road + Wide Snow Floor (reusing Level 1 textures!) ---
  const finishArchCourseZ = LEVEL5_FINISH_DISTANCE + FINISH_ARCH_OFFSET_M;
  const courseEndZ = finishArchCourseZ + 120;

  const l5RoadAlbedo = textures.roadAlbedo.clone();
  l5RoadAlbedo.repeat.set(1, 1);
  l5RoadAlbedo.wrapS = THREE.RepeatWrapping;
  l5RoadAlbedo.wrapT = THREE.RepeatWrapping;
  l5RoadAlbedo.needsUpdate = true;

  const l5RoadBump = textures.roadBump.clone();
  l5RoadBump.repeat.set(1, 1);
  l5RoadBump.wrapS = THREE.RepeatWrapping;
  l5RoadBump.wrapT = THREE.RepeatWrapping;
  l5RoadBump.needsUpdate = true;

  const l5SnowFloorTex = textures.snowFloor.clone();
  l5SnowFloorTex.repeat.set(1, 1);
  l5SnowFloorTex.wrapS = THREE.RepeatWrapping;
  l5SnowFloorTex.wrapT = THREE.RepeatWrapping;
  l5SnowFloorTex.needsUpdate = true;

  const roadMat = new THREE.MeshStandardMaterial({
    map: l5RoadAlbedo,
    bumpMap: l5RoadBump,
    bumpScale: 0.06,
    roughness: 0.78,
    metalness: 0.02,
    envMapIntensity: 0.36,
  });
  const floorMat = new THREE.MeshStandardMaterial({
    map: l5SnowFloorTex,
    color: '#d8e9fa',
    roughness: 0.88,
    metalness: 0.01,
    envMapIntensity: 0.32,
  });

  const roadGeo = buildCurvedRibbonGeometry(-40, courseEndZ, 4.0, 5.85, 0.015, 1, 22);
  const floorGeo = buildCurvedRibbonGeometry(-40, courseEndZ, 8.0, 68, -0.02, 16, 18);
  worldScrollGroup.add(new THREE.Mesh(floorGeo, floorMat));
  worldScrollGroup.add(new THREE.Mesh(roadGeo, roadMat));

  // --- 4. Chunked Curved North Pole Village & Evergreen S-Bend Scenery ---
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

  // Deterministic pseudo-random helper
  const hash01 = (n: number): number => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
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

    // 4a. Continuous sculpted roadside snowbanks hugging both curved road shoulders
    for (let s = zStart + 2; s < zEnd; s += 4.6) {
      const f = level5RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const wave = Math.sin(s * 0.28 + side * 1.15);
        const latShade = side * (6.36 + wave * 0.14);
        const latTop = side * (6.74 + wave * 0.18);
        const sx = 1.52 + (wave * 0.5 + 0.5) * 0.45;
        const sy = 0.50 + (Math.cos(s * 0.24) * 0.5 + 0.5) * 0.26;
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

    // 4b. Segmented 3-rail snow-topped wooden fences parallel to road shoulders (strictly outside lanes!)
    const fenceSegLen = 8.0;
    for (let s = zStart + fenceSegLen * 0.5; s < zEnd; s += fenceSegLen) {
      // Leave welcoming open gaps near the Finish Arch plaza
      if (Math.abs(s - finishArchCourseZ) < 12) continue;
      const f = level5RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        // Alternate rustic fence runs so cottages & decorated trees peek warmly through gaps
        if (Math.floor((s + (side > 0 ? 18 : 0)) / 32) % 3 === 2) continue;
        const lat = side * 7.28;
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

    // 4c. Warm glowing cast-iron street lamps rhythmically guiding every S-bend & straightaway
    for (let s = zStart + 8; s < zEnd; s += 20) {
      if (Math.abs(s - finishArchCourseZ) < 10) continue;
      const f = level5RoadFrameAt(s);
      // Stagger alternating left/right lamps so both curves & straights glow evenly
      const side: -1 | 1 = Math.floor(s / 20) % 2 === 0 ? -1 : 1;
      const lat = side * 7.58;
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
        s,
      );
    }

    // Track placed roadside hero prop zones inside this chunk to avoid overlap
    const occupiedProps: Array<{ side: -1 | 1; z: number; radius: number }> = [];
    const isSpotClear = (side: -1 | 1, zPos: number, radius: number): boolean => {
      if (Math.abs(zPos - finishArchCourseZ) < 15) return false;
      return !occupiedProps.some(
        (p) => p.side === side && Math.abs(p.z - zPos) < p.radius + radius,
      );
    };

    // 4d. Cozy Level 1 North Pole timber cottages framing straightaways & outer S-bend vistas!
    for (let s = zStart + 16; s < zEnd; s += 26) {
      const f = level5RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        // Keep cottages off tight inner curve apexes so players ALWAYS have crystal-clear sightlines!
        const isInnerCurve = side * f.curvature > 0.0009;
        if (isInnerCurve) continue;
        const h = hash01(s * 0.37 + side * 19.3);
        if (h > 0.56) continue;
        if (!isSpotClear(side, s, 6.4)) continue;

        const lat = side * (12.8 + hash01(s * 0.71 + side) * 2.2);
        const houseYaw = side === -1 ? f.yaw : f.yaw + Math.PI;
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
          Math.floor(s + (side > 0 ? 3 : 0)),
          side,
          unitBox,
          unitCyl,
          unitCone,
          unitSphere,
          baseRoofGeo,
        );
        occupiedProps.push({ side, z: s, radius: 6.4 });
      }
    }

    // 4e. Festive decorated twinkling Christmas trees framing village plazas, curve shoulders & finish approach
    for (let s = zStart + 10; s < zEnd; s += 20) {
      const f = level5RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const h = hash01(s * 0.91 + side * 7.1);
        const nearFinish = Math.abs(s - (finishArchCourseZ - 26)) < 24;
        if (!nearFinish && h > 0.44) continue;
        if (!isSpotClear(side, s, 3.4)) continue;

        const isInnerCurve = side * f.curvature > 0.0006;
        const lat = side * ((isInnerCurve ? 10.6 : 9.1) + hash01(s + side * 3) * 1.4);
        const sc = 0.96 + hash01(s * 1.3 + side) * 0.28;
        _mParent.copy(
          composeMat(
            f.centerX + lat * f.rightX,
            0,
            -s + lat * f.rightZ,
            0,
            f.yaw + h * 4,
            0,
            sc,
            sc,
            sc,
          ),
        );
        batchChristmasTree(
          batcher,
          _mParent,
          Math.floor(s) + (side > 0 ? 13 : 0),
          unitCyl,
          unitCone,
          unitSphere,
          unitOct,
          twinkleKeys,
          fairyGlowColors,
          chunkLights,
        );
        occupiedProps.push({ side, z: s, radius: 3.4 });
      }
    }

    // 4f. Decorative lighted roadside snowmen strictly OUTSIDE fences & snowbanks (|lat| >= 9.1m, ZERO hitbox!)
    for (let s = zStart + 22; s < zEnd; s += 44) {
      const f = level5RoadFrameAt(s);
      const side: -1 | 1 = Math.floor(s / 44) % 2 === 0 ? 1 : -1;
      if (!isSpotClear(side, s, 2.4)) continue;
      const isInnerCurve = side * f.curvature > 0.0008;
      const lat = side * (isInnerCurve ? 10.4 : 9.15);
      const faceRoadYaw = f.yaw - side * 0.56;
      const sc = 1.02 + hash01(s * 0.41) * 0.14;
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
        Math.floor(s),
        Math.floor(s / 44) % 2 === 1,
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

    // 4g. Natural snow-laden alpine pines filling out the North Pole village & outer mountain woods
    const treeStep = isSoftwareGl ? 9.5 : 7.5;
    for (let s = zStart + 3; s < zEnd; s += treeStep) {
      const f = level5RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const h1 = hash01(s * 0.63 + side * 11.7);
        const h2 = hash01(s * 1.19 + side * 5.3);
        const isInnerCurve = side * f.curvature > 0.0006;

        // Inner-shoulder natural pines between cottages
        if (isSpotClear(side, s, 2.6) && h1 < 0.56) {
          const lat = side * ((isInnerCurve ? 11.2 : 9.6) + h2 * 4.2);
          const sc = 0.94 + h1 * 0.54;
          _mParent.copy(
            composeMat(
              f.centerX + lat * f.rightX,
              0,
              -s + lat * f.rightZ,
              0,
              s * 0.8 + side,
              0,
              sc,
              sc * (0.95 + h2 * 0.16),
              sc,
            ),
          );
          batchNaturalPineTree(batcher, _mParent, Math.floor(s) + side, unitCyl, unitCone, unitSphere);
        }

        // Deep background evergreen backdrop framing the snowy hills behind the village cottages
        if (h2 < (isSoftwareGl ? 0.44 : 0.68)) {
          const latBack = side * (18.5 + h1 * 11.5);
          const scBack = 1.25 + h2 * 0.65;
          _mParent.copy(
            composeMat(
              f.centerX + latBack * f.rightX,
              0,
              -s + latBack * f.rightZ,
              0,
              s * 1.3 + side,
              0,
              scBack,
              scBack * 1.05,
              scBack,
            ),
          );
          batchNaturalPineTree(
            batcher,
            _mParent,
            Math.floor(s) + 5 + side,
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

  // --- 5. Level 5 Course Entities (STRICTLY Exact 5 Level 1 Obstacles + Gifts Along S-Bends!) ---
  const curvedEntities = createCourseEntities(entityTextures, {
    hideFinishArch: true,
    curveFrameAt: (z) => level5RoadFrameAt(z),
  });
  worldScrollGroup.add(curvedEntities.root);

  // --- 6. Existing North Pole "NETLIFY" Wooden Finish Arch Aligned at End of Finish Straightaway ---
  let archDisposed = false;
  let archReady = false;
  let archTexture: THREE.CanvasTexture | null = null;

  const archFaceMat = new THREE.MeshBasicMaterial({
    color: '#f2f6ff',
    transparent: true,
    alphaTest: 0.28,
    depthWrite: true,
    side: THREE.FrontSide,
    fog: true,
  });
  const archGlowMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#ffe29a',
    transparent: true,
    opacity: 0.44,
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
  const finishFrame = level5RoadFrameAt(finishArchCourseZ);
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

  const update = (distance: number, landingY: number, elapsedSec: number, dt: number) => {
    const frame = level5RoadFrameAt(distance);

    // Keep player's current curve position strictly at local (0, 0, 0) pointing straight down -Z!
    worldScrollGroup.position.set(-frame.centerX, -landingY, distance);
    curveAlignGroup.rotation.y = -frame.yaw;
    skyBackdropGroup.rotation.y = -frame.yaw;

    const moonBreath = 1 + Math.sin(elapsedSec * 0.9) * 0.035;
    moonInnerHalo.scale.set(60 * moonBreath, 60 * moonBreath, 1);
    moonOuterHalo.scale.set(
      130 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04),
      130 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04),
      1,
    );

    for (let i = 0; i < driftingClouds.length; i++) {
      const c = driftingClouds[i];
      c.sprite.position.x = c.baseX + Math.sin(elapsedSec * c.speed + c.phase) * c.amp;
      c.sprite.position.y = c.baseY + Math.cos(elapsedSec * c.speed * 0.7 + c.phase) * 0.8;
    }

    fairyGlowShaderMat.uniforms.uTime.value = elapsedSec;
    for (let i = 0; i < twinkleChannels.length; i++) {
      const ch = twinkleChannels[i];
      const raw = 0.5 + 0.5 * Math.sin(elapsedSec * ch.speed + ch.phase);
      const wave = raw * raw * (3 - 2 * raw);
      ch.material.emissiveIntensity = 0.45 + wave * 2.9;
      ch.material.color.lerpColors(ch.dimColor, ch.baseColor, 0.32 + wave * 0.68);
    }

    // Cull distant curved village chunks for steady performance
    const visMin = distance - 28;
    const visMax = distance + 165;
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
    l5RoadAlbedo.dispose();
    l5RoadBump.dispose();
    l5SnowFloorTex.dispose();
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
