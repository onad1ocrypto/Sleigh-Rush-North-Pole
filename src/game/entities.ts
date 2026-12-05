import * as THREE from 'three';
import {
  COURSE_FINISH_DISTANCE,
  type CourseItem,
  laneToWorldX,
} from '../shared/gameCore';

export interface EntityVisual {
  item: CourseItem;
  group: THREE.Group;
  spinTarget: THREE.Group | null;
  collected: boolean;
  collectAnim: number;
  baseY: number;
}

export interface CourseCurveFrame {
  centerX: number;
  yaw: number;
  rightX: number;
  rightZ: number;
  elevationY?: number;
  pitchRad?: number;
}

export interface CourseEntitiesOptions {
  hideFinishArch?: boolean;
  curveFrameAt?: (z: number) => CourseCurveFrame;
}

export interface CourseEntitiesController {
  root: THREE.Group;
  syncCourse: (course: CourseItem[]) => void;
  markResolved: (itemId: number) => void;
  update: (distance: number, elapsedSec: number, dt: number) => void;
  dispose: () => void;
}

export interface EntityTextureInputs {
  shadowTex: THREE.Texture;
  barkTex: THREE.Texture;
  iceTex: THREE.Texture;
  knitStripeTex: THREE.Texture;
  stakeStripeTex: THREE.Texture;
}

/**
 * Shared geometries and realistic PBR materials allocated once for the lifetime of the engine.
 * Preserves 0ms restart speed while delivering high-readability silhouettes for the 5 obstacle types
 * and collectible presents.
 */
interface SharedEntityAssets {
  geometries: {
    // Collectible gifts
    giftBody: THREE.BoxGeometry;
    giftLid: THREE.BoxGeometry;
    giftRib1: THREE.BoxGeometry;
    giftRib2: THREE.BoxGeometry;
    giftBow: THREE.TorusGeometry;
    goldenBody: THREE.BoxGeometry;
    goldenLid: THREE.BoxGeometry;
    goldenRib1: THREE.BoxGeometry;
    goldenRib2: THREE.BoxGeometry;
    goldenBow: THREE.TorusGeometry;
    goldenHalo: THREE.RingGeometry;
    shadowDisc: THREE.PlaneGeometry;

    // 1. Snowman
    snowmanBase: THREE.SphereGeometry;
    snowmanBelly: THREE.SphereGeometry;
    snowmanTorso: THREE.SphereGeometry;
    snowmanHead: THREE.SphereGeometry;
    snowmanBeanieCuff: THREE.CylinderGeometry;
    snowmanBeanieCrown: THREE.SphereGeometry;
    snowmanPomPom: THREE.DodecahedronGeometry;
    snowmanScarfNeck: THREE.TorusGeometry;
    snowmanScarfTail: THREE.BoxGeometry;
    snowmanScarfFringe: THREE.BoxGeometry;
    snowmanCoal: THREE.DodecahedronGeometry;
    snowmanCarrot: THREE.ConeGeometry;
    snowmanTwigMain: THREE.CylinderGeometry;
    snowmanTwigFork: THREE.CylinderGeometry;

    // 2. Low snowy pine branch (duck hazard on outer lane)
    branchTrunk: THREE.CylinderGeometry;
    branchCrownCone: THREE.ConeGeometry;
    branchLimbMain: THREE.CylinderGeometry;
    branchLimbTip: THREE.CylinderGeometry;
    pineNeedleCluster: THREE.ConeGeometry;
    snowClump: THREE.SphereGeometry;

    // 3. Prominent snowdrift with red-and-white stakes
    driftCrest: THREE.SphereGeometry;
    driftLobe: THREE.SphereGeometry;
    driftRidge: THREE.SphereGeometry;
    driftStake: THREE.BoxGeometry;

    // 4. Jagged glossy pale-blue ice patch
    iceSlab: THREE.ExtrudeGeometry;

    // 5. Full-road fallen pine tree (jump hazard across all 3 lanes)
    fallenTrunk: THREE.CylinderGeometry;
    fallenRootFlare: THREE.CylinderGeometry;
    fallenRootSpur: THREE.ConeGeometry;
    fallenTrunkSnow: THREE.CylinderGeometry;
    fallenBoughBranch: THREE.CylinderGeometry;
  };
  materials: {
    giftBoxes: THREE.MeshStandardMaterial[];
    giftRibbons: THREE.MeshStandardMaterial[];
    goldenBox: THREE.MeshStandardMaterial;
    goldenRibbon: THREE.MeshStandardMaterial;
    goldenHalo: THREE.MeshBasicMaterial;
    shadowMat: THREE.MeshBasicMaterial;
    strongShadowMat: THREE.MeshBasicMaterial;
    iceShadowMat: THREE.MeshBasicMaterial;

    snowBright: THREE.MeshStandardMaterial;
    snowMid: THREE.MeshStandardMaterial;
    snowBlueShadow: THREE.MeshStandardMaterial;

    knitStripe: THREE.MeshStandardMaterial;
    knitBlue: THREE.MeshStandardMaterial;
    coal: THREE.MeshStandardMaterial;
    carrot: THREE.MeshStandardMaterial;
    twig: THREE.MeshStandardMaterial;

    bark: THREE.MeshStandardMaterial;
    pineNeedleDark: THREE.MeshStandardMaterial;
    pineNeedleMid: THREE.MeshStandardMaterial;

    stakeWood: THREE.MeshStandardMaterial;
    stakeTop: THREE.MeshStandardMaterial;

    iceTop: THREE.MeshStandardMaterial;
    iceEdge: THREE.MeshStandardMaterial;
  };
}

/**
 * Builds an irregular jagged crystalline ice slab lying flat on the XZ plane with normalized UVs [0..1].
 */
function createJaggedIceSlabGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // Irregular 18-point jagged outline (approx 2.66m wide x 2.52m deep) matching the ice slab reference
  const pts: Array<[number, number]> = [
    [-1.28, -0.22],
    [-1.14, -0.68],
    [-0.78, -0.96],
    [-0.36, -1.24],
    [0.18, -1.22],
    [0.64, -1.06],
    [1.06, -0.78],
    [1.30, -0.34],
    [1.22, 0.16],
    [1.32, 0.56],
    [0.94, 0.94],
    [0.52, 1.18],
    [0.08, 1.24],
    [-0.44, 1.16],
    [-0.88, 0.98],
    [-1.22, 0.62],
    [-1.34, 0.20],
  ];
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.045,
    bevelSegments: 2,
  });

  // Rotate from XY extrusion plane onto flat XZ road surface (extruding upward along +Y)
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.024, 0);

  // Remap UVs cleanly into [0..1] across the slab footprint so cracks span edge-to-edge without clamping
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const minX = -1.38;
  const spanX = 2.76;
  const minZ = -1.30;
  const spanZ = 2.60;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(
      i,
      THREE.MathUtils.clamp((x - minX) / spanX, 0, 1),
      THREE.MathUtils.clamp((z - minZ) / spanZ, 0, 1),
    );
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createSharedEntityAssets(tex: EntityTextureInputs): SharedEntityAssets {
  const s = 0.86;
  const g = 1.02;

  const palettes = [
    { box: '#d61c2c', ribbon: '#ffd25a' },
    { box: '#1b8554', ribbon: '#f8f5ec' },
    { box: '#2368d6', ribbon: '#ffd25a' },
    { box: '#93338a', ribbon: '#f9d876' },
  ];

  return {
    geometries: {
      giftBody: new THREE.BoxGeometry(s, s, s),
      giftLid: new THREE.BoxGeometry(s * 1.08, s * 0.22, s * 1.08),
      giftRib1: new THREE.BoxGeometry(s * 1.11, s * 1.08, s * 0.19),
      giftRib2: new THREE.BoxGeometry(s * 0.19, s * 1.08, s * 1.11),
      giftBow: new THREE.TorusGeometry(s * 0.2, s * 0.06, 6, 12),
      goldenBody: new THREE.BoxGeometry(g, g, g),
      goldenLid: new THREE.BoxGeometry(g * 1.08, g * 0.22, g * 1.08),
      goldenRib1: new THREE.BoxGeometry(g * 1.11, g * 1.08, g * 0.19),
      goldenRib2: new THREE.BoxGeometry(g * 0.19, g * 1.08, g * 1.11),
      goldenBow: new THREE.TorusGeometry(g * 0.2, g * 0.06, 6, 12),
      goldenHalo: new THREE.RingGeometry(0.75, 0.92, 18),
      shadowDisc: new THREE.PlaneGeometry(1.5, 1.5),

      // Snowman
      snowmanBase: new THREE.SphereGeometry(0.86, 14, 8),
      snowmanBelly: new THREE.SphereGeometry(0.62, 14, 11),
      snowmanTorso: new THREE.SphereGeometry(0.46, 14, 11),
      snowmanHead: new THREE.SphereGeometry(0.34, 14, 11),
      snowmanBeanieCuff: new THREE.CylinderGeometry(0.355, 0.365, 0.16, 14),
      snowmanBeanieCrown: new THREE.SphereGeometry(0.345, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      snowmanPomPom: new THREE.DodecahedronGeometry(0.135, 1),
      snowmanScarfNeck: new THREE.TorusGeometry(0.34, 0.105, 8, 16),
      snowmanScarfTail: new THREE.BoxGeometry(0.21, 0.88, 0.09),
      snowmanScarfFringe: new THREE.BoxGeometry(0.036, 0.16, 0.045),
      snowmanCoal: new THREE.DodecahedronGeometry(0.052, 0),
      snowmanCarrot: new THREE.ConeGeometry(0.058, 0.28, 9),
      snowmanTwigMain: new THREE.CylinderGeometry(0.018, 0.032, 0.72, 6),
      snowmanTwigFork: new THREE.CylinderGeometry(0.01, 0.018, 0.28, 5),

      // Low snowy pine branch
      branchTrunk: new THREE.CylinderGeometry(0.22, 0.34, 4.4, 9),
      branchCrownCone: new THREE.ConeGeometry(1.05, 1.85, 8),
      branchLimbMain: new THREE.CylinderGeometry(0.11, 0.17, 2.35, 8),
      branchLimbTip: new THREE.CylinderGeometry(0.06, 0.11, 1.55, 7),
      pineNeedleCluster: new THREE.ConeGeometry(0.44, 0.96, 7),
      snowClump: new THREE.SphereGeometry(0.28, 9, 7),

      // Prominent snowdrift
      driftCrest: new THREE.SphereGeometry(1.18, 14, 10),
      driftLobe: new THREE.SphereGeometry(0.88, 12, 8),
      driftRidge: new THREE.SphereGeometry(0.68, 10, 7),
      driftStake: new THREE.BoxGeometry(0.185, 1.62, 0.185),

      // Jagged glossy ice patch
      iceSlab: createJaggedIceSlabGeometry(),

      // Full-road fallen pine tree
      fallenTrunk: new THREE.CylinderGeometry(0.24, 0.42, 9.9, 10),
      fallenRootFlare: new THREE.CylinderGeometry(0.38, 0.74, 1.05, 8),
      fallenRootSpur: new THREE.ConeGeometry(0.14, 0.96, 6),
      fallenTrunkSnow: new THREE.CylinderGeometry(0.19, 0.31, 8.8, 8),
      fallenBoughBranch: new THREE.CylinderGeometry(0.06, 0.10, 1.45, 6),
    },
    materials: {
      giftBoxes: palettes.map(
        (p) =>
          new THREE.MeshStandardMaterial({
            color: p.box,
            roughness: 0.36,
            metalness: 0.1,
            envMapIntensity: 0.6,
          }),
      ),
      giftRibbons: palettes.map(
        (p) =>
          new THREE.MeshStandardMaterial({
            color: p.ribbon,
            roughness: 0.24,
            metalness: 0.62,
            envMapIntensity: 0.85,
          }),
      ),
      goldenBox: new THREE.MeshStandardMaterial({
        color: '#f8c542',
        roughness: 0.18,
        metalness: 0.86,
        emissive: new THREE.Color('#c88210'),
        emissiveIntensity: 0.4,
        envMapIntensity: 1.0,
      }),
      goldenRibbon: new THREE.MeshStandardMaterial({
        color: '#d61622',
        roughness: 0.28,
        metalness: 0.28,
        envMapIntensity: 0.65,
      }),
      goldenHalo: new THREE.MeshBasicMaterial({
        color: '#ffe07d',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      }),
      shadowMat: new THREE.MeshBasicMaterial({
        map: tex.shadowTex,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
      }),
      strongShadowMat: new THREE.MeshBasicMaterial({
        map: tex.shadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
      iceShadowMat: new THREE.MeshBasicMaterial({
        color: '#3a6a92',
        map: tex.shadowTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),

      snowBright: new THREE.MeshStandardMaterial({
        color: '#f5faff',
        roughness: 0.68,
        metalness: 0.02,
        envMapIntensity: 0.5,
      }),
      snowMid: new THREE.MeshStandardMaterial({
        color: '#cfe3f5',
        roughness: 0.78,
        metalness: 0.02,
        envMapIntensity: 0.42,
      }),
      snowBlueShadow: new THREE.MeshStandardMaterial({
        color: '#6f93ba',
        roughness: 0.86,
        metalness: 0.02,
        envMapIntensity: 0.34,
      }),

      knitStripe: new THREE.MeshStandardMaterial({
        map: tex.knitStripeTex,
        roughness: 0.86,
        metalness: 0.02,
        envMapIntensity: 0.35,
      }),
      knitBlue: new THREE.MeshStandardMaterial({
        color: '#2c62a6',
        roughness: 0.88,
        metalness: 0.02,
        envMapIntensity: 0.35,
      }),
      coal: new THREE.MeshStandardMaterial({
        color: '#1b1d22',
        roughness: 0.82,
        metalness: 0.08,
        flatShading: true,
      }),
      carrot: new THREE.MeshStandardMaterial({
        color: '#ef7622',
        roughness: 0.58,
        metalness: 0.02,
        envMapIntensity: 0.4,
      }),
      twig: new THREE.MeshStandardMaterial({
        color: '#3f2818',
        roughness: 0.92,
        metalness: 0.02,
      }),

      bark: new THREE.MeshStandardMaterial({
        color: '#674027',
        map: tex.barkTex,
        roughness: 0.92,
        metalness: 0.02,
        envMapIntensity: 0.28,
      }),
      pineNeedleDark: new THREE.MeshStandardMaterial({
        color: '#194729',
        roughness: 0.84,
        metalness: 0.02,
        flatShading: true,
        envMapIntensity: 0.3,
      }),
      pineNeedleMid: new THREE.MeshStandardMaterial({
        color: '#266039',
        roughness: 0.8,
        metalness: 0.02,
        flatShading: true,
        envMapIntensity: 0.34,
      }),

      stakeWood: new THREE.MeshStandardMaterial({
        map: tex.stakeStripeTex,
        roughness: 0.58,
        metalness: 0.04,
        envMapIntensity: 0.45,
      }),
      stakeTop: new THREE.MeshStandardMaterial({
        color: '#a8222a',
        roughness: 0.68,
        metalness: 0.04,
      }),

      iceTop: new THREE.MeshStandardMaterial({
        color: '#bce6fa',
        map: tex.iceTex,
        emissive: new THREE.Color('#1d5e8c'),
        emissiveIntensity: 0.28,
        roughness: 0.07,
        metalness: 0.2,
        envMapIntensity: 1.32,
      }),
      iceEdge: new THREE.MeshStandardMaterial({
        color: '#4e86b4',
        roughness: 0.2,
        metalness: 0.16,
        flatShading: true,
        envMapIntensity: 0.95,
      }),
    },
  };
}

function buildGiftGroup(
  isGolden: boolean,
  colorIndex: number,
  assets: SharedEntityAssets,
): { group: THREE.Group; spinTarget: THREE.Group } {
  const group = new THREE.Group();
  const size = isGolden ? 1.02 : 0.86;
  const spinTarget = new THREE.Group();
  spinTarget.position.y = isGolden ? 1.15 : 0.88;

  const paletteIdx = colorIndex % assets.materials.giftBoxes.length;
  const boxMat = isGolden ? assets.materials.goldenBox : assets.materials.giftBoxes[paletteIdx];
  const ribMat = isGolden ? assets.materials.goldenRibbon : assets.materials.giftRibbons[paletteIdx];

  const bodyGeo = isGolden ? assets.geometries.goldenBody : assets.geometries.giftBody;
  const lidGeo = isGolden ? assets.geometries.goldenLid : assets.geometries.giftLid;
  const rib1Geo = isGolden ? assets.geometries.goldenRib1 : assets.geometries.giftRib1;
  const rib2Geo = isGolden ? assets.geometries.goldenRib2 : assets.geometries.giftRib2;
  const bowGeo = isGolden ? assets.geometries.goldenBow : assets.geometries.giftBow;

  spinTarget.add(new THREE.Mesh(bodyGeo, boxMat));

  const lid = new THREE.Mesh(lidGeo, boxMat);
  lid.position.y = size * 0.44;
  spinTarget.add(lid);

  spinTarget.add(new THREE.Mesh(rib1Geo, ribMat));
  spinTarget.add(new THREE.Mesh(rib2Geo, ribMat));

  for (const dir of [-1, 1]) {
    const loop = new THREE.Mesh(bowGeo, ribMat);
    loop.position.set(dir * size * 0.18, size * 0.64, 0);
    loop.rotation.z = dir * 0.55;
    spinTarget.add(loop);
  }

  if (isGolden) {
    const halo = new THREE.Mesh(assets.geometries.goldenHalo, assets.materials.goldenHalo);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = -0.1;
    spinTarget.add(halo);
  }

  group.add(spinTarget);

  const shadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  group.add(shadow);

  return { group, spinTarget };
}

/**
 * 1. SNOWMAN (single lane — switch lanes to dodge)
 * 3-tier plump snowman with blue-and-white striped knit beanie & scarf, coal eyes/smile/buttons,
 * carrot nose, and forked dark twig arms facing the oncoming player.
 */
function buildSnowmanGroup(assets: SharedEntityAssets): THREE.Group {
  const group = new THREE.Group();

  // Crisp grounded contact shadow so the snowman pops off the snow road
  const shadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.strongShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1.42, 1.38, 1);
  shadow.position.y = 0.024;
  group.add(shadow);

  // Sculpted cool-shaded snow mound base
  const baseMound = new THREE.Mesh(assets.geometries.snowmanBase, assets.materials.snowMid);
  baseMound.scale.set(1.06, 0.24, 1.02);
  baseMound.position.y = 0.11;
  group.add(baseMound);

  // 3 stacked snowballs
  const belly = new THREE.Mesh(assets.geometries.snowmanBelly, assets.materials.snowBright);
  belly.scale.set(1.04, 0.92, 1.02);
  belly.position.y = 0.58;
  group.add(belly);

  const torso = new THREE.Mesh(assets.geometries.snowmanTorso, assets.materials.snowBright);
  torso.scale.set(1.02, 0.94, 1.0);
  torso.position.y = 1.32;
  group.add(torso);

  const head = new THREE.Mesh(assets.geometries.snowmanHead, assets.materials.snowBright);
  head.position.y = 1.94;
  group.add(head);

  // Blue-and-white striped knit beanie + cuff + fluffy pom-pom
  const cuff = new THREE.Mesh(assets.geometries.snowmanBeanieCuff, assets.materials.knitBlue);
  cuff.position.y = 2.13;
  group.add(cuff);

  const crown = new THREE.Mesh(assets.geometries.snowmanBeanieCrown, assets.materials.knitStripe);
  crown.position.y = 2.17;
  crown.scale.set(1.0, 1.08, 1.0);
  group.add(crown);

  const pom = new THREE.Mesh(assets.geometries.snowmanPomPom, assets.materials.knitBlue);
  pom.position.y = 2.57;
  group.add(pom);

  // Blue-and-white striped knit scarf collar + hanging front tail + tassels
  const scarfNeck = new THREE.Mesh(assets.geometries.snowmanScarfNeck, assets.materials.knitStripe);
  scarfNeck.rotation.x = Math.PI / 2;
  scarfNeck.position.y = 1.66;
  group.add(scarfNeck);

  const scarfTail = new THREE.Mesh(assets.geometries.snowmanScarfTail, assets.materials.knitStripe);
  scarfTail.position.set(0.22, 1.18, 0.40);
  scarfTail.rotation.set(-0.08, 0.14, 0.05);
  group.add(scarfTail);

  for (let i = 0; i < 4; i++) {
    const fringe = new THREE.Mesh(assets.geometries.snowmanScarfFringe, assets.materials.knitBlue);
    fringe.position.set(0.15 + i * 0.052, 0.69, 0.43);
    fringe.rotation.z = (i - 1.5) * 0.06;
    group.add(fringe);
  }

  // Face (oriented toward +Z, facing oncoming sleigh camera)
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(assets.geometries.snowmanCoal, assets.materials.coal);
    eye.scale.setScalar(0.95);
    eye.position.set(side * 0.115, 2.00, 0.305);
    group.add(eye);
  }

  const carrot = new THREE.Mesh(assets.geometries.snowmanCarrot, assets.materials.carrot);
  carrot.rotation.x = Math.PI / 2;
  carrot.position.set(0, 1.91, 0.42);
  group.add(carrot);

  // Curved 6-coal pebble smile
  const smileAngles = [-0.52, -0.31, -0.1, 0.1, 0.31, 0.52];
  for (const ang of smileAngles) {
    const dot = new THREE.Mesh(assets.geometries.snowmanCoal, assets.materials.coal);
    dot.scale.setScalar(0.56);
    const sx = Math.sin(ang) * 0.20;
    const sy = 1.79 + (1 - Math.cos(ang)) * 0.24;
    const sz = Math.cos(ang) * 0.325;
    dot.position.set(sx, sy, sz);
    group.add(dot);
  }

  // Three chunky coal buttons down torso front
  for (let b = 0; b < 3; b++) {
    const btn = new THREE.Mesh(assets.geometries.snowmanCoal, assets.materials.coal);
    btn.scale.setScalar(1.1);
    btn.position.set(0, 1.44 - b * 0.19, 0.435 + (b === 1 ? 0.025 : 0));
    group.add(btn);
  }

  // Forked dark-brown wooden twig arms extending from both sides
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(assets.geometries.snowmanTwigMain, assets.materials.twig);
    arm.position.set(side * 0.66, 1.56, 0.02);
    arm.rotation.z = -side * 0.96;
    group.add(arm);

    const forkUp = new THREE.Mesh(assets.geometries.snowmanTwigFork, assets.materials.twig);
    forkUp.position.set(side * 0.96, 1.82, 0.03);
    forkUp.rotation.z = -side * 0.52;
    group.add(forkUp);

    const forkOut = new THREE.Mesh(assets.geometries.snowmanTwigFork, assets.materials.twig);
    forkOut.position.set(side * 0.98, 1.66, -0.02);
    forkOut.rotation.z = -side * 1.38;
    group.add(forkOut);
  }

  return group;
}

/**
 * 2. LOW SNOWY PINE BRANCH (single outer lane at head height — duck underneath or switch lane)
 * Emerges naturally from a roadside pine trunk off the road shoulder and drapes dark evergreen
 * needle sprays laden with thick white snow across the lane at head height (y ~ 1.48..2.22),
 * leaving wide open clearance underneath for ducking.
 */
function buildPineBranchGroup(lane: number, assets: SharedEntityAssets): THREE.Group {
  const group = new THREE.Group();
  // Anchor roadside pine trunk outside the outer road edge
  const side = lane > 0 ? 1 : -1;

  // Ground shadow directly below the overhanging snowy bough so Z timing reads clearly
  const shadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.strongShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(2.15, 0.85, 1);
  shadow.position.set(side * 0.25, 0.024, 0);
  group.add(shadow);

  // Roadside evergreen trunk standing in the snowbank just outside the road shoulder
  const trunkX = side * 2.55;
  const trunk = new THREE.Mesh(assets.geometries.branchTrunk, assets.materials.bark);
  trunk.position.set(trunkX, 2.15, 0);
  group.add(trunk);

  // High evergreen crown above the overhanging branch so it reads as a real pine tree
  const upperCrown = new THREE.Mesh(assets.geometries.branchCrownCone, assets.materials.pineNeedleDark);
  upperCrown.position.set(trunkX, 4.1, 0);
  group.add(upperCrown);

  const upperSnow = new THREE.Mesh(assets.geometries.snowClump, assets.materials.snowBright);
  upperSnow.scale.set(2.2, 0.95, 2.2);
  upperSnow.position.set(trunkX, 4.42, 0);
  group.add(upperSnow);

  // Primary gnarly dark-bark pine limb reaching inward across the single lane at head height
  const mainLimb = new THREE.Mesh(assets.geometries.branchLimbMain, assets.materials.bark);
  mainLimb.position.set(side * 1.32, 2.34, 0);
  mainLimb.rotation.z = side * (Math.PI / 2 + 0.10);
  group.add(mainLimb);

  // Tapering drooping outer limb spanning across the lane
  const tipLimb = new THREE.Mesh(assets.geometries.branchLimbTip, assets.materials.bark);
  tipLimb.position.set(-side * 0.34, 2.08, 0.05);
  tipLimb.rotation.z = side * (Math.PI / 2 + 0.18);
  group.add(tipLimb);

  // Lush, full overhanging dark-green pine needle sprays + chunky bright snow pillows along the bough
  // Clear duck-under tunnel sits below y ~ 1.48 while silhouette reads immediately as a heavy snowy pine bough
  const boughNodes: Array<{ x: number; y: number; z: number; sx: number; sy: number; snow: number }> = [
    { x: side * 1.72, y: 2.32, z: 0.08, sx: 1.42, sy: 1.05, snow: 1.42 },
    { x: side * 1.15, y: 2.22, z: -0.14, sx: 1.52, sy: 1.12, snow: 1.55 },
    { x: side * 0.56, y: 2.12, z: 0.18, sx: 1.54, sy: 1.14, snow: 1.58 },
    { x: 0.0, y: 2.04, z: -0.08, sx: 1.48, sy: 1.08, snow: 1.50 },
    { x: -side * 0.54, y: 1.94, z: 0.14, sx: 1.36, sy: 1.02, snow: 1.38 },
    { x: -side * 1.02, y: 1.84, z: -0.04, sx: 1.12, sy: 0.88, snow: 1.12 },
  ];

  boughNodes.forEach((node, idx) => {
    const mat = idx % 2 === 0 ? assets.materials.pineNeedleDark : assets.materials.pineNeedleMid;

    // Fanning pine needle clusters (oriented fore, aft, and outward so the bough reads lush rather than spear-thin)
    for (const zFan of [-1, 1]) {
      const spray = new THREE.Mesh(assets.geometries.pineNeedleCluster, mat);
      spray.position.set(node.x, node.y - 0.18, node.z + zFan * 0.24);
      spray.rotation.set(zFan * 0.62, side * zFan * 0.35, side * (Math.PI / 2 + 0.42));
      spray.scale.set(node.sx * 0.92, node.sy * 0.96, node.sx * 0.96);
      group.add(spray);
    }

    // Chunky sculpted bright snow pillow resting atop the pine needles & bark
    const snow = new THREE.Mesh(assets.geometries.snowClump, assets.materials.snowBright);
    snow.position.set(node.x + side * 0.05, node.y + 0.18, node.z * 0.4);
    snow.scale.set(node.snow * 1.38, node.snow * 0.72, node.snow * 1.24);
    group.add(snow);
  });

  return group;
}

/**
 * 3. PROMINENT SNOWDRIFT (single lane — switch lanes to dodge)
 * Tall, chunky sculpted snow mound with cool blue-grey shadow undercuts + two weathered
 * red-and-white striped square wooden marker stakes planted at opposing tilts so it stands out
 * immediately from decorative roadside snowbanks.
 */
function buildSnowdriftGroup(assets: SharedEntityAssets): THREE.Group {
  const group = new THREE.Group();

  // Deep contact shadow under the drift so the silhouette separates cleanly from the snow road
  const shadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.strongShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(2.12, 1.68, 1);
  shadow.position.y = 0.024;
  group.add(shadow);

  // Cool blue-grey undercut shadow base & sculpted wind-carved flanks
  const baseShadow = new THREE.Mesh(assets.geometries.driftCrest, assets.materials.snowBlueShadow);
  baseShadow.scale.set(1.24, 0.62, 0.96);
  baseShadow.position.set(0.02, 0.30, 0.16);
  group.add(baseShadow);

  const leftUndercut = new THREE.Mesh(assets.geometries.driftLobe, assets.materials.snowBlueShadow);
  leftUndercut.scale.set(1.06, 0.84, 0.96);
  leftUndercut.position.set(-0.68, 0.46, 0.24);
  group.add(leftUndercut);

  // High prominent bright snow crest rising to y ~ 1.48m
  const mainCrest = new THREE.Mesh(assets.geometries.driftCrest, assets.materials.snowBright);
  mainCrest.scale.set(1.08, 0.94, 0.86);
  mainCrest.position.set(0.04, 0.58, -0.04);
  group.add(mainCrest);

  // Wind-swept right shoulder & front drift ridges
  const rightShoulder = new THREE.Mesh(assets.geometries.driftLobe, assets.materials.snowMid);
  rightShoulder.scale.set(1.08, 0.78, 0.88);
  rightShoulder.position.set(0.74, 0.44, 0.10);
  group.add(rightShoulder);

  const frontLip = new THREE.Mesh(assets.geometries.driftRidge, assets.materials.snowBright);
  frontLip.scale.set(1.30, 0.62, 0.82);
  frontLip.position.set(-0.08, 0.38, 0.48);
  group.add(frontLip);

  const topRidge = new THREE.Mesh(assets.geometries.driftRidge, assets.materials.snowBright);
  topRidge.scale.set(1.20, 0.66, 0.78);
  topRidge.position.set(-0.04, 1.06, -0.08);
  group.add(topRidge);

  // Two chunky weathered red-and-white striped square wooden stakes planted at slight opposing angles
  const stakeLeft = new THREE.Mesh(assets.geometries.driftStake, [
    assets.materials.stakeWood,
    assets.materials.stakeWood,
    assets.materials.stakeTop,
    assets.materials.stakeTop,
    assets.materials.stakeWood,
    assets.materials.stakeWood,
  ]);
  stakeLeft.position.set(-0.60, 1.32, 0.28);
  stakeLeft.rotation.set(0.08, 0.18, 0.24);
  group.add(stakeLeft);

  const stakeRight = new THREE.Mesh(assets.geometries.driftStake, [
    assets.materials.stakeWood,
    assets.materials.stakeWood,
    assets.materials.stakeTop,
    assets.materials.stakeTop,
    assets.materials.stakeWood,
    assets.materials.stakeWood,
  ]);
  stakeRight.position.set(0.48, 1.58, -0.14);
  stakeRight.rotation.set(-0.06, -0.22, -0.18);
  group.add(stakeRight);

  return group;
}

/**
 * 4. SLICK ICE PATCH (single lane — switch lane to avoid; hitting triggers brief controllable slip)
 * Glossy pale-blue jagged polygonal ice slab with visible branching cracks and icy beveled rim.
 */
function buildIcePatchGroup(assets: SharedEntityAssets): THREE.Group {
  const group = new THREE.Group();

  // Subtle cool-blue perimeter shadow under the slab so the pale ice reads distinctly on white snow
  const rimShadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.iceShadowMat);
  rimShadow.rotation.x = -Math.PI / 2;
  rimShadow.scale.set(1.98, 1.92, 1);
  rimShadow.position.y = 0.012;
  group.add(rimShadow);

  // ExtrudeGeometry uses material index 0 for top/bottom caps and index 1 for extruded beveled edges
  const slab = new THREE.Mesh(assets.geometries.iceSlab, [
    assets.materials.iceTop,
    assets.materials.iceEdge,
  ]);
  slab.position.y = 0.015;
  group.add(slab);

  return group;
}

/**
 * 5. FULL-ROAD FALLEN PINE TREE (spans all 3 lanes — MUST JUMP OVER)
 * Single uprooted pine tree lying flat across all three lanes: gnarled root flare on one roadside,
 * low jumpable rugged bark trunk (top y ~ 0.68m) with snow crest along the top, and low snow-dusted
 * dark-green pine boughs fanning out along the mid-to-tip side.
 */
function buildFallenPineGroup(mirror: 1 | -1, assets: SharedEntityAssets): THREE.Group {
  const group = new THREE.Group();

  // Long dark contact shadow across the entire road width for unmistakable jump depth timing
  const shadow = new THREE.Mesh(assets.geometries.shadowDisc, assets.materials.strongShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(7.1, 1.15, 1);
  shadow.position.set(0, 0.025, 0);
  group.add(shadow);

  // Continuous horizontal tapered pine trunk spanning all 3 lanes (x ~ -4.95 to +4.95, top y ~ 0.76m)
  const trunk = new THREE.Mesh(assets.geometries.fallenTrunk, assets.materials.bark);
  trunk.rotation.z = mirror * (Math.PI / 2);
  trunk.position.set(0, 0.38, 0);
  group.add(trunk);

  // Crisp snow ridge resting along the top spine of the trunk (readable from far away)
  const snowSpine = new THREE.Mesh(assets.geometries.fallenTrunkSnow, assets.materials.snowBright);
  snowSpine.rotation.z = mirror * (Math.PI / 2);
  snowSpine.scale.set(0.66, 1.0, 1.12);
  snowSpine.position.set(-mirror * 0.22, 0.66, 0);
  group.add(snowSpine);

  // Uprooted gnarled root flare on the roadside base end (x = -4.85 * mirror)
  const rootX = -mirror * 4.82;
  const rootFlare = new THREE.Mesh(assets.geometries.fallenRootFlare, assets.materials.bark);
  rootFlare.rotation.z = mirror * (Math.PI / 2);
  rootFlare.position.set(rootX, 0.50, 0);
  group.add(rootFlare);

  const rootAngles = [-1.05, -0.45, 0.12, 0.68, 1.25];
  rootAngles.forEach((ang, idx) => {
    const spur = new THREE.Mesh(assets.geometries.fallenRootSpur, assets.materials.bark);
    spur.position.set(
      rootX - mirror * 0.36,
      0.44 + Math.max(0, Math.cos(ang)) * 0.42,
      Math.sin(ang) * 0.54,
    );
    spur.rotation.set(Math.sin(ang) * 0.9, 0, mirror * (Math.PI / 2 - 0.38 - (idx % 2) * 0.24));
    group.add(spur);
  });

  const rootSnow = new THREE.Mesh(assets.geometries.snowClump, assets.materials.snowBright);
  rootSnow.scale.set(1.45, 0.82, 1.72);
  rootSnow.position.set(rootX, 0.88, 0);
  group.add(rootSnow);

  // Snow-dusted dark-green pine boughs fanning out along the mid-to-tip half (kept low y <= 0.84m for fair jumping)
  const boughSpecs: Array<{ along: number; zDir: number; len: number; spread: number }> = [
    { along: -1.0, zDir: -1, len: 1.28, spread: 0.88 },
    { along: -0.45, zDir: 1, len: 1.22, spread: 0.86 },
    { along: 0.42, zDir: -1, len: 1.36, spread: 0.94 },
    { along: 0.96, zDir: 1, len: 1.30, spread: 0.90 },
    { along: 1.85, zDir: -1, len: 1.26, spread: 0.88 },
    { along: 2.38, zDir: 1, len: 1.20, spread: 0.84 },
    { along: 3.18, zDir: -1, len: 1.12, spread: 0.78 },
    { along: 3.68, zDir: 1, len: 1.06, spread: 0.74 },
    { along: 4.48, zDir: 0, len: 1.14, spread: 0.72 },
  ];

  boughSpecs.forEach((b, idx) => {
    const bx = mirror * b.along;
    const mat = idx % 2 === 0 ? assets.materials.pineNeedleDark : assets.materials.pineNeedleMid;

    if (b.zDir !== 0) {
      const subBranch = new THREE.Mesh(assets.geometries.fallenBoughBranch, assets.materials.bark);
      subBranch.position.set(bx + mirror * 0.24, 0.42, b.zDir * 0.48);
      subBranch.rotation.set(b.zDir * 1.22, 0, -mirror * 0.35);
      group.add(subBranch);
    }

    const spray = new THREE.Mesh(assets.geometries.pineNeedleCluster, mat);
    spray.position.set(bx + mirror * 0.36, 0.48, b.zDir * 0.70);
    spray.scale.set(b.spread * 1.24, b.len * 1.12, b.spread * 1.02);
    if (b.zDir === 0) {
      spray.rotation.z = -mirror * (Math.PI / 2);
    } else {
      spray.rotation.set(b.zDir * (Math.PI / 2 - 0.14), mirror * b.zDir * 0.42, -mirror * 0.22);
    }
    group.add(spray);

    // Snow clump resting on top of the low evergreen needles
    const snow = new THREE.Mesh(assets.geometries.snowClump, assets.materials.snowBright);
    snow.position.set(bx + mirror * 0.34, 0.72, b.zDir * 0.62);
    snow.scale.set(b.spread * 1.48, 0.48, b.spread * 1.20);
    group.add(snow);
  });

  return group;
}

function createFinishArch(): THREE.Group {
  const arch = new THREE.Group();
  const redMat = new THREE.MeshStandardMaterial({ color: '#d41b2c', roughness: 0.34, metalness: 0.1 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#ffd166',
    emissive: new THREE.Color('#c88a12'),
    emissiveIntensity: 0.4,
    roughness: 0.22,
    metalness: 0.85,
  });

  const pillarGeo = new THREE.CylinderGeometry(0.38, 0.46, 6.2, 10);
  const stripeGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.65, 10);
  const finialGeo = new THREE.SphereGeometry(0.55, 10, 8);

  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(pillarGeo, redMat);
    pillar.position.set(side * 5.8, 3.1, 0);
    arch.add(pillar);

    for (let s = 0; s < 3; s++) {
      const stripe = new THREE.Mesh(stripeGeo, whiteMat);
      stripe.position.set(side * 5.8, 1.4 + s * 1.8, 0);
      arch.add(stripe);
    }

    const finial = new THREE.Mesh(finialGeo, goldMat);
    finial.position.set(side * 5.8, 6.45, 0);
    arch.add(finial);
  }

  const banner = new THREE.Mesh(new THREE.BoxGeometry(12.2, 1.35, 0.48), redMat);
  banner.position.set(0, 5.75, 0);
  arch.add(banner);

  const trimGeo = new THREE.BoxGeometry(12.4, 0.22, 0.58);
  const trim = new THREE.Mesh(trimGeo, goldMat);
  trim.position.set(0, 6.48, 0);
  arch.add(trim);

  const trimBottom = new THREE.Mesh(trimGeo, goldMat);
  trimBottom.position.set(0, 5.02, 0);
  arch.add(trimBottom);

  return arch;
}

export function createCourseEntities(
  textures: EntityTextureInputs,
  options?: CourseEntitiesOptions,
): CourseEntitiesController {
  const root = new THREE.Group();
  const assets = createSharedEntityAssets(textures);
  const visualsById = new Map<number, EntityVisual>();
  const orderedVisuals: EntityVisual[] = [];
  const curveFrameAt = options?.curveFrameAt;
  const hideFinishArch = Boolean(options?.hideFinishArch || curveFrameAt);
  const finishArch = createFinishArch();
  finishArch.visible = false;
  if (!hideFinishArch) {
    root.add(finishArch);
  }

  const clearExisting = () => {
    for (const v of orderedVisuals) {
      root.remove(v.group);
    }
    orderedVisuals.length = 0;
    visualsById.clear();
  };

  const syncCourse = (course: CourseItem[]) => {
    clearExisting();
    for (const item of course) {
      let group: THREE.Group;
      let spinTarget: THREE.Group | null = null;
      if (item.kind === 'gift') {
        const built = buildGiftGroup(false, item.colorIndex, assets);
        group = built.group;
        spinTarget = built.spinTarget;
      } else if (item.kind === 'golden_gift') {
        const built = buildGiftGroup(true, item.colorIndex, assets);
        group = built.group;
        spinTarget = built.spinTarget;
      } else if (item.kind === 'snowman') {
        group = buildSnowmanGroup(assets);
      } else if (item.kind === 'pine_branch') {
        group = buildPineBranchGroup(item.lane, assets);
      } else if (item.kind === 'snowdrift') {
        group = buildSnowdriftGroup(assets);
      } else if (item.kind === 'ice_patch') {
        group = buildIcePatchGroup(assets);
      } else {
        const mirror: 1 | -1 = item.colorIndex % 2 === 0 ? 1 : -1;
        group = buildFallenPineGroup(mirror, assets);
      }

      group.visible = false;
      const worldX = item.kind === 'fallen_pine' ? 0 : laneToWorldX(item.lane);
      let baseY = 0;
      if (curveFrameAt) {
        const f = curveFrameAt(item.z);
        baseY = f.elevationY ?? 0;
        group.rotation.order = 'YXZ';
        group.position.set(f.centerX + worldX * f.rightX, baseY, -item.z + worldX * f.rightZ);
        group.rotation.y = f.yaw;
        group.rotation.x = f.pitchRad ?? 0;
      } else {
        group.position.set(worldX, 0, -item.z);
      }
      root.add(group);

      const visual: EntityVisual = {
        item,
        group,
        spinTarget,
        collected: false,
        collectAnim: 0,
        baseY,
      };
      orderedVisuals.push(visual);
      visualsById.set(item.id, visual);
    }
    if (!hideFinishArch) {
      finishArch.visible = true;
    }
  };

  const markResolved = (itemId: number) => {
    const v = visualsById.get(itemId);
    if (!v || v.collected) return;
    // Keep slick ice patches visibly on the road when the sleigh slides across them
    if (v.item.kind === 'ice_patch') return;
    v.collected = true;
    v.collectAnim = 0.001;
  };

  const update = (distance: number, elapsedSec: number, dt: number) => {
    if (!hideFinishArch) {
      const archRelZ = distance - COURSE_FINISH_DISTANCE;
      finishArch.position.z = archRelZ;
      finishArch.visible = archRelZ > -140 && archRelZ < 22;
    }

    const lookAhead = curveFrameAt ? -140 : -120;
    for (let i = 0; i < orderedVisuals.length; i++) {
      const v = orderedVisuals[i];
      const relZ = distance - v.item.z;
      const inWindow = relZ > lookAhead && relZ < 16;

      if (!inWindow) {
        if (v.group.visible) v.group.visible = false;
        continue;
      }

      if (v.collected) {
        v.collectAnim += dt * 4.8;
        if (v.collectAnim >= 1) {
          v.group.visible = false;
        } else if (v.spinTarget) {
          v.group.visible = true;
          if (!curveFrameAt) v.group.position.z = relZ;
          v.group.position.y = v.baseY + v.collectAnim * 2.2;
          const s = Math.max(0.01, 1 - v.collectAnim);
          v.group.scale.setScalar(s);
        } else {
          v.group.visible = false;
        }
        continue;
      }

      v.group.visible = true;
      if (!curveFrameAt) {
        v.group.position.z = relZ;
      }
      v.group.position.y = v.baseY;
      v.group.scale.setScalar(1);

      if (v.spinTarget) {
        const isGolden = v.item.kind === 'golden_gift';
        v.spinTarget.rotation.y = elapsedSec * (isGolden ? 2.6 : 1.7) + v.item.id;
        v.spinTarget.position.y =
          (isGolden ? 1.18 : 0.88) + Math.sin(elapsedSec * 3.4 + v.item.id) * 0.14;
      }
    }
  };

  const dispose = () => {
    clearExisting();
    for (const g of Object.values(assets.geometries)) {
      g.dispose();
    }
    for (const m of assets.materials.giftBoxes) m.dispose();
    for (const m of assets.materials.giftRibbons) m.dispose();
    assets.materials.goldenBox.dispose();
    assets.materials.goldenRibbon.dispose();
    assets.materials.goldenHalo.dispose();
    assets.materials.shadowMat.dispose();
    assets.materials.strongShadowMat.dispose();
    assets.materials.iceShadowMat.dispose();
    assets.materials.snowBright.dispose();
    assets.materials.snowMid.dispose();
    assets.materials.snowBlueShadow.dispose();
    assets.materials.knitStripe.dispose();
    assets.materials.knitBlue.dispose();
    assets.materials.coal.dispose();
    assets.materials.carrot.dispose();
    assets.materials.twig.dispose();
    assets.materials.bark.dispose();
    assets.materials.pineNeedleDark.dispose();
    assets.materials.pineNeedleMid.dispose();
    assets.materials.stakeWood.dispose();
    assets.materials.stakeTop.dispose();
    assets.materials.iceTop.dispose();
    assets.materials.iceEdge.dispose();
  };

  return { root, syncCourse, markResolved, update, dispose };
}
