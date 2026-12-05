import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  type AltitudeBand,
  type AuthoritativeRunState,
  COURSE_FINISH_DISTANCE,
  GAME_CONFIG,
  type LaneIndex,
  type Level2Phase,
  type Level3Phase,
  type Level4Phase,
  type Level5Phase,
  type LevelId,
  type PlayerAction,
  type RunEventNotice,
  distanceAtSeconds,
  laneToWorldX,
  speedAtSeconds,
} from '../shared/gameCore';
import {
  LEVEL2_CONFIG,
  LEVEL2_FINISH_DISTANCE,
  LEVEL2_RAMP_LIP_DISTANCE,
  level2AltitudeToOffsetY,
  level2DistanceAtSeconds,
  level2LaneToWorldX,
  level2PathElevationAt,
  level2PhaseAtDistance,
  level2SpeedAtSeconds,
} from '../shared/level2Core';
import {
  LEVEL3_CONFIG,
  LEVEL3_FINISH_DISTANCE,
  LEVEL3_LANDING_END_DISTANCE,
  level3DistanceAtSeconds,
  level3LandingElevationAt,
  level3PhaseAtDistance,
  level3RoadFrameAt,
  level3SpeedAtSeconds,
} from '../shared/level3Core';
import {
  LEVEL4_CONFIG,
  LEVEL4_FINISH_DISTANCE,
  LEVEL4_RAMP_LIP_DISTANCE,
  type Level4CrosswindZone,
  applyCrosswindLanePush,
  generateLevel4Crosswinds,
  level4AltitudeToOffsetY,
  level4DistanceAtSeconds,
  level4LaneToWorldX,
  level4PathElevationAt,
  level4PhaseAtDistance,
  level4SpeedAtSeconds,
  sampleLevel4CrosswindAt,
} from '../shared/level4Core';
import {
  LEVEL5_CONFIG,
  LEVEL5_FINISH_DISTANCE,
  LEVEL5_LANDING_END_DISTANCE,
  level5DistanceAtSeconds,
  level5LandingElevationAt,
  level5PhaseAtDistance,
  level5RoadFrameAt,
  level5SpeedAtSeconds,
} from '../shared/level5Core';
import { SoundEffects } from './audio';
import { type CourseEntitiesController, createCourseEntities } from './entities';
import { type Level2SceneController, createLevel2Scene } from './level2Scene';
import { type Level3SceneController, createLevel3Scene } from './level3Scene';
import { type Level4SceneController, createLevel4Scene } from './level4Scene';
import { type Level5SceneController, createLevel5Scene } from './level5Scene';
import { type ArticulatedPlayerRig, type ModelInspection, loadPlayerRig } from './models';
import { type SceneryController, createNorthPoleScenery } from './scenery';
import { type ProceduralTexturePack, createProceduralTexturePack } from './textures';
import { AuthoritativeServerClient, type RunStartedPayload } from './wsClient';

export type GameScreenState = 'title' | 'playing' | 'paused' | 'gameover';

export interface HudSnapshot {
  screen: GameScreenState;
  outcome: 'none' | 'completed' | 'failed';
  level: LevelId;
  phase: 'ground' | Level2Phase | Level3Phase | Level4Phase | Level5Phase;
  altitude: AltitudeBand;
  level2Unlocked: boolean;
  level3Unlocked: boolean;
  level4Unlocked: boolean;
  level5Unlocked: boolean;
  activeGustDirection: -1 | 0 | 1;
  gustWarningDirection: -1 | 0 | 1;
  showFlightHint: boolean;
  score: number;
  bestScore: number;
  gifts: number;
  goldenGifts: number;
  combo: number;
  maxCombo: number;
  lives: number;
  maxLives: number;
  distance: number;
  totalDistance: number;
  timeRemainingSec: number;
  speed: number;
  lane: LaneIndex;
  verified: boolean;
  runId: string | null;
  muted: boolean;
  bannerText: string | null;
  bannerTone: 'gold' | 'hit' | 'info';
  modelsReady: boolean;
  modelError: string | null;
  inspections: ModelInspection[];
}

export interface EngineListeners {
  onHudUpdate: (snapshot: HudSnapshot) => void;
}

const BEST_SCORE_STORAGE_KEY = 'sleigh_rush_best_score_v1';
const LEVEL2_UNLOCK_STORAGE_KEY = 'sleigh_rush_level2_unlocked_v1';
const LEVEL3_UNLOCK_STORAGE_KEY = 'sleigh_rush_level3_unlocked_v1';
const LEVEL4_UNLOCK_STORAGE_KEY = 'sleigh_rush_level4_unlocked_v1';
const LEVEL5_UNLOCK_STORAGE_KEY = 'sleigh_rush_level5_unlocked_v1';
const BURST_POOL_SIZE = 96;
const SNOW_FLAKES_COUNT = 110;

// Reusable scratch math objects outside the render loop (zero GC)
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _camTarget = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

interface BurstParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
}

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return false;
    }
    const gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Microsoft Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class SleighRushEngine {
  private readonly container: HTMLElement;
  private readonly listeners: EngineListeners;
  private readonly sound = new SoundEffects();
  private readonly serverClient: AuthoritativeServerClient;

  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly textures: ProceduralTexturePack;
  private readonly scenery: SceneryController;
  private readonly entities: CourseEntitiesController;
  private readonly level2Scene: Level2SceneController;
  private readonly level3Scene: Level3SceneController;
  private readonly level4Scene: Level4SceneController;
  private readonly level5Scene: Level5SceneController;

  private playerRig: ArticulatedPlayerRig | null = null;
  private burstMesh: THREE.InstancedMesh;
  private burstPool: BurstParticle[] = [];
  private burstCursor = 0;

  private snowMesh: THREE.InstancedMesh;
  private snowPositions: Float32Array;

  private resizeObserver: ResizeObserver;
  private frameId = 0;
  private disposed = false;
  private lastFrameMs = 0;
  private elapsedClockSec = 0;

  // Game state
  private screen: GameScreenState = 'title';
  private outcome: 'none' | 'completed' | 'failed' = 'none';
  private activeLevel: LevelId = 1;
  private level2Unlocked = false;
  private level3Unlocked = false;
  private level4Unlocked = false;
  private level5Unlocked = false;
  private bestScore = 0;
  private modelsReady = false;
  private modelError: string | null = null;
  private inspections: ModelInspection[] = [];
  private startingRun = false;

  // Live run & interpolated physics state
  private authState: AuthoritativeRunState | null = null;
  private predictedElapsedMs = 0;
  private predictedDistance = 0;
  private predictedLane: LaneIndex = 0;
  private predictedAltitude: AltitudeBand = 1;
  private visualX = 0;
  private visualVx = 0;
  private visualY = 0;
  private visualVy = 0;
  private visualPitch = 0;
  private jumpRemainingMs = 0;
  private duckRemainingMs = 0;
  private slipRemainingMs = 0;
  private duckFactor = 0;
  private gallopPhase = 0;
  private titleCruiseDistance = 0;

  // Level 2, 3 & 4 transition & crosswind state
  private takeoffTriggered = false;
  private landingCompleted = false;
  private showFlightHint = false;
  private flightHintTimer = 0;
  private arrivalGlideOffset = 0;
  private level4Crosswinds: Level4CrosswindZone[] = [];
  private readonly localGustTriggeredIds = new Set<number>();
  private readonly localGustWarnedIds = new Set<number>();
  private activeGustDirection: -1 | 0 | 1 = 0;
  private gustWarningDirection: -1 | 0 | 1 = 0;
  private gustBankPulse = 0;

  // Game feel & juice
  private hitstopTimer = 0;
  private hitFlash = 0;
  private shakeTrauma = 0;
  private cheerTimer = 0;
  private squashX = 1;
  private squashY = 1;
  private wasAirborne = false;
  private bannerText: string | null = null;
  private bannerTone: 'gold' | 'hit' | 'info' = 'info';
  private bannerTimer = 0;

  // Input reconciliation, buffering, and smooth clock-slew tracking
  private pendingInputs: Array<{ seq: number; action: PlayerAction; distance: number }> = [];
  private lastAuthSyncPerfMs = 0;
  private clockDriftMs = 0;
  private jumpBufferMs = 0;
  private lastHudPushAt = 0;
  private lastHudSignature = '';
  private readonly seenResolvedIds = new Set<number>();

  constructor(container: HTMLElement, listeners: EngineListeners) {
    this.container = container;
    this.listeners = listeners;

    try {
      const saved = Number(window.localStorage.getItem(BEST_SCORE_STORAGE_KEY) || '0');
      if (Number.isFinite(saved) && saved > 0) this.bestScore = saved;
      if (window.localStorage.getItem(LEVEL2_UNLOCK_STORAGE_KEY) === '1') {
        this.level2Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL3_UNLOCK_STORAGE_KEY) === '1') {
        this.level3Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL4_UNLOCK_STORAGE_KEY) === '1') {
        this.level4Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL5_UNLOCK_STORAGE_KEY) === '1') {
        this.level5Unlocked = true;
      }
    } catch {
      // Ignore storage access restrictions
    }

    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
    // Rely on crisp contact shadows + 3-point lighting instead of expensive double-pass shadow maps
    this.renderer.shadowMap.enabled = false;

    const rect = container.getBoundingClientRect();
    const initW = Math.max(1, rect.width || window.innerWidth);
    const initH = Math.max(1, rect.height || window.innerHeight);
    this.renderer.setSize(initW, initH);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1d3861');
    this.scene.fog = new THREE.FogExp2('#203c68', 0.0056);

    this.camera = new THREE.PerspectiveCamera(56, initW / initH, 0.2, 360);
    this.camera.position.set(4.6, 3.8, 7.6);
    this.camera.lookAt(0, 1.35, -2.5);

    // Mandatory studio environment reflections (keeps metallic gold & runners vibrant)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Moonlit Christmas Eve 3-point lighting rig: crisp silvery-blue moonlight + warm holiday lantern contrast
    const hemi = new THREE.HemisphereLight('#86b4ea', '#253c61', 0.66);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#ffe9cc', 1.28);
    keyLight.position.set(18, 28, 12);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#8ad0ff', 0.62);
    rimLight.position.set(16, 22, -26);
    this.scene.add(rimLight);

    // Build textures, North Pole village scenery, and course entities
    this.textures = createProceduralTexturePack(this.renderer);
    this.scenery = createNorthPoleScenery(this.textures, this.isSoftwareGl);
    this.scene.add(this.scenery.root);

    const entityTextureInputs = {
      shadowTex: this.textures.contactShadow,
      barkTex: this.textures.barkAlbedo,
      iceTex: this.textures.iceAlbedo,
      knitStripeTex: this.textures.knitStripeAlbedo,
      stakeStripeTex: this.textures.stakeStripeAlbedo,
    };
    this.entities = createCourseEntities(entityTextureInputs);
    this.scene.add(this.entities.root);

    // Self-contained Level 2: Aurora Sky Run scene (hidden during Title & Level 1/3)
    this.level2Scene = createLevel2Scene(this.textures, this.isSoftwareGl);
    this.level2Scene.root.visible = false;
    this.scene.add(this.level2Scene.root);

    // Self-contained Level 3: Pine Forest Run scene (hidden during Title & Level 1/2/4)
    this.level3Scene = createLevel3Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
    this.level3Scene.root.visible = false;
    this.scene.add(this.level3Scene.root);

    // Self-contained Level 4: Aurora Flight scene (hidden during Title & Level 1/2/3/5)
    this.level4Scene = createLevel4Scene(this.textures, this.isSoftwareGl);
    this.level4Scene.root.visible = false;
    this.scene.add(this.level4Scene.root);

    // Self-contained Level 5: Twisty North Pole Road scene (hidden during Title & Level 1-4)
    this.level5Scene = createLevel5Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
    this.level5Scene.root.visible = false;
    this.scene.add(this.level5Scene.root);

    // Zero-GC pooled burst particles (InstancedMesh)
    const burstGeo = new THREE.OctahedronGeometry(0.10, 0);
    const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, BURST_POOL_SIZE);
    this.burstMesh.frustumCulled = false;
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      this.burstPool.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 0,
      });
      _mat4.makeScale(0, 0, 0);
      this.burstMesh.setMatrixAt(i, _mat4);
      this.burstMesh.setColorAt(i, _color.set('#ffffff'));
    }
    this.burstMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.burstMesh);

    // Ambient falling snow instanced particles
    const snowGeo = new THREE.OctahedronGeometry(0.085, 0);
    const snowMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
    });
    this.snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, SNOW_FLAKES_COUNT);
    this.snowMesh.frustumCulled = false;
    this.snowPositions = new Float32Array(SNOW_FLAKES_COUNT * 3);
    for (let i = 0; i < SNOW_FLAKES_COUNT; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 34;
      this.snowPositions[i * 3 + 1] = Math.random() * 14;
      this.snowPositions[i * 3 + 2] = -Math.random() * 60 + 10;
    }
    this.scene.add(this.snowMesh);

    // ResizeObserver for crisp responsive viewport handling
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Authoritative server WebSocket client
    this.serverClient = new AuthoritativeServerClient({
      onRunStarted: (payload) => this.handleServerRunStarted(payload),
      onStateUpdate: (state, events) => this.handleServerStateUpdate(state, events),
      onRejected: (_reason, state, rejectedSeq) => {
        if (typeof rejectedSeq === 'number') {
          this.pendingInputs = this.pendingInputs.filter((item) => item.seq !== rejectedSeq);
        }
        if (state) this.reconcileState(state);
      },
      onError: (msg) => {
        this.showBanner(`Server notice: ${msg}`, 'info', 2.0);
      },
    });
    this.serverClient.connect();

    // Load the three required real GLBs (no silent fallback)
    void this.initModels();

    // Start paced render loop
    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
    this.pushHud(true);
  }

  private async initModels(): Promise<void> {
    try {
      const rig = await loadPlayerRig(
        this.textures.contactShadow,
        this.textures.warmGlowSprite,
        this.textures.warmGroundPool,
        this.isSoftwareGl,
      );
      if (this.disposed) return;
      this.playerRig = rig;
      this.inspections = rig.inspections;
      this.modelsReady = true;
      this.modelError = null;
      this.scene.add(rig.root);

      // Expose verified GLB metadata cleanly on window for diagnostic/test inspection
      (window as unknown as { __SLEIGH_RUSH_MODELS__?: ModelInspection[] }).__SLEIGH_RUSH_MODELS__ =
        rig.inspections;
      document.body.dataset.reindeerCount = String(rig.reindeerCount);

      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
      this.pushHud(true);

      // Honor ?autostart=1 (and optional ?level=2..5) once real GLBs are ready
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1' && this.screen === 'title') {
        const levelParam = params.get('level');
        const requestedLevel: LevelId =
          levelParam === '5'
            ? 5
            : levelParam === '4'
              ? 4
              : levelParam === '3'
                ? 3
                : levelParam === '2'
                  ? 2
                  : 1;
        void this.startNewRun(requestedLevel);
      }
    } catch (err) {
      this.modelsReady = false;
      this.modelError =
        err instanceof Error
          ? err.message
          : 'Failed to load required GLB models from public/models/.';
      this.pushHud(true);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || window.innerWidth));
    const h = Math.max(1, Math.floor(rect.height || window.innerHeight));
    this.camera.aspect = w / h;
    // Slightly widen FOV on narrow portrait mobile screens so all 3 lanes stay crystal clear
    this.camera.fov = w < h ? 66 : 56;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private applyLevelSceneVisibility(mode: 'title' | LevelId): void {
    const isLevel2 = mode === 2;
    const isLevel3 = mode === 3;
    const isLevel4 = mode === 4;
    const isLevel5 = mode === 5;
    this.scenery.root.visible = !isLevel2 && !isLevel3 && !isLevel4 && !isLevel5;
    this.entities.root.visible = !isLevel2 && !isLevel3 && !isLevel4 && !isLevel5;
    this.level2Scene.root.visible = isLevel2;
    this.level3Scene.root.visible = isLevel3;
    this.level4Scene.root.visible = isLevel4;
    this.level5Scene.root.visible = isLevel5;

    if (isLevel4 || isLevel2) {
      (this.scene.background as THREE.Color).set('#0e2140');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#142c52');
        this.scene.fog.density = 0.0023;
      }
    } else if (isLevel5) {
      // Subtle festive twilight-blue lighting variation while preserving crisp S-bend sightline
      (this.scene.background as THREE.Color).set('#183157');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#1c3863');
        this.scene.fog.density = 0.0044;
      }
    } else if (isLevel3) {
      (this.scene.background as THREE.Color).set('#1d3861');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#203c68');
        this.scene.fog.density = 0.0046;
      }
    } else {
      (this.scene.background as THREE.Color).set('#1d3861');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#203c68');
        this.scene.fog.density = 0.0056;
      }
      if (this.playerRig) {
        this.playerRig.ensemble.rotation.x = 0;
      }
    }
  }

  private unlockLevel2(): void {
    if (this.level2Unlocked) return;
    this.level2Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL2_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel3(): void {
    if (this.level3Unlocked) return;
    this.level3Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL3_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel4(): void {
    if (this.level4Unlocked) return;
    this.level4Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL4_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel5(): void {
    if (this.level5Unlocked) return;
    this.level5Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL5_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private isFlightAirborne(): boolean {
    return (
      (this.activeLevel === 2 && this.predictedDistance >= LEVEL2_RAMP_LIP_DISTANCE - 8) ||
      (this.activeLevel === 4 && this.predictedDistance >= LEVEL4_RAMP_LIP_DISTANCE - 8)
    );
  }

  private currentRunDurationMs(): number {
    if (this.activeLevel === 5) return LEVEL5_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 4) return LEVEL4_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 3) return LEVEL3_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 2) return LEVEL2_CONFIG.RUN_DURATION_MS;
    return GAME_CONFIG.RUN_DURATION_MS;
  }

  private computeDistanceForActiveLevel(elapsedSec: number): number {
    if (this.activeLevel === 5) return level5DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 4) return level4DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 3) return level3DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 2) return level2DistanceAtSeconds(elapsedSec);
    return distanceAtSeconds(elapsedSec);
  }

  async startNewRun(level?: LevelId): Promise<void> {
    if (!this.modelsReady || this.startingRun) return;
    const targetLevel: LevelId =
      level === 5
        ? 5
        : level === 4
          ? 4
          : level === 3
            ? 3
            : level === 2
              ? 2
              : level === 1
                ? 1
                : this.activeLevel;
    this.activeLevel = targetLevel;
    document.body.dataset.level = String(targetLevel);
    this.startingRun = true;
    this.outcome = 'none';
    this.applyLevelSceneVisibility(targetLevel);
    this.setScreen('playing');
    this.resetLocalVisualState();

    try {
      await this.serverClient.startRun(targetLevel);
    } catch {
      this.showBanner('Unable to reach game server. Retrying...', 'hit', 2.5);
      this.applyLevelSceneVisibility('title');
      this.setScreen('title');
    } finally {
      this.startingRun = false;
    }
  }

  private resetLocalVisualState(): void {
    this.authState = null;
    this.predictedElapsedMs = 0;
    this.predictedDistance = 0;
    this.predictedLane = 0;
    this.predictedAltitude = 1;
    document.body.dataset.lane = '0';
    document.body.dataset.altitude = '1';
    document.body.dataset.phase =
      this.activeLevel === 4 || this.activeLevel === 2
        ? 'ascent'
        : this.activeLevel === 3 || this.activeLevel === 5
          ? 'landing'
          : 'ground';
    this.pendingInputs = [];
    this.lastAuthSyncPerfMs = performance.now();
    this.clockDriftMs = 0;
    this.jumpBufferMs = 0;
    this.visualX = 0;
    this.visualVx = 0;
    this.visualY = 0;
    this.visualVy = 0;
    this.visualPitch = 0;
    this.jumpRemainingMs = 0;
    this.duckRemainingMs = 0;
    this.slipRemainingMs = 0;
    this.duckFactor = 0;
    this.takeoffTriggered = false;
    this.landingCompleted = false;
    this.showFlightHint = false;
    this.flightHintTimer = 0;
    this.arrivalGlideOffset = 0;
    this.level4Crosswinds = [];
    this.localGustTriggeredIds.clear();
    this.localGustWarnedIds.clear();
    this.activeGustDirection = 0;
    this.gustWarningDirection = 0;
    this.gustBankPulse = 0;
    this.hitstopTimer = 0;
    this.hitFlash = 0;
    this.shakeTrauma = 0;
    this.cheerTimer = 0;
    this.squashX = 1;
    this.squashY = 1;
    this.wasAirborne = false;
    this.bannerText = null;
    this.bannerTimer = 0;
    this.seenResolvedIds.clear();
  }

  private handleServerRunStarted(payload: RunStartedPayload): void {
    this.activeLevel =
      payload.state.level === 5
        ? 5
        : payload.state.level === 4
          ? 4
          : payload.state.level === 3
            ? 3
            : payload.state.level === 2
              ? 2
              : 1;
    document.body.dataset.level = String(this.activeLevel);
    this.applyLevelSceneVisibility(this.activeLevel);
    this.authState = payload.state;
    this.lastAuthSyncPerfMs = performance.now();
    this.predictedElapsedMs = payload.state.elapsedMs;
    this.predictedDistance = payload.state.distance;
    this.seenResolvedIds.clear();
    this.localGustTriggeredIds.clear();
    this.localGustWarnedIds.clear();
    if (this.activeLevel === 5) {
      this.level5Scene.syncCourse(payload.course);
    } else if (this.activeLevel === 4) {
      this.level4Crosswinds = generateLevel4Crosswinds(payload.seed);
      this.level4Scene.syncCourse(payload.course);
    } else if (this.activeLevel === 3) {
      this.level3Scene.syncCourse(payload.course);
    } else if (this.activeLevel === 2) {
      this.level2Scene.syncCourse(payload.course);
    } else {
      this.entities.syncCourse(payload.course);
    }
    // Preserve any player presses made during the brief start_run handshake
    this.recomputePredictedMovement(
      payload.state.lane,
      payload.state.altitude ?? 1,
      payload.state.lastSeq,
      payload.state.distance,
    );
    this.setScreen('playing');
    this.pushHud(true);
  }

  private triggerTakeoffFeedback(): void {
    if (this.takeoffTriggered) return;
    this.takeoffTriggered = true;
    this.jumpRemainingMs = 0;
    this.duckRemainingMs = 0;
    this.jumpBufferMs = 0;
    this.showFlightHint = true;
    this.flightHintTimer = 7.0;
    this.sound.playTakeoff();
    this.cheerTimer = 0.85;
    this.spawnBurst(this.visualX, this.visualY + 0.6, -0.8, 28, '#55f2c4', '#ffe285');
    this.showBanner(
      this.activeLevel === 4 ? 'TAKEOFF · AURORA FLIGHT!' : 'TAKEOFF · AURORA SKY!',
      'gold',
      1.8,
    );
  }

  private triggerGustFeedback(direction: -1 | 1): void {
    this.sound.playCrosswindGust();
    this.gustBankPulse = direction * 8.2;
    this.shakeTrauma = Math.max(this.shakeTrauma, 0.2);
    this.spawnBurst(this.visualX - direction * 1.4, this.visualY + 0.5, -1.0, 14, '#c4f4ff', '#6de0ff');
    this.showBanner(
      direction > 0 ? 'CROSSWIND GUST →' : '← CROSSWIND GUST',
      'info',
      1.15,
    );
  }

  private handleServerStateUpdate(
    state: AuthoritativeRunState,
    events: RunEventNotice[],
  ): void {
    this.reconcileState(state);

    for (const ev of events) {
      if (ev.itemId !== undefined) {
        if (this.activeLevel === 5) {
          this.level5Scene.markResolved(ev.itemId);
        } else if (this.activeLevel === 4) {
          this.level4Scene.markResolved(ev.itemId);
        } else if (this.activeLevel === 3) {
          this.level3Scene.markResolved(ev.itemId);
        } else if (this.activeLevel === 2) {
          this.level2Scene.markResolved(ev.itemId);
        } else {
          this.entities.markResolved(ev.itemId);
        }
      }
      if (ev.kind === 'takeoff') {
        this.triggerTakeoffFeedback();
      } else if (ev.kind === 'gust' && ev.gustDirection) {
        const matchedZone = this.level4Crosswinds.find(
          (cw) => ev.z !== undefined && Math.abs(cw.pushAtZ - ev.z) < 6,
        );
        if (!matchedZone || !this.localGustTriggeredIds.has(matchedZone.id)) {
          if (matchedZone) this.localGustTriggeredIds.add(matchedZone.id);
          this.triggerGustFeedback(ev.gustDirection);
        }
      } else if (ev.kind === 'pickup') {
        this.sound.playGiftPickup(ev.combo ?? 1);
        this.cheerTimer = 0.28;
        this.spawnBurst(this.visualX, this.visualY + 1.1, -0.6, 10, '#ffd166', '#ff6b6b');
        if ((ev.combo ?? 0) >= 3 && (ev.combo ?? 0) % 3 === 0) {
          this.showBanner(`${ev.combo}x COMBO! +${ev.pointsDelta ?? 0}`, 'gold', 1.15);
        }
      } else if (ev.kind === 'golden_pickup') {
        this.sound.playGoldenPickup();
        this.cheerTimer = 0.55;
        this.spawnBurst(this.visualX, this.visualY + 1.3, -0.6, 22, '#ffe066', '#fff8d6');
        this.showBanner(`GOLDEN GIFT! +${ev.pointsDelta ?? 350}`, 'gold', 1.5);
      } else if (ev.kind === 'slip') {
        this.sound.playIceSlip();
        this.slipRemainingMs = Math.max(this.slipRemainingMs, GAME_CONFIG.SLIP_DURATION_MS);
        this.shakeTrauma = Math.max(this.shakeTrauma, 0.24);
        this.spawnBurst(this.visualX, 0.16, 0.2, 16, '#dff6ff', '#8bc9ec');
        this.showBanner('ICY SLIP!', 'info', 0.95);
      } else if (ev.kind === 'hit') {
        this.sound.playHit();
        this.hitstopTimer = 0.055;
        this.hitFlash = 1.0;
        this.shakeTrauma = 0.85;
        this.spawnBurst(this.visualX, this.visualY + 0.9, -1.4, 24, '#ffffff', '#7ad7ff');
        this.showBanner(
          ev.lives && ev.lives > 0 ? `${ev.lives} ${ev.lives === 1 ? 'LIFE' : 'LIVES'} LEFT!` : 'SLEIGH WRECKED!',
          'hit',
          1.35,
        );
      } else if (ev.kind === 'completed') {
        this.sound.playVictory();
        this.outcome = 'completed';
        if (state.level === 1) {
          this.unlockLevel2();
        } else if (state.level === 2) {
          this.unlockLevel3();
        } else if (state.level === 3) {
          this.unlockLevel4();
        } else if (state.level === 4) {
          this.unlockLevel5();
        }
        this.updateBestScore(state.score);
        this.setScreen('gameover');
      } else if (ev.kind === 'failed') {
        this.outcome = 'failed';
        this.updateBestScore(state.score);
        this.setScreen('gameover');
      }
    }

    if (state.status === 'completed' && this.screen !== 'gameover') {
      this.outcome = 'completed';
      if (state.level === 1) {
        this.unlockLevel2();
      } else if (state.level === 2) {
        this.unlockLevel3();
      } else if (state.level === 3) {
        this.unlockLevel4();
      } else if (state.level === 4) {
        this.unlockLevel5();
      }
      this.updateBestScore(state.score);
      this.setScreen('gameover');
    } else if (state.status === 'failed' && this.screen !== 'gameover') {
      this.outcome = 'failed';
      this.updateBestScore(state.score);
      this.setScreen('gameover');
    }

    this.pushHud(events.length > 0 || state.status !== 'active');
  }

  private recomputePredictedMovement(
    authLane: LaneIndex,
    authAltitude: AltitudeBand,
    authLastSeq: number,
    authDistance: number,
  ): void {
    this.pendingInputs = this.pendingInputs.filter((item) => item.seq > authLastSeq);
    let lane: LaneIndex = authLane;
    let altitude: AltitudeBand = authAltitude;
    const airborne = this.isFlightAirborne();

    // Collect any Level 4 deterministic crosswind pushes that client has already crossed
    // ahead of the latest authoritative server tick so local gust + immediate counter-steer NEVER snaps back!
    const pendingGusts =
      this.activeLevel === 4
        ? this.level4Crosswinds.filter(
            (cw) => authDistance < cw.pushAtZ && this.predictedDistance >= cw.pushAtZ,
          )
        : [];
    let gustIdx = 0;

    for (const pending of this.pendingInputs) {
      while (gustIdx < pendingGusts.length && pendingGusts[gustIdx].pushAtZ <= pending.distance) {
        lane = applyCrosswindLanePush(lane, pendingGusts[gustIdx].direction);
        gustIdx += 1;
      }
      if (pending.action === 'left' && lane > -1) {
        lane = (lane - 1) as LaneIndex;
      } else if (pending.action === 'right' && lane < 1) {
        lane = (lane + 1) as LaneIndex;
      } else if (airborne && pending.action === 'jump' && altitude < 2) {
        altitude = (altitude + 1) as AltitudeBand;
      } else if (airborne && pending.action === 'duck' && altitude > 0) {
        altitude = (altitude - 1) as AltitudeBand;
      }
    }
    while (gustIdx < pendingGusts.length) {
      lane = applyCrosswindLanePush(lane, pendingGusts[gustIdx].direction);
      gustIdx += 1;
    }

    this.predictedLane = lane;
    this.predictedAltitude = altitude;
    document.body.dataset.lane = String(lane);
    document.body.dataset.altitude = String(altitude);
  }

  private estimateServerElapsedMs(): number {
    if (!this.authState) return this.predictedElapsedMs;
    if (this.screen !== 'playing') return this.authState.elapsedMs;
    const sinceSync = Math.max(0, performance.now() - this.lastAuthSyncPerfMs);
    return Math.min(this.currentRunDurationMs(), this.authState.elapsedMs + sinceSync);
  }

  private reconcileState(state: AuthoritativeRunState): void {
    this.authState = state;
    this.lastAuthSyncPerfMs = performance.now();
    // Replay only unacknowledged inputs & crossed Level 4 gusts on top of authoritative server state — zero snapback!
    this.recomputePredictedMovement(state.lane, state.altitude ?? 1, state.lastSeq, state.distance);
    if (state.slipRemainingMs > this.slipRemainingMs) {
      this.slipRemainingMs = state.slipRemainingMs;
    }
    for (const id of state.resolvedItemIds) {
      if (!this.seenResolvedIds.has(id)) {
        this.seenResolvedIds.add(id);
        if (this.activeLevel === 5) {
          this.level5Scene.markResolved(id);
        } else if (this.activeLevel === 4) {
          this.level4Scene.markResolved(id);
        } else if (this.activeLevel === 3) {
          this.level3Scene.markResolved(id);
        } else if (this.activeLevel === 2) {
          this.level2Scene.markResolved(id);
        } else {
          this.entities.markResolved(id);
        }
      }
    }
    // Smoothly track server clock drift via playback slew instead of discontinuous 10Hz snaps!
    const drift = state.elapsedMs - this.predictedElapsedMs;
    if (Math.abs(drift) > 900) {
      this.predictedElapsedMs = state.elapsedMs;
      this.predictedDistance = this.computeDistanceForActiveLevel(this.predictedElapsedMs / 1000);
      this.clockDriftMs = 0;
    } else {
      this.clockDriftMs = drift;
    }
  }

  private updateBestScore(score: number): void {
    if (score > this.bestScore) {
      this.bestScore = score;
      try {
        window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(score));
      } catch {
        // Ignore storage error
      }
    }
  }

  triggerAction(action: PlayerAction): void {
    if (this.screen !== 'playing') return;

    const airborneL2 = this.isFlightAirborne();

    // Immediate responsive local feedback + client-side prediction (never drops chords!)
    if (action === 'left') {
      if (this.predictedLane <= -1) return;
      this.predictedLane = (this.predictedLane - 1) as LaneIndex;
      document.body.dataset.lane = String(this.predictedLane);
      this.sound.playLaneSwitch();
      this.spawnBurst(
        this.visualX + 0.6,
        airborneL2 ? this.visualY + 0.4 : 0.25,
        0.8,
        5,
        airborneL2 ? '#a8ffe8' : '#e8f4ff',
        airborneL2 ? '#7ad7ff' : '#bddbf5',
      );
    } else if (action === 'right') {
      if (this.predictedLane >= 1) return;
      this.predictedLane = (this.predictedLane + 1) as LaneIndex;
      document.body.dataset.lane = String(this.predictedLane);
      this.sound.playLaneSwitch();
      this.spawnBurst(
        this.visualX - 0.6,
        airborneL2 ? this.visualY + 0.4 : 0.25,
        0.8,
        5,
        airborneL2 ? '#a8ffe8' : '#e8f4ff',
        airborneL2 ? '#7ad7ff' : '#bddbf5',
      );
    } else if (action === 'jump') {
      if (airborneL2) {
        if (this.predictedAltitude >= 2) return;
        this.predictedAltitude = (this.predictedAltitude + 1) as AltitudeBand;
        document.body.dataset.altitude = String(this.predictedAltitude);
        this.squashX = 0.92;
        this.squashY = 1.1;
        this.sound.playAltitudeShift(true);
        this.spawnBurst(this.visualX, this.visualY + 0.1, 0.5, 8, '#7af5d8', '#fff5cc');
        this.pushHud(true);
      } else {
        if (this.jumpRemainingMs > 120) {
          // Buffer early jump press so landing immediately triggers a crisp jump
          this.jumpBufferMs = 220;
          return;
        }
        this.executeJumpLocally();
      }
    } else if (action === 'duck') {
      if (airborneL2) {
        if (this.predictedAltitude <= 0) return;
        this.predictedAltitude = (this.predictedAltitude - 1) as AltitudeBand;
        document.body.dataset.altitude = String(this.predictedAltitude);
        this.squashX = 1.08;
        this.squashY = 0.92;
        this.sound.playAltitudeShift(false);
        this.spawnBurst(this.visualX, this.visualY + 0.8, 0.5, 8, '#a6d8ff', '#d8f6ff');
        this.pushHud(true);
      } else {
        this.jumpBufferMs = 0;
        this.duckRemainingMs = GAME_CONFIG.DUCK_DURATION_MS;
        this.jumpRemainingMs = 0;
        this.squashX = 1.14;
        this.squashY = 0.82;
        this.sound.playDuck();
      }
    }

    const seq = this.serverClient.sendInput(action, this.estimateServerElapsedMs());
    this.pendingInputs.push({ seq, action, distance: this.predictedDistance });
  }

  dismissFlightHint(): void {
    if (!this.showFlightHint) return;
    this.showFlightHint = false;
    this.flightHintTimer = 0;
    this.pushHud(true);
  }

  private executeJumpLocally(): void {
    this.jumpBufferMs = 0;
    this.jumpRemainingMs = GAME_CONFIG.JUMP_DURATION_MS;
    this.duckRemainingMs = 0;
    this.squashX = 0.86;
    this.squashY = 1.18;
    this.sound.playJump();
    this.spawnBurst(this.visualX, 0.15, 0.2, 9, '#ffffff', '#cfe8ff');
  }

  pause(): void {
    if (this.screen !== 'playing') return;
    this.setScreen('paused');
    this.serverClient.sendPause();
    this.pushHud(true);
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.setScreen('playing');
    this.lastAuthSyncPerfMs = performance.now();
    this.serverClient.sendResume();
    this.lastFrameMs = performance.now();
    this.pushHud(true);
  }

  returnToTitle(): void {
    this.applyLevelSceneVisibility('title');
    this.setScreen('title');
    this.outcome = 'none';
    this.pushHud(true);
  }

  toggleMute(): boolean {
    const muted = this.sound.toggleMute();
    this.pushHud(true);
    return muted;
  }

  fetchLeaderboard() {
    return this.serverClient.fetchLeaderboard();
  }

  claimRunName(name: string) {
    return this.serverClient.claimRunName(name);
  }

  private setScreen(next: GameScreenState): void {
    this.screen = next;
    document.body.dataset.state = next;
  }

  private showBanner(text: string, tone: 'gold' | 'hit' | 'info', durationSec: number): void {
    this.bannerText = text;
    this.bannerTone = tone;
    this.bannerTimer = durationSec;
    this.pushHud(true);
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    colorHexA: string,
    colorHexB: string,
  ): void {
    for (let i = 0; i < count; i++) {
      const p = this.burstPool[this.burstCursor];
      this.burstCursor = (this.burstCursor + 1) % BURST_POOL_SIZE;
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.2 + Math.random() * 5.2;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.6;
      p.y = y + Math.random() * 0.4;
      p.z = z + (Math.random() - 0.5) * 0.6;
      p.vx = Math.cos(angle) * speed;
      p.vy = 2.5 + Math.random() * 4.2;
      p.vz = Math.sin(angle) * speed + 2.5;
      p.life = 0;
      p.maxLife = 0.42 + Math.random() * 0.35;
      p.size = 0.7 + Math.random() * 0.9;
      this.burstMesh.setColorAt(i === 0 ? this.burstCursor : (this.burstCursor - 1 + BURST_POOL_SIZE) % BURST_POOL_SIZE, _color.set(i % 2 === 0 ? colorHexA : colorHexB));
    }
    if (this.burstMesh.instanceColor) {
      this.burstMesh.instanceColor.needsUpdate = true;
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this.lastFrameMs) / 1000);
    this.lastFrameMs = now;
    const dt = Math.min(rawDt, 0.05);
    this.elapsedClockSec += dt;

    // Decay banner, hit flash, and camera shake in real dt (even during hitstop)
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.bannerText = null;
        this.pushHud(true);
      }
    }
    this.hitFlash = Math.max(0, this.hitFlash - dt * 4.2);
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 2.2);
    this.cheerTimer = Math.max(0, this.cheerTimer - dt);

    let simDt = dt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      simDt = 0;
    }

    if (this.screen === 'title') {
      this.updateTitleShowcase(dt);
    } else if (this.screen === 'playing') {
      this.updateActiveGameplay(simDt, dt);
    } else if (this.screen === 'gameover') {
      this.updateGameOverIdle(dt);
    }

    this.updateParticles(dt);
    this.updateSnowfall(dt);

    this.renderer.render(this.scene, this.camera);

    if (now - this.lastHudPushAt >= 120) {
      this.pushHud(false);
    }

    this.scheduleNextFrame();
  }

  private updateTitleShowcase(dt: number): void {
    this.titleCruiseDistance += dt * 7.5;
    this.gallopPhase += dt * 7.2;
    this.scenery.update(this.titleCruiseDistance, this.elapsedClockSec, false);

    if (this.playerRig) {
      this.playerRig.root.position.set(0, 0, 0);
      this.playerRig.ensemble.scale.setScalar(0.34);
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: Math.sin(this.elapsedClockSec * 0.7) * 0.8,
        jumpRatio: 0,
        duckFactor: 0,
        hitFlash: 0,
        invulnerable: false,
        cheerTimer: 0,
      });
    }

    // Scenic low-angle 3/4 hero framing showcasing Santa's vivid red suit, ornate sleigh & full 4-reindeer team
    const swayX = Math.sin(this.elapsedClockSec * 0.36) * 1.1;
    const swayY = Math.cos(this.elapsedClockSec * 0.5) * 0.16;
    _camTarget.set(5.15 + swayX, 3.25 + swayY, 5.4);
    _lookTarget.set(-0.35, 1.45, -3.55);
    const alpha = 1 - Math.exp(-3.5 * dt);
    this.camera.position.lerp(_camTarget, alpha);
    this.camera.lookAt(_lookTarget);
  }

  private updateActiveGameplay(simDt: number, realDt: number): void {
    if (this.activeLevel === 5) {
      this.updateLevel5Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 4) {
      this.updateLevel4Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 3) {
      this.updateLevel3Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 2) {
      this.updateLevel2Gameplay(simDt, realDt);
      return;
    }

    // Apply tiny smooth playback slew (±6%) to absorb network drift with zero visual stutter
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    const prevElapsed = this.predictedElapsedMs;
    this.predictedElapsedMs = Math.min(GAME_CONFIG.RUN_DURATION_MS, prevElapsed + stepMs);
    const prevDist = this.predictedDistance;
    this.predictedDistance = distanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    // Sync gallop phase directly to meters traveled so hooves never skate!
    this.gallopPhase += stepDist * 0.62;

    // Update jump arc, buffered jump trigger, and crisp fast-fall on mid-air duck
    if (this.jumpRemainingMs > 0) {
      this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
    }
    if (this.duckRemainingMs > 0) {
      this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
    }
    if (this.slipRemainingMs > 0) {
      this.slipRemainingMs = Math.max(0, this.slipRemainingMs - simDt * 1000);
    }
    if (this.jumpBufferMs > 0) {
      this.jumpBufferMs = Math.max(0, this.jumpBufferMs - simDt * 1000);
      if (this.jumpRemainingMs <= 60) {
        this.executeJumpLocally();
        const seq = this.serverClient.sendInput('jump', this.estimateServerElapsedMs());
        this.pendingInputs.push({ seq, action: 'jump', distance: this.predictedDistance });
      }
    }

    const jumpProgress =
      this.jumpRemainingMs > 0
        ? 1 - this.jumpRemainingMs / GAME_CONFIG.JUMP_DURATION_MS
        : 0;
    const targetJumpArc = this.jumpRemainingMs > 0 ? Math.sin(jumpProgress * Math.PI) : 0;
    const targetY = targetJumpArc * 2.55;
    this.visualY =
      this.jumpRemainingMs > 0
        ? targetY
        : THREE.MathUtils.damp(this.visualY, 0, 34, realDt);
    const jumpArc = Math.max(0, Math.min(1, this.visualY / 2.55));

    const isAirborne = this.jumpRemainingMs > 0;
    if (this.wasAirborne && !isAirborne) {
      this.squashX = 1.18;
      this.squashY = 0.82;
      this.spawnBurst(this.visualX, 0.1, 0.3, 7, '#ffffff', '#cbe5ff');
    }
    this.wasAirborne = isAirborne;

    const targetDuck = this.duckRemainingMs > 0 ? 1 : 0;
    this.duckFactor = THREE.MathUtils.damp(this.duckFactor, targetDuck, 22, realDt);

    // Snappy arcade lane glide — softens briefly during controllable ice-patch slip
    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = slipRatio > 0.01 && !isAirborne;
    const laneDamping = isSlipping ? 10.5 : 24;
    const targetX = laneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    // Brief damped lateral fishtail & yaw sway while sliding over slick ice (stays 100% controllable)
    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;

    // Squash-and-stretch spring recovery
    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    // Snow spray (and crisp icy crystal spray while slipping on an ice patch)
    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.78 : 0.35)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        0.1,
        1.7,
        isSlipping ? 2 : 1,
        isSlipping ? '#dff6ff' : '#eef7ff',
        isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    // Update world scenery & course entities
    this.scenery.update(this.predictedDistance, this.elapsedClockSec, true);
    this.entities.update(this.predictedDistance, this.elapsedClockSec, simDt);

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX + slipSwayX, 0, 0);
      this.playerRig.ensemble.position.y = this.visualY;
      this.playerRig.ensemble.scale.set(
        0.34 * this.squashX,
        0.34 * this.squashY * (1 - this.duckFactor * 0.12),
        0.34,
      );
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: this.visualVx + slipYawVel,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    // Tight, responsive third-person chase camera with zero floaty drag
    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    const shakeX = (Math.random() - 0.5) * 0.75 * shakeAmt;
    const shakeY = (Math.random() - 0.5) * 0.55 * shakeAmt;

    _camTarget.set(
      this.visualX * 0.62 + shakeX,
      4.9 + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
      9.25,
    );
    const camAlpha = 1 - Math.exp(-18 * realDt);
    this.camera.position.lerp(_camTarget, camAlpha);

    _lookTarget.set(this.visualX * 0.48, 1.55 + this.visualY * 0.18, -16.5);
    this.camera.lookAt(_lookTarget);
  }

  private updateLevel2Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL2_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level2DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const elev = level2PathElevationAt(this.predictedDistance);
    const phase = level2PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.takeoffTriggered && this.predictedDistance >= LEVEL2_RAMP_LIP_DISTANCE) {
      this.triggerTakeoffFeedback();
    }

    if (this.flightHintTimer > 0) {
      this.flightHintTimer -= realDt;
      if (this.flightHintTimer <= 0 && this.showFlightHint) {
        this.showFlightHint = false;
        this.pushHud(true);
      }
    }

    const airborne = this.predictedDistance >= LEVEL2_RAMP_LIP_DISTANCE;
    // Keep reindeer legs galloping smoothly along the snow climb and gracefully striding in sky flight
    this.gallopPhase += stepDist * (airborne ? 0.36 : 0.6);

    const targetX = level2LaneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, airborne ? 21 : 22, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    let jumpArc = 0;
    const prevY = this.visualY;
    if (airborne) {
      // Crisp, agile flight band glide (-2.8, 0.0, +2.8m centered cleanly on Santa's sleigh)
      const targetFlightY = level2AltitudeToOffsetY(this.predictedAltitude) - 0.52;
      this.visualY = THREE.MathUtils.damp(this.visualY, targetFlightY, 17.5, realDt);
      this.duckFactor = THREE.MathUtils.damp(this.duckFactor, 0, 16, realDt);
      jumpArc = 0.28 + Math.sin(this.elapsedClockSec * 3.8) * 0.06;
    } else {
      if (this.jumpRemainingMs > 0) {
        this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
      }
      if (this.duckRemainingMs > 0) {
        this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
      }
      const jumpProgress =
        this.jumpRemainingMs > 0
          ? 1 - this.jumpRemainingMs / GAME_CONFIG.JUMP_DURATION_MS
          : 0;
      const targetJumpArc = this.jumpRemainingMs > 0 ? Math.sin(jumpProgress * Math.PI) : 0;
      const targetY = targetJumpArc * 2.2;
      this.visualY =
        this.jumpRemainingMs > 0
          ? targetY
          : THREE.MathUtils.damp(this.visualY, 0, 32, realDt);
      jumpArc = Math.max(0, Math.min(1, this.visualY / 2.2));
      this.duckFactor = THREE.MathUtils.damp(this.duckFactor, this.duckRemainingMs > 0 ? 1 : 0, 20, realDt);
    }
    this.visualVy = realDt > 0 ? (this.visualY - prevY) / realDt : 0;

    // Gentle, readable nose pitch along the snowy climb/launch ramp and during sky climbs/dives
    const targetPitch = airborne
      ? THREE.MathUtils.clamp(elev.pitchRad * 0.85 + this.visualVy * 0.024, -0.2, 0.24)
      : THREE.MathUtils.clamp(elev.pitchRad * 0.92, 0, 0.34);
    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, targetPitch, 13, realDt);

    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    // Subtle runner snow spray on mountain climb; twinkling aurora starlight trail during sky flight
    if (simDt > 0 && Math.random() < (airborne ? 0.42 : 0.35)) {
      this.spawnBurst(
        this.visualX + (Math.random() > 0.5 ? 0.65 : -0.65),
        airborne ? this.visualY + 0.15 : 0.1,
        1.7,
        1,
        airborne ? '#72f6d2' : '#eef7ff',
        airborne ? '#ffe285' : '#c4ddf4',
      );
    }

    // Subtle atmospheric brightening as Santa rises from mountain forest to Aurora flight sky
    const flightRatio = THREE.MathUtils.clamp(
      (this.predictedDistance - (LEVEL2_RAMP_LIP_DISTANCE - 35)) / 95,
      0,
      1,
    );
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = THREE.MathUtils.lerp(0.0028, 0.0018, flightRatio);
    }

    this.level2Scene.update(this.predictedDistance, elev.y, this.elapsedClockSec, simDt);

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX, 0, 0);
      this.playerRig.ensemble.position.y = this.visualY;
      this.playerRig.ensemble.rotation.x = this.visualPitch;
      this.playerRig.ensemble.scale.set(
        0.34 * this.squashX,
        0.34 * this.squashY * (1 - this.duckFactor * 0.12),
        0.34,
      );
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: this.visualVx,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    // Clear, wide third-person sky framing so 3 lanes × 3 altitudes & launch ramp crest read early
    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    const shakeX = (Math.random() - 0.5) * 0.7 * shakeAmt;
    const shakeY = (Math.random() - 0.5) * 0.5 * shakeAmt;

    if (airborne) {
      // Level horizon-aligned chase camera so HIGH / MID / LOW altitude layers read accurately in 3D!
      _camTarget.set(
        this.visualX * 0.58 + shakeX,
        1.95 + this.visualY * 0.88 + shakeY,
        10.8,
      );
      _lookTarget.set(this.visualX * 0.46, 0.55 + this.visualY * 0.85, -24.0);
    } else {
      _camTarget.set(
        this.visualX * 0.6 + shakeX,
        4.6 + this.visualY * 0.25 + shakeY,
        9.4,
      );
      _lookTarget.set(
        this.visualX * 0.48,
        1.75 + elev.pitchRad * 6.5 + this.visualY * 0.15,
        -17.5,
      );
    }
    const camAlpha = 1 - Math.exp(-15 * realDt);
    this.camera.position.lerp(_camTarget, camAlpha);
    this.camera.lookAt(_lookTarget);
  }

  private updateLevel3Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL3_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level3DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const landing = level3LandingElevationAt(this.predictedDistance);
    const isDescending = landing.progress < 1;
    const phase = level3PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    // Smooth snow-spray touchdown when Santa settles from the moonlit sky onto the pine forest road
    if (!this.landingCompleted && this.predictedDistance >= LEVEL3_LANDING_END_DISTANCE) {
      this.landingCompleted = true;
      this.squashX = 1.14;
      this.squashY = 0.86;
      this.spawnBurst(this.visualX, 0.14, 0.3, 18, '#ffffff', '#cfe8ff');
      this.showBanner('PINE FOREST RUN!', 'info', 1.45);
    }

    // Reindeer gallop gracefully in sky descent and lock stride to snow once landed
    this.gallopPhase += stepDist * (isDescending ? 0.42 : 0.62);

    // Exact same Level 1 jump, duck, and controllable ice-slip mechanics
    if (this.jumpRemainingMs > 0) {
      this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
    }
    if (this.duckRemainingMs > 0) {
      this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
    }
    if (this.slipRemainingMs > 0) {
      this.slipRemainingMs = Math.max(0, this.slipRemainingMs - simDt * 1000);
    }
    if (!isDescending && this.jumpBufferMs > 0) {
      this.jumpBufferMs = Math.max(0, this.jumpBufferMs - simDt * 1000);
      if (this.jumpRemainingMs <= 60) {
        this.executeJumpLocally();
        const seq = this.serverClient.sendInput('jump', this.estimateServerElapsedMs());
        this.pendingInputs.push({ seq, action: 'jump', distance: this.predictedDistance });
      }
    }

    const jumpProgress =
      this.jumpRemainingMs > 0
        ? 1 - this.jumpRemainingMs / GAME_CONFIG.JUMP_DURATION_MS
        : 0;
    const targetJumpArc =
      !isDescending && this.jumpRemainingMs > 0 ? Math.sin(jumpProgress * Math.PI) : 0;
    const targetY = targetJumpArc * 2.55;
    this.visualY =
      !isDescending && this.jumpRemainingMs > 0
        ? targetY
        : THREE.MathUtils.damp(this.visualY, 0, 34, realDt);
    const jumpArc = isDescending
      ? 0.28 * (1 - landing.progress)
      : Math.max(0, Math.min(1, this.visualY / 2.55));

    const isAirborne = !isDescending && this.jumpRemainingMs > 0;
    if (this.wasAirborne && !isAirborne && !isDescending) {
      this.squashX = 1.18;
      this.squashY = 0.82;
      this.spawnBurst(this.visualX, 0.1, 0.3, 7, '#ffffff', '#cbe5ff');
    }
    this.wasAirborne = isAirborne;

    const targetDuck = !isDescending && this.duckRemainingMs > 0 ? 1 : 0;
    this.duckFactor = THREE.MathUtils.damp(this.duckFactor, targetDuck, 22, realDt);

    // Exact same snappy Level 1 lane controls with ZERO involuntary curve drift
    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = !isDescending && slipRatio > 0.01 && !isAirborne;
    const laneDamping = isSlipping ? 10.5 : 24;
    const targetX = laneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;

    // Gentle, readable nose pitch during sky-to-forest landing easing cleanly to 0 on the snow road
    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, landing.pitchRad, 11, realDt);

    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    // Subtle curve look-ahead in tangent-aligned local space so camera & sleigh anticipate bends naturally
    const currFrame = level3RoadFrameAt(this.predictedDistance);
    const aheadFrame = level3RoadFrameAt(this.predictedDistance + 26);
    const relDx = aheadFrame.centerX - currFrame.centerX;
    const relDz = -26;
    const cosY = Math.cos(-currFrame.yaw);
    const sinY = Math.sin(-currFrame.yaw);
    const localAheadX = relDx * cosY + relDz * sinY;
    const curveLookX = THREE.MathUtils.clamp(localAheadX * 0.26, -1.75, 1.75);
    const curveBankVel = THREE.MathUtils.clamp(localAheadX * 0.38, -1.6, 1.6);

    // Crisp runner snow spray on forest road (or starlight wind sparkle during sky landing)
    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.78 : 0.36)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        isDescending ? 0.2 : 0.1,
        1.7,
        isSlipping ? 2 : 1,
        isDescending ? '#a8f4ff' : isSlipping ? '#dff6ff' : '#eef7ff',
        isDescending ? '#ffe285' : isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    // Update curved Pine Forest scene & Level 1 obstacles/gifts
    this.level3Scene.update(this.predictedDistance, landing.y, this.elapsedClockSec, simDt);

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX + slipSwayX, 0, 0);
      this.playerRig.ensemble.position.y = this.visualY;
      this.playerRig.ensemble.rotation.x = this.visualPitch;
      this.playerRig.ensemble.scale.set(
        0.34 * this.squashX,
        0.34 * this.squashY * (1 - this.duckFactor * 0.12),
        0.34,
      );
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: this.visualVx + slipYawVel + curveBankVel,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    // Same responsive Level 1 chase camera with gentle curve look-ahead & smooth sky-landing framing
    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    const shakeX = (Math.random() - 0.5) * 0.75 * shakeAmt;
    const shakeY = (Math.random() - 0.5) * 0.55 * shakeAmt;
    const landingCamLift = isDescending ? (1 - landing.progress) * 1.1 : 0;

    _camTarget.set(
      this.visualX * 0.62 - curveLookX * 0.18 + shakeX,
      4.9 + landingCamLift + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
      9.25 + (isDescending ? (1 - landing.progress) * 1.0 : 0),
    );
    const camAlpha = 1 - Math.exp(-16 * realDt);
    this.camera.position.lerp(_camTarget, camAlpha);

    _lookTarget.set(
      this.visualX * 0.48 + curveLookX,
      1.55 - (isDescending ? (1 - landing.progress) * 1.65 : 0) + this.visualY * 0.18,
      -17.5,
    );
    this.camera.lookAt(_lookTarget);
  }

  private updateLevel4Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL4_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level4DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const elev = level4PathElevationAt(this.predictedDistance);
    const phase = level4PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.takeoffTriggered && this.predictedDistance >= LEVEL4_RAMP_LIP_DISTANCE) {
      this.triggerTakeoffFeedback();
    }

    if (this.flightHintTimer > 0) {
      this.flightHintTimer -= realDt;
      if (this.flightHintTimer <= 0 && this.showFlightHint) {
        this.showFlightHint = false;
        this.pushHud(true);
      }
    }

    // Evaluate deterministic crosswind telegraph & active gust state
    const wind = sampleLevel4CrosswindAt(this.level4Crosswinds, this.predictedDistance);
    this.activeGustDirection = wind.activeStrength > 0.05 ? wind.direction : 0;
    this.gustWarningDirection =
      wind.telegraphStrength > 0.05 && wind.activeStrength <= 0.05 ? wind.direction : 0;

    if (wind.zone && wind.telegraphStrength > 0.06 && !this.localGustWarnedIds.has(wind.zone.id)) {
      this.localGustWarnedIds.add(wind.zone.id);
      this.showBanner(
        wind.zone.direction > 0 ? 'WIND APPROACHING →' : '← WIND APPROACHING',
        'info',
        1.25,
      );
    }

    // Predict deterministic crosswind 1-lane push locally in exact sync with server (zero snapback)
    for (const cw of this.level4Crosswinds) {
      if (
        !this.localGustTriggeredIds.has(cw.id) &&
        prevDist < cw.pushAtZ &&
        this.predictedDistance >= cw.pushAtZ
      ) {
        this.localGustTriggeredIds.add(cw.id);
        this.predictedLane = applyCrosswindLanePush(this.predictedLane, cw.direction);
        document.body.dataset.lane = String(this.predictedLane);
        this.triggerGustFeedback(cw.direction);
      }
    }

    const airborne = this.predictedDistance >= LEVEL4_RAMP_LIP_DISTANCE;
    this.gallopPhase += stepDist * (airborne ? 0.36 : 0.6);

    // Smooth lateral lane glide + gentle decaying crosswind bank pulse (100% controllable!)
    this.gustBankPulse = THREE.MathUtils.damp(this.gustBankPulse, 0, 5.2, realDt);
    const targetX = level4LaneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, airborne ? 20.5 : 22, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    // Subtle visual wind lean when crosswind blows actively
    const windLeanX = airborne ? wind.direction * wind.activeStrength * 0.24 : 0;

    let jumpArc = 0;
    const prevY = this.visualY;
    if (airborne) {
      const targetFlightY = level4AltitudeToOffsetY(this.predictedAltitude) - 0.52;
      this.visualY = THREE.MathUtils.damp(this.visualY, targetFlightY, 17.5, realDt);
      this.duckFactor = THREE.MathUtils.damp(this.duckFactor, 0, 16, realDt);
      jumpArc = 0.28 + Math.sin(this.elapsedClockSec * 3.8) * 0.06;
    } else {
      if (this.jumpRemainingMs > 0) {
        this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
      }
      if (this.duckRemainingMs > 0) {
        this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
      }
      const jumpProgress =
        this.jumpRemainingMs > 0
          ? 1 - this.jumpRemainingMs / GAME_CONFIG.JUMP_DURATION_MS
          : 0;
      const targetJumpArc = this.jumpRemainingMs > 0 ? Math.sin(jumpProgress * Math.PI) : 0;
      const targetY = targetJumpArc * 2.2;
      this.visualY =
        this.jumpRemainingMs > 0
          ? targetY
          : THREE.MathUtils.damp(this.visualY, 0, 32, realDt);
      jumpArc = Math.max(0, Math.min(1, this.visualY / 2.2));
      this.duckFactor = THREE.MathUtils.damp(
        this.duckFactor,
        this.duckRemainingMs > 0 ? 1 : 0,
        20,
        realDt,
      );
    }
    this.visualVy = realDt > 0 ? (this.visualY - prevY) / realDt : 0;

    const targetPitch = airborne
      ? THREE.MathUtils.clamp(elev.pitchRad * 0.85 + this.visualVy * 0.024, -0.2, 0.24)
      : THREE.MathUtils.clamp(elev.pitchRad * 0.92, 0, 0.34);
    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, targetPitch, 13, realDt);

    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    if (simDt > 0 && Math.random() < (airborne ? 0.44 : 0.35)) {
      this.spawnBurst(
        this.visualX + windLeanX + (Math.random() > 0.5 ? 0.65 : -0.65),
        airborne ? this.visualY + 0.15 : 0.1,
        1.7,
        1,
        airborne ? '#66f2dc' : '#eef7ff',
        airborne ? '#98c8ff' : '#c4ddf4',
      );
    }

    // Exact Level 2 atmospheric fog clarity curve as sleigh ascends above the pines into Aurora flight
    const flightRatio = THREE.MathUtils.clamp(
      (this.predictedDistance - (LEVEL4_RAMP_LIP_DISTANCE - 35)) / 95,
      0,
      1,
    );
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = THREE.MathUtils.lerp(0.0028, 0.0018, flightRatio);
    }

    this.level4Scene.update(
      this.predictedDistance,
      elev.y,
      this.visualY,
      wind,
      this.elapsedClockSec,
      simDt,
    );

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX + windLeanX, 0, 0);
      this.playerRig.ensemble.position.y = this.visualY;
      this.playerRig.ensemble.rotation.x = this.visualPitch;
      this.playerRig.ensemble.scale.set(
        0.34 * this.squashX,
        0.34 * this.squashY * (1 - this.duckFactor * 0.12),
        0.34,
      );
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: this.visualVx + this.gustBankPulse + wind.direction * wind.activeStrength * 2.2,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    const shakeX = (Math.random() - 0.5) * 0.7 * shakeAmt;
    const shakeY = (Math.random() - 0.5) * 0.5 * shakeAmt;

    if (airborne) {
      _camTarget.set(
        this.visualX * 0.58 + shakeX,
        1.95 + this.visualY * 0.88 + shakeY,
        10.8,
      );
      _lookTarget.set(this.visualX * 0.46, 0.55 + this.visualY * 0.85, -24.5);
    } else {
      _camTarget.set(
        this.visualX * 0.6 + shakeX,
        4.6 + this.visualY * 0.25 + shakeY,
        9.4,
      );
      _lookTarget.set(
        this.visualX * 0.48,
        1.75 + elev.pitchRad * 6.5 + this.visualY * 0.15,
        -17.5,
      );
    }
    const camAlpha = 1 - Math.exp(-15 * realDt);
    this.camera.position.lerp(_camTarget, camAlpha);
    this.camera.lookAt(_lookTarget);
  }

  private updateLevel5Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL5_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level5DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const landing = level5LandingElevationAt(this.predictedDistance);
    const isDescending = landing.progress < 1;
    const phase = level5PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    // Smooth snow-spray touchdown when returning from Level 4 sky onto the twisty North Pole road
    if (!this.landingCompleted && this.predictedDistance >= LEVEL5_LANDING_END_DISTANCE) {
      this.landingCompleted = true;
      this.squashX = 1.14;
      this.squashY = 0.86;
      this.spawnBurst(this.visualX, 0.14, 0.3, 18, '#ffffff', '#ffe299');
      this.showBanner('TWISTY NORTH POLE ROAD!', 'gold', 1.55);
    }

    this.gallopPhase += stepDist * (isDescending ? 0.42 : 0.62);

    // Exact Level 1 jump, duck, and controllable ice-slip rules
    if (this.jumpRemainingMs > 0) {
      this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
    }
    if (this.duckRemainingMs > 0) {
      this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
    }
    if (this.slipRemainingMs > 0) {
      this.slipRemainingMs = Math.max(0, this.slipRemainingMs - simDt * 1000);
    }
    if (!isDescending && this.jumpBufferMs > 0) {
      this.jumpBufferMs = Math.max(0, this.jumpBufferMs - simDt * 1000);
      if (this.jumpRemainingMs <= 60) {
        this.executeJumpLocally();
        const seq = this.serverClient.sendInput('jump', this.estimateServerElapsedMs());
        this.pendingInputs.push({ seq, action: 'jump', distance: this.predictedDistance });
      }
    }

    const jumpProgress =
      this.jumpRemainingMs > 0
        ? 1 - this.jumpRemainingMs / GAME_CONFIG.JUMP_DURATION_MS
        : 0;
    const targetJumpArc =
      !isDescending && this.jumpRemainingMs > 0 ? Math.sin(jumpProgress * Math.PI) : 0;
    const targetY = targetJumpArc * 2.55;
    this.visualY =
      !isDescending && this.jumpRemainingMs > 0
        ? targetY
        : THREE.MathUtils.damp(this.visualY, 0, 34, realDt);
    const jumpArc = isDescending
      ? 0.28 * (1 - landing.progress)
      : Math.max(0, Math.min(1, this.visualY / 2.55));

    const isAirborne = !isDescending && this.jumpRemainingMs > 0;
    if (this.wasAirborne && !isAirborne && !isDescending) {
      this.squashX = 1.18;
      this.squashY = 0.82;
      this.spawnBurst(this.visualX, 0.1, 0.3, 7, '#ffffff', '#cbe5ff');
    }
    this.wasAirborne = isAirborne;

    const targetDuck = !isDescending && this.duckRemainingMs > 0 ? 1 : 0;
    this.duckFactor = THREE.MathUtils.damp(this.duckFactor, targetDuck, 22, realDt);

    // Exact snappy Level 1 3-lane controls following road curvature with ZERO involuntary drift
    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = !isDescending && slipRatio > 0.01 && !isAirborne;
    const laneDamping = isSlipping ? 10.5 : 24;
    const targetX = laneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;

    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, landing.pitchRad, 11, realDt);
    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    // Smooth, bounded curve look-ahead so camera gently anticipates S-bends without ever jerking!
    const currFrame = level5RoadFrameAt(this.predictedDistance);
    const aheadFrame = level5RoadFrameAt(this.predictedDistance + 26);
    const relDx = aheadFrame.centerX - currFrame.centerX;
    const relDz = -26;
    const cosY = Math.cos(-currFrame.yaw);
    const sinY = Math.sin(-currFrame.yaw);
    const localAheadX = relDx * cosY + relDz * sinY;
    const curveLookX = THREE.MathUtils.clamp(localAheadX * 0.25, -1.85, 1.85);
    const curveBankVel = THREE.MathUtils.clamp(localAheadX * 0.36, -1.7, 1.7);

    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.78 : 0.36)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        isDescending ? 0.2 : 0.1,
        1.7,
        isSlipping ? 2 : 1,
        isDescending ? '#a8f4ff' : isSlipping ? '#dff6ff' : '#eef7ff',
        isDescending ? '#ffe285' : isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    this.level5Scene.update(this.predictedDistance, landing.y, this.elapsedClockSec, simDt);

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX + slipSwayX, 0, 0);
      this.playerRig.ensemble.position.y = this.visualY;
      this.playerRig.ensemble.rotation.x = this.visualPitch;
      this.playerRig.ensemble.scale.set(
        0.34 * this.squashX,
        0.34 * this.squashY * (1 - this.duckFactor * 0.12),
        0.34,
      );
      this.playerRig.updateProceduralAnimation({
        gallopPhase: this.gallopPhase,
        time: this.elapsedClockSec,
        laneVelocity: this.visualVx + slipYawVel + curveBankVel,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    const shakeAmt = this.shakeTrauma * this.shakeTrauma;
    const shakeX = (Math.random() - 0.5) * 0.75 * shakeAmt;
    const shakeY = (Math.random() - 0.5) * 0.55 * shakeAmt;
    const landingCamLift = isDescending ? (1 - landing.progress) * 1.1 : 0;

    _camTarget.set(
      this.visualX * 0.62 - curveLookX * 0.18 + shakeX,
      4.9 + landingCamLift + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
      9.25 + (isDescending ? (1 - landing.progress) * 1.0 : 0),
    );
    const camAlpha = 1 - Math.exp(-16 * realDt);
    this.camera.position.lerp(_camTarget, camAlpha);

    _lookTarget.set(
      this.visualX * 0.48 + curveLookX,
      1.55 - (isDescending ? (1 - landing.progress) * 1.65 : 0) + this.visualY * 0.18,
      -17.5,
    );
    this.camera.lookAt(_lookTarget);
  }

  private updateGameOverIdle(dt: number): void {
    if (this.activeLevel === 5) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level5Scene.update(displayDist, 0, this.elapsedClockSec, dt);
      if (this.playerRig) {
        this.playerRig.root.position.set(this.visualX, 0, 0);
        this.playerRig.ensemble.position.y = this.visualY;
        this.playerRig.ensemble.rotation.x = this.visualPitch;
        this.gallopPhase += dt * 4.5;
        this.playerRig.updateProceduralAnimation({
          gallopPhase: this.gallopPhase,
          time: this.elapsedClockSec,
          laneVelocity: 0,
          jumpRatio: 0,
          duckFactor: 0,
          hitFlash: 0,
          invulnerable: false,
          cheerTimer: this.outcome === 'completed' ? 0.55 : 0,
        });
      }
      const orbitAngle = this.elapsedClockSec * 0.4;
      _camTarget.set(
        this.visualX + Math.sin(orbitAngle) * 6.4,
        3.6,
        Math.cos(orbitAngle) * 6.4 + 1.6,
      );
      this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
      _lookTarget.set(this.visualX, 1.35, -1.6);
      this.camera.lookAt(_lookTarget);
      return;
    }

    if (this.activeLevel === 4) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 18) {
        this.arrivalGlideOffset = Math.min(18, this.arrivalGlideOffset + dt * 9.5);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      const elev = level4PathElevationAt(Math.min(displayDist, LEVEL4_FINISH_DISTANCE + 18));
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 3.2, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 4.0, dt);
      this.level4Scene.update(
        displayDist,
        elev.y,
        this.visualY,
        { direction: 0, telegraphStrength: 0, activeStrength: 0, zone: null },
        this.elapsedClockSec,
        dt,
      );
      if (this.playerRig) {
        this.playerRig.root.position.set(this.visualX, 0, 0);
        this.playerRig.ensemble.position.y = this.visualY;
        this.playerRig.ensemble.rotation.x = this.visualPitch;
        this.gallopPhase += dt * 4.5;
        this.playerRig.updateProceduralAnimation({
          gallopPhase: this.gallopPhase,
          time: this.elapsedClockSec,
          laneVelocity: 0,
          jumpRatio: 0.22,
          duckFactor: 0,
          hitFlash: 0,
          invulnerable: false,
          cheerTimer: this.outcome === 'completed' ? 0.6 : 0,
        });
      }
      const orbitAngle = this.elapsedClockSec * 0.38;
      _camTarget.set(
        this.visualX + Math.sin(orbitAngle) * 7.2,
        this.visualY + 3.6,
        Math.cos(orbitAngle) * 7.2 + 2.2,
      );
      this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
      _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
      this.camera.lookAt(_lookTarget);
      return;
    }

    if (this.activeLevel === 3) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level3Scene.update(displayDist, 0, this.elapsedClockSec, dt);
      if (this.playerRig) {
        this.playerRig.root.position.set(this.visualX, 0, 0);
        this.playerRig.ensemble.position.y = this.visualY;
        this.playerRig.ensemble.rotation.x = this.visualPitch;
        this.gallopPhase += dt * 4.5;
        this.playerRig.updateProceduralAnimation({
          gallopPhase: this.gallopPhase,
          time: this.elapsedClockSec,
          laneVelocity: 0,
          jumpRatio: 0,
          duckFactor: 0,
          hitFlash: 0,
          invulnerable: false,
          cheerTimer: this.outcome === 'completed' ? 0.5 : 0,
        });
      }
      const orbitAngle = this.elapsedClockSec * 0.4;
      _camTarget.set(
        this.visualX + Math.sin(orbitAngle) * 6.4,
        3.6,
        Math.cos(orbitAngle) * 6.4 + 1.6,
      );
      this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
      _lookTarget.set(this.visualX, 1.35, -1.6);
      this.camera.lookAt(_lookTarget);
      return;
    }

    if (this.activeLevel === 2) {
      // Short celebratory glide through & past the glowing Aurora Finish Arch on Level 2 completion
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 16) {
        this.arrivalGlideOffset = Math.min(16, this.arrivalGlideOffset + dt * 9.5);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      const elev = level2PathElevationAt(Math.min(displayDist, LEVEL2_FINISH_DISTANCE + 16));
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 3.2, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 4.0, dt);
      this.level2Scene.update(displayDist, elev.y, this.elapsedClockSec, dt);
      if (this.playerRig) {
        this.playerRig.root.position.set(this.visualX, 0, 0);
        this.playerRig.ensemble.position.y = this.visualY;
        this.playerRig.ensemble.rotation.x = this.visualPitch;
        this.gallopPhase += dt * 4.5;
        this.playerRig.updateProceduralAnimation({
          gallopPhase: this.gallopPhase,
          time: this.elapsedClockSec,
          laneVelocity: 0,
          jumpRatio: 0.2,
          duckFactor: 0,
          hitFlash: 0,
          invulnerable: false,
          cheerTimer: this.outcome === 'completed' ? 0.5 : 0,
        });
      }
      const orbitAngle = this.elapsedClockSec * 0.38;
      _camTarget.set(
        this.visualX + Math.sin(orbitAngle) * 7.2,
        this.visualY + 3.6,
        Math.cos(orbitAngle) * 7.2 + 2.2,
      );
      this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
      _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
      this.camera.lookAt(_lookTarget);
      return;
    }

    this.scenery.update(this.predictedDistance, this.elapsedClockSec, true);
    const orbitAngle = this.elapsedClockSec * 0.4;
    _camTarget.set(
      this.visualX + Math.sin(orbitAngle) * 6.2,
      3.5,
      Math.cos(orbitAngle) * 6.2 + 1.5,
    );
    this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
    _lookTarget.set(this.visualX, 1.3, -1.5);
    this.camera.lookAt(_lookTarget);
  }

  private updateParticles(dt: number): void {
    let anyActive = false;
    for (let i = 0; i < BURST_POOL_SIZE; i++) {
      const p = this.burstPool[i];
      if (!p.active) continue;
      anyActive = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _mat4.makeScale(0, 0, 0);
        this.burstMesh.setMatrixAt(i, _mat4);
        continue;
      }
      p.vy -= 12 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const s = p.size * (1 - p.life / p.maxLife);
      _pos.set(p.x, Math.max(0.05, p.y), p.z);
      _scale.setScalar(s);
      _mat4.compose(_pos, _quat, _scale);
      this.burstMesh.setMatrixAt(i, _mat4);
    }
    if (anyActive) {
      this.burstMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateSnowfall(dt: number): void {
    const speedFactor = this.screen === 'playing' ? 18 : 6;
    const crosswindDrift =
      this.activeLevel === 4 && this.screen === 'playing'
        ? this.activeGustDirection !== 0
          ? this.activeGustDirection * 18
          : this.gustWarningDirection * 8.5
        : 0;
    for (let i = 0; i < SNOW_FLAKES_COUNT; i++) {
      let x = this.snowPositions[i * 3];
      let y = this.snowPositions[i * 3 + 1];
      let z = this.snowPositions[i * 3 + 2];

      x += (Math.sin(this.elapsedClockSec * 1.4 + i) * 0.8 + crosswindDrift) * dt;
      y -= 2.4 * dt;
      z += speedFactor * dt;

      if (x > 18) x -= 36;
      if (x < -18) x += 36;
      if (y < 0.1 || z > 12) {
        x = (Math.random() - 0.5) * 34;
        y = 11 + Math.random() * 4;
        z = -52 - Math.random() * 14;
      }

      this.snowPositions[i * 3] = x;
      this.snowPositions[i * 3 + 1] = y;
      this.snowPositions[i * 3 + 2] = z;

      _pos.set(x, y, z);
      _scale.setScalar(1);
      _mat4.compose(_pos, _quat, _scale);
      this.snowMesh.setMatrixAt(i, _mat4);
    }
    this.snowMesh.instanceMatrix.needsUpdate = true;
  }

  private pushHud(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastHudPushAt < 120) return;

    const st = this.authState;
    const level: LevelId = st ? st.level : this.activeLevel;
    const durationMs =
      level === 5
        ? LEVEL5_CONFIG.RUN_DURATION_MS
        : level === 4
          ? LEVEL4_CONFIG.RUN_DURATION_MS
          : level === 3
            ? LEVEL3_CONFIG.RUN_DURATION_MS
            : level === 2
              ? LEVEL2_CONFIG.RUN_DURATION_MS
              : GAME_CONFIG.RUN_DURATION_MS;
    const totalDist =
      level === 5
        ? LEVEL5_FINISH_DISTANCE
        : level === 4
          ? LEVEL4_FINISH_DISTANCE
          : level === 3
            ? LEVEL3_FINISH_DISTANCE
            : level === 2
              ? LEVEL2_FINISH_DISTANCE
              : COURSE_FINISH_DISTANCE;
    const elapsedMs = st ? Math.max(st.elapsedMs, this.predictedElapsedMs) : 0;
    const timeRemainingSec = Math.max(0, Math.ceil((durationMs - elapsedMs) / 1000));
    const score = st ? st.score : 0;
    const bestScore = Math.max(this.bestScore, score);
    const gifts = st ? st.gifts : 0;
    const goldenGifts = st ? st.goldenGifts : 0;
    const combo = st ? st.combo : 0;
    const lives = st ? st.lives : GAME_CONFIG.MAX_LIVES;
    const distance = Math.round(st ? st.distance : this.predictedDistance);
    const phase: 'ground' | Level2Phase | Level3Phase | Level4Phase | Level5Phase =
      level === 5
        ? level5PhaseAtDistance(this.predictedDistance)
        : level === 4
          ? level4PhaseAtDistance(this.predictedDistance)
          : level === 3
            ? level3PhaseAtDistance(this.predictedDistance)
            : level === 2
              ? level2PhaseAtDistance(this.predictedDistance)
              : 'ground';
    const muted = this.sound.isMuted();
    const activeGust = level === 4 ? this.activeGustDirection : 0;
    const warnGust = level === 4 ? this.gustWarningDirection : 0;

    const sig = `${this.screen}|${this.outcome}|${level}|${phase}|${this.predictedAltitude}|${this.level2Unlocked}|${this.level3Unlocked}|${this.level4Unlocked}|${this.level5Unlocked}|${activeGust}|${warnGust}|${this.showFlightHint}|${score}|${bestScore}|${gifts}|${goldenGifts}|${combo}|${lives}|${distance}|${timeRemainingSec}|${muted}|${this.bannerText ?? ''}|${this.modelsReady}|${this.modelError ?? ''}`;
    if (sig === this.lastHudSignature) return;
    this.lastHudSignature = sig;
    this.lastHudPushAt = now;

    this.listeners.onHudUpdate({
      screen: this.screen,
      outcome: this.outcome,
      level,
      phase,
      altitude: this.predictedAltitude,
      level2Unlocked: this.level2Unlocked,
      level3Unlocked: this.level3Unlocked,
      level4Unlocked: this.level4Unlocked,
      level5Unlocked: this.level5Unlocked,
      activeGustDirection: activeGust,
      gustWarningDirection: warnGust,
      showFlightHint: this.showFlightHint,
      score,
      bestScore,
      gifts,
      goldenGifts,
      combo,
      maxCombo: st ? st.maxCombo : 0,
      lives,
      maxLives: GAME_CONFIG.MAX_LIVES,
      distance,
      totalDistance: Math.round(totalDist),
      timeRemainingSec,
      speed: Math.round(
        st
          ? st.speed
          : level === 5
            ? level5SpeedAtSeconds(elapsedMs / 1000)
            : level === 4
              ? level4SpeedAtSeconds(elapsedMs / 1000)
              : level === 3
                ? level3SpeedAtSeconds(elapsedMs / 1000)
                : level === 2
                  ? level2SpeedAtSeconds(elapsedMs / 1000)
                  : speedAtSeconds(elapsedMs / 1000),
      ),
      lane: this.predictedLane,
      verified: st ? st.verified : false,
      runId: st ? st.runId : null,
      muted,
      bannerText: this.bannerText,
      bannerTone: this.bannerTone,
      modelsReady: this.modelsReady,
      modelError: this.modelError,
      inspections: this.inspections,
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.serverClient.dispose();
    this.scenery.dispose();
    this.entities.dispose();
    this.level2Scene.dispose();
    this.level3Scene.dispose();
    this.level4Scene.dispose();
    this.level5Scene.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
