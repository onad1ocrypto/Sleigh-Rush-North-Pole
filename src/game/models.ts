import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

export interface ModelInspection {
  name: string;
  path: string;
  meshCount: number;
  triangleCount: number;
  animationCount: number;
  skinnedMeshCount: number;
  boundsSize: [number, number, number];
}

interface ArticulatedReindeerInstance {
  group: THREE.Group;
  contactShadow: THREE.Mesh;
  baseX: number;
  baseZ: number;
  phaseOffset: number;
  isLeadRow: boolean;
  parts: {
    frontLeftLeg: THREE.Group | null;
    frontRightLeg: THREE.Group | null;
    backLeftLeg: THREE.Group | null;
    backRightLeg: THREE.Group | null;
    headPivot: THREE.Group | null;
    tail: THREE.Object3D | null;
  };
}

export interface ArticulatedPlayerRig {
  root: THREE.Group;
  ensemble: THREE.Group;
  sleighGroup: THREE.Group;
  santaGroup: THREE.Group;
  reindeerTeamGroup: THREE.Group;
  reindeerCount: number;
  contactShadow: THREE.Mesh;
  santaParts: {
    armL: THREE.Object3D | null;
    armR: THREE.Object3D | null;
    head: THREE.Object3D | null;
  };
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  inspections: ModelInspection[];
  updateProceduralAnimation: (params: {
    gallopPhase: number;
    time: number;
    laneVelocity: number;
    jumpRatio: number; // 0 = grounded, >0 = airborne
    duckFactor: number; // 0 = upright, 1 = fully ducked
    hitFlash: number; // 0..1
    invulnerable: boolean;
    cheerTimer: number;
  }) => void;
}

const REQUIRED_MODELS = [
  { key: 'santa', path: '/models/santa.glb' },
  { key: 'reindeer', path: '/models/reindeer.glb' },
  { key: 'sleigh', path: '/models/sleigh.glb' },
] as const;

function loadGltfStrict(loader: GLTFLoader, url: string): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        reject(new Error(`Missing or unreadable required 3D model ${url}: ${message}`));
      },
    );
  });
}

function inspectGltf(name: string, path: string, gltf: GLTF): ModelInspection {
  let meshCount = 0;
  let triangleCount = 0;
  let skinnedMeshCount = 0;

  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      meshCount += 1;
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        skinnedMeshCount += 1;
      }
      const geo = mesh.geometry;
      if (geo.index) {
        triangleCount += geo.index.count / 3;
      } else if (geo.attributes.position) {
        triangleCount += geo.attributes.position.count / 3;
      }
    }
  });

  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3());

  return {
    name,
    path,
    meshCount,
    triangleCount: Math.round(triangleCount),
    animationCount: gltf.animations.length,
    skinnedMeshCount,
    boundsSize: [
      Math.round(size.x * 100) / 100,
      Math.round(size.y * 100) / 100,
      Math.round(size.z * 100) / 100,
    ],
  };
}

/**
 * Reparents one or more sibling meshes (whose vertices are baked in model space)
 * into a pivot group placed at `pivotPos` so procedural limb rotations swing
 * cleanly around anatomical joints without detaching.
 */
function createPivotGroup(
  container: THREE.Object3D,
  childNames: string[],
  pivotPos: [number, number, number],
): THREE.Group | null {
  const found: THREE.Object3D[] = [];
  for (const name of childNames) {
    const obj = container.getObjectByName(name);
    if (obj) found.push(obj);
  }
  if (found.length === 0) return null;

  const parent = found[0].parent ?? container;
  const pivot = new THREE.Group();
  pivot.position.set(pivotPos[0], pivotPos[1], pivotPos[2]);
  parent.add(pivot);

  for (const obj of found) {
    obj.position.sub(pivot.position);
    pivot.add(obj);
  }
  return pivot;
}

function articulateReindeerClone(reindeerRoot: THREE.Object3D) {
  const frontLeftLeg = createPivotGroup(
    reindeerRoot,
    ['Leg_Front_L', 'Hoof_Front_L'],
    [-0.55, 2.45, 1.0],
  );
  const frontRightLeg = createPivotGroup(
    reindeerRoot,
    ['Leg_Front_R', 'Hoof_Front_R'],
    [0.55, 2.45, 1.0],
  );
  const backLeftLeg = createPivotGroup(
    reindeerRoot,
    ['Leg_Back_L', 'Hoof_Back_L'],
    [-0.55, 2.45, -1.3],
  );
  const backRightLeg = createPivotGroup(
    reindeerRoot,
    ['Leg_Back_R', 'Hoof_Back_R'],
    [0.55, 2.45, -1.3],
  );
  const headPivot = createPivotGroup(
    reindeerRoot,
    [
      'Head',
      'Neck',
      'Muzzle',
      'Nose',
      'Eye_L',
      'Eye_R',
      'EyeShine_L',
      'EyeShine_R',
      'Ear_L',
      'Ear_R',
      'Antler_L',
      'Antler_L_Tine0',
      'Antler_L_Tine1',
      'Antler_L_Tine2',
      'Antler_L_Tine3',
      'Antler_R',
      'Antler_R_Tine0',
      'Antler_R_Tine1',
      'Antler_R_Tine2',
      'Antler_R_Tine3',
    ],
    [0, 3.65, 1.35],
  );
  const tail = reindeerRoot.getObjectByName('Tail') ?? null;

  return { frontLeftLeg, frontRightLeg, backLeftLeg, backRightLeg, headPivot, tail };
}

/**
 * Loads the three real GLB models (/models/santa.glb, /models/reindeer.glb, /models/sleigh.glb)
 * with zero silent fallback placeholders, upgrades Santa's suit to sharp vivid crimson red,
 * and constructs an articulated 4-reindeer (2x2 team) + sleigh + Santa rig with harness traces.
 */
export async function loadPlayerRig(
  contactShadowTex: THREE.Texture,
  warmGlowTex: THREE.Texture,
  warmPoolTex: THREE.Texture,
  _isSoftwareGl: boolean,
): Promise<ArticulatedPlayerRig> {
  const loader = new GLTFLoader();

  const [santaGltf, reindeerGltf, sleighGltf] = await Promise.all(
    REQUIRED_MODELS.map((m) => loadGltfStrict(loader, m.path)),
  );

  const inspections: ModelInspection[] = [
    inspectGltf('santa', '/models/santa.glb', santaGltf),
    inspectGltf('reindeer', '/models/reindeer.glb', reindeerGltf),
    inspectGltf('sleigh', '/models/sleigh.glb', sleighGltf),
  ];

  const uniqueFlashMaterials = new Set<THREE.MeshStandardMaterial>();

  const enhanceMaterials = (
    obj: THREE.Object3D,
    role: 'santa' | 'sleigh' | 'reindeer',
    rudolphGlow = false,
  ) => {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;

          m.envMapIntensity = 0.58;

          if (role === 'santa') {
            if (m.name === 'PaintRed') {
              // Sharp, rich, vivid Santa crimson red (never washed-out pink or orange)
              m.color.set('#e10615');
              m.roughness = 0.42;
              m.metalness = 0.04;
              m.emissive.set('#4a0007');
              m.emissiveIntensity = 0.28;
            } else if (m.name === 'Cream') {
              // Crisp snowy white fur trim & beard contrast
              m.color.set('#f7f9fc');
              m.roughness = 0.78;
            } else if (m.name === 'Rubber') {
              // Deep polished leather boots & belt
              m.color.set('#14171d');
              m.roughness = 0.36;
              m.metalness = 0.12;
            } else if (m.name === 'Gold') {
              m.color.set('#ffcb42');
              m.roughness = 0.22;
              m.metalness = 0.88;
            }
          } else if (role === 'sleigh') {
            if (m.name === 'PaintRed') {
              // Deep lacquered sleigh crimson with crisp specular sheen
              m.color.set('#b80d1d');
              m.roughness = 0.32;
              m.metalness = 0.14;
            } else if (m.name === 'Gold') {
              m.color.set('#f8c445');
              m.roughness = 0.22;
              m.metalness = 0.86;
            } else if (m.name === 'Metal') {
              m.roughness = 0.25;
              m.metalness = 0.88;
            } else if (m.name === 'Fire' || mesh.name === 'LanternGlow' || mesh.name === 'LanternLight') {
              m.color.set('#fff9df');
              m.emissive.set('#ffc44d');
              m.emissiveIntensity = 3.2;
              m.roughness = 0.12;
            }
          } else if (role === 'reindeer') {
            if (m.name === 'PaintRed') {
              m.color.set('#cc1122');
              m.roughness = 0.42;
            } else if (m.name === 'Gold') {
              m.color.set('#f8c445');
              m.roughness = 0.24;
              m.metalness = 0.84;
            } else if (m.name === 'NoseGlow' || mesh.name === 'Nose') {
              if (rudolphGlow) {
                const noseMat = m.clone();
                noseMat.color.set('#ff1c1c');
                noseMat.emissive.set('#ff2626');
                noseMat.emissiveIntensity = 1.15;
                noseMat.roughness = 0.25;
                mesh.material = noseMat;
                uniqueFlashMaterials.add(noseMat);
                continue;
              } else {
                const darkNoseMat = m.clone();
                darkNoseMat.color.set('#2a1812');
                darkNoseMat.emissive.set('#000000');
                darkNoseMat.emissiveIntensity = 0;
                darkNoseMat.roughness = 0.35;
                mesh.material = darkNoseMat;
                uniqueFlashMaterials.add(darkNoseMat);
                continue;
              }
            }
          }

          uniqueFlashMaterials.add(m);
        }
      }
    });
  };

  enhanceMaterials(sleighGltf.scene, 'sleigh');
  enhanceMaterials(santaGltf.scene, 'santa');

  // Capture Santa sub-nodes for leaning, ducking, and cheering
  const santaRoot = santaGltf.scene;
  const armL = santaRoot.getObjectByName('Arm_L') ?? null;
  const armR = santaRoot.getObjectByName('Arm_R') ?? null;
  const santaHead = santaRoot.getObjectByName('Head') ?? null;

  // Assemble Sleigh + Santa in sleigh model space (all models face +Z)
  const sleighGroup = new THREE.Group();
  sleighGroup.add(sleighGltf.scene);

  const santaGroup = new THREE.Group();
  santaGroup.add(santaRoot);
  const SANTA_BASE_Y = 2.08;
  const SANTA_BASE_Z = -0.35;
  santaGroup.position.set(0, SANTA_BASE_Y, SANTA_BASE_Z);
  santaGroup.scale.setScalar(0.95);
  sleighGroup.add(santaGroup);

  // Luminous sleigh lantern bloom (golden core + warm amber aura centered exactly on LanternGlow [1.7, 5.75, 5.3])
  const lanternCoreMat = new THREE.SpriteMaterial({
    map: warmGlowTex,
    color: '#ffe48f',
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  const lanternCoreSprite = new THREE.Sprite(lanternCoreMat);
  lanternCoreSprite.position.set(1.7, 5.75, 5.3);
  lanternCoreSprite.scale.set(3.2, 3.2, 1);
  sleighGroup.add(lanternCoreSprite);

  const lanternHaloMat = new THREE.SpriteMaterial({
    map: warmGlowTex,
    color: '#ff9d26',
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lanternHaloSprite = new THREE.Sprite(lanternHaloMat);
  lanternHaloSprite.position.set(1.7, 5.75, 5.3);
  lanternHaloSprite.scale.set(6.8, 6.8, 1);
  sleighGroup.add(lanternHaloSprite);

  // Build authentic 4-reindeer team (2x2 formation: rear wheel pair + front lead pair)
  // Using ONLY the real reindeer.glb cloned 4 times with independent limb articulation!
  const reindeerTeamGroup = new THREE.Group();
  const reindeerInstances: ArticulatedReindeerInstance[] = [];
  const ENSEMBLE_SCALE = 0.34;
  const REINDEER_SCALE = 0.78;

  const teamLayout = [
    // Rear wheel pair (right in front of sleigh shafts)
    { x: -1.62, z: 8.35, phaseOffset: 0.0, isLeadRow: false, rudolph: false },
    { x: 1.62, z: 8.35, phaseOffset: 0.55, isLeadRow: false, rudolph: false },
    // Front lead pair (Rudolph leads front-left / right side in world space)
    { x: -1.62, z: 14.1, phaseOffset: 1.25, isLeadRow: true, rudolph: true },
    { x: 1.62, z: 14.1, phaseOffset: 1.85, isLeadRow: true, rudolph: false },
  ];

  const hoofShadowGeo = new THREE.PlaneGeometry(1.15, 2.05);
  const hoofShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  });

  const root = new THREE.Group();

  // Sleigh contact shadow grounded beneath runners
  const shadowGeo = new THREE.PlaneGeometry(2.6, 4.0);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.025, 0.05);
  root.add(contactShadow);

  // Warm golden lantern spill cast onto the snow road beneath & ahead of the sleigh lantern
  const sleighLanternPoolMat = new THREE.MeshBasicMaterial({
    map: warmPoolTex,
    color: '#ffbc47',
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
  });
  const sleighLanternPool = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 6.4), sleighLanternPoolMat);
  sleighLanternPool.rotation.x = -Math.PI / 2;
  sleighLanternPool.position.set(-0.52, 0.036, -1.95);
  root.add(sleighLanternPool);

  teamLayout.forEach((slot, idx) => {
    const cloneRoot = idx === 0 ? reindeerGltf.scene : reindeerGltf.scene.clone(true);
    enhanceMaterials(cloneRoot, 'reindeer', slot.rudolph);
    const parts = articulateReindeerClone(cloneRoot);

    const rGroup = new THREE.Group();
    rGroup.add(cloneRoot);
    rGroup.position.set(slot.x, 0, slot.z);
    rGroup.scale.setScalar(REINDEER_SCALE);
    reindeerTeamGroup.add(rGroup);

    // Individual grounded contact shadow in world space (rotated Math.PI -> world X = -slot.x * scale, world Z = -slot.z * scale)
    const rShadow = new THREE.Mesh(hoofShadowGeo, hoofShadowMat);
    rShadow.rotation.x = -Math.PI / 2;
    rShadow.position.set(-slot.x * ENSEMBLE_SCALE, 0.025, -slot.z * ENSEMBLE_SCALE);
    root.add(rShadow);

    reindeerInstances.push({
      group: rGroup,
      contactShadow: rShadow,
      baseX: slot.x,
      baseZ: slot.z,
      phaseOffset: slot.phaseOffset,
      isLeadRow: slot.isLeadRow,
      parts,
    });
  });

  // Leather harness traces, wooden whiffletree crossbars, and curved reins for all 4 reindeer
  const reinMat = new THREE.MeshStandardMaterial({
    color: '#4a2312',
    roughness: 0.72,
    metalness: 0.08,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: '#e5b03a',
    roughness: 0.28,
    metalness: 0.85,
  });

  // Central wooden drawbar tongue running between left & right reindeer pairs
  const tongueGeo = new THREE.CylinderGeometry(0.11, 0.13, 9.8, 7);
  const tongue = new THREE.Mesh(tongueGeo, reinMat);
  tongue.rotation.x = Math.PI / 2;
  tongue.position.set(0, 1.55, 9.6);
  sleighGroup.add(tongue);

  // Two whiffletree crossbars linking left & right reindeer at rear and front rows
  const barGeo = new THREE.CylinderGeometry(0.09, 0.09, 3.6, 6);
  for (const barZ of [5.85, 11.45]) {
    const bar = new THREE.Mesh(barGeo, reinMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.65, barZ);
    sleighGroup.add(bar);

    for (const endSide of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.035, 5, 10), brassMat);
      ring.position.set(endSide * 1.68, 1.65, barZ);
      sleighGroup.add(ring);
    }
  }

  // Twin curved reins from Santa's hands -> rear collars -> front lead collars
  for (const side of [-1, 1]) {
    const reinCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.72, 3.85, 0.35),
      new THREE.Vector3(side * 1.48, 2.85, 5.4),
      new THREE.Vector3(side * 1.62, 2.85, 8.9),
      new THREE.Vector3(side * 1.55, 2.65, 11.7),
      new THREE.Vector3(side * 1.62, 2.85, 14.5),
    ]);
    const reinMesh = new THREE.Mesh(new THREE.TubeGeometry(reinCurve, 22, 0.052, 6, false), reinMat);
    sleighGroup.add(reinMesh);

    // Lower harness pull traces connecting whiffletrees to each reindeer flank
    const traceCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 1.45, 1.65, 5.85),
      new THREE.Vector3(side * 1.62, 2.05, 8.4),
      new THREE.Vector3(side * 1.62, 1.75, 11.45),
      new THREE.Vector3(side * 1.62, 2.1, 14.1),
    ]);
    const traceMesh = new THREE.Mesh(new THREE.TubeGeometry(traceCurve, 16, 0.048, 5, false), reinMat);
    sleighGroup.add(traceMesh);
  }

  // Combine into unified ensemble scaled to world meters and rotated Math.PI so +Z faces -Z (down the road)
  const ensemble = new THREE.Group();
  ensemble.add(sleighGroup);
  ensemble.add(reindeerTeamGroup);
  ensemble.scale.setScalar(ENSEMBLE_SCALE);
  ensemble.rotation.y = Math.PI;
  root.add(ensemble);

  const hitFlashMaterials = Array.from(uniqueFlashMaterials);
  const originalEmissives = hitFlashMaterials.map((m) => ({
    mat: m,
    color: m.emissive.clone(),
    intensity: m.emissiveIntensity,
  }));
  let emissiveDirty = false;

  const updateProceduralAnimation: ArticulatedPlayerRig['updateProceduralAnimation'] = ({
    gallopPhase,
    time,
    laneVelocity,
    jumpRatio,
    duckFactor,
    hitFlash,
    invulnerable,
    cheerTimer,
  }) => {
    const airborneDamp = jumpRatio > 0.02 ? 0.35 : 1.0;

    // 1. Individually articulate all 4 reindeer with staggered forward gallop phases & lead-turn anticipation
    for (const deer of reindeerInstances) {
      const phase = gallopPhase + deer.phaseOffset;
      const frontSwingL = -Math.sin(phase) * 0.72 * airborneDamp - jumpRatio * 0.45;
      const frontSwingR = -Math.sin(phase + 0.42) * 0.72 * airborneDamp - jumpRatio * 0.35;
      const backSwingL = Math.sin(phase + 0.25) * 0.76 * airborneDamp + jumpRatio * 0.52;
      const backSwingR = Math.sin(phase + 0.67) * 0.76 * airborneDamp + jumpRatio * 0.42;

      if (deer.parts.frontLeftLeg) deer.parts.frontLeftLeg.rotation.x = frontSwingL;
      if (deer.parts.frontRightLeg) deer.parts.frontRightLeg.rotation.x = frontSwingR;
      if (deer.parts.backLeftLeg) deer.parts.backLeftLeg.rotation.x = backSwingL;
      if (deer.parts.backRightLeg) deer.parts.backRightLeg.rotation.x = backSwingR;

      const strideLift = (Math.sin(phase) * 0.5 + 0.5) * 0.32 * airborneDamp;
      deer.group.position.y = strideLift * (1 - duckFactor * 0.65);

      // Lead pair subtly swings into lane turns ahead of the rear pair for lifelike sled physics
      const turnLead = deer.isLeadRow ? 0.065 : 0.025;
      deer.group.position.x =
        deer.baseX + THREE.MathUtils.clamp(-laneVelocity * turnLead, -0.55, 0.55);

      deer.group.rotation.x =
        -Math.sin(phase) * 0.1 * airborneDamp - jumpRatio * 0.22 + duckFactor * 0.14;
      deer.group.rotation.z = THREE.MathUtils.clamp(laneVelocity * 0.032, -0.22, 0.22);
      deer.group.rotation.y = THREE.MathUtils.clamp(
        -laneVelocity * (deer.isLeadRow ? 0.036 : 0.024),
        -0.24,
        0.24,
      );

      if (deer.parts.headPivot) {
        deer.parts.headPivot.rotation.x =
          Math.sin(phase) * 0.06 + duckFactor * 0.34 - jumpRatio * 0.08;
        deer.parts.headPivot.rotation.y = THREE.MathUtils.clamp(-laneVelocity * 0.022, -0.18, 0.18);
      }
      if (deer.parts.tail) {
        deer.parts.tail.rotation.y = Math.sin(time * 12 + deer.phaseOffset) * 0.25;
      }

      // Sync each reindeer's grounded shadow with jump height & turn lead
      const deerShadowScale = Math.max(0.45, 1 - jumpRatio * 0.42 - strideLift * 0.18);
      deer.contactShadow.scale.set(deerShadowScale, deerShadowScale, 1);
      deer.contactShadow.position.x = -deer.group.position.x * ENSEMBLE_SCALE;
    }

    // 2. Sleigh subtle suspension rock, inward turn bank, and jump pitch
    sleighGroup.position.y = Math.sin(gallopPhase * 2) * 0.05 * airborneDamp;
    sleighGroup.rotation.z = THREE.MathUtils.clamp(laneVelocity * 0.034, -0.24, 0.24);
    sleighGroup.rotation.x = -jumpRatio * 0.15 + Math.cos(gallopPhase * 2) * 0.02;

    // 3. Santa riding posture, ducking beneath fallen logs, and cheering on pickups
    santaGroup.position.y = SANTA_BASE_Y - duckFactor * 1.15;
    santaGroup.position.z = SANTA_BASE_Z + duckFactor * 0.35;
    santaGroup.rotation.x = duckFactor * 0.58;
    santaGroup.rotation.z = THREE.MathUtils.clamp(laneVelocity * 0.026, -0.2, 0.2);

    const cheerLift = cheerTimer > 0 ? Math.sin(cheerTimer * 18) * 0.22 + 0.55 : 0;
    if (armL) {
      armL.rotation.x = -0.35 - cheerLift - duckFactor * 0.45;
      armL.rotation.z = cheerLift * 0.45;
    }
    if (armR) {
      armR.rotation.x = -0.35 - cheerLift * 0.7 - duckFactor * 0.45;
      armR.rotation.z = -cheerLift * 0.45;
    }
    if (santaHead) {
      santaHead.rotation.y = THREE.MathUtils.clamp(-laneVelocity * 0.025, -0.22, 0.22);
      santaHead.rotation.x = duckFactor * 0.22 + Math.sin(gallopPhase) * 0.03;
    }

    // 4. Sleigh contact shadow & warm lantern flicker/snow pool
    const shadowScale = Math.max(0.45, 1 - jumpRatio * 0.42);
    contactShadow.scale.set(shadowScale, shadowScale, 1);
    (contactShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.16,
      0.56 - jumpRatio * 0.34,
    );
    hoofShadowMat.opacity = Math.max(0.15, 0.52 - jumpRatio * 0.32);

    const flicker = 1 + Math.sin(time * 9.5) * 0.055 + Math.sin(time * 17.3) * 0.03;
    lanternCoreSprite.scale.setScalar(3.2 * flicker);
    lanternHaloSprite.scale.setScalar(6.8 * (0.97 + (flicker - 1) * 1.4));
    sleighLanternPoolMat.opacity = Math.max(0.14, 0.54 * flicker * (1 - jumpRatio * 0.55));

    // 5. Hit flash & subtle invulnerability shimmer (short-circuited when inactive!)
    ensemble.visible = true;
    const invulnPulse = invulnerable ? (Math.sin(time * 22) * 0.5 + 0.5) * 0.22 : 0;

    if (hitFlash > 0.01) {
      emissiveDirty = true;
      for (const entry of originalEmissives) {
        entry.mat.emissive.setRGB(
          THREE.MathUtils.lerp(entry.color.r, 0.9, hitFlash * 0.65),
          THREE.MathUtils.lerp(entry.color.g, 0.16, hitFlash * 0.65),
          THREE.MathUtils.lerp(entry.color.b, 0.14, hitFlash * 0.65),
        );
        entry.mat.emissiveIntensity = THREE.MathUtils.lerp(entry.intensity, 0.6, hitFlash);
      }
    } else if (invulnPulse > 0.01) {
      emissiveDirty = true;
      for (const entry of originalEmissives) {
        entry.mat.emissive.setRGB(
          THREE.MathUtils.lerp(entry.color.r, 0.28, invulnPulse),
          THREE.MathUtils.lerp(entry.color.g, 0.65, invulnPulse),
          THREE.MathUtils.lerp(entry.color.b, 0.96, invulnPulse),
        );
        entry.mat.emissiveIntensity = Math.max(entry.intensity, invulnPulse * 0.5);
      }
    } else if (emissiveDirty) {
      emissiveDirty = false;
      for (const entry of originalEmissives) {
        entry.mat.emissive.copy(entry.color);
        entry.mat.emissiveIntensity = entry.intensity;
      }
    }
  };

  return {
    root,
    ensemble,
    sleighGroup,
    santaGroup,
    reindeerTeamGroup,
    reindeerCount: reindeerInstances.length,
    contactShadow,
    santaParts: {
      armL,
      armR,
      head: santaHead,
    },
    hitFlashMaterials,
    inspections,
    updateProceduralAnimation,
  };
}
