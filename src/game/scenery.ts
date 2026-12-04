import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COURSE_FINISH_DISTANCE } from '../shared/gameCore';
import {
  FINISH_ARCH_OFFSET_M,
  START_ARCH_COURSE_Z,
  chromaKeyMagentaRgba,
  computeArchGateTransform,
} from './archKeying';
import type { ProceduralTexturePack } from './textures';

export interface SceneryController {
  root: THREE.Group;
  update: (distance: number, elapsedSec: number, isRunActive?: boolean) => void;
  dispose: () => void;
}

const CHUNK_LENGTH = 26;
const CHUNK_COUNT = 7; // Covers ~182m continuously ahead and behind player with minimal draw calls

/**
 * Collects static geometries grouped by material key, applies local transforms,
 * normalizes vertex attributes, and merges into a single draw call per material.
 */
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

/**
 * Builds a single-draw-call GPU-animated glowing & twinkling fairy-light Points layer
 * for all decorated Christmas trees in a chunk (zero dynamic PointLights).
 */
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

/**
 * Generates a realistic, sculpted 360-degree snow-capped alpine mountain panorama using
 * multi-octave ridged multifractal elevation, craggy lateral gullies, and slope+moonlight
 * baked vertex colors (exposed granite cliffs, gleaming snow ridges, and misty valley base).
 */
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

  // Sharp pyramidal alpine peak helper (creates realistic jagged Matterhorn-style summits, never blunt tops)
  const sharpPeak = (d: number, center: number, width: number, height: number): number => {
    const t = Math.abs(d - center) / width;
    if (t >= 1.35) return 0;
    return Math.pow(Math.max(0, 1 - t / 1.35), 1.55) * height;
  };

  // Dramatic asymmetric alpine skyline framing the forward village pass (-Z, theta = PI)
  const sampleRidgeProfile = (theta: number): number => {
    let h =
      ridgeSample(theta, 4.0, seedOffset + 0.35, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.1, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.4, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.7, 1.8) * 0.09 +
      ridgeSample(theta, 53.0, seedOffset * 4.7 + 1.9, 1.6) * 0.05;

    // Frame the forward road vista (-Z => theta = PI) with jagged realistic snow-capped peaks & rocky spurs
    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.44, 0.20, 0.56) + // Left hero alpine massif
      sharpPeak(dF, -0.31, 0.11, 0.28) + // Left rocky sub-peak spur
      sharpPeak(dF, -0.14, 0.13, 0.22) + // Central-left pass ridge
      sharpPeak(dF, 0.02, 0.14, 0.30) + // Distant snow peak down the center valley
      sharpPeak(dF, 0.36, 0.21, 0.54) + // Right hero alpine peak beside moon
      sharpPeak(dF, 0.49, 0.12, 0.30) + // Far-right jagged shoulder
      sharpPeak(dF, -0.68, 0.22, 0.42) + // Outer-left ridge
      sharpPeak(dF, 0.70, 0.22, 0.38); // Outer-right ridge

    // Keep a scenic open valley saddle directly beneath the upper-right full moon (~dF = +0.18)
    const moonSaddle = Math.exp(-Math.pow((dF - 0.18) / 0.11, 2)) * 0.22;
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
      // v = 0 -> inner valley skirt closest to village; v = 0.50 -> sharp craggy ridge crest; v = 1 -> back slope
      const v = j / slopeSegments;
      const ridgeT = v <= 0.50 ? v / 0.50 : (1.0 - v) / 0.50;
      const slopeShape = Math.pow(Math.max(0, ridgeT), 1.48);

      // Sharp glacial arêtes, diagonal rocky ribs, and carved couloir gullies running down the mountain flanks
      const flankWeight = Math.sin(Math.min(1, ridgeT) * Math.PI);
      const sharpRibA = 1.0 - Math.abs(Math.sin(theta * 24.0 + v * 9.5 + seedOffset));
      const sharpRibB = 1.0 - Math.abs(Math.cos(theta * 43.0 - v * 14.0 + seedOffset * 1.4));
      const cragNoise = ((sharpRibA * sharpRibA - 0.36) * 0.65 + (sharpRibB - 0.5) * 0.55) * flankWeight;
      const ridgeCrestShift = Math.sin(theta * 18.0 + seedOffset) * 5.2 * Math.pow(ridgeT, 0.75);

      const y = baseY + Math.max(0, peakProfile * slopeShape * maxHeight + cragNoise * maxHeight * 0.14);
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
    // Strong directional moonlight shading across eastern (moon-facing) vs western (shadowed) alpine facets!
    const moonDot = Math.max(0, Math.min(1, tmpNormal.dot(moonDir) * 0.85 + 0.25));

    // Realistic alpine granite-vs-snow distribution:
    // gleaming snow caps high ridges, moon-facing couloirs, and flatter snow shelves,
    // while steep cliff facets & shadowed crags expose dark dramatic alpine granite!
    const cragPatch =
      Math.sin(px * 0.085 + py * 0.12 + seedOffset) * 0.14 +
      Math.cos(pz * 0.095 - px * 0.06 + seedOffset * 1.7) * 0.10;
    const summitSnow = Math.max(0, Math.min(1, (hNorm - (snowLine + cragPatch)) / 0.22));
    const slopeSnow = Math.max(0, Math.min(1, (upness - (0.64 + cragPatch * 0.45)) / 0.18));
    const steepGraniteCut = upness < 0.66 ? (0.66 - upness) * 2.15 : 0;
    // Moonlit faces catch crisp bright snow cornices even on higher ribs
    const moonSnowBoost = hNorm > 0.36 ? moonDot * 0.38 : 0;
    const snowMask = Math.max(
      0,
      Math.min(1, Math.max(summitSnow * 0.88, slopeSnow * 0.92) + moonSnowBoost - steepGraniteCut),
    );

    rockCol.lerpColors(rockDark, rockLit, Math.pow(moonDot, 0.9));
    snowCol.lerpColors(snowShadow, snowLit, Math.pow(moonDot, 0.72));
    finalCol.lerpColors(rockCol, snowCol, snowMask);

    // Subtle silvery moonlight rim highlight on the highest snow-crowned summit ridges
    if (hNorm > 0.68 && snowMask > 0.45) {
      finalCol.lerp(snowLit, (hNorm - 0.68) * 0.9 * moonDot);
    }

    // Soft atmospheric winter valley mist blending the lowest mountain base seamlessly into horizon fog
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
 * Builds a rustic snow-covered North Pole timber cottage closely matching environment-house_b00bec21.jpg:
 * - Stone foundation + projecting snow-capped perimeter timber sill ledge
 * - Weathered driftwood-brown horizontal log walls + chunky corner posts & eave corbel brackets
 * - Steep pitched roof with exposed weathered cedar shingle patches, angled gable bargeboards, icicles & thick sculpted snow
 * - Prominent centered front cross-gable dormer with chunky timber ^ frame, exposed shingle cheeks & glowing 4-pane attic window
 * - Covered rustic front porch with open timber-truss pitched gable roof, snow pillow cap, side railings & 3-step wooden stairs
 * - Tall 6-pane (2x3) warm amber-gold glowing windows with chunky lintels & snow-laden sills on front and gable sides
 * - Iconic stepped exterior brick-and-stone fireplace chimney with snow drift shoulder, stone crown & twin terracotta pots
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

  // Subtle architectural scale variation while keeping the unmistakable reference cottage proportions
  const sizeMod = variant % 3;
  const width = sizeMod === 1 ? 5.25 : sizeMod === 2 ? 4.85 : 5.05; // Side-to-side depth perpendicular to road (X)
  const height = sizeMod === 2 ? 3.28 : sizeMod === 1 ? 3.05 : 3.16; // Main wall height (Y)
  const depth = sizeMod === 1 ? 7.05 : sizeMod === 2 ? 6.35 : 6.75; // Wide welcoming front facade parallel to road (Z)
  const roofPeak = sizeMod === 2 ? 2.85 : sizeMod === 1 ? 2.55 : 2.72; // Steep alpine roof pitch

  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(houseMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  // 1. Fieldstone foundation plinth + soft ground snow drift + signature snow-topped perimeter timber base sill
  pushPart('stone', unitBox, composeMat(0, 0.21, 0, 0, 0, 0, width + 0.34, 0.42, depth + 0.34));
  pushPart('snowBank', unitBox, composeMat(0, 0.11, 0, 0, 0, 0, width + 0.96, 0.22, depth + 0.96));
  // Projecting weathered wooden sill ledge wrapping all 4 walls with a continuous white snow cushion on top
  pushPart('timberTrim', unitBox, composeMat(0, 0.48, 0, 0, 0, 0, width + 0.56, 0.22, depth + 0.56));
  pushPart('snowRoof', unitBox, composeMat(0, 0.62, 0, 0, 0, 0, width + 0.52, 0.09, depth + 0.52));

  // 2. Weathered horizontal-plank cottage walls + chunky corner posts & rustic timber eave corbel brackets
  const wallBaseY = 0.58;
  pushPart(wallKey, unitBox, composeMat(0, wallBaseY + height / 2, 0, 0, 0, 0, width, height, depth));
  // Chunky upper wall plate / fascia beam right under the roof eaves
  pushPart('timberTrim', unitBox, composeMat(0, wallBaseY + height - 0.06, 0, 0, 0, 0, width + 0.24, 0.20, depth + 0.24));

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Heavy weathered corner post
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
      // Carved stepped corbel bracket under front/back eaves
      pushPart(
        'timberTrim',
        unitBox,
        composeMat(
          sx * (width / 2 + 0.20),
          wallBaseY + height - 0.24,
          sz * (depth / 2 - 0.04),
          0,
          0,
          0,
          0.34,
          0.18,
          0.18,
        ),
      );
      pushPart(
        'timberTrim',
        unitBox,
        composeMat(
          sx * (width / 2 + 0.14),
          wallBaseY + height - 0.42,
          sz * (depth / 2 - 0.04),
          0,
          0,
          -sx * 0.42,
          0.22,
          0.22,
          0.14,
        ),
      );
    }
  }

  // 3. Steep pitched roof: weathered gable timber walls + exposed cedar shingle underlay + sculpted thick snow roof
  const eaveY = wallBaseY + height;
  const roofY = eaveY + roofPeak * 0.48;
  const roofOverX = width + 1.56;
  const roofOverZ = depth + 1.32;
  const roofScaleX = roofOverX / 5.7;
  const roofScaleY = roofPeak / 2.2;
  const roofScaleZ = roofOverZ / 5.8;

  // Triangular wooden gable end walls matching the horizontal plank walls
  pushPart(
    wallKey,
    roofPrism,
    composeMat(0, roofY - 0.06, 0, 0, 0, 0, (width / 5.7) * 0.99, roofScaleY * 0.94, depth / 5.8),
  );
  // Exposed weathered cedar shingle roof layer peeking prominently along eaves & lower slopes
  pushPart(
    'roofShingle',
    roofPrism,
    composeMat(0, roofY - 0.07, 0, 0, 0, 0, roofScaleX * 1.03, roofScaleY * 0.98, roofScaleZ * 0.995),
  );
  // Thick sculpted snow blanket resting heavily across the main roof slopes
  pushPart(
    'snowRoof',
    roofPrism,
    composeMat(0, roofY + 0.10, 0, 0, 0, 0, roofScaleX * 0.985, roofScaleY * 0.96, roofScaleZ * 1.01),
  );
  // Pillowy snow ridge crest along the top of the main roof
  for (let sr = -2; sr <= 2; sr++) {
    pushPart(
      'snowRoof',
      unitSphere,
      composeMat(0, eaveY + roofPeak + 0.04, sr * (depth * 0.22), 0, 0, 0, 0.52, 0.26, depth * 0.17),
    );
  }

  // Signature exposed weathered cedar shingle patch peeking through the snow on the front roof slope!
  const halfSpanX = roofOverX * 0.5;
  const slopeAngle = Math.atan2(roofPeak, halfSpanX);
  const patchSideZ = (variant % 2 === 0 ? -1 : 1) * (depth * 0.27);
  pushPart(
    'roofShingle',
    unitBox,
    composeMat(
      halfSpanX * 0.46,
      eaveY + roofPeak * 0.54 + 0.09,
      patchSideZ,
      0,
      0,
      -slopeAngle,
      1.28,
      0.11,
      1.65,
    ),
  );

  // Heavy exposed angled timber gable bargeboards (^ roof trim beams) on both gable ends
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
    // Exposed purlin beam ends under each gable overhang
    pushPart('darkWood', unitBox, composeMat(0, eaveY + roofPeak - 0.14, zPos + gz * 0.06, 0, 0, 0, 0.24, 0.24, 0.34));
  }

  // 4. Signature Prominent Centered Front Cross-Gable Dormer (iconic centerpiece of environment-house_b00bec21.jpg!)
  const dormerDepthX = width * 0.56;
  const dormerHalfZ = 1.48;
  const dormerPeakH = roofPeak * 0.86;
  const dormerCenterX = width * 0.28;
  const dormerBaseY = eaveY - 0.14;
  const dormerFrontX = dormerCenterX + dormerDepthX * 0.5;

  // Recessed weathered wooden gable wall inside the cross-gable
  pushPart(wallKey, unitBox, composeMat(dormerCenterX, dormerBaseY + 0.52, 0, 0, 0, 0, dormerDepthX, 1.14, dormerHalfZ * 1.62));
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

  // Open pitched cross-gable roof slopes (two angled roof decks meeting at ridge — NEVER occludes the attic window!)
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
    // Weathered cedar shingle roof deck (clearly exposed on the cheek facing the approaching camera!)
    pushPart(
      'roofShingle',
      unitBox,
      composeMat(dormRoofCenterX, slopeMidY, slopeMidZ, dz * dormSlopeAng, 0, 0, dormRoofDepthX, 0.14, dormSlopeLen),
    );
    // Thick billowing snow blanket resting atop the dormer roof:
    // covers full slope on one side and upper half on the other so weathered shingles peek cleanly just like the photo!
    const isShingleCheek = dz === (roadSide === -1 ? 1 : -1);
    if (isShingleCheek) {
      pushPart(
        'snowRoof',
        unitBox,
        composeMat(
          dormRoofCenterX - 0.06,
          slopeMidY + 0.24,
          dz * (dormSlopeSpanZ * 0.24),
          dz * dormSlopeAng,
          0,
          0,
          dormRoofDepthX * 0.88,
          0.18,
          dormSlopeLen * 0.52,
        ),
      );
    } else {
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
    // Chunky overhanging timber bargeboard framing the sharp ^ front gable edge
    pushPart(
      'timberTrim',
      unitBox,
      composeMat(
        dormerFrontX + 0.44,
        slopeMidY - 0.04,
        slopeMidZ,
        dz * dormSlopeAng,
        0,
        0,
        0.22,
        0.22,
        dormSlopeLen + 0.08,
      ),
    );
  }
  // Thick sculpted snow crest along the cross-gable ridge peak
  pushPart('snowRoof', unitSphere, composeMat(dormRoofCenterX + 0.12, dormRidgeY + 0.12, 0, 0, 0, 0, dormRoofDepthX * 0.54, 0.26, 0.44));

  // Unobstructed cozy warm-glowing 4-pane attic window centered inside the front cross-gable!
  const atticWinX = dormerFrontX + 0.04;
  const atticWinY = dormerBaseY + 1.24;
  pushPart('timberTrim', unitBox, composeMat(atticWinX, atticWinY, 0, 0, 0, 0, 0.18, 0.88, 0.88));
  pushPart('timberTrim', unitBox, composeMat(atticWinX + 0.06, atticWinY + 0.46, 0, 0, 0, 0, 0.22, 0.12, 1.02));
  pushPart('windowPane', unitBox, composeMat(atticWinX + 0.05, atticWinY, 0, 0, 0, 0, 0.14, 0.68, 0.68));
  pushPart('timberTrim', unitBox, composeMat(atticWinX + 0.08, atticWinY - 0.46, 0, 0, 0, 0, 0.24, 0.11, 1.02));
  pushPart('snowRoof', unitBox, composeMat(atticWinX + 0.10, atticWinY - 0.39, 0, 0, 0, 0, 0.20, 0.07, 0.96));

  // 5. Glistening icicle clusters along the front roof eaves (just like environment-house_b00bec21.jpg!)
  const icicleZs = [-depth * 0.36, -depth * 0.31, -depth * 0.26, depth * 0.26, depth * 0.32, depth * 0.37];
  icicleZs.forEach((iz, iIdx) => {
    const iLen = 0.24 + ((variant + iIdx * 2) % 3) * 0.11;
    pushPart(
      'icicle',
      unitCone,
      composeMat(width / 2 + 0.74, eaveY - iLen * 0.52, iz, Math.PI, 0, 0, 0.045, iLen, 0.045),
    );
  });

  // 6. Signature Covered Rustic Timber-Truss Front Porch, Snow-Topped Railings & 3-Step Stairs
  const frontWallX = width / 2;
  // Recessed plank wooden front door with heavy timber surround + porch wall lantern bracket
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, wallBaseY + 1.04, 0, 0, 0, 0, 0.20, 2.08, 1.24));
  pushPart('doorWood', unitBox, composeMat(frontWallX + 0.07, wallBaseY + 1.00, 0, 0, 0, 0, 0.16, 1.94, 0.98));
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.16, wallBaseY + 1.52, -0.76, 0, 0, 0, 0.24, 0.12, 0.10));

  // Timber porch deck platform
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.76, 0.44, 0, 0, 0, 0, 1.48, 0.24, 2.42));
  pushPart('stone', unitBox, composeMat(frontWallX + 0.74, 0.18, 0, 0, 0, 0, 1.44, 0.32, 2.38));

  // 3-Step rustic wooden staircase with sloped side stringers & snow-dusted treads
  for (let st = 0; st < 3; st++) {
    const sx = frontWallX + 1.62 + st * 0.28;
    const sy = 0.38 - st * 0.12;
    pushPart('timberTrim', unitBox, composeMat(sx, sy, 0, 0, 0, 0, 0.28, 0.10, 1.38));
    pushPart('snowRoof', unitBox, composeMat(sx + 0.02, sy + 0.065, 0, 0, 0, 0, 0.22, 0.045, 1.26));
  }
  for (const stZ of [-0.74, 0.74]) {
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.90, 0.26, stZ, 0, 0, -0.44, 0.96, 0.16, 0.12));
  }

  // Twin chunky porch columns + rustic side railings with balusters & snow-dusted handrails
  for (const pz of [-1.06, 1.06]) {
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.32, 1.54, pz, 0, 0, 0, 0.22, 2.12, 0.22));
    // Side porch top handrail + snow strip + two vertical balusters
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.68, 1.18, pz, 0, 0, 0, 1.26, 0.11, 0.12));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.68, 1.25, pz, 0, 0, 0, 1.18, 0.055, 0.11));
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.48, 0.86, pz, 0, 0, 0, 0.10, 0.60, 0.10));
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.92, 0.86, pz, 0, 0, 0, 0.10, 0.60, 0.10));
  }
  // Open timber-truss front porch gable roof (horizontal tie-beam + king post + open ^ rafters + pillowy snow blanket!)
  const porchHeaderY = 2.62;
  const porchRiseY = 0.86;
  const porchSpanZ = 1.38;
  const porchSlopeAng = Math.atan2(porchRiseY, porchSpanZ);
  const porchSlopeLen = Math.hypot(porchSpanZ, porchRiseY) + 0.14;
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.32, porchHeaderY, 0, 0, 0, 0, 0.22, 0.18, 2.48));
  pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.32, porchHeaderY + 0.44, 0, 0, 0, 0, 0.16, 0.78, 0.16));
  for (const pz of [-1, 1]) {
    const pMidY = porchHeaderY + porchRiseY * 0.5;
    const pMidZ = pz * (porchSpanZ * 0.5);
    // Open front timber gable rafter
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 1.34, pMidY, pMidZ, pz * porchSlopeAng, 0, 0, 0.22, 0.18, porchSlopeLen));
    // Cedar roof deck + thick pillowy snow drape leaving front truss completely open!
    pushPart('roofShingle', unitBox, composeMat(frontWallX + 0.78, pMidY + 0.05, pMidZ, pz * porchSlopeAng, 0, 0, 1.66, 0.11, porchSlopeLen));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.80, pMidY + 0.18, pMidZ, pz * porchSlopeAng, 0, 0, 1.72, 0.22, porchSlopeLen * 1.02));
  }
  pushPart('snowRoof', unitSphere, composeMat(frontWallX + 0.84, porchHeaderY + porchRiseY + 0.12, 0, 0, 0, 0, 0.94, 0.26, 0.50));

  // 7. Tall 6-Pane (2x3) Warm Glowing Cottage Windows with Chunky Lintels & Snowy Sills
  const frontWinY = wallBaseY + height * 0.49;
  for (const wz of [-depth * 0.32, depth * 0.32]) {
    // Timber frame & overhanging header lintel
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.04, frontWinY, wz, 0, 0, 0, 0.18, 1.54, 1.18));
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.11, frontWinY + 0.78, wz, 0, 0, 0, 0.26, 0.16, 1.34));
    // Glowing 6-pane glass
    pushPart('windowPane', unitBox, composeMat(frontWallX + 0.08, frontWinY, wz, 0, 0, 0, 0.14, 1.34, 0.96));
    // Projecting timber sill + puffy snow cushion
    pushPart('timberTrim', unitBox, composeMat(frontWallX + 0.15, frontWinY - 0.78, wz, 0, 0, 0, 0.30, 0.14, 1.32));
    pushPart('snowRoof', unitBox, composeMat(frontWallX + 0.18, frontWinY - 0.68, wz, 0, 0, 0, 0.26, 0.11, 1.26));
  }

  // 8. Iconic Exterior Stepped Brick & Stone Chimney on the Gable Wall (facing the approaching player on most houses!)
  // For roadSide === -1 (ry=0), local +Z faces the approaching camera; for roadSide === 1 (ry=PI), local -Z faces camera.
  const towardPlayerZ = roadSide === -1 ? 1 : -1;
  const chimneySideZ = variant % 4 === 3 ? -towardPlayerZ : towardPlayerZ;
  const cz = chimneySideZ * (depth / 2 + 0.28);
  const cx = -width * 0.08;
  const chimneyTopY = eaveY + roofPeak + 0.85;

  // Broad rustic stone-and-brick fireplace base jutting cleanly from the gable wall
  pushPart('chimney', unitBox, composeMat(cx, 1.05, cz + chimneySideZ * 0.24, 0, 0, 0, 1.62, 2.10, 1.08));
  pushPart('stone', unitBox, composeMat(cx, 0.24, cz + chimneySideZ * 0.28, 0, 0, 0, 1.76, 0.48, 1.20));
  // Signature thick sloped snow drift shoulder sitting atop the stepped chimney hearth!
  pushPart('snowRoof', unitSphere, composeMat(cx, 2.22, cz + chimneySideZ * 0.34, 0, 0, 0, 0.88, 0.42, 0.64));
  pushPart('snowRoof', unitBox, composeMat(cx, 2.16, cz + chimneySideZ * 0.28, 0, 0, 0, 1.56, 0.24, 0.98));
  // Tall weathered brick chimney stack rising cleanly past the steep gable peak
  pushPart('chimney', unitBox, composeMat(cx, chimneyTopY * 0.5 + 0.32, cz, 0, 0, 0, 0.96, chimneyTopY - 0.2, 0.88));
  // Projecting stone chimney crown + snow cap + twin terracotta clay pots
  pushPart('stone', unitBox, composeMat(cx, chimneyTopY + 0.26, cz, 0, 0, 0, 1.18, 0.24, 1.10));
  pushPart('snowRoof', unitBox, composeMat(cx, chimneyTopY + 0.42, cz, 0, 0, 0, 1.16, 0.14, 1.08));
  for (const potOff of [-0.22, 0.22]) {
    pushPart('chimneyPot', unitCyl, composeMat(cx + potOff, chimneyTopY + 0.62, cz, 0, 0, 0, 0.13, 0.34, 0.13));
  }

  // Tall glowing 6-pane side windows on BOTH gable walls (neatly flanking the chimney toward the front corner just like the photo!)
  for (const sideZ of [-1, 1]) {
    const sideWinX = width * 0.26;
    const wz = sideZ * (depth / 2 + 0.04);
    pushPart('timberTrim', unitBox, composeMat(sideWinX, frontWinY, wz, 0, 0, 0, 1.06, 1.50, 0.18));
    pushPart('timberTrim', unitBox, composeMat(sideWinX, frontWinY + 0.76, wz + sideZ * 0.06, 0, 0, 0, 1.22, 0.15, 0.26));
    pushPart('windowPane', unitBox, composeMat(sideWinX, frontWinY, wz + sideZ * 0.04, 0, 0, 0, 0.86, 1.30, 0.14));
    pushPart('timberTrim', unitBox, composeMat(sideWinX, frontWinY - 0.76, wz + sideZ * 0.10, 0, 0, 0, 1.20, 0.14, 0.28));
    pushPart('snowRoof', unitBox, composeMat(sideWinX, frontWinY - 0.66, wz + sideZ * 0.13, 0, 0, 0, 1.14, 0.11, 0.25));
  }
}

/**
 * Natural snow-laden alpine pine tree inspired by environment-pine-tree-single.jpg:
 * visible rugged bark trunk with flared roots, 5 staggered irregular evergreen branch whorls,
 * and thick sculptural snow tufts resting across upper boughs (no rigid smooth toy cone).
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

  // Exposed bark trunk + 4 gnarled flared roots anchoring the tree into the snow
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
    // Inner evergreen core cone
    pushPart(foliageKey, unitCone, composeMat(0, tier.y, 0, 0, rotBase, 0, tier.r * 0.88, tier.h, tier.r * 0.88));
    // Snow cap resting along upper core whorl
    pushPart(
      'snowRoof',
      unitCone,
      composeMat(0, tier.y + tier.h * 0.26, 0, 0, rotBase + 0.2, 0, tier.r * 0.56, tier.h * 0.42, tier.r * 0.56),
    );

    // Outward drooping organic pine bough sprays + patchy white snow clumps
    for (let b = 0; b < tier.branches; b++) {
      const ang = (b / tier.branches) * Math.PI * 2 + rotBase;
      const reach = tier.r * 0.58;
      const bx = Math.cos(ang) * reach;
      const bz = Math.sin(ang) * reach;
      const bKey = (b + tIdx) % 2 === 0 ? foliageKey : 'pineDark';

      // Outward angled needle bough spray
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

      // Thick snow pillow perched atop alternating outer pine boughs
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

  // Snowy peak tip
  pushPart('snowRoof', unitSphere, composeMat(0, 4.94, 0, 0, 0, 0, 0.18, 0.16, 0.18));
}

/**
 * Festive decorated roadside Christmas tree inspired by environment-christmas-tree-lights.jpg:
 * rustic burlap tree skirt, lush snow-dusted spruce tiers with outward branch sprays,
 * golden star topper, glossy red & gold ornaments, AND dense spiraling garlands of radiant
 * twinkling red, green, blue, and gold fairy lights (both emissive bulbs + luminous star-bokeh points).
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
): THREE.Vector3 {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(treeMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  // Rustic burlap tree skirt + sturdy dark-bark trunk
  pushPart('burlapSkirt', unitCone, composeMat(0, 0.18, 0, 0, 0, 0, 0.80, 0.38, 0.80));
  pushPart('trunk', unitCyl, composeMat(0, 0.76, 0, 0, 0, 0, 0.20, 1.38, 0.20));

  const tiers = [
    { y: 1.44, r: 1.50, h: 1.44, branches: 6, bulbs: 16, ornaments: 5 },
    { y: 2.26, r: 1.22, h: 1.34, branches: 5, bulbs: 14, ornaments: 4 },
    { y: 3.02, r: 0.94, h: 1.22, branches: 5, bulbs: 11, ornaments: 3 },
    { y: 3.70, r: 0.64, h: 1.04, branches: 4, bulbs: 8, ornaments: 2 },
  ];

  let bulbSeq = treeSeed * 7;
  tiers.forEach((tier, idx) => {
    const rot = idx * 0.62 + treeSeed * 0.45;
    // Deep spruce evergreen core + light snowy frosting along upper boughs
    pushPart('pineDecorated', unitCone, composeMat(0, tier.y, 0, 0, rot, 0, tier.r * 0.94, tier.h, tier.r * 0.94));
    pushPart(
      'snowRoof',
      unitCone,
      composeMat(0, tier.y + tier.h * 0.28, 0, 0, rot + 0.18, 0, tier.r * 0.58, tier.h * 0.38, tier.r * 0.58),
    );

    // Outward evergreen spruce boughs for rich organic silhouette matching environment-christmas-tree-lights.jpg
    for (let br = 0; br < tier.branches; br++) {
      const bAng = (br / tier.branches) * Math.PI * 2 + rot;
      const reach = tier.r * 0.56;
      const bx = Math.cos(bAng) * reach;
      const bz = Math.sin(bAng) * reach;
      pushPart(
        'pineDecorated',
        unitCone,
        composeMat(
          bx,
          tier.y - tier.h * 0.18,
          bz,
          Math.sin(bAng) * 0.94,
          bAng,
          -Math.cos(bAng) * 0.94,
          tier.r * 0.30,
          tier.r * 0.78,
          tier.r * 0.30,
        ),
      );
      if ((br + idx) % 2 === 0) {
        pushPart(
          'snowRoof',
          unitSphere,
          composeMat(bx * 1.06, tier.y - tier.h * 0.08, bz * 1.06, 0, bAng, 0, tier.r * 0.24, 0.10, tier.r * 0.22),
        );
      }
    }

    // Glossy festive red & gold baubles nestled along outer spruce boughs
    for (let o = 0; o < tier.ornaments; o++) {
      const oAng = (o / tier.ornaments) * Math.PI * 2 + idx * 1.15 + 0.35;
      const oRad = tier.r * 0.88;
      pushPart(
        (o + idx) % 2 === 0 ? 'ornamentRed' : 'ornamentGold',
        unitSphere,
        composeMat(
          Math.cos(oAng) * oRad,
          tier.y - tier.h * 0.24,
          Math.sin(oAng) * oRad,
          0,
          0,
          0,
          0.11,
          0.11,
          0.11,
        ),
      );
    }

    // Dense spiraling garlands of glowing, beautifully twinkling fairy lights (red, green, blue, gold)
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

      // Glowing teardrop fairy bulb geometry
      pushPart(key, unitSphere, composeMat(lx, by, lz, 0, 0, 0, 0.115, 0.145, 0.115));

      // Register luminous additive bokeh + 4-point star sparkle halo directly over each bulb!
      const worldBulbPos = new THREE.Vector3(lx, by, lz).applyMatrix4(treeMatrix);
      outFairyLights.push({
        pos: worldBulbPos,
        color: fairyGlowColors[colorIdx],
        size: 1.55 + ((bulbSeq * 17) % 5) * 0.16,
        // Gentle asynchronous twinkle speeds & phases so every bulb shimmers independently
        speed: 1.75 + ((bulbSeq * 13 + idx * 7) % 9) * 0.28,
        phase: ((bulbSeq * 2.39996 + treeSeed * 1.17) % (Math.PI * 2)),
      });
    }
  });

  // Glowing golden 3D star topper + radiant starlight sparkle halo
  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, 0, 0, 0.29, 0.34, 0.15));
  pushPart('starGold', unitOct, composeMat(0, 4.44, 0, 0, Math.PI / 2, 0, 0.29, 0.34, 0.15));

  const starPos = new THREE.Vector3(0, 4.44, 0).applyMatrix4(treeMatrix);
  outFairyLights.push({
    pos: starPos.clone(),
    color: new THREE.Color('#ffe06b'),
    size: 3.1,
    speed: 2.3,
    phase: treeSeed * 1.45,
  });
  return starPos;
}

function batchLampPost(
  batcher: StaticGeometryBatcher,
  lampMatrix: THREE.Matrix4,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
): void {
  const pushPart = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(lampMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  // Flared cast-iron base + post + decorative scroll bracket + incandescent warm lantern
  pushPart('ironPost', unitCyl, composeMat(0, 0.24, 0, 0, 0, 0, 0.24, 0.48, 0.24));
  pushPart('ironPost', unitCyl, composeMat(0, 1.95, 0, 0, 0, 0, 0.095, 3.85, 0.095));
  pushPart('ironPost', unitBox, composeMat(0.35, 3.72, 0, 0, 0, 0, 0.82, 0.09, 0.09));
  pushPart('ironPost', unitBox, composeMat(0.18, 3.46, 0, 0, 0, 0.72, 0.52, 0.06, 0.06));
  pushPart('lanternGlow', unitCyl, composeMat(0.68, 3.42, 0, 0, 0, 0, 0.2, 0.5, 0.2));
  pushPart('ironPost', unitCone, composeMat(0.68, 3.76, 0, 0, 0, 0, 0.3, 0.24, 0.3));
  pushPart('snowRoof', unitCone, composeMat(0.68, 3.86, 0, 0, 0, 0, 0.22, 0.14, 0.22));
}

/**
 * Rustic 3-rail snow-topped wooden fence inspired by environment-fence.jpg:
 * strictly parallel to the road shoulder (never crosses road, never enters playable lanes).
 */
function batchSnowFence(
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
    // Sturdy weathered square timber post
    pushPart('fenceWood', unitBox, composeMat(0, 0.56, z, 0, 0, 0, 0.21, 1.12, 0.21));
    // Crisp white snow cap resting atop each post
    pushPart('snowRoof', unitBox, composeMat(0, 1.15, z, 0, 0, 0, 0.23, 0.08, 0.23));
  }

  // Three horizontal split wooden rails + thin white snow ridges along the top of each rail
  for (const ry of [0.28, 0.62, 0.94]) {
    pushPart('fenceWood', unitBox, composeMat(0, ry, 0, 0, 0, 0, 0.11, 0.14, length));
    pushPart('snowRoof', unitBox, composeMat(0, ry + 0.085, 0, 0, 0, 0, 0.105, 0.055, length - 0.16));
  }
}

/**
 * Adds organic sculpted undulating roadside snowbanks with soft blue-grey lower shading
 * hugging both edges of the road without narrowing the playable 3-lane track.
 */
function batchSculptedSnowbanks(
  batcher: StaticGeometryBatcher,
  chunkIndex: number,
  unitSphere: THREE.BufferGeometry,
): void {
  const moundCount = 6;
  for (const side of [-1, 1]) {
    for (let i = 0; i < moundCount; i++) {
      const z = -CHUNK_LENGTH / 2 + (i + 0.5) * (CHUNK_LENGTH / moundCount);
      const wave = Math.sin((chunkIndex * moundCount + i) * 1.35 + side * 1.15);
      const sx = 1.55 + (wave * 0.5 + 0.5) * 0.52;
      const sy = 0.52 + (Math.cos((chunkIndex + i) * 1.15) * 0.5 + 0.5) * 0.28;
      const sz = 2.85;

      // Subtle cool-shaded lower bank edge blending seamlessly into the road shoulder
      batcher.add(
        'snowBankShade',
        unitSphere,
        composeMat(side * (6.36 + wave * 0.16), 0.05, z, 0, 0, 0, sx * 0.95, sy * 0.56, sz * 1.04),
      );
      // Bright sculpted upper snowbank crest
      batcher.add(
        'snowBank',
        unitSphere,
        composeMat(side * (6.72 + wave * 0.20), 0.14, z, 0, 0, 0, sx, sy, sz),
      );
    }
  }
}

export function createNorthPoleScenery(
  textures: ProceduralTexturePack,
  _isSoftwareGl: boolean,
): SceneryController {
  const root = new THREE.Group();

  // Calibrated PBR Standard materials shared across all merged chunks
  // House walls use authentic weathered alpine driftwood/cedar wood tones matching environment-house_b00bec21.jpg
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
    darkWood: new THREE.MeshStandardMaterial({ color: '#4c3a2d', roughness: 0.84, metalness: 0.03, envMapIntensity: 0.28 }),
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
      color: '#ffcf6e',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    lampPool: new THREE.MeshBasicMaterial({
      map: textures.warmGroundPool,
      color: '#ffbe4d',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    }),
    mountain: new THREE.MeshStandardMaterial({ color: '#567ba4', roughness: 0.94, metalness: 0.02, flatShading: true, envMapIntensity: 0.28 }),
    peakSnow: new THREE.MeshStandardMaterial({ color: '#d4e6f7', roughness: 0.82, metalness: 0.02, flatShading: true, envMapIntensity: 0.38 }),
  };

  // 12 gently twinkling asynchronous emissive channels for Christmas tree fairy lights:
  // 4 colors (red, green, blue, gold) x 3 distinct phases & speeds — zero extra dynamic PointLights!
  const twinklePalette: Array<{ name: string; bright: string; dim: string }> = [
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
        // Deliberately staggered irrational-ratio frequencies & phases so bulbs never blink in sync
        speed: 1.65 + ((p * 4 + cIdx) % 5) * 0.43 + p * 0.21,
        phase: (p * 2.17 + cIdx * 1.53) % (Math.PI * 2),
      });
    }
  }

  // Softly glowing golden star topper material
  const starGoldMat = new THREE.MeshStandardMaterial({
    color: '#ffe066',
    emissive: new THREE.Color('#ffbd2e'),
    emissiveIntensity: 1.8,
    roughness: 0.18,
    metalness: 0.65,
    envMapIntensity: 0.95,
  });
  sharedMaterials.starGold = starGoldMat;

  // Vivid jewel palette for additive twinkling fairy-light star halos (red, green, blue, gold)
  const fairyGlowColors = [
    new THREE.Color('#ff3648'),
    new THREE.Color('#2aff78'),
    new THREE.Color('#3cb4ff'),
    new THREE.Color('#ffd64a'),
  ];

  // Shared GPU-animated ShaderMaterial for radiant twinkling Christmas tree fairy light halos
  // (1 draw call per chunk, zero dynamic PointLights, smooth asynchronous star-bokeh shimmer!)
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
        vTwinkle = 0.46 + 0.54 * smoothWave + 0.24 * sparkle * smoothWave;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        float pulseScale = 0.78 + 0.46 * smoothWave;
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
        // Hot incandescent white-tinted center fading into saturated jewel-colored bokeh aura
        vec3 col = mix(vColor, vec3(1.0, 0.98, 0.94), smoothstep(0.55, 0.98, tex.a) * 0.65);
        gl_FragColor = vec4(col * vTwinkle * 1.35, tex.a * min(1.0, vTwinkle));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // Reusable unit primitives (disposed immediately after static chunk merging)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(0.75, 1.05, 1, 7);
  const unitCone = new THREE.ConeGeometry(1, 1, 7);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);
  const unitOct = new THREE.OctahedronGeometry(1, 0);
  const unitLampCone = new THREE.CylinderGeometry(0.18, 1.85, 3.4, 10, 1, true);
  const unitLampPool = new THREE.PlaneGeometry(5.8, 5.8);
  unitLampPool.rotateX(-Math.PI / 2);

  // Shared rich golden glow sprite materials for roadside street lamps & Christmas tree stars
  const roadLampCoreMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#ffe699',
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const roadLampHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#ffaa33',
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lampSprites: Array<{ core: THREE.Sprite; halo: THREE.Sprite; phase: number }> = [];
  const treeStarSprites: Array<{ sprite: THREE.Sprite; phase: number; baseScale: number }> = [];

  // Sculpted beveled gable roof prism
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

  // 1. Complete Christmas Eve starry night sky dome with subtle Northern Lights
  const skyGeo = new THREE.SphereGeometry(285, 32, 20);
  const skyMat = new THREE.MeshBasicMaterial({
    map: textures.skyTexture,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  root.add(skyDome);

  // 1b. Gently twinkling Christmas Eve sky stars (single draw call, fog: false)
  const skyStarLights: FairyLightPoint[] = [];
  let starSeed = 1225;
  const starRand = () => {
    starSeed = (starSeed * 16807) % 2147483647;
    return (starSeed - 1) / 2147483646;
  };
  for (let i = 0; i < 68; i++) {
    // Concentrate sparkling hero stars across the forward sky dome visible in gameplay
    const azim = Math.PI + (starRand() - 0.5) * 2.0;
    const elev = 0.08 + starRand() * 0.26;
    const r = 258;
    const pos = new THREE.Vector3(
      Math.sin(azim) * Math.cos(elev) * r,
      Math.sin(elev) * r,
      Math.cos(azim) * Math.cos(elev) * r,
    );
    const warm = starRand() > 0.55;
    skyStarLights.push({
      pos,
      color: new THREE.Color(warm ? '#fff0c4' : '#cce8ff'),
      size: 2.2 + starRand() * 3.4,
      speed: 1.1 + starRand() * 1.9,
      phase: starRand() * Math.PI * 2,
    });
  }
  const skyStarShaderMat = new THREE.ShaderMaterial({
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
        float w = 0.5 + 0.5 * sin(uTime * aSpeed + aPhase);
        vTwinkle = 0.35 + 0.65 * (w * w);
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * (0.75 + 0.45 * w) * (540.0 / max(1.0, -mvPosition.z)), 3.0, 20.0);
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
        gl_FragColor = vec4(vColor * vTwinkle * 1.15, tex.a * vTwinkle);
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  const skyStarPoints = buildFairyGlowPoints(skyStarLights, skyStarShaderMat);
  if (skyStarPoints) {
    root.add(skyStarPoints);
  }

  // 1c. Luminous Christmas Eve Full Moon + dual concentric moonlight corona halos
  const moonPos = new THREE.Vector3(42, 58, -236);
  const moonDir = moonPos.clone().normalize();

  const moonOuterHaloMat = new THREE.SpriteMaterial({
    map: textures.fairyGlowSprite,
    color: '#96c8ff',
    transparent: true,
    opacity: 0.34,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonOuterHalo = new THREE.Sprite(moonOuterHaloMat);
  moonOuterHalo.position.copy(moonPos);
  moonOuterHalo.scale.set(132, 132, 1);
  root.add(moonOuterHalo);

  const moonInnerHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#fff2cf',
    transparent: true,
    opacity: 0.50,
    fog: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const moonInnerHalo = new THREE.Sprite(moonInnerHaloMat);
  moonInnerHalo.position.copy(moonPos);
  moonInnerHalo.scale.set(62, 62, 1);
  root.add(moonInnerHalo);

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
  root.add(moonDisc);

  // 1d. Drifting Moonlit Christmas Eve Winter Clouds framing the moon & snow-capped alpine peaks
  const cloudMats: THREE.SpriteMaterial[] = [];
  const driftingClouds: Array<{
    sprite: THREE.Sprite;
    baseX: number;
    baseY: number;
    driftSpeed: number;
    driftAmp: number;
    phase: number;
  }> = [];

  const cloudSpecs: Array<{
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
    // Luminous silver-ivory moonlit clouds poetically framing & softly kissing the lower rim of the full moon
    { x: 66, y: 50, z: -224, sx: 76, sy: 30, color: '#edf6ff', opacity: 0.72, speed: 0.042, amp: 10, phase: 0.2 },
    { x: 26, y: 46, z: -222, sx: 62, sy: 22, color: '#fff5e0', opacity: 0.56, speed: 0.048, amp: 8, phase: 2.9 },
    { x: 106, y: 60, z: -228, sx: 84, sy: 32, color: '#cbe2ff', opacity: 0.68, speed: 0.038, amp: 11, phase: 1.6 },
    // Sculpted silver-rimmed twilight winter cloud banks sweeping gracefully across the starry left & central sky
    { x: -72, y: 58, z: -226, sx: 92, sy: 34, color: '#b4d2f4', opacity: 0.70, speed: 0.034, amp: 12, phase: 0.8 },
    { x: -18, y: 50, z: -224, sx: 74, sy: 27, color: '#c6e0fa', opacity: 0.62, speed: 0.040, amp: 10, phase: 2.1 },
    { x: -118, y: 48, z: -222, sx: 88, sy: 32, color: '#94bae6', opacity: 0.66, speed: 0.031, amp: 11, phase: 4.0 },
    { x: -42, y: 36, z: -216, sx: 70, sy: 23, color: '#9ec4ee', opacity: 0.54, speed: 0.044, amp: 9, phase: 5.2 },
    // Soft horizon sky cloud gliding above the distant snow-capped valley pass
    { x: 4, y: 33, z: -216, sx: 82, sy: 22, color: '#a8cbf0', opacity: 0.52, speed: 0.029, amp: 13, phase: 1.7 },
    // Gentle misty alpine valley cloud wisps drifting between the far snow-capped peaks and mid-range foothills
    { x: -34, y: 20, z: -178, sx: 74, sy: 19, color: '#9ac0ea', opacity: 0.34, speed: 0.026, amp: 12, phase: 0.4 },
    { x: 38, y: 22, z: -182, sx: 78, sy: 20, color: '#b2d4f6', opacity: 0.34, speed: 0.028, amp: 12, phase: 3.3 },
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
    root.add(sp);
    driftingClouds.push({
      sprite: sp,
      baseX: cs.x,
      baseY: cs.y,
      driftSpeed: cs.speed,
      driftAmp: cs.amp,
      phase: cs.phase,
    });
  }

  // 2. Realistic Dual-Layer Snow-Capped Alpine Mountain Panorama (sharp craggy peaks + granite cliffs + glacial snow!)
  const farAlpineGeo = createAlpineMountainRangeGeometry({
    radius: 196,
    radialDepth: 58,
    baseY: -4,
    maxHeight: 54,
    angleSegments: 240,
    slopeSegments: 20,
    seedOffset: 0.85,
    snowLine: 0.36,
    mistColor: new THREE.Color('#23426e'),
    rockDark: new THREE.Color('#132038'),
    rockLit: new THREE.Color('#344f78'),
    snowShadow: new THREE.Color('#648ab8'),
    snowLit: new THREE.Color('#eef6ff'),
    moonDir,
  });
  const farAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  const farAlpineMesh = new THREE.Mesh(farAlpineGeo, farAlpineMat);
  root.add(farAlpineMesh);

  const midAlpineGeo = createAlpineMountainRangeGeometry({
    radius: 148,
    radialDepth: 44,
    baseY: -4,
    maxHeight: 27,
    angleSegments: 196,
    slopeSegments: 16,
    seedOffset: 3.6,
    snowLine: 0.42,
    mistColor: new THREE.Color('#1e3a64'),
    rockDark: new THREE.Color('#101d33'),
    rockLit: new THREE.Color('#2a446b'),
    snowShadow: new THREE.Color('#5379a6'),
    snowLit: new THREE.Color('#d8ebfc'),
    moonDir,
  });
  const midAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  const midAlpineMesh = new THREE.Mesh(midAlpineGeo, midAlpineMat);
  root.add(midAlpineMesh);

  // 3. Continuous packed snow roadbed (exact same 11.4m width & lane alignment!) + snowy tundra ground
  const roadWidth = 11.4;
  const roadLength = 220;
  const roadGeo = new THREE.PlaneGeometry(roadWidth, roadLength, 1, 1);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.roadAlbedo,
    bumpMap: textures.roadBump,
    bumpScale: 0.085,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.48,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.rotation.x = -Math.PI / 2;
  roadMesh.position.set(0, 0, -78);
  root.add(roadMesh);

  const groundGeo = new THREE.PlaneGeometry(260, roadLength);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.snowBankAlbedo,
    roughness: 0.84,
    metalness: 0.02,
    envMapIntensity: 0.38,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(0, -0.04, -78);
  root.add(groundMesh);

  // 4. Recycled village chunks — ALL static roadside geometry merged per material!
  const chunks: THREE.Group[] = [];
  for (let c = 0; c < CHUNK_COUNT; c++) {
    const batcher = new StaticGeometryBatcher();
    for (const [k, mat] of Object.entries(sharedMaterials)) {
      batcher.registerMaterial(k, mat);
    }

    // Continuous sculpted snowbanks hugging both edges of the road
    batchSculptedSnowbanks(batcher, c, unitSphere);

    // Rustic 3-rail snow-topped wooden fence strictly parallel along the road edges
    // with small natural walkway gaps in front of cottages
    for (const side of [-1, 1]) {
      const fx = side * 7.22;
      if (side === -1) {
        _mParent.copy(composeMat(fx, 0.14, -8.5));
        batchSnowFence(batcher, _mParent, 7.6, unitBox);
        _mParent.copy(composeMat(fx, 0.14, 5.8));
        batchSnowFence(batcher, _mParent, 12.8, unitBox);
      } else {
        _mParent.copy(composeMat(fx, 0.14, -5.8));
        batchSnowFence(batcher, _mParent, 12.8, unitBox);
        _mParent.copy(composeMat(fx, 0.14, 8.6));
        batchSnowFence(batcher, _mParent, 7.4, unitBox);
      }
    }

    const chunkStarPositions: Array<{ pos: THREE.Vector3; phase: number; scale: number }> = [];
    const chunkFairyLights: FairyLightPoint[] = [];

    // Varied weathered wooden cottages matching environment-house_b00bec21.jpg, pine groves, and radiant Christmas trees
    for (const side of [-1, 1]) {
      const houseIdx = c * 2 + (side === -1 ? 0 : 1);
      // Clear comfortable setback (13.8..15.6m) so road sightlines & obstacles stay 100% open
      const hx = side * (13.85 + (houseIdx % 3) * 0.85);
      const hz = side === -1 ? -2.8 + (c % 2) * 1.1 : 2.9 - (c % 2) * 1.0;
      const subtleYaw = ((houseIdx % 3) - 1) * 0.045;
      _mParent.copy(composeMat(hx, 0, hz, 0, (side === -1 ? 0 : Math.PI) + subtleYaw, 0));
      batchVillageHouse(
        batcher,
        _mParent,
        houseIdx,
        side,
        unitBox,
        unitCyl,
        unitCone,
        unitSphere,
        baseRoofGeo,
      );

      // Festive decorated Christmas trees with luminous twinkling red/green/blue/gold fairy lights:
      // Placed cleanly away from the yellow streetlamp beam so their multicolor sparkle shines vividly!
      // Left lamp is at z=-6.2 -> place left Christmas tree at z=+5.4;
      // Right lamp is at z=+6.8 -> place right Christmas tree at z=-5.6.
      const hasChristmasTree =
        (c % 2 === 0 && side === 1) || (c % 2 === 1 && side === -1) || (c % 3 === 0 && side === -1);
      if (hasChristmasTree) {
        const treeScale = 0.96 + (houseIdx % 2) * 0.14;
        const tx = side * 8.95;
        const tz = side === -1 ? 5.2 + (c % 2) * 0.8 : -5.4 - (c % 2) * 0.7;
        _mParent.copy(composeMat(tx, 0, tz, 0, houseIdx * 0.85, 0, treeScale, treeScale, treeScale));
        const starPos = batchChristmasTree(
          batcher,
          _mParent,
          houseIdx,
          unitCyl,
          unitCone,
          unitSphere,
          unitOct,
          twinkleKeys,
          fairyGlowColors,
          chunkFairyLights,
        );
        chunkStarPositions.push({ pos: starPos, phase: houseIdx * 1.37, scale: treeScale });
      }

      // Natural roadside pine tree cluster (varied heights per yard gap, clear of road & obstacles)
      const clusterBaseZ = side === -1 ? 9.2 : -9.2;
      const pineSpecs = [
        {
          x: side * (10.65 + (houseIdx % 2) * 0.85),
          z: clusterBaseZ + ((houseIdx % 3) - 1) * 0.7,
          s: 1.02 + (houseIdx % 3) * 0.22,
          seed: houseIdx * 3 + 1,
        },
        {
          x: side * (12.95 + ((houseIdx + 1) % 3) * 0.75),
          z: clusterBaseZ + (side === -1 ? -2.2 : 2.2),
          s: 0.78 + ((houseIdx + 1) % 2) * 0.24,
          seed: houseIdx * 3 + 2,
        },
        {
          x: side * (19.4 + (houseIdx % 3) * 2.2),
          z: -6.0 + (houseIdx % 4) * 3.8,
          s: 1.38 + (houseIdx % 3) * 0.2,
          seed: houseIdx * 3 + 3,
        },
      ];

      for (const p of pineSpecs) {
        _mParent.copy(composeMat(p.x, 0, p.z, 0, p.seed * 0.9, 0, p.s, p.s * (0.96 + (p.seed % 3) * 0.06), p.s));
        batchNaturalPineTree(batcher, _mParent, p.seed, unitCyl, unitCone, unitSphere);
      }
    }

    // Glowing vintage village lamp posts staggered cleanly along BOTH sides of the road
    const lampSpecs = [
      { side: -1, z: -6.2 },
      { side: 1, z: 6.8 },
    ];
    for (const spec of lampSpecs) {
      const lx = spec.side * 6.5;
      _mParent.copy(composeMat(lx, 0, spec.z, 0, spec.side === -1 ? 0 : Math.PI, 0));
      batchLampPost(batcher, _mParent, unitBox, unitCyl, unitCone);

      const bulbX = lx - spec.side * 0.68;
      batcher.add('lampCone', unitLampCone, composeMat(bulbX, 1.72, spec.z));
      batcher.add('lampPool', unitLampPool, composeMat(bulbX - spec.side * 0.25, 0.055, spec.z));
    }

    const chunk = batcher.buildGroup();

    // Add single-draw-call radiant twinkling fairy-light star-bokeh points for this chunk's Christmas trees
    const fairyPoints = buildFairyGlowPoints(chunkFairyLights, fairyGlowShaderMat);
    if (fairyPoints) {
      chunk.add(fairyPoints);
    }

    // Attach dual additive glow halos on each street lamp bulb
    lampSpecs.forEach((spec, sIdx) => {
      const bulbX = spec.side * 6.5 - spec.side * 0.68;
      const core = new THREE.Sprite(roadLampCoreMat);
      core.position.set(bulbX, 3.42, spec.z);
      core.scale.set(2.15, 2.15, 1);
      chunk.add(core);

      const halo = new THREE.Sprite(roadLampHaloMat);
      halo.position.set(bulbX, 3.42, spec.z);
      halo.scale.set(4.8, 4.8, 1);
      chunk.add(halo);

      lampSprites.push({ core, halo, phase: c * 1.3 + sIdx * 2.1 });
    });

    // Attach gentle warm sparkle sprite to each decorated Christmas tree star topper
    for (const star of chunkStarPositions) {
      const sp = new THREE.Sprite(roadLampHaloMat);
      sp.position.copy(star.pos);
      const baseScale = 1.25 * star.scale;
      sp.scale.set(baseScale, baseScale, 1);
      chunk.add(sp);
      treeStarSprites.push({ sprite: sp, phase: star.phase, baseScale });
    }

    chunk.position.z = 26 - c * CHUNK_LENGTH;
    chunks.push(chunk);
    root.add(chunk);
  }

  // 5. Start & Finish North Pole "NETLIFY" Archway Gateways (chroma-keyed from user's arch image + 3D depth & grounded snow plinths)
  const ARCH_IMAGE_URL = '/assets/aistudio/north-pole-arch-netlify-embossed_2d04656e.jpg';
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
    opacity: 0.42,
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

  interface ArchGateVisual {
    group: THREE.Group;
    frontMesh: THREE.Mesh;
    backMesh: THREE.Mesh;
    leftCore: THREE.Mesh;
    rightCore: THREE.Mesh;
    topCore: THREE.Mesh;
    leftSnow: THREE.Mesh;
    rightSnow: THREE.Mesh;
    leftShadow: THREE.Mesh;
    rightShadow: THREE.Mesh;
    glowSprites: THREE.Sprite[];
  }

  const createArchGateVisual = (phaseOffset: number): ArchGateVisual => {
    const group = new THREE.Group();
    group.visible = false;

    const frontMesh = new THREE.Mesh(archPlaneGeo, archFaceMat);
    frontMesh.position.set(0, 6.4, 0.22);
    group.add(frontMesh);

    const backMesh = new THREE.Mesh(archPlaneGeo, archFaceMat);
    backMesh.position.set(0, 6.4, -0.22);
    backMesh.rotation.y = Math.PI;
    group.add(backMesh);

    // Subtle 3D timber depth cores tucked strictly inside the visual pillar & crossbeam footprints
    const leftCore = new THREE.Mesh(archCorePillarGeo, sharedMaterials.bark);
    const rightCore = new THREE.Mesh(archCorePillarGeo, sharedMaterials.bark);
    const topCore = new THREE.Mesh(archCoreBeamGeo, sharedMaterials.bark);
    topCore.rotation.z = Math.PI / 2;
    group.add(leftCore, rightCore, topCore);

    // Grounded snow mounds & soft contact shadows under both pillar plinth bases
    const leftSnow = new THREE.Mesh(archSnowMoundGeo, sharedMaterials.snowPure);
    leftSnow.scale.set(1.15, 0.34, 0.85);
    const rightSnow = new THREE.Mesh(archSnowMoundGeo, sharedMaterials.snowPure);
    rightSnow.scale.set(1.15, 0.34, 0.85);
    group.add(leftSnow, rightSnow);

    const leftShadow = new THREE.Mesh(archShadowGeo, archShadowMat);
    leftShadow.rotation.x = -Math.PI / 2;
    leftShadow.position.y = 0.03;
    const rightShadow = new THREE.Mesh(archShadowGeo, archShadowMat);
    rightShadow.rotation.x = -Math.PI / 2;
    rightShadow.position.y = 0.03;
    group.add(leftShadow, rightShadow);

    // Warm festive golden glow accents softly illuminating the bells & wreath snowflake
    const glowSprites: THREE.Sprite[] = [];
    for (let g = 0; g < 3; g++) {
      const sp = new THREE.Sprite(archGlowMat);
      sp.userData.phase = phaseOffset + g * 1.4;
      group.add(sp);
      glowSprites.push(sp);
    }

    root.add(group);
    return {
      group,
      frontMesh,
      backMesh,
      leftCore,
      rightCore,
      topCore,
      leftSnow,
      rightSnow,
      leftShadow,
      rightShadow,
      glowSprites,
    };
  };

  const startArch = createArchGateVisual(0.2);
  const finishArch = createArchGateVisual(2.5);
  const archGates = [startArch, finishArch];

  const applyArchLayout = (
    worldW: number,
    worldH: number,
    leftPillarRatio: number,
    rightPillarRatio: number,
  ) => {
    const leftX = (leftPillarRatio - 0.5) * worldW;
    const rightX = (rightPillarRatio - 0.5) * worldW;
    const pillarH = worldH * 0.72;
    const beamY = worldH * 0.81;
    const beamSpan = Math.max(4, Math.abs(rightX - leftX) + 1.4);

    for (const gate of archGates) {
      gate.frontMesh.scale.set(worldW, worldH, 1);
      gate.frontMesh.position.set(0, worldH * 0.5 - 0.06, 0.22);

      gate.backMesh.scale.set(worldW, worldH, 1);
      gate.backMesh.position.set(0, worldH * 0.5 - 0.06, -0.22);

      gate.leftCore.scale.set(1, pillarH, 1);
      gate.leftCore.position.set(leftX, pillarH * 0.5, 0);

      gate.rightCore.scale.set(1, pillarH, 1);
      gate.rightCore.position.set(rightX, pillarH * 0.5, 0);

      gate.topCore.scale.set(1, beamSpan, 1);
      gate.topCore.position.set((leftX + rightX) * 0.5, beamY, 0);

      gate.leftSnow.position.set(leftX, 0.04, 0);
      gate.rightSnow.position.set(rightX, 0.04, 0);
      gate.leftShadow.position.set(leftX, 0.03, 0);
      gate.rightShadow.position.set(rightX, 0.03, 0);

      // Golden glow sprites at left bells, center wreath snowflake, and right bells
      gate.glowSprites[0].position.set(leftX * 0.96, worldH * 0.67, 0.34);
      gate.glowSprites[0].scale.set(2.4, 2.4, 1);
      gate.glowSprites[1].position.set(0, worldH * 0.77, 0.36);
      gate.glowSprites[1].scale.set(2.9, 2.9, 1);
      gate.glowSprites[2].position.set(rightX * 0.96, worldH * 0.67, 0.34);
      gate.glowSprites[2].scale.set(2.4, 2.4, 1);
    }
  };

  // Load and cleanly chroma-key the user's North Pole NETLIFY arch JPG in browser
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

      // Copy tightly cropped arch onto its own canvas so bottom plinth feet sit flush at y = 0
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
      tex.anisotropy = _isSoftwareGl ? 1 : 4;
      tex.needsUpdate = true;

      archTexture = tex;
      archFaceMat.map = tex;
      archFaceMat.needsUpdate = true;

      // Preserve exact natural aspect ratio while ensuring inner pillar span clears all 3 lanes cleanly
      const aspect = bounds.width / Math.max(1, bounds.height);
      const innerSpanRatio = Math.max(0.42, bounds.innerRightRatio - bounds.innerLeftRatio);
      const worldW = THREE.MathUtils.clamp(9.7 / innerSpanRatio, 14.8, 16.4);
      const worldH = worldW / aspect;

      applyArchLayout(worldW, worldH, bounds.pillarLeftCenterRatio, bounds.pillarRightCenterRatio);
      archReady = true;
    };
    archImg.src = ARCH_IMAGE_URL;
  }

  const finishArchCourseZ = COURSE_FINISH_DISTANCE + FINISH_ARCH_OFFSET_M;

  // Dispose temporary unit primitives now that all chunks are merged
  unitBox.dispose();
  unitCyl.dispose();
  unitCone.dispose();
  unitSphere.dispose();
  unitOct.dispose();
  unitLampCone.dispose();
  unitLampPool.dispose();
  baseRoofGeo.dispose();

  const totalTrackSpan = CHUNK_LENGTH * CHUNK_COUNT;

  const update = (distance: number, elapsedSec: number, isRunActive = true) => {
    const roadRepeatMeters = roadLength / 20;
    textures.roadAlbedo.offset.y = distance / roadRepeatMeters;
    textures.roadBump.offset.y = distance / roadRepeatMeters;
    textures.snowBankAlbedo.offset.y = distance / (roadLength / 18);

    skyDome.rotation.y = Math.sin(elapsedSec * 0.025) * 0.04;
    skyStarShaderMat.uniforms.uTime.value = elapsedSec;

    // Gentle living shimmer on the Christmas Eve moon corona & drifting winter clouds
    const moonBreath = 1 + Math.sin(elapsedSec * 0.9) * 0.035;
    moonInnerHalo.scale.set(62 * moonBreath, 62 * moonBreath, 1);
    moonOuterHalo.scale.set(132 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04), 132 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04), 1);
    for (let i = 0; i < driftingClouds.length; i++) {
      const c = driftingClouds[i];
      c.sprite.position.x = c.baseX + Math.sin(elapsedSec * c.driftSpeed + c.phase) * c.driftAmp;
      c.sprite.position.y = c.baseY + Math.cos(elapsedSec * c.driftSpeed * 0.7 + c.phase) * 0.8;
    }

    // Gentle living shimmer on roadside street lamp halos
    for (let i = 0; i < lampSprites.length; i++) {
      const item = lampSprites[i];
      const pulse = 1 + Math.sin(elapsedSec * 5.2 + item.phase) * 0.055;
      item.core.scale.setScalar(2.15 * pulse);
      item.halo.scale.setScalar(4.8 * pulse);
    }

    // Soft, asynchronous twinkling of red/green/blue/gold Christmas tree fairy lights (material emissive + GPU bokeh halos)
    fairyGlowShaderMat.uniforms.uTime.value = elapsedSec;
    for (let i = 0; i < twinkleChannels.length; i++) {
      const ch = twinkleChannels[i];
      // Smooth curved wave so bulbs glow warmly and dim softly without harsh strobe flashing
      const raw = 0.5 + 0.5 * Math.sin(elapsedSec * ch.speed + ch.phase);
      const wave = raw * raw * (3 - 2 * raw); // smoothstep
      ch.material.emissiveIntensity = 0.4 + wave * 3.1;
      ch.material.color.lerpColors(ch.dimColor, ch.baseColor, 0.30 + wave * 0.70);
    }

    // Gentle twinkle on golden Christmas tree star toppers
    starGoldMat.emissiveIntensity = 1.45 + 0.75 * (0.5 + 0.5 * Math.sin(elapsedSec * 2.8));
    for (let i = 0; i < treeStarSprites.length; i++) {
      const st = treeStarSprites[i];
      const s = st.baseScale * (0.88 + 0.24 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.1 + st.phase)));
      st.sprite.scale.set(s, s, 1);
    }

    // Position Start Arch (launch) and Finish Arch (victory line) along the snowy course
    const startTf = computeArchGateTransform(distance, START_ARCH_COURSE_Z, isRunActive);
    startArch.group.visible = archReady && startTf.visible;
    startArch.group.position.z = startTf.worldZ;

    const finishTf = computeArchGateTransform(distance, finishArchCourseZ, isRunActive);
    finishArch.group.visible = archReady && finishTf.visible;
    finishArch.group.position.z = finishTf.worldZ;

    for (const gate of archGates) {
      if (!gate.group.visible) continue;
      for (let g = 0; g < gate.glowSprites.length; g++) {
        const sp = gate.glowSprites[g];
        const baseS = g === 1 ? 2.9 : 2.4;
        const pulse = 0.92 + 0.16 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.4 + (sp.userData.phase as number)));
        sp.scale.set(baseS * pulse, baseS * pulse, 1);
      }
    }

    const behindCutoff = 34;
    const farHorizonZ = behindCutoff - totalTrackSpan;
    for (let i = 0; i < chunks.length; i++) {
      const shifted = ((distance - i * CHUNK_LENGTH) % totalTrackSpan + totalTrackSpan) % totalTrackSpan;
      chunks[i].position.z = farHorizonZ + shifted;
    }
  };

  const dispose = () => {
    archDisposed = true;
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints) {
        (obj as THREE.Mesh).geometry?.dispose();
      }
    });
    archTexture?.dispose();
    archFaceMat.dispose();
    archGlowMat.dispose();
    archShadowMat.dispose();
    skyMat.dispose();
    skyStarShaderMat.dispose();
    moonOuterHaloMat.dispose();
    moonInnerHaloMat.dispose();
    moonDiscMat.dispose();
    for (const cMat of cloudMats) {
      cMat.dispose();
    }
    farAlpineMat.dispose();
    midAlpineMat.dispose();
    roadMat.dispose();
    groundMat.dispose();
    roadLampCoreMat.dispose();
    roadLampHaloMat.dispose();
    fairyGlowShaderMat.dispose();
    for (const mat of Object.values(sharedMaterials)) {
      mat.dispose();
    }
  };

  return { root, update, dispose };
}
