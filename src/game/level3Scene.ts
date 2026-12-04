import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CourseItem } from '../shared/gameCore';
import {
  LEVEL3_FINISH_DISTANCE,
  level3ForestDensityAt,
  level3RoadFrameAt,
} from '../shared/level3Core';
import { FINISH_ARCH_OFFSET_M, chromaKeyMagentaRgba } from './archKeying';
import { type EntityTextureInputs, createCourseEntities } from './entities';
import type { ProceduralTexturePack } from './textures';

export interface Level3SceneController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (distance: number, landingY: number, elapsedSec: number, dt: number) => void;
  dispose: () => void;
}

const CHUNK_SPAN_M = 110;
const ROAD_HALF_WIDTH = 5.7; // Matches Level 1's exact 11.4m snowy roadbed
const FLOOR_HALF_WIDTH = 74;
const ARCH_IMAGE_URL = '/assets/aistudio/north-pole-arch-netlify-embossed_2d04656e.jpg';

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
const _mSub = new THREE.Matrix4();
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

interface TwinkleChannel {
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

/**
 * Generates a curved 3D ribbon geometry strictly following `level3RoadFrameAt(s)`
 * between course distances `zStart` and `zEnd`.
 */
function buildCurvedRibbonGeometry(
  zStart: number,
  zEnd: number,
  stepM: number,
  halfWidth: number,
  yOffset: number,
  uRepeat: number,
  vMetersPerRepeat: number,
): THREE.BufferGeometry {
  const steps = Math.max(2, Math.ceil((zEnd - zStart) / stepM));
  const rowCount = steps + 1;
  const positions = new Float32Array(rowCount * 2 * 3);
  const normals = new Float32Array(rowCount * 2 * 3);
  const uvs = new Float32Array(rowCount * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < rowCount; i++) {
    const s = zStart + (i / steps) * (zEnd - zStart);
    const f = level3RoadFrameAt(s);

    const lx = f.centerX - halfWidth * f.rightX;
    const lz = -s - halfWidth * f.rightZ;
    const rx = f.centerX + halfWidth * f.rightX;
    const rz = -s + halfWidth * f.rightZ;

    const vCoord = s / vMetersPerRepeat;
    const base = i * 2;

    positions[base * 3] = lx;
    positions[base * 3 + 1] = yOffset;
    positions[base * 3 + 2] = lz;
    normals[base * 3] = 0;
    normals[base * 3 + 1] = 1;
    normals[base * 3 + 2] = 0;
    uvs[base * 2] = 0;
    uvs[base * 2 + 1] = vCoord;

    positions[(base + 1) * 3] = rx;
    positions[(base + 1) * 3 + 1] = yOffset;
    positions[(base + 1) * 3 + 2] = rz;
    normals[(base + 1) * 3] = 0;
    normals[(base + 1) * 3 + 1] = 1;
    normals[(base + 1) * 3 + 2] = 0;
    uvs[(base + 1) * 2] = uRepeat;
    uvs[(base + 1) * 2 + 1] = vCoord;

    if (i < steps) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Natural snow-laden alpine pine tree matching Level 1's exact art style:
 * rugged bark trunk with flared roots, staggered drooping evergreen boughs, and sculptural snow pillows.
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
}

/**
 * Rustic 3-rail snow-topped wooden fence segment matching Level 1's fence art.
 */
function batchCurvedFenceSpan(
  batcher: StaticGeometryBatcher,
  zA: number,
  zB: number,
  side: -1 | 1,
  unitBox: THREE.BufferGeometry,
): void {
  const lat = side * 7.25;
  const fA = level3RoadFrameAt(zA);
  const fB = level3RoadFrameAt(zB);
  const ax = fA.centerX + lat * fA.rightX;
  const az = -zA + lat * fA.rightZ;
  const bx = fB.centerX + lat * fB.rightX;
  const bz = -zB + lat * fB.rightZ;

  const dx = bx - ax;
  const dz = bz - az;
  const segLen = Math.hypot(dx, dz);
  if (segLen < 0.2) return;

  const midX = (ax + bx) * 0.5;
  const midZ = (az + bz) * 0.5;
  const segYaw = Math.atan2(dx, dz);
  const spanMat = new THREE.Matrix4().copy(composeMat(midX, 0.14, midZ, 0, segYaw, 0));

  const pushPart = (key: string, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(spanMat, localMat);
    batcher.add(key, unitBox, _mFinal);
  };

  // End post at zA
  pushPart('fenceWood', composeMat(0, 0.56, -segLen * 0.5, 0, 0, 0, 0.21, 1.12, 0.21));
  pushPart('snowRoof', composeMat(0, 1.15, -segLen * 0.5, 0, 0, 0, 0.23, 0.08, 0.23));

  for (const ry of [0.28, 0.62, 0.94]) {
    pushPart('fenceWood', composeMat(0, ry, 0, 0, 0, 0, 0.11, 0.14, segLen + 0.06));
    pushPart('snowRoof', composeMat(0, ry + 0.085, 0, 0, 0, 0, 0.105, 0.055, segLen));
  }
}

/**
 * Adds a forked 3D wooden twig arm to a decorative roadside snowman.
 */
function batchTwigArm(
  batcher: StaticGeometryBatcher,
  parentMat: THREE.Matrix4,
  side: -1 | 1,
  shoulderY: number,
  raiseAngle: number,
  unitCyl: THREE.BufferGeometry,
): void {
  const push = (localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(parentMat, localMat);
    batcher.add('twigBark', unitCyl, _mFinal);
  };

  // Main upper-arm twig extending outward & upward from torso shoulder
  const baseZRot = -side * (Math.PI * 0.5 - raiseAngle);
  const sx = side * 0.54;
  const midX = sx + side * Math.cos(raiseAngle) * 0.42;
  const midY = shoulderY + Math.sin(raiseAngle) * 0.42;
  push(composeMat(midX, midY, 0.04, 0.06, 0, baseZRot, 0.042, 0.92, 0.042));

  // Elbow bend & three forked twig fingers
  const elbowX = sx + side * Math.cos(raiseAngle) * 0.82;
  const elbowY = shoulderY + Math.sin(raiseAngle) * 0.82;
  const subAngles = [raiseAngle + 0.34, raiseAngle + 0.02, raiseAngle - 0.36];
  const subLens = [0.42, 0.48, 0.34];
  for (let i = 0; i < subAngles.length; i++) {
    const a = subAngles[i];
    const len = subLens[i];
    const fx = elbowX + side * Math.cos(a) * (len * 0.5);
    const fy = elbowY + Math.sin(a) * (len * 0.5);
    push(composeMat(fx, fy, 0.04 + (i - 1) * 0.04, 0, 0, -side * (Math.PI * 0.5 - a), 0.025, len, 0.025));
  }
}

/**
 * Wraps a diagonal dark-green string-light wire coil studded with multicolored twinkling LED bulbs
 * and additive fairy-glow halos snugly around a snowman's snowball surface.
 */
function batchSnowmanLightCoil(
  batcher: StaticGeometryBatcher,
  snowmanMatrix: THREE.Matrix4,
  centerY: number,
  radius: number,
  tiltPitch: number,
  tiltRoll: number,
  bulbCount: number,
  seed: number,
  unitCyl: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  twinkleKeys: string[],
  fairyGlowColors: THREE.Color[],
  outLights: FairyLightPoint[],
): void {
  const ringMat = new THREE.Matrix4().copy(composeMat(0, centerY, 0, tiltPitch, 0, tiltRoll));
  const worldRingMat = new THREE.Matrix4().multiplyMatrices(snowmanMatrix, ringMat);

  const wireSegs = 20;
  const wireRad = radius + 0.032;
  for (let i = 0; i < wireSegs; i++) {
    const a0 = (i / wireSegs) * Math.PI * 2;
    const a1 = ((i + 1) / wireSegs) * Math.PI * 2;
    const midA = (a0 + a1) * 0.5;
    const segLen = 2 * wireRad * Math.sin(Math.PI / wireSegs) + 0.015;
    const wx = Math.cos(midA) * wireRad;
    const wz = Math.sin(midA) * wireRad;
    const tangentYaw = -midA;
    _mFinal.multiplyMatrices(
      worldRingMat,
      composeMat(wx, 0, wz, Math.PI / 2, tangentYaw, 0, 0.016, segLen, 0.016),
    );
    batcher.add('lightWire', unitCyl, _mFinal);
  }

  for (let b = 0; b < bulbCount; b++) {
    const ang = (b / bulbCount) * Math.PI * 2 + seed * 0.37;
    const outR = radius + 0.075;
    const bx = Math.cos(ang) * outR;
    const bz = Math.sin(ang) * outR;
    const seq = seed * 11 + b;
    const key = twinkleKeys[seq % twinkleKeys.length];
    const color = fairyGlowColors[seq % fairyGlowColors.length];

    // Tiny bulb socket + vivid glowing teardrop LED bulb
    _mFinal.multiplyMatrices(worldRingMat, composeMat(bx, 0.02, bz, 0, 0, 0, 0.028, 0.038, 0.028));
    batcher.add('lightWire', unitCyl, _mFinal);

    _mFinal.multiplyMatrices(worldRingMat, composeMat(bx, -0.024, bz, 0, 0, 0, 0.066, 0.09, 0.066));
    batcher.add(key, unitSphere, _mFinal);

    const worldBulb = new THREE.Vector3(bx, -0.024, bz).applyMatrix4(worldRingMat);
    outLights.push({
      pos: worldBulb,
      color,
      size: 1.05 + ((seq * 13) % 4) * 0.11,
      speed: 1.65 + ((seq * 7) % 7) * 0.24,
      phase: (seq * 2.13 + seed * 0.91) % (Math.PI * 2),
    });
  }
}

/**
 * Decorative Roadside Snowman Variant 1 — "Classic" (inspired by level3-snowman-lights-classic_7ae7ff2e.jpg):
 * - 3 stacked snowballs, black felt top hat with crimson ribbon band, dark forest-green knit scarf,
 *   carrot nose, coal eyes + 7-coal smile + 3 chest buttons, forked twig arms,
 *   and 2 diagonal coils of multicolored softly twinkling string lights.
 * - Strictly decorative (placed outside road behind snowbanks; ZERO collision hitbox).
 */
function batchClassicLightedSnowman(
  batcher: StaticGeometryBatcher,
  snowmanMatrix: THREE.Matrix4,
  seed: number,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  twinkleKeys: string[],
  fairyGlowColors: THREE.Color[],
  outLights: FairyLightPoint[],
): void {
  const push = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(snowmanMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  // Sculpted snowbase mound collar anchoring the snowman naturally in roadside snow
  push('snowBank', unitSphere, composeMat(0, 0.12, 0, 0, 0, 0, 1.02, 0.24, 1.02));

  // 3 stacked textured snowballs (bottom, mid-torso, head)
  push('snowmanSnow', unitSphere, composeMat(0, 0.68, 0, 0, 0, 0, 0.78, 0.72, 0.78));
  push('snowmanSnow', unitSphere, composeMat(0, 1.56, 0, 0, 0, 0, 0.56, 0.53, 0.56));
  push('snowmanSnow', unitSphere, composeMat(0, 2.26, 0, 0, 0, 0, 0.39, 0.38, 0.39));

  // Classic black felt top hat with wide flat brim & bright crimson ribbon band
  push('hatBlack', unitCyl, composeMat(0, 2.57, 0, -0.04, 0, 0.03, 0.54, 0.05, 0.54));
  push('scarfCrimson', unitCyl, composeMat(0, 2.66, 0, -0.04, 0, 0.03, 0.355, 0.15, 0.355));
  push('hatBlack', unitCyl, composeMat(0, 2.94, 0, -0.04, 0, 0.03, 0.35, 0.44, 0.35));

  // Dark forest-green ribbed knit scarf wrapped around neck + twin hanging front-right tails
  push('scarfGreen', unitCyl, composeMat(0, 1.94, 0, 0.04, 0, 0, 0.42, 0.19, 0.42));
  push('scarfGreen', unitBox, composeMat(0.24, 1.54, 0.44, -0.14, 0.22, -0.04, 0.21, 0.72, 0.08));
  push('scarfGreen', unitBox, composeMat(0.14, 1.46, 0.48, -0.10, 0.12, 0.05, 0.18, 0.64, 0.07));

  // Face: carrot nose, coal eyes, friendly 7-coal smile
  push('carrot', unitCone, composeMat(0, 2.26, 0.49, Math.PI * 0.48, 0, 0, 0.062, 0.28, 0.062));
  push('coal', unitSphere, composeMat(-0.14, 2.36, 0.34, 0, 0, 0, 0.046, 0.046, 0.04));
  push('coal', unitSphere, composeMat(0.14, 2.36, 0.34, 0, 0, 0, 0.046, 0.046, 0.04));
  for (let m = -3; m <= 3; m++) {
    const mx = m * 0.055;
    const my = 2.12 + m * m * 0.011;
    const mz = Math.sqrt(Math.max(0.08, 0.39 * 0.39 - mx * mx)) + 0.01;
    push('coal', unitSphere, composeMat(mx, my, mz, 0, 0, 0, 0.028, 0.028, 0.026));
  }

  // 3 vertical coal chest buttons
  for (const by of [1.72, 1.54, 1.36]) {
    const bz = Math.sqrt(Math.max(0.1, 0.56 * 0.56 - (by - 1.56) * (by - 1.56))) + 0.02;
    push('coal', unitSphere, composeMat(-0.02, by, bz, 0, 0, 0, 0.052, 0.052, 0.042));
  }

  // Forked dark-bark twig arms raised warmly outward
  batchTwigArm(batcher, snowmanMatrix, -1, 1.66, 0.46, unitCyl);
  batchTwigArm(batcher, snowmanMatrix, 1, 1.66, 0.48, unitCyl);

  // Two diagonal coils of twinkling multicolored string lights around torso and base
  batchSnowmanLightCoil(
    batcher,
    snowmanMatrix,
    1.52,
    0.57,
    0.26,
    0.28,
    12,
    seed * 2 + 1,
    unitCyl,
    unitSphere,
    twinkleKeys,
    fairyGlowColors,
    outLights,
  );
  batchSnowmanLightCoil(
    batcher,
    snowmanMatrix,
    0.72,
    0.79,
    0.18,
    0.26,
    14,
    seed * 2 + 2,
    unitCyl,
    unitSphere,
    twinkleKeys,
    fairyGlowColors,
    outLights,
  );
}

/**
 * Decorative Roadside Snowman Variant 2 — "Playful" (inspired by level3-snowman-lights-playful_7c6a4467.jpg):
 * - 3 snowballs with slight joyful head tilt, textured slate-blue knit earflap beanie with top pom-pom
 *   and dangling braided side ear-tassels, crimson-red knit scarf, carrot nose, cheerful coal smile + 2 chest buttons,
 *   higher waving forked twig arms, and 3 diagonal festive rings of twinkling multicolored lights.
 * - Strictly decorative (placed outside road behind snowbanks; ZERO collision hitbox).
 */
function batchPlayfulLightedSnowman(
  batcher: StaticGeometryBatcher,
  snowmanMatrix: THREE.Matrix4,
  seed: number,
  unitBox: THREE.BufferGeometry,
  unitCyl: THREE.BufferGeometry,
  unitCone: THREE.BufferGeometry,
  unitSphere: THREE.BufferGeometry,
  twinkleKeys: string[],
  fairyGlowColors: THREE.Color[],
  outLights: FairyLightPoint[],
): void {
  const push = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(snowmanMatrix, localMat);
    batcher.add(key, geo, _mFinal);
  };

  // Sculpted roadside snow collar
  push('snowBank', unitSphere, composeMat(0, 0.12, 0, 0, 0, 0, 1.04, 0.24, 1.04));

  // 3 stacked snowballs with slight playful lean
  push('snowmanSnow', unitSphere, composeMat(0, 0.66, 0, 0, 0, 0, 0.80, 0.71, 0.80));
  push('snowmanSnow', unitSphere, composeMat(0.02, 1.54, 0, 0, 0, -0.04, 0.56, 0.52, 0.56));

  // Slightly tilted playful head + earflap beanie sub-frame
  _mSub.multiplyMatrices(snowmanMatrix, composeMat(0.06, 2.24, 0.02, 0.02, 0.05, -0.11));
  const pushHead = (key: string, geo: THREE.BufferGeometry, localMat: THREE.Matrix4) => {
    _mFinal.multiplyMatrices(_mSub, localMat);
    batcher.add(key, geo, _mFinal);
  };

  pushHead('snowmanSnow', unitSphere, composeMat(0, 0, 0, 0, 0, 0, 0.39, 0.38, 0.39));

  // Slate-blue knit earflap beanie: domed crown, thick ribbed cuff, fluffy top pom-pom, and dangling side braids
  pushHead('beanieBlue', unitSphere, composeMat(0, 0.14, -0.01, 0, 0, 0, 0.415, 0.36, 0.415));
  pushHead('beanieBlueDark', unitCyl, composeMat(0, 0.12, -0.01, 0.08, 0, 0, 0.435, 0.16, 0.435));
  pushHead('beanieBlue', unitSphere, composeMat(0, 0.54, -0.04, 0, 0, 0, 0.14, 0.14, 0.14));
  // Left & right earflap panels + dangling braided ear-tassels with cute blue pom tips
  for (const side of [-1, 1] as const) {
    pushHead('beanieBlueDark', unitBox, composeMat(side * 0.38, -0.06, -0.02, 0, 0, -side * 0.18, 0.09, 0.30, 0.18));
    pushHead('beanieBlue', unitCyl, composeMat(side * 0.42, -0.34, 0.02, 0.06, 0, -side * 0.12, 0.036, 0.38, 0.036));
    pushHead('beanieBlueDark', unitSphere, composeMat(side * 0.44, -0.54, 0.04, 0, 0, 0, 0.072, 0.078, 0.072));
  }

  // Cheerful tilted face: carrot nose, coal eyes, wide smiling coal arc
  pushHead('carrot', unitCone, composeMat(0.01, 0.01, 0.47, Math.PI * 0.46, 0, 0, 0.064, 0.27, 0.064));
  pushHead('coal', unitSphere, composeMat(-0.13, 0.11, 0.34, 0, 0, 0, 0.046, 0.046, 0.04));
  pushHead('coal', unitSphere, composeMat(0.14, 0.11, 0.34, 0, 0, 0, 0.046, 0.046, 0.04));
  for (let m = -3; m <= 3; m++) {
    const mx = m * 0.058;
    const my = -0.14 + m * m * 0.014;
    const mz = Math.sqrt(Math.max(0.08, 0.39 * 0.39 - mx * mx)) + 0.01;
    pushHead('coal', unitSphere, composeMat(mx, my, mz, 0, 0, 0, 0.029, 0.029, 0.026));
  }

  // Crimson-red ribbed knit scarf wrapped snugly around neck with hanging double tails
  push('scarfCrimson', unitCyl, composeMat(0.04, 1.91, 0.01, 0.05, 0, -0.06, 0.44, 0.20, 0.44));
  push('scarfCrimson', unitBox, composeMat(0.25, 1.48, 0.45, -0.14, 0.20, -0.03, 0.22, 0.74, 0.085));
  push('scarfCrimson', unitBox, composeMat(0.15, 1.42, 0.49, -0.10, 0.10, 0.06, 0.18, 0.62, 0.075));

  // 2 chunky coal chest buttons
  for (const by of [1.66, 1.44]) {
    const bz = Math.sqrt(Math.max(0.1, 0.56 * 0.56 - (by - 1.54) * (by - 1.54))) + 0.02;
    push('coal', unitSphere, composeMat(-0.02, by, bz, 0, 0, 0, 0.056, 0.056, 0.044));
  }

  // Joyfully higher-waving forked twig arms
  batchTwigArm(batcher, snowmanMatrix, -1, 1.66, 0.84, unitCyl);
  batchTwigArm(batcher, snowmanMatrix, 1, 1.62, 0.72, unitCyl);

  // Three festive diagonal coils of twinkling multicolored string lights around waist & base
  batchSnowmanLightCoil(
    batcher,
    snowmanMatrix,
    1.56,
    0.57,
    0.22,
    -0.30,
    10,
    seed * 3 + 1,
    unitCyl,
    unitSphere,
    twinkleKeys,
    fairyGlowColors,
    outLights,
  );
  batchSnowmanLightCoil(
    batcher,
    snowmanMatrix,
    1.16,
    0.66,
    -0.14,
    0.16,
    11,
    seed * 3 + 2,
    unitCyl,
    unitSphere,
    twinkleKeys,
    fairyGlowColors,
    outLights,
  );
  batchSnowmanLightCoil(
    batcher,
    snowmanMatrix,
    0.68,
    0.81,
    0.24,
    -0.28,
    13,
    seed * 3 + 3,
    unitCyl,
    unitSphere,
    twinkleKeys,
    fairyGlowColors,
    outLights,
  );
}

/**
 * Generates a realistic 360-degree snow-capped alpine mountain panorama matching Level 1's skyline art.
 */
function createAlpineMountainRangeGeometry(
  radius: number,
  radialDepth: number,
  baseY: number,
  maxHeight: number,
  angleSegments: number,
  slopeSegments: number,
  seedOffset: number,
  snowLine: number,
  mistColor: THREE.Color,
  rockDark: THREE.Color,
  rockLit: THREE.Color,
  snowShadow: THREE.Color,
  snowLit: THREE.Color,
  moonDir: THREE.Vector3,
): THREE.BufferGeometry {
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
      ridgeSample(theta, 4.0, seedOffset + 0.35, 1.5) * 0.34 +
      ridgeSample(theta, 9.0, seedOffset * 1.7 + 1.1, 1.7) * 0.24 +
      ridgeSample(theta, 17.0, seedOffset * 2.3 + 2.4, 1.8) * 0.16 +
      ridgeSample(theta, 31.0, seedOffset * 3.1 + 0.7, 1.8) * 0.09;

    const dF = Math.atan2(Math.sin(theta - Math.PI), Math.cos(theta - Math.PI));
    h +=
      sharpPeak(dF, -0.48, 0.21, 0.55) +
      sharpPeak(dF, -0.22, 0.14, 0.28) +
      sharpPeak(dF, 0.05, 0.15, 0.32) +
      sharpPeak(dF, 0.40, 0.22, 0.56) +
      sharpPeak(dF, -0.76, 0.22, 0.44) +
      sharpPeak(dF, 0.78, 0.22, 0.40);

    const moonSaddle = Math.exp(-Math.pow((dF - 0.18) / 0.12, 2)) * 0.22;
    return Math.min(1.22, Math.max(0.14, h - moonSaddle));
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
      const cragNoise = ((sharpRibA * sharpRibA - 0.36) * 0.65 + (sharpRibB - 0.5) * 0.55) * flankWeight;
      const ridgeCrestShift = Math.sin(theta * 18.0 + seedOffset) * 5.0 * Math.pow(ridgeT, 0.75);

      const y = baseY + Math.max(0, peakProfile * slopeShape * maxHeight + cragNoise * maxHeight * 0.14);
      const r = radius + (v - 0.5) * radialDepth + ridgeCrestShift + cragNoise * 6.5;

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
      Math.min(1, summitSnow * 0.84 + slopeSnow * 0.46 + moonSnowBoost - steepGraniteCut),
    );

    rockCol.copy(rockDark).lerp(rockLit, 0.18 + moonDot * 0.82);
    snowCol.copy(snowShadow).lerp(snowLit, 0.16 + moonDot * 0.84);
    finalCol.copy(rockCol).lerp(snowCol, snowMask);

    const mistT = Math.pow(Math.max(0, 1 - hNorm / 0.38), 1.65) * 0.68;
    finalCol.lerp(mistColor, mistT);

    colors[idx * 3] = finalCol.r;
    colors[idx * 3 + 1] = finalCol.g;
    colors[idx * 3 + 2] = finalCol.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

interface ForestChunkRecord {
  group: THREE.Group;
  zStart: number;
  zEnd: number;
}

export function createLevel3Scene(
  textures: ProceduralTexturePack,
  entityTextures: EntityTextureInputs,
  isSoftwareGl: boolean,
): Level3SceneController {
  const root = new THREE.Group();

  // Separate sky backdrop rotating gently by -frame.yaw as the road curves left & right
  const skyBackdropGroup = new THREE.Group();
  root.add(skyBackdropGroup);

  // Tangent-aligned curve container so Santa always sits at X=0, Z=0 looking straight down -Z
  const curveAlignGroup = new THREE.Group();
  root.add(curveAlignGroup);

  const worldScrollGroup = new THREE.Group();
  curveAlignGroup.add(worldScrollGroup);

  // --- 1. Christmas Eve Starry Sky, Luminous Moon, Drifting Clouds & Dual-Layer Alpine Mountains ---
  const moonPos = new THREE.Vector3(56, 58, -236);
  const moonDir = moonPos.clone().normalize();

  const skyGeo = new THREE.SphereGeometry(265, 28, 18);
  const skyMat = new THREE.MeshBasicMaterial({
    map: textures.skyTexture,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyBackdropGroup.add(skyDome);

  // Full luminous moon + soft corona (skyDome already carries painted aurora borealis ribbons!)
  const moonOuterHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#9ecbff',
    transparent: true,
    opacity: 0.3,
    blending: THREE.AdditiveBlending,
    fog: false,
    depthWrite: false,
  });
  const moonOuterHalo = new THREE.Sprite(moonOuterHaloMat);
  moonOuterHalo.position.copy(moonPos).add(new THREE.Vector3(0, 0, -2));
  moonOuterHalo.scale.set(126, 126, 1);
  skyBackdropGroup.add(moonOuterHalo);

  const moonInnerHaloMat = new THREE.SpriteMaterial({
    map: textures.warmGlowSprite,
    color: '#fff4d4',
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    fog: false,
    depthWrite: false,
  });
  const moonInnerHalo = new THREE.Sprite(moonInnerHaloMat);
  moonInnerHalo.position.copy(moonPos).add(new THREE.Vector3(0, 0, -1));
  moonInnerHalo.scale.set(58, 58, 1);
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

  // Drifting moonlit clouds matching Level 1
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
    { x: 64, y: 50, z: -222, sx: 76, sy: 30, color: '#edf6ff', opacity: 0.7, speed: 0.04, amp: 9, phase: 0.3 },
    { x: 22, y: 46, z: -218, sx: 62, sy: 22, color: '#fff5e0', opacity: 0.54, speed: 0.045, amp: 8, phase: 2.8 },
    { x: -68, y: 56, z: -224, sx: 92, sy: 34, color: '#b4d2f4', opacity: 0.68, speed: 0.032, amp: 11, phase: 1.0 },
    { x: -16, y: 48, z: -220, sx: 74, sy: 26, color: '#c6e0fa', opacity: 0.6, speed: 0.038, amp: 10, phase: 2.3 },
    { x: -115, y: 48, z: -220, sx: 84, sy: 30, color: '#94bae6', opacity: 0.64, speed: 0.03, amp: 10, phase: 4.1 },
    { x: 102, y: 58, z: -226, sx: 82, sy: 30, color: '#cbe2ff', opacity: 0.65, speed: 0.036, amp: 10, phase: 1.7 },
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

  // Dual-layer realistic snow-capped alpine mountains
  const farAlpineGeo = createAlpineMountainRangeGeometry(
    198,
    56,
    -5,
    54,
    isSoftwareGl ? 156 : 220,
    isSoftwareGl ? 14 : 18,
    1.15,
    0.36,
    new THREE.Color('#23426e'),
    new THREE.Color('#132038'),
    new THREE.Color('#344f78'),
    new THREE.Color('#648ab8'),
    new THREE.Color('#eef6ff'),
    moonDir,
  );
  const farAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(farAlpineGeo, farAlpineMat));

  const midAlpineGeo = createAlpineMountainRangeGeometry(
    152,
    42,
    -5,
    27,
    isSoftwareGl ? 132 : 180,
    isSoftwareGl ? 12 : 15,
    4.25,
    0.42,
    new THREE.Color('#1e3a64'),
    new THREE.Color('#101d33'),
    new THREE.Color('#2a446b'),
    new THREE.Color('#5379a6'),
    new THREE.Color('#d8ebfc'),
    moonDir,
  );
  const midAlpineMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: textures.mountainTexture,
    fog: false,
  });
  skyBackdropGroup.add(new THREE.Mesh(midAlpineGeo, midAlpineMat));

  // --- 2. Cloned Road & Snow Floor Textures (Zero Interference with Level 1!) ---
  const l3RoadAlbedo = textures.roadAlbedo.clone();
  l3RoadAlbedo.repeat.set(1, 1);
  l3RoadAlbedo.offset.set(0, 0);
  l3RoadAlbedo.needsUpdate = true;

  const l3RoadBump = textures.roadBump.clone();
  l3RoadBump.repeat.set(1, 1);
  l3RoadBump.offset.set(0, 0);
  l3RoadBump.needsUpdate = true;

  const l3SnowFloorTex = textures.snowBankAlbedo.clone();
  l3SnowFloorTex.repeat.set(1, 1);
  l3SnowFloorTex.offset.set(0, 0);
  l3SnowFloorTex.needsUpdate = true;

  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: l3RoadAlbedo,
    bumpMap: l3RoadBump,
    bumpScale: 0.085,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.48,
  });

  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: l3SnowFloorTex,
    roughness: 0.84,
    metalness: 0.02,
    envMapIntensity: 0.38,
  });

  // --- 3. Shared Forest & Decorative Lighted Snowman Materials (Matched to Level 1) ---
  const sharedMaterials: Record<string, THREE.Material> = {
    snowRoof: new THREE.MeshStandardMaterial({ color: '#f1f8ff', roughness: 0.66, metalness: 0.02, envMapIntensity: 0.45 }),
    snowBank: new THREE.MeshStandardMaterial({ color: '#e4f0fc', roughness: 0.78, metalness: 0.02, envMapIntensity: 0.42 }),
    snowBankShade: new THREE.MeshStandardMaterial({ color: '#b4cee6', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.34 }),
    snowmanSnow: new THREE.MeshStandardMaterial({ color: '#f4f9ff', roughness: 0.68, metalness: 0.02, envMapIntensity: 0.48 }),
    fenceWood: new THREE.MeshStandardMaterial({ color: '#6b4d38', map: textures.fenceWoodAlbedo, roughness: 0.88, metalness: 0.03, envMapIntensity: 0.28 }),
    trunk: new THREE.MeshStandardMaterial({ color: '#613f29', map: textures.barkAlbedo, roughness: 0.92, metalness: 0.02, envMapIntensity: 0.25 }),
    pinePlain: new THREE.MeshStandardMaterial({ color: '#21513b', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.3 }),
    pineMid: new THREE.MeshStandardMaterial({ color: '#2b6144', roughness: 0.84, metalness: 0.02, envMapIntensity: 0.32 }),
    pineDark: new THREE.MeshStandardMaterial({ color: '#193f2d', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    hatBlack: new THREE.MeshStandardMaterial({ color: '#1d2026', roughness: 0.86, metalness: 0.05, envMapIntensity: 0.25 }),
    scarfGreen: new THREE.MeshStandardMaterial({ color: '#1c6338', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    scarfCrimson: new THREE.MeshStandardMaterial({ color: '#b92428', roughness: 0.84, metalness: 0.03, envMapIntensity: 0.3 }),
    beanieBlue: new THREE.MeshStandardMaterial({ color: '#4276b0', roughness: 0.86, metalness: 0.02, envMapIntensity: 0.32 }),
    beanieBlueDark: new THREE.MeshStandardMaterial({ color: '#2f5a8c', roughness: 0.88, metalness: 0.02, envMapIntensity: 0.28 }),
    carrot: new THREE.MeshStandardMaterial({ color: '#eb6c1c', roughness: 0.56, metalness: 0.04, envMapIntensity: 0.42 }),
    coal: new THREE.MeshStandardMaterial({ color: '#1c2026', roughness: 0.52, metalness: 0.08, envMapIntensity: 0.35 }),
    twigBark: new THREE.MeshStandardMaterial({ color: '#4c3220', roughness: 0.92, metalness: 0.02, envMapIntensity: 0.22 }),
    lightWire: new THREE.MeshStandardMaterial({ color: '#193524', roughness: 0.72, metalness: 0.12, envMapIntensity: 0.28 }),
  };

  // Gently twinkling multicolored LED bulb channels (red, green, gold, blue × 3 staggered phases)
  const twinklePalette = [
    { name: 'Red', bright: '#ff3044', dim: '#6a121b' },
    { name: 'Green', bright: '#28f06a', dim: '#0f5d29' },
    { name: 'Gold', bright: '#ffd242', dim: '#785512' },
    { name: 'Blue', bright: '#34a8ff', dim: '#124074' },
  ];
  const twinkleChannels: TwinkleChannel[] = [];
  const twinkleKeys: string[] = [];

  for (let p = 0; p < 3; p++) {
    for (let cIdx = 0; cIdx < twinklePalette.length; cIdx++) {
      const pal = twinklePalette[cIdx];
      const key = `smTwinkle${pal.name}${p}`;
      const baseColor = new THREE.Color(pal.bright);
      const dimColor = new THREE.Color(pal.dim);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor.clone(),
        emissive: baseColor.clone(),
        emissiveIntensity: 1.9,
        roughness: 0.16,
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
        speed: 1.65 + ((p * 4 + cIdx) % 5) * 0.41 + p * 0.19,
        phase: (p * 2.17 + cIdx * 1.53) % (Math.PI * 2),
      });
    }
  }

  const fairyGlowColors = [
    new THREE.Color('#ff3648'),
    new THREE.Color('#2aff78'),
    new THREE.Color('#ffd64a'),
    new THREE.Color('#3cb4ff'),
  ];

  // Single-draw-call GPU shader for soft, festive twinkling bulb halos (zero dynamic PointLights!)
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
        vTwinkle = 0.48 + 0.46 * smoothWave + 0.16 * sparkle * smoothWave;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        float pulseScale = 0.82 + 0.34 * smoothWave;
        gl_PointSize = clamp(aSize * pulseScale * (210.0 / dist), 3.5, 26.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uSprite;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        if (tex.a < 0.03) discard;
        // Crisp jewel-colored Christmas light glow (keeps red/green/gold/blue vibrant against white snow!)
        vec3 col = mix(vColor, vec3(1.0, 0.99, 0.95), smoothstep(0.76, 0.99, tex.a) * 0.36);
        gl_FragColor = vec4(col * vTwinkle * 1.05, tex.a * min(0.86, vTwinkle * 0.82));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // --- 4. Build Chunked Curved Pine Forest World (ZERO Houses; Varying Pine Density + Roadside Lighted Snowmen) ---
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 7);
  const unitCone = new THREE.ConeGeometry(1, 1, 7);
  const unitSphere = new THREE.SphereGeometry(1, 8, 6);

  // Deterministic decorative lighted snowman placements strictly behind snowbanks (ZERO hitbox!)
  interface DecorativeSnowmanPlacement {
    z: number;
    side: -1 | 1;
    latAbs: number;
    variant: 'classic' | 'playful';
    scale: number;
    seed: number;
  }

  const snowmanPlacements: DecorativeSnowmanPlacement[] = [
    // Opening welcome snowmen cleanly past the landing fence so BOTH variations shine unobstructed!
    { z: 90, side: 1, latAbs: 8.35, variant: 'classic', scale: 1.22, seed: 11 },
    { z: 126, side: -1, latAbs: 8.4, variant: 'playful', scale: 1.22, seed: 12 },
  ];

  // Scenic alternating roadside lighted snowmen along the forest curves
  let smIdx = 2;
  for (let sz = 205; sz < LEVEL3_FINISH_DISTANCE - 75; sz += 84) {
    const side: -1 | 1 = smIdx % 2 === 0 ? 1 : -1;
    const variant: 'classic' | 'playful' = smIdx % 2 === 0 ? 'classic' : 'playful';
    const jitter = ((smIdx * 37) % 13) - 6;
    snowmanPlacements.push({
      z: sz + jitter,
      side,
      latAbs: 8.35 + ((smIdx * 19) % 4) * 0.3,
      variant,
      scale: 1.18 + (smIdx % 3) * 0.06,
      seed: 20 + smIdx,
    });
    smIdx += 1;
  }

  // Celebratory twin lighted snowmen flanking the Pine Forest Finish Arch
  const finishArchCourseZ = LEVEL3_FINISH_DISTANCE + FINISH_ARCH_OFFSET_M;
  snowmanPlacements.push(
    { z: finishArchCourseZ - 9, side: -1, latAbs: 8.5, variant: 'playful', scale: 1.26, seed: 91 },
    { z: finishArchCourseZ - 9, side: 1, latAbs: 8.5, variant: 'classic', scale: 1.26, seed: 92 },
  );

  const chunks: ForestChunkRecord[] = [];
  const totalStartZ = -28;
  const totalEndZ = LEVEL3_FINISH_DISTANCE + 95;
  let globalTreeSeed = 101;

  for (let zStart = totalStartZ; zStart < totalEndZ; zStart += CHUNK_SPAN_M) {
    const zEnd = Math.min(totalEndZ, zStart + CHUNK_SPAN_M);
    const chunkGroup = new THREE.Group();

    // Curved packed-snow 3-lane roadbed (11.4m wide, exact Level 1 snow track texture!)
    const roadGeo = buildCurvedRibbonGeometry(zStart, zEnd, 4.0, ROAD_HALF_WIDTH, 0.0, 1, 11.0);
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.matrixAutoUpdate = false;
    roadMesh.updateMatrix();
    chunkGroup.add(roadMesh);

    // Wide curved snowy forest floor
    const floorGeo = buildCurvedRibbonGeometry(zStart, zEnd, 5.5, FLOOR_HALF_WIDTH, -0.05, 16, 12.2);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.matrixAutoUpdate = false;
    floorMesh.updateMatrix();
    chunkGroup.add(floorMesh);

    const batcher = new StaticGeometryBatcher();
    for (const [k, mat] of Object.entries(sharedMaterials)) {
      batcher.registerMaterial(k, mat);
    }

    // Continuous sculpted curved roadside snowbanks matching Level 1's snowbanks
    for (let s = zStart + 2.2; s < zEnd; s += 4.4) {
      const f = level3RoadFrameAt(s);
      for (const side of [-1, 1] as const) {
        const wave = Math.sin(s * 0.28 + side * 1.25);
        const sx = 1.55 + (wave * 0.5 + 0.5) * 0.48;
        const sy = 0.52 + (Math.cos(s * 0.21 + side) * 0.5 + 0.5) * 0.28;
        const sz = 2.9;

        const shadeLat = side * (6.36 + wave * 0.16);
        batcher.add(
          'snowBankShade',
          unitSphere,
          composeMat(
            f.centerX + shadeLat * f.rightX,
            0.05,
            -s + shadeLat * f.rightZ,
            0,
            f.yaw,
            0,
            sx * 0.95,
            sy * 0.56,
            sz * 1.04,
          ),
        );
        const bankLat = side * (6.76 + wave * 0.2);
        batcher.add(
          'snowBank',
          unitSphere,
          composeMat(
            f.centerX + bankLat * f.rightX,
            0.14,
            -s + bankLat * f.rightZ,
            0,
            f.yaw,
            0,
            sx,
            sy,
            sz,
          ),
        );
      }
    }

    // Subtle rustic snow-topped wooden fence strictly framing the opening touchdown glade & finish avenue
    const fenceStep = 4.2;
    for (let s = zStart; s < zEnd - 0.5; s += fenceStep) {
      const inLandingGlade = s >= -12 && s <= 74;
      const inFinishGlade = s >= LEVEL3_FINISH_DISTANCE - 58 && s <= LEVEL3_FINISH_DISTANCE + 42;
      if (!inLandingGlade && !inFinishGlade) continue;
      const nextS = Math.min(zEnd, s + fenceStep);
      batchCurvedFenceSpan(batcher, s, nextS, -1, unitBox);
      batchCurvedFenceSpan(batcher, s, nextS, 1, unitBox);
    }

    // Layered natural snow-laden evergreen pine forest whose density grows deeper along the trail!
    const chunkLights: FairyLightPoint[] = [];
    const chunkSnowmen = snowmanPlacements.filter((sm) => sm.z >= zStart && sm.z < zEnd);

    const treeStepZ = isSoftwareGl ? 6.6 : 5.4;
    for (let s = zStart + 2.5; s < zEnd; s += treeStepZ) {
      const f = level3RoadFrameAt(s);
      const density = level3ForestDensityAt(Math.max(0, s));

      for (const side of [-1, 1] as const) {
        globalTreeSeed += 1;
        const h1 = Math.abs(Math.sin(globalTreeSeed * 12.9898) * 43758.5453) % 1;
        const h2 = Math.abs(Math.sin((globalTreeSeed + 71) * 78.233) * 19341.23) % 1;

        // Keep breathing room around decorative lighted snowmen so they are framed cleanly, never buried!
        const nearSnowman = chunkSnowmen.some(
          (sm) => sm.side === side && Math.abs(sm.z - s) < 7.8,
        );

        // Layer 1: Inner forest shoulder pines (outside snowbanks, |lat| >= 10.1m; wider clearance on inner curve apex!)
        const isInnerCurve = side * f.curvature > 0.0005;
        const minInnerLat = isInnerCurve ? 11.3 : 10.0;
        if (!nearSnowman && h1 < 0.48 + density * 0.52) {
          const lat = side * (minInnerLat + h2 * 4.4);
          const sc = 0.96 + h1 * 0.58;
          const zJit = (h2 - 0.5) * 3.0;
          const ps = s + zJit;
          const pf = level3RoadFrameAt(ps);
          _mParent.copy(
            composeMat(
              pf.centerX + lat * pf.rightX,
              0,
              -ps + lat * pf.rightZ,
              0,
              globalTreeSeed * 0.93,
              0,
              sc,
              sc * (0.94 + h2 * 0.16),
              sc,
            ),
          );
          batchNaturalPineTree(batcher, _mParent, globalTreeSeed, unitCyl, unitCone, unitSphere);
        }

        // Layer 2: Mid-depth dense evergreen canopy (creates rich deep-forest atmosphere!)
        if (h2 < 0.44 + density * 0.56) {
          const lat2 = side * (15.8 + h1 * 8.2);
          const sc2 = 1.24 + h2 * 0.62;
          _mParent.copy(
            composeMat(
              f.centerX + lat2 * f.rightX,
              0,
              -s + lat2 * f.rightZ,
              0,
              globalTreeSeed * 1.41,
              0,
              sc2,
              sc2 * (0.98 + h1 * 0.18),
              sc2,
            ),
          );
          batchNaturalPineTree(batcher, _mParent, globalTreeSeed + 3, unitCyl, unitCone, unitSphere);
        }

        // Layer 3: Deep forest backdrop pines in dense woodland stretches
        if (density > 0.48 && h1 < density * (isSoftwareGl ? 0.36 : 0.6)) {
          const lat3 = side * (25.0 + h2 * 13.5);
          const sc3 = 1.55 + h1 * 0.65;
          _mParent.copy(
            composeMat(
              f.centerX + lat3 * f.rightX,
              0,
              -s + lat3 * f.rightZ,
              0,
              globalTreeSeed * 2.07,
              0,
              sc3,
              sc3 * 1.06,
              sc3,
            ),
          );
          batchNaturalPineTree(batcher, _mParent, globalTreeSeed + 9, unitCyl, unitCone, unitSphere);
        }
      }
    }

    // Place decorative 3D lighted snowmen (strictly outside road behind snowbanks; ZERO hitbox!)
    for (const sm of chunkSnowmen) {
      const f = level3RoadFrameAt(sm.z);
      const lat = sm.side * sm.latAbs;
      // Angle snowman warmly toward oncoming sleigh on the snowy trail
      const faceRoadYaw = f.yaw - sm.side * 0.58;
      _mParent.copy(
        composeMat(
          f.centerX + lat * f.rightX,
          0.02,
          -sm.z + lat * f.rightZ,
          0,
          faceRoadYaw,
          0,
          sm.scale,
          sm.scale,
          sm.scale,
        ),
      );

      if (sm.variant === 'classic') {
        batchClassicLightedSnowman(
          batcher,
          _mParent,
          sm.seed,
          unitBox,
          unitCyl,
          unitCone,
          unitSphere,
          twinkleKeys,
          fairyGlowColors,
          chunkLights,
        );
      } else {
        batchPlayfulLightedSnowman(
          batcher,
          _mParent,
          sm.seed,
          unitBox,
          unitCyl,
          unitCone,
          unitSphere,
          twinkleKeys,
          fairyGlowColors,
          chunkLights,
        );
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

  // --- 5. Level 3 Course Entities (Strictly Reusing Exact 5 Level 1 Obstacles + Gifts Along Curve!) ---
  const curvedEntities = createCourseEntities(entityTextures, {
    hideFinishArch: true,
    curveFrameAt: (z) => level3RoadFrameAt(z),
  });
  worldScrollGroup.add(curvedEntities.root);

  // --- 6. North Pole "NETLIFY" Finish Arch Aligned at End of Pine Forest Trail ---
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
  const finishFrame = level3RoadFrameAt(finishArchCourseZ);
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
    const frame = level3RoadFrameAt(distance);

    // Keep player's current curve point strictly at (0, 0, 0) pointing straight down -Z!
    worldScrollGroup.position.set(-frame.centerX, -landingY, distance);
    curveAlignGroup.rotation.y = -frame.yaw;

    // Rotate distant sky, moon, clouds & alpine mountain horizon smoothly with the curve heading
    skyBackdropGroup.rotation.y = -frame.yaw;

    const moonBreath = 1 + Math.sin(elapsedSec * 0.9) * 0.035;
    moonInnerHalo.scale.set(58 * moonBreath, 58 * moonBreath, 1);
    moonOuterHalo.scale.set(
      126 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04),
      126 * (1 + Math.sin(elapsedSec * 0.6 + 1.2) * 0.04),
      1,
    );

    for (let i = 0; i < driftingClouds.length; i++) {
      const c = driftingClouds[i];
      c.sprite.position.x = c.baseX + Math.sin(elapsedSec * c.speed + c.phase) * c.amp;
      c.sprite.position.y = c.baseY + Math.cos(elapsedSec * c.speed * 0.7 + c.phase) * 0.8;
    }

    // Softly twinkle the multicolored LED string lights on decorative roadside snowmen
    fairyGlowShaderMat.uniforms.uTime.value = elapsedSec;
    for (let i = 0; i < twinkleChannels.length; i++) {
      const ch = twinkleChannels[i];
      const raw = 0.5 + 0.5 * Math.sin(elapsedSec * ch.speed + ch.phase);
      const wave = raw * raw * (3 - 2 * raw);
      ch.material.emissiveIntensity = 0.45 + wave * 2.9;
      ch.material.color.lerpColors(ch.dimColor, ch.baseColor, 0.32 + wave * 0.68);
    }

    // Only keep nearby curved forest chunks visible for fast, steady frame pacing
    const visMin = distance - 28;
    const visMax = distance + 160;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      ch.group.visible = ch.zEnd >= visMin && ch.zStart <= visMax;
    }

    // Update curved Level 1 obstacles + collectible gifts
    curvedEntities.update(distance, elapsedSec, dt);

    // Reveal the Pine Forest Finish Arch as Santa approaches the finish avenue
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
    l3RoadAlbedo.dispose();
    l3RoadBump.dispose();
    l3SnowFloorTex.dispose();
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
