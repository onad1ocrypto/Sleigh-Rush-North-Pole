import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  type AltitudeBand,
  type AuthoritativeRunState,
  COURSE_FINISH_DISTANCE,
  type CourseItem,
  GAME_CONFIG,
  type LaneIndex,
  type Level2Phase,
  type Level3Phase,
  type Level4Phase,
  type Level5Phase,
  type Level6Phase,
  type Level7Phase,
  type Level8Phase,
  type Level9Phase,
  type Level10Phase,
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
import {
  LEVEL6_AURORA_START_DISTANCE,
  LEVEL6_CONFIG,
  LEVEL6_FINISH_DISTANCE,
  LEVEL6_RAMP_LIP_DISTANCE,
  generateLevel6Crosswinds,
  level6AltitudeToOffsetY,
  level6DistanceAtSeconds,
  level6LaneToWorldX,
  level6PathElevationAt,
  level6PhaseAtDistance,
  level6SpeedAtSeconds,
  sampleLevel6CrosswindAt,
} from '../shared/level6Core';
import {
  LEVEL7_CONFIG,
  LEVEL7_FINISH_DISTANCE,
  LEVEL7_LANDING_END_DISTANCE,
  level7DistanceAtSeconds,
  level7LandingElevationAt,
  level7PhaseAtDistance,
  level7RoadFrameAt,
  level7SpeedAtSeconds,
} from '../shared/level7Core';
import {
  LEVEL8_CONFIG,
  LEVEL8_FINISH_DISTANCE,
  level8DistanceAtSeconds,
  level8ElevationAt,
  level8PhaseAtDistance,
  level8RoadFrameAt,
  level8SpeedAtSeconds,
} from '../shared/level8Core';
import {
  LEVEL9_CONFIG,
  LEVEL9_FINISH_DISTANCE,
  level9DistanceAtSeconds,
  level9PhaseAtDistance,
  level9RoadFrameAt,
  level9SpeedAtSeconds,
} from '../shared/level9Core';
import {
  LEVEL10_AURORA_START_DISTANCE,
  LEVEL10_CONFIG,
  LEVEL10_FINISH_DISTANCE,
  LEVEL10_RAMP_LIP_DISTANCE,
  generateLevel10Crosswinds,
  level10AltitudeToOffsetY,
  level10DistanceAtSeconds,
  level10LaneToWorldX,
  level10PathElevationAt,
  level10PhaseAtDistance,
  level10SpeedAtSeconds,
  sampleLevel10CrosswindAt,
} from '../shared/level10Core';
import { type Canvas2DFallbackController, createCanvas2DFallback } from './canvas2dFallback';
import { computeFlightCameraPose } from '../shared/flightCamera';
import { WebGLUnavailableError, acquireWebGL2Context } from '../shared/webglContext';
import { SoundEffects } from './audio';
import { type CourseEntitiesController, createCourseEntities } from './entities';
import { type Level2SceneController, createLevel2Scene } from './level2Scene';
import { type Level3SceneController, createLevel3Scene } from './level3Scene';
import { type Level4SceneController, createLevel4Scene } from './level4Scene';
import { type Level5SceneController, createLevel5Scene } from './level5Scene';
import { type Level6SceneController, createLevel6Scene } from './level6Scene';
import { type Level7SceneController, createLevel7Scene } from './level7Scene';
import { type Level8SceneController, createLevel8Scene } from './level8Scene';
import { type Level9SceneController, createLevel9Scene } from './level9Scene';
import { type Level10SceneController, createLevel10Scene } from './level10Scene';
import { type ArticulatedPlayerRig, type ModelInspection, loadPlayerRig } from './models';
import { type SceneryController, createNorthPoleScenery } from './scenery';
import { type ProceduralTexturePack, createProceduralTexturePack } from './textures';
import { AuthoritativeServerClient, type RunStartedPayload } from './wsClient';

export type GameScreenState = 'title' | 'playing' | 'paused' | 'gameover';

export interface HudSnapshot {
  screen: GameScreenState;
  outcome: 'none' | 'completed' | 'failed';
  level: LevelId;
  phase:
    | 'ground'
    | Level2Phase
    | Level3Phase
    | Level4Phase
    | Level5Phase
    | Level6Phase
    | Level7Phase
    | Level8Phase
    | Level9Phase
    | Level10Phase;
  altitude: AltitudeBand;
  level2Unlocked: boolean;
  level3Unlocked: boolean;
  level4Unlocked: boolean;
  level5Unlocked: boolean;
  level6Unlocked: boolean;
  level7Unlocked: boolean;
  level8Unlocked: boolean;
  level9Unlocked: boolean;
  level10Unlocked: boolean;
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
const LEVEL6_UNLOCK_STORAGE_KEY = 'sleigh_rush_level6_unlocked_v1';
const LEVEL7_UNLOCK_STORAGE_KEY = 'sleigh_rush_level7_unlocked_v1';
const LEVEL8_UNLOCK_STORAGE_KEY = 'sleigh_rush_level8_unlocked_v1';
const LEVEL9_UNLOCK_STORAGE_KEY = 'sleigh_rush_level9_unlocked_v1';
const LEVEL10_UNLOCK_STORAGE_KEY = 'sleigh_rush_level10_unlocked_v1';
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
const _l6BgStorm = new THREE.Color('#0a162b');
const _l6BgAurora = new THREE.Color('#0e2140');
const _l6FogStorm = new THREE.Color('#10223f');
const _l6FogAurora = new THREE.Color('#142c52');
const _l10BgBlizzard = new THREE.Color('#1c3258');
const _l10FogBlizzard = new THREE.Color('#2a4678');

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

export class SleighRushEngine {
  private readonly container: HTMLElement;
  private readonly listeners: EngineListeners;
  private readonly sound = new SoundEffects();
  private readonly serverClient: AuthoritativeServerClient;

  private isSoftwareGl = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private fallback2d: Canvas2DFallbackController | null = null;
  private contextLost = false;
  private onContextLostBound: ((e: Event) => void) | null = null;
  private onContextRestoredBound: (() => void) | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private textures: ProceduralTexturePack | null = null;
  private scenery: SceneryController | null = null;
  private entities: CourseEntitiesController | null = null;
  private level2Scene: Level2SceneController | null = null;
  private level3Scene: Level3SceneController | null = null;
  private level4Scene: Level4SceneController | null = null;
  private level5Scene: Level5SceneController | null = null;
  private level6Scene: Level6SceneController | null = null;
  private level7Scene: Level7SceneController | null = null;
  private level8Scene: Level8SceneController | null = null;
  private level9Scene: Level9SceneController | null = null;
  private level10Scene: Level10SceneController | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private keyLight: THREE.DirectionalLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;

  private playerRig: ArticulatedPlayerRig | null = null;
  private burstMesh: THREE.InstancedMesh | null = null;
  private burstPool: BurstParticle[] = [];
  private burstCursor = 0;

  private snowMesh: THREE.InstancedMesh | null = null;
  private snowPositions: Float32Array;
  private activeCourse: CourseItem[] = [];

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
  private level6Unlocked = false;
  private level7Unlocked = false;
  private level8Unlocked = false;
  private level9Unlocked = false;
  private level10Unlocked = false;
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

  // Level 2, 3, 4 & 6 transition & crosswind state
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
      if (window.localStorage.getItem(LEVEL6_UNLOCK_STORAGE_KEY) === '1') {
        this.level6Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL7_UNLOCK_STORAGE_KEY) === '1') {
        this.level7Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL8_UNLOCK_STORAGE_KEY) === '1') {
        this.level8Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL9_UNLOCK_STORAGE_KEY) === '1') {
        this.level9Unlocked = true;
      }
      if (window.localStorage.getItem(LEVEL10_UNLOCK_STORAGE_KEY) === '1') {
        this.level10Unlocked = true;
      }
    } catch {
      // Ignore storage access restrictions
    }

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
    }
    this.snowPositions = new Float32Array(SNOW_FLAKES_COUNT * 3);
    for (let i = 0; i < SNOW_FLAKES_COUNT; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * 34;
      this.snowPositions[i * 3 + 1] = Math.random() * 14;
      this.snowPositions[i * 3 + 2] = -Math.random() * 60 + 10;
    }

    try {
      const canvas = document.createElement('canvas');
      const acquired = acquireWebGL2Context(canvas);
      this.isSoftwareGl = acquired.isSoftwareGl;

      let glRenderer: THREE.WebGLRenderer;
      try {
        glRenderer = new THREE.WebGLRenderer({
          canvas,
          context: acquired.context as WebGL2RenderingContext,
          antialias: acquired.antialias,
          powerPreference: 'high-performance',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to initialize WebGL2 renderer.';
        throw new WebGLUnavailableError(
          `WebGL2 3D graphics context could not be initialized. (${msg})`,
          msg,
        );
      }

      this.renderer = glRenderer;
      this.onContextLostBound = (event: Event) => {
        event.preventDefault();
        this.contextLost = true;
        cancelAnimationFrame(this.frameId);
        clearTimeout(this.frameId);
        if (this.screen === 'playing') {
          this.pause();
        }
        this.showBanner('3D graphics context paused — restoring…', 'info', 3.0);
      };
      this.onContextRestoredBound = () => {
        this.contextLost = false;
        this.lastFrameMs = performance.now();
        this.scheduleNextFrame();
      };
      canvas.addEventListener('webglcontextlost', this.onContextLostBound, false);
      canvas.addEventListener('webglcontextrestored', this.onContextRestoredBound, false);

      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.94;
      this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
      this.renderer.shadowMap.enabled = false;

      const rect = container.getBoundingClientRect();
      const initW = Math.max(1, rect.width || window.innerWidth);
      const initH = Math.max(1, rect.height || window.innerHeight);
      this.renderer.setSize(initW, initH);
      container.appendChild(this.renderer.domElement);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color('#1d3861');
      this.scene.fog = new THREE.FogExp2('#203c68', 0.0056);

      this.camera = new THREE.PerspectiveCamera(56, initW / initH, 0.2, 380);
      this.camera.position.set(4.6, 3.8, 7.6);
      this.camera.lookAt(0, 1.35, -2.5);

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();

      this.hemiLight = new THREE.HemisphereLight('#86b4ea', '#253c61', 0.66);
      this.scene.add(this.hemiLight);

      this.keyLight = new THREE.DirectionalLight('#ffe9cc', 1.28);
      this.keyLight.position.set(18, 28, 12);
      this.scene.add(this.keyLight);

      this.rimLight = new THREE.DirectionalLight('#8ad0ff', 0.62);
      this.rimLight.position.set(16, 22, -26);
      this.scene.add(this.rimLight);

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

      this.level2Scene = createLevel2Scene(this.textures, this.isSoftwareGl);
      this.level2Scene.root.visible = false;
      this.scene.add(this.level2Scene.root);

      this.level3Scene = createLevel3Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level3Scene.root.visible = false;
      this.scene.add(this.level3Scene.root);

      this.level4Scene = createLevel4Scene(this.textures, this.isSoftwareGl);
      this.level4Scene.root.visible = false;
      this.scene.add(this.level4Scene.root);

      this.level5Scene = createLevel5Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level5Scene.root.visible = false;
      this.scene.add(this.level5Scene.root);

      this.level6Scene = createLevel6Scene(this.textures, this.isSoftwareGl);
      this.level6Scene.root.visible = false;
      this.scene.add(this.level6Scene.root);

      this.level7Scene = createLevel7Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level7Scene.root.visible = false;
      this.scene.add(this.level7Scene.root);

      this.level8Scene = createLevel8Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level8Scene.root.visible = false;
      this.scene.add(this.level8Scene.root);

      this.level9Scene = createLevel9Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level9Scene.root.visible = false;
      this.scene.add(this.level9Scene.root);

      this.level10Scene = createLevel10Scene(this.textures, entityTextureInputs, this.isSoftwareGl);
      this.level10Scene.root.visible = false;
      this.scene.add(this.level10Scene.root);

      const burstGeo = new THREE.OctahedronGeometry(0.10, 0);
      const burstMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, BURST_POOL_SIZE);
      this.burstMesh.frustumCulled = false;
      for (let i = 0; i < BURST_POOL_SIZE; i++) {
        _mat4.makeScale(0, 0, 0);
        this.burstMesh.setMatrixAt(i, _mat4);
        this.burstMesh.setColorAt(i, _color.set('#ffffff'));
      }
      this.burstMesh.instanceMatrix.needsUpdate = true;
      this.scene.add(this.burstMesh);

      const snowGeo = new THREE.OctahedronGeometry(0.085, 0);
      const snowMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.78,
      });
      this.snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, SNOW_FLAKES_COUNT);
      this.snowMesh.frustumCulled = false;
      this.scene.add(this.snowMesh);
    } catch {
      this.renderer = null;
      this.scene = null;
      this.camera = null;
      this.fallback2d = createCanvas2DFallback(container);
      this.modelsReady = true;
      this.modelError = null;
      document.body.dataset.reindeerCount = '4';
    }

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

    if (this.renderer) {
      // Load the three required real GLBs (no silent fallback)
      void this.initModels();
    } else {
      this.checkAutostartParam();
    }

    // Start paced render loop
    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
    this.pushHud(true);
  }

  private checkAutostartParam(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && this.screen === 'title') {
      const levelParam = params.get('level');
      const requestedLevel: LevelId =
        levelParam === '10'
          ? 10
          : levelParam === '9'
            ? 9
            : levelParam === '8'
              ? 8
              : levelParam === '7'
                ? 7
                : levelParam === '6'
                  ? 6
                  : levelParam === '5'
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
  }

  private async initModels(): Promise<void> {
    if (!this.textures || !this.scene || !this.renderer || !this.camera) return;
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

      this.checkAutostartParam();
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
    if (this.fallback2d) {
      this.fallback2d.resize(w, h);
      return;
    }
    if (!this.camera || !this.renderer) return;
    this.camera.aspect = w / h;
    // Slightly widen FOV on narrow portrait mobile screens so all 3 lanes stay crystal clear
    this.camera.fov = w < h ? 66 : 56;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private applyLevelSceneVisibility(mode: 'title' | LevelId): void {
    if (
      !this.scene ||
      !this.scenery ||
      !this.entities ||
      !this.level2Scene ||
      !this.level3Scene ||
      !this.level4Scene ||
      !this.level5Scene ||
      !this.level6Scene ||
      !this.level7Scene ||
      !this.level8Scene ||
      !this.level9Scene ||
      !this.level10Scene ||
      !this.hemiLight ||
      !this.keyLight ||
      !this.rimLight
    ) {
      return;
    }
    const isLevel2 = mode === 2;
    const isLevel3 = mode === 3;
    const isLevel4 = mode === 4;
    const isLevel5 = mode === 5;
    const isLevel6 = mode === 6;
    const isLevel7 = mode === 7;
    const isLevel8 = mode === 8;
    const isLevel9 = mode === 9;
    const isLevel10 = mode === 10;
    this.scenery.root.visible =
      !isLevel2 &&
      !isLevel3 &&
      !isLevel4 &&
      !isLevel5 &&
      !isLevel6 &&
      !isLevel7 &&
      !isLevel8 &&
      !isLevel9 &&
      !isLevel10;
    this.entities.root.visible =
      !isLevel2 &&
      !isLevel3 &&
      !isLevel4 &&
      !isLevel5 &&
      !isLevel6 &&
      !isLevel7 &&
      !isLevel8 &&
      !isLevel9 &&
      !isLevel10;
    this.level2Scene.root.visible = isLevel2;
    this.level3Scene.root.visible = isLevel3;
    this.level4Scene.root.visible = isLevel4;
    this.level5Scene.root.visible = isLevel5;
    this.level6Scene.root.visible = isLevel6;
    this.level7Scene.root.visible = isLevel7;
    this.level8Scene.root.visible = isLevel8;
    this.level9Scene.root.visible = isLevel9;
    this.level10Scene.root.visible = isLevel10;

    if (isLevel10) {
      // Opens in Level 9's snow-blizzard dusk road before rising into Storm Flight & radiant Aurora Finish
      (this.scene.background as THREE.Color).copy(_l10BgBlizzard);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(_l10FogBlizzard);
        this.scene.fog.density = 0.0046;
      }
      this.hemiLight.color.set('#a8c4f5');
      this.hemiLight.groundColor.set('#304970');
      this.hemiLight.intensity = 0.78;
      this.keyLight.color.set('#ffe6c4');
      this.keyLight.intensity = 1.26;
      this.rimLight.color.set('#9fd0ff');
      this.rimLight.intensity = 0.68;
      return;
    }

    if (isLevel9) {
      // Stormy snow-dusk twilight with crisp obstacle contrast & light distant/side fog (center lanes stay bright & clear)
      (this.scene.background as THREE.Color).set('#1c3258');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#2a4678');
        this.scene.fog.density = 0.0046;
      }
      this.hemiLight.color.set('#a8c4f5');
      this.hemiLight.groundColor.set('#304970');
      this.hemiLight.intensity = 0.78;
      this.keyLight.color.set('#ffe6c4');
      this.keyLight.intensity = 1.26;
      this.rimLight.color.set('#9fd0ff');
      this.rimLight.intensity = 0.68;
      return;
    }

    if (isLevel8) {
      // Crisp alpine evening blue + luminous snow & street-lamp readability inside denser pine forest
      (this.scene.background as THREE.Color).set('#172e54');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#1d3762');
        this.scene.fog.density = 0.004;
      }
      this.hemiLight.color.set('#94b7ef');
      this.hemiLight.groundColor.set('#283e66');
      this.hemiLight.intensity = 0.72;
      this.keyLight.color.set('#ffe4bd');
      this.keyLight.intensity = 1.28;
      this.rimLight.color.set('#94c8ff');
      this.rimLight.intensity = 0.66;
      return;
    }

    if (isLevel7) {
      // Dusk twilight blue sky + warm amber low-sun directional bounce while keeping road & hazards bright and legible
      (this.scene.background as THREE.Color).set('#233a6b');
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.set('#2b467a');
        this.scene.fog.density = 0.0038;
      }
      this.hemiLight.color.set('#9dbaf4');
      this.hemiLight.groundColor.set('#2c3c61');
      this.hemiLight.intensity = 0.72;
      this.keyLight.color.set('#ffd2a2');
      this.keyLight.intensity = 1.24;
      this.rimLight.color.set('#9ac4ff');
      this.rimLight.intensity = 0.68;
      return;
    }

    // Restore exact Title & Levels 1-6 lighting defaults
    this.hemiLight.color.set('#86b4ea');
    this.hemiLight.groundColor.set('#253c61');
    this.hemiLight.intensity = 0.66;
    this.keyLight.color.set('#ffe9cc');
    this.keyLight.intensity = 1.28;
    this.rimLight.color.set('#8ad0ff');
    this.rimLight.intensity = 0.62;

    if (isLevel6) {
      (this.scene.background as THREE.Color).copy(_l6BgStorm);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(_l6FogStorm);
        this.scene.fog.density = 0.0029;
      }
    } else if (isLevel4 || isLevel2) {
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

  private unlockLevel6(): void {
    if (this.level6Unlocked) return;
    this.level6Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL6_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel7(): void {
    if (this.level7Unlocked) return;
    this.level7Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL7_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel8(): void {
    if (this.level8Unlocked) return;
    this.level8Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL8_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel9(): void {
    if (this.level9Unlocked) return;
    this.level9Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL9_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private unlockLevel10(): void {
    if (this.level10Unlocked) return;
    this.level10Unlocked = true;
    try {
      window.localStorage.setItem(LEVEL10_UNLOCK_STORAGE_KEY, '1');
    } catch {
      // Ignore storage access restrictions
    }
  }

  private isFlightAirborne(): boolean {
    return (
      (this.activeLevel === 2 && this.predictedDistance >= LEVEL2_RAMP_LIP_DISTANCE - 8) ||
      (this.activeLevel === 4 && this.predictedDistance >= LEVEL4_RAMP_LIP_DISTANCE - 8) ||
      (this.activeLevel === 6 && this.predictedDistance >= LEVEL6_RAMP_LIP_DISTANCE - 8) ||
      (this.activeLevel === 10 && this.predictedDistance >= LEVEL10_RAMP_LIP_DISTANCE - 8)
    );
  }

  private currentRunDurationMs(): number {
    if (this.activeLevel === 10) return LEVEL10_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 9) return LEVEL9_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 8) return LEVEL8_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 7) return LEVEL7_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 6) return LEVEL6_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 5) return LEVEL5_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 4) return LEVEL4_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 3) return LEVEL3_CONFIG.RUN_DURATION_MS;
    if (this.activeLevel === 2) return LEVEL2_CONFIG.RUN_DURATION_MS;
    return GAME_CONFIG.RUN_DURATION_MS;
  }

  private computeDistanceForActiveLevel(elapsedSec: number): number {
    if (this.activeLevel === 10) return level10DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 9) return level9DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 8) return level8DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 7) return level7DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 6) return level6DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 5) return level5DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 4) return level4DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 3) return level3DistanceAtSeconds(elapsedSec);
    if (this.activeLevel === 2) return level2DistanceAtSeconds(elapsedSec);
    return distanceAtSeconds(elapsedSec);
  }

  async startNewRun(level?: LevelId): Promise<void> {
    if (!this.modelsReady || this.startingRun) return;
    const targetLevel: LevelId =
      level === 10
        ? 10
        : level === 9
          ? 9
          : level === 8
            ? 8
            : level === 7
              ? 7
              : level === 6
                ? 6
                : level === 5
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
    this.sound.startGameplayMusic();

    try {
      await this.serverClient.startRun(targetLevel);
    } catch {
      this.sound.stopAllAudio();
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
      this.activeLevel === 10
        ? 'escape'
        : this.activeLevel === 6 || this.activeLevel === 4 || this.activeLevel === 2
          ? 'ascent'
          : this.activeLevel === 8 || this.activeLevel === 9
            ? 'transition'
            : this.activeLevel === 3 || this.activeLevel === 5 || this.activeLevel === 7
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
    this.activeCourse = [];
  }

  private handleServerRunStarted(payload: RunStartedPayload): void {
    this.activeLevel =
      payload.state.level === 10
        ? 10
        : payload.state.level === 9
          ? 9
          : payload.state.level === 8
            ? 8
            : payload.state.level === 7
              ? 7
              : payload.state.level === 6
                ? 6
                : payload.state.level === 5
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
    this.activeCourse = payload.course;
    if (this.activeLevel === 10) {
      this.level4Crosswinds = generateLevel10Crosswinds(payload.seed);
      this.level10Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 9) {
      this.level9Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 8) {
      this.level8Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 7) {
      this.level7Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 6) {
      this.level4Crosswinds = generateLevel6Crosswinds(payload.seed);
      this.level6Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 5) {
      this.level5Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 4) {
      this.level4Crosswinds = generateLevel4Crosswinds(payload.seed);
      this.level4Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 3) {
      this.level3Scene?.syncCourse(payload.course);
    } else if (this.activeLevel === 2) {
      this.level2Scene?.syncCourse(payload.course);
    } else {
      this.entities?.syncCourse(payload.course);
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
      this.activeLevel === 10
        ? 'TAKEOFF · FINAL FLIGHT!'
        : this.activeLevel === 6
          ? 'TAKEOFF · STORM FLIGHT!'
          : this.activeLevel === 4
            ? 'TAKEOFF · AURORA FLIGHT!'
            : 'TAKEOFF · AURORA SKY!',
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
        this.seenResolvedIds.add(ev.itemId);
        if (this.activeLevel === 10) {
          this.level10Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 9) {
          this.level9Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 8) {
          this.level8Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 7) {
          this.level7Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 6) {
          this.level6Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 5) {
          this.level5Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 4) {
          this.level4Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 3) {
          this.level3Scene?.markResolved(ev.itemId);
        } else if (this.activeLevel === 2) {
          this.level2Scene?.markResolved(ev.itemId);
        } else {
          this.entities?.markResolved(ev.itemId);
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
        const remainingLives = ev.lives ?? state.lives;
        if (remainingLives <= 0) {
          this.sound.playGameEndingCrash();
        } else {
          this.sound.playHit();
        }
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
        } else if (state.level === 5) {
          this.unlockLevel6();
        } else if (state.level === 6) {
          this.unlockLevel7();
        } else if (state.level === 7) {
          this.unlockLevel8();
        } else if (state.level === 8) {
          this.unlockLevel9();
        } else if (state.level === 9) {
          this.unlockLevel10();
        }
        this.updateBestScore(state.score);
        this.setScreen('gameover');
      } else if (ev.kind === 'failed') {
        this.sound.playGameEndingCrash();
        this.outcome = 'failed';
        this.updateBestScore(state.score);
        this.setScreen('gameover');
      }
    }

    if (state.status === 'completed' && this.screen !== 'gameover') {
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
      } else if (state.level === 5) {
        this.unlockLevel6();
      } else if (state.level === 6) {
        this.unlockLevel7();
      } else if (state.level === 7) {
        this.unlockLevel8();
      } else if (state.level === 8) {
        this.unlockLevel9();
      } else if (state.level === 9) {
        this.unlockLevel10();
      }
      this.updateBestScore(state.score);
      this.setScreen('gameover');
    } else if (state.status === 'failed' && this.screen !== 'gameover') {
      this.sound.playGameEndingCrash();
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

    // Collect any Level 4 / Level 6 / Level 10 deterministic crosswind pushes that client has already crossed
    // ahead of the latest authoritative server tick so local gust + immediate counter-steer NEVER snaps back!
    const pendingGusts =
      this.activeLevel === 4 || this.activeLevel === 6 || this.activeLevel === 10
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
    // Replay only unacknowledged inputs & crossed Level 4/6 gusts on top of authoritative server state — zero snapback!
    this.recomputePredictedMovement(state.lane, state.altitude ?? 1, state.lastSeq, state.distance);
    if (state.slipRemainingMs > this.slipRemainingMs) {
      this.slipRemainingMs = state.slipRemainingMs;
    }
    for (const id of state.resolvedItemIds) {
      if (!this.seenResolvedIds.has(id)) {
        this.seenResolvedIds.add(id);
        if (this.activeLevel === 10) {
          this.level10Scene?.markResolved(id);
        } else if (this.activeLevel === 9) {
          this.level9Scene?.markResolved(id);
        } else if (this.activeLevel === 8) {
          this.level8Scene?.markResolved(id);
        } else if (this.activeLevel === 7) {
          this.level7Scene?.markResolved(id);
        } else if (this.activeLevel === 6) {
          this.level6Scene?.markResolved(id);
        } else if (this.activeLevel === 5) {
          this.level5Scene?.markResolved(id);
        } else if (this.activeLevel === 4) {
          this.level4Scene?.markResolved(id);
        } else if (this.activeLevel === 3) {
          this.level3Scene?.markResolved(id);
        } else if (this.activeLevel === 2) {
          this.level2Scene?.markResolved(id);
        } else {
          this.entities?.markResolved(id);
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
    this.sound.pauseGameplayAudio();
    this.serverClient.sendPause();
    this.pushHud(true);
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.setScreen('playing');
    this.sound.resumeGameplayAudio();
    this.lastAuthSyncPerfMs = performance.now();
    this.serverClient.sendResume();
    this.lastFrameMs = performance.now();
    this.pushHud(true);
  }

  returnToTitle(): void {
    this.sound.stopAllAudio();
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
    if (!this.burstMesh) return;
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
    const gl = this.renderer?.getContext() as WebGL2RenderingContext | null;
    if (
      !gl ||
      this.contextLost ||
      (typeof gl.isContextLost === 'function' && gl.isContextLost()) ||
      typeof gl.fenceSync !== 'function'
    ) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed || this.contextLost) {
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
    if (this.disposed || this.contextLost) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed || this.contextLost) return;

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

    this.sound.updateFlightWind({
      screen: this.screen,
      level: this.activeLevel,
      isAirborne: this.screen === 'playing' && this.isFlightAirborne(),
      dtSec: dt,
    });

    this.updateParticles(dt);
    this.updateSnowfall(dt);

    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    } else if (this.fallback2d) {
      const renderDistance =
        this.screen === 'title'
          ? this.titleCruiseDistance
          : this.screen === 'gameover'
            ? this.predictedDistance + this.arrivalGlideOffset
            : this.predictedDistance;
      this.fallback2d.render({
        level: this.screen === 'title' ? 1 : this.activeLevel,
        screen: this.screen,
        outcome: this.outcome,
        distance: renderDistance,
        visualX: this.screen === 'title' ? 0 : this.visualX,
        visualY: this.screen === 'title' ? 0 : this.visualY,
        visualPitch: this.screen === 'title' ? 0 : this.visualPitch,
        duckFactor: this.screen === 'title' ? 0 : this.duckFactor,
        gallopPhase: this.gallopPhase,
        hitFlash: this.hitFlash,
        slipping: this.slipRemainingMs > 0 && this.jumpRemainingMs <= 0,
        activeGustDirection:
          this.activeLevel === 4 || this.activeLevel === 6 || this.activeLevel === 10
            ? this.activeGustDirection
            : 0,
        gustWarningDirection:
          this.activeLevel === 4 || this.activeLevel === 6 || this.activeLevel === 10
            ? this.gustWarningDirection
            : 0,
        clockSec: this.elapsedClockSec,
        course: this.screen === 'title' ? [] : this.activeCourse,
        resolvedIds: this.seenResolvedIds,
        snowPositions: this.snowPositions,
      });
    }

    if (now - this.lastHudPushAt >= 120) {
      this.pushHud(false);
    }

    this.scheduleNextFrame();
  }

  private updateTitleShowcase(dt: number): void {
    this.titleCruiseDistance += dt * 7.5;
    this.gallopPhase += dt * 7.2;
    this.scenery?.update(this.titleCruiseDistance, this.elapsedClockSec, false);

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

    if (this.camera) {
      // Scenic low-angle 3/4 hero framing showcasing Santa's vivid red suit, ornate sleigh & full 4-reindeer team
      const swayX = Math.sin(this.elapsedClockSec * 0.36) * 1.1;
      const swayY = Math.cos(this.elapsedClockSec * 0.5) * 0.16;
      _camTarget.set(5.15 + swayX, 3.25 + swayY, 5.4);
      _lookTarget.set(-0.35, 1.45, -3.55);
      const alpha = 1 - Math.exp(-3.5 * dt);
      this.camera.position.lerp(_camTarget, alpha);
      this.camera.lookAt(_lookTarget);
    }
  }

  private updateActiveGameplay(simDt: number, realDt: number): void {
    if (this.activeLevel === 10) {
      this.updateLevel10Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 9) {
      this.updateLevel9Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 8) {
      this.updateLevel8Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 7) {
      this.updateLevel7Gameplay(simDt, realDt);
      return;
    }
    if (this.activeLevel === 6) {
      this.updateLevel6Gameplay(simDt, realDt);
      return;
    }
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
    this.scenery?.update(this.predictedDistance, this.elapsedClockSec, true);
    this.entities?.update(this.predictedDistance, this.elapsedClockSec, simDt);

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

    if (this.camera) {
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
    if (this.scene?.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = THREE.MathUtils.lerp(0.0028, 0.0018, flightRatio);
    }

    this.level2Scene?.update(this.predictedDistance, elev.y, this.elapsedClockSec, simDt);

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

    if (this.camera) {
      // Clear, wide third-person sky framing so 3 lanes × 3 altitudes & launch ramp crest read early
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.7 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.5 * shakeAmt;

      if (airborne) {
        // Elevated chase framing keeps Santa, sleigh & reindeer in the lower frame so the 3-lane x 3-altitude route ahead stays unobstructed
        const pose = computeFlightCameraPose({
          visualX: this.visualX,
          visualY: this.visualY,
          shakeX,
          shakeY,
        });
        _camTarget.set(pose.camX, pose.camY, pose.camZ);
        _lookTarget.set(pose.lookX, pose.lookY, pose.lookZ);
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
    this.level3Scene?.update(this.predictedDistance, landing.y, this.elapsedClockSec, simDt);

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

    if (this.camera) {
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
    if (this.scene?.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = THREE.MathUtils.lerp(0.0028, 0.0018, flightRatio);
    }

    this.level4Scene?.update(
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

    if (this.camera) {
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.7 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.5 * shakeAmt;

      if (airborne) {
        const pose = computeFlightCameraPose({
          visualX: this.visualX,
          visualY: this.visualY,
          shakeX,
          shakeY,
        });
        _camTarget.set(pose.camX, pose.camY, pose.camZ);
        _lookTarget.set(pose.lookX, pose.lookY, pose.lookZ);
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

    this.level5Scene?.update(this.predictedDistance, landing.y, this.elapsedClockSec, simDt);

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

    if (this.camera) {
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
  }

  private updateLevel6Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL6_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level6DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const elev = level6PathElevationAt(this.predictedDistance);
    const phase = level6PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.takeoffTriggered && this.predictedDistance >= LEVEL6_RAMP_LIP_DISTANCE) {
      this.triggerTakeoffFeedback();
    }

    if (this.flightHintTimer > 0) {
      this.flightHintTimer -= realDt;
      if (this.flightHintTimer <= 0 && this.showFlightHint) {
        this.showFlightHint = false;
        this.pushHud(true);
      }
    }

    const wind = sampleLevel6CrosswindAt(this.level4Crosswinds, this.predictedDistance);
    this.activeGustDirection = wind.activeStrength > 0.05 ? wind.direction : 0;
    this.gustWarningDirection =
      wind.telegraphStrength > 0.05 && wind.activeStrength <= 0.05 ? wind.direction : 0;

    if (wind.zone && wind.telegraphStrength > 0.06 && !this.localGustWarnedIds.has(wind.zone.id)) {
      this.localGustWarnedIds.add(wind.zone.id);
      this.showBanner(
        wind.zone.direction > 0 ? 'STORM WIND →' : '← STORM WIND',
        'info',
        1.25,
      );
    }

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

    const airborne = this.predictedDistance >= LEVEL6_RAMP_LIP_DISTANCE;
    this.gallopPhase += stepDist * (airborne ? 0.36 : 0.6);

    this.gustBankPulse = THREE.MathUtils.damp(this.gustBankPulse, 0, 5.2, realDt);
    const targetX = level6LaneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, airborne ? 20.5 : 22, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const windLeanX = airborne ? wind.direction * wind.activeStrength * 0.24 : 0;

    let jumpArc = 0;
    const prevY = this.visualY;
    if (airborne) {
      const targetFlightY = level6AltitudeToOffsetY(this.predictedAltitude) - 0.52;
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
        airborne ? '#72f6d2' : '#eef7ff',
        airborne ? '#98c8ff' : '#c4ddf4',
      );
    }

    // Smooth atmospheric transition: darker brooding storm -> luminous serene Aurora finale
    const auroraBlend = THREE.MathUtils.clamp(
      (this.predictedDistance - (LEVEL6_AURORA_START_DISTANCE - 95)) / 145,
      0,
      1,
    );
    const smoothAurora = auroraBlend * auroraBlend * (3 - 2 * auroraBlend);
    if (this.scene) {
      (this.scene.background as THREE.Color).lerpColors(_l6BgStorm, _l6BgAurora, smoothAurora);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.lerpColors(_l6FogStorm, _l6FogAurora, smoothAurora);
        const flightRatio = THREE.MathUtils.clamp(
          (this.predictedDistance - (LEVEL6_RAMP_LIP_DISTANCE - 35)) / 95,
          0,
          1,
        );
        const baseFog = THREE.MathUtils.lerp(0.0029, 0.0021, flightRatio);
        this.scene.fog.density = THREE.MathUtils.lerp(baseFog, 0.0017, smoothAurora);
      }
    }

    this.level6Scene?.update(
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

    if (this.camera) {
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.7 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.5 * shakeAmt;

      if (airborne) {
        const pose = computeFlightCameraPose({
          visualX: this.visualX,
          visualY: this.visualY,
          shakeX,
          shakeY,
        });
        _camTarget.set(pose.camX, pose.camY, pose.camZ);
        _lookTarget.set(pose.lookX, pose.lookY, pose.lookZ);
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
  }

  private updateLevel7Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL7_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level7DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const landing = level7LandingElevationAt(this.predictedDistance);
    const isDescending = landing.progress < 1;
    const phase = level7PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    // Smooth snow-spray touchdown descending from Level 6 storm sky into Twilight Village Loop
    if (!this.landingCompleted && this.predictedDistance >= LEVEL7_LANDING_END_DISTANCE) {
      this.landingCompleted = true;
      this.squashX = 1.14;
      this.squashY = 0.86;
      this.spawnBurst(this.visualX, 0.14, 0.3, 18, '#fff2c4', '#b8ceff');
      this.showBanner('TWILIGHT VILLAGE LOOP!', 'gold', 1.55);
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

    // Exact snappy Level 1 3-lane controls following looping village road curvature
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

    // Smooth, bounded curve look-ahead so camera & lanes track alternating bends gently with zero jerking
    const currFrame = level7RoadFrameAt(this.predictedDistance);
    const aheadFrame = level7RoadFrameAt(this.predictedDistance + 26);
    const relDx = aheadFrame.centerX - currFrame.centerX;
    const relDz = -26;
    const cosY = Math.cos(-currFrame.yaw);
    const sinY = Math.sin(-currFrame.yaw);
    const localAheadX = relDx * cosY + relDz * sinY;
    const curveLookX = THREE.MathUtils.clamp(localAheadX * 0.24, -1.75, 1.75);
    const curveBankVel = THREE.MathUtils.clamp(localAheadX * 0.34, -1.55, 1.55);

    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.78 : 0.36)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        isDescending ? 0.2 : 0.1,
        1.7,
        isSlipping ? 2 : 1,
        isDescending ? '#b8d6ff' : isSlipping ? '#dff6ff' : '#eef7ff',
        isDescending ? '#ffcf8a' : isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    this.level7Scene?.update(this.predictedDistance, landing.y, this.elapsedClockSec, simDt);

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

    if (this.camera) {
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
  }

  private updateLevel8Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL8_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level8DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const currElev = level8ElevationAt(this.predictedDistance);
    const aheadElev = level8ElevationAt(this.predictedDistance + 19.5);
    const elevDeltaAhead = aheadElev.y - currElev.y;
    const phase = level8PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.landingCompleted && this.predictedDistance >= LEVEL8_CONFIG.TRANSITION_END_DISTANCE) {
      this.landingCompleted = true;
      this.showBanner('DEEP PINE DESCENT!', 'gold', 1.55);
    }

    this.gallopPhase += stepDist * 0.62;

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

    // Exact Level 1 3-lane responsiveness synced smoothly along horizontal S-bends & slopes
    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = slipRatio > 0.01 && !isAirborne;
    const laneDamping = isSlipping ? 10.5 : 24;
    const targetX = laneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;

    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, currElev.pitchRad * 0.92, 10, realDt);
    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    const currFrame = level8RoadFrameAt(this.predictedDistance);
    const aheadFrame = level8RoadFrameAt(this.predictedDistance + 26);
    const relDx = aheadFrame.centerX - currFrame.centerX;
    const relDz = -26;
    const cosY = Math.cos(-currFrame.yaw);
    const sinY = Math.sin(-currFrame.yaw);
    const localAheadX = relDx * cosY + relDz * sinY;
    const curveLookX = THREE.MathUtils.clamp(localAheadX * 0.24, -1.75, 1.75);
    const curveBankVel = THREE.MathUtils.clamp(localAheadX * 0.34, -1.55, 1.55);

    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.78 : 0.38)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        0.1,
        1.7,
        isSlipping ? 2 : 1,
        isSlipping ? '#dff6ff' : '#eef7ff',
        isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    this.level8Scene?.update(this.predictedDistance, this.elapsedClockSec, simDt);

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

    if (this.camera) {
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.75 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.55 * shakeAmt;
      // Gentle slope-aware camera lift keeps both distant alpine horizon & descending snow surface crystal clear
      const camSlopeLift = THREE.MathUtils.clamp(-currElev.dyDz * 4.5, -0.35, 0.55);

      _camTarget.set(
        this.visualX * 0.62 - curveLookX * 0.18 + shakeX,
        5.0 + camSlopeLift + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
        9.3,
      );
      const camAlpha = 1 - Math.exp(-15 * realDt);
      this.camera.position.lerp(_camTarget, camAlpha);

      _lookTarget.set(
        this.visualX * 0.48 + curveLookX,
        1.55 + elevDeltaAhead * 0.68 + this.visualY * 0.18,
        -18.5,
      );
      this.camera.lookAt(_lookTarget);
    }
  }

  private updateLevel9Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL9_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level9DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const phase = level9PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.landingCompleted && this.predictedDistance >= LEVEL9_CONFIG.TRANSITION_END_DISTANCE) {
      this.landingCompleted = true;
      this.showBanner('WHITEOUT VILLAGE RUN!', 'gold', 1.6);
    }

    this.gallopPhase += stepDist * 0.62;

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

    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = slipRatio > 0.01 && !isAirborne;
    const laneDamping = isSlipping ? 10.5 : 24;
    const targetX = laneToWorldX(this.predictedLane);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;

    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 14, realDt);
    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    const currFrame = level9RoadFrameAt(this.predictedDistance);
    const aheadFrame = level9RoadFrameAt(this.predictedDistance + 26);
    const relDx = aheadFrame.centerX - currFrame.centerX;
    const relDz = -26;
    const cosY = Math.cos(-currFrame.yaw);
    const sinY = Math.sin(-currFrame.yaw);
    const localAheadX = relDx * cosY + relDz * sinY;
    const curveLookX = THREE.MathUtils.clamp(localAheadX * 0.24, -1.75, 1.75);
    const curveBankVel = THREE.MathUtils.clamp(localAheadX * 0.34, -1.55, 1.55);

    if (!isAirborne && simDt > 0 && Math.random() < (isSlipping ? 0.82 : 0.42)) {
      this.spawnBurst(
        this.visualX + slipSwayX + (Math.random() > 0.5 ? 0.68 : -0.68),
        0.1,
        1.7,
        isSlipping ? 2 : 1,
        isSlipping ? '#dff6ff' : '#eef7ff',
        isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    this.level9Scene?.update(this.predictedDistance, this.elapsedClockSec, simDt);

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

    if (this.camera) {
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.75 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.55 * shakeAmt;

      _camTarget.set(
        this.visualX * 0.62 - curveLookX * 0.18 + shakeX,
        4.95 + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
        9.2,
      );
      const camAlpha = 1 - Math.exp(-15 * realDt);
      this.camera.position.lerp(_camTarget, camAlpha);

      _lookTarget.set(
        this.visualX * 0.48 + curveLookX,
        1.45 + this.visualY * 0.18,
        -18.5,
      );
      this.camera.lookAt(_lookTarget);
    }
  }

  private updateLevel10Gameplay(simDt: number, realDt: number): void {
    const slew = THREE.MathUtils.clamp(this.clockDriftMs / 1400, -0.06, 0.06);
    const stepMs = simDt * 1000 * (1 + slew);
    this.clockDriftMs *= Math.exp(-3.5 * simDt);

    this.predictedElapsedMs = Math.min(
      LEVEL10_CONFIG.RUN_DURATION_MS,
      this.predictedElapsedMs + stepMs,
    );
    const prevDist = this.predictedDistance;
    this.predictedDistance = level10DistanceAtSeconds(this.predictedElapsedMs / 1000);
    const stepDist = Math.max(0, this.predictedDistance - prevDist);

    const elev = level10PathElevationAt(this.predictedDistance);
    const phase = level10PhaseAtDistance(this.predictedDistance);
    document.body.dataset.phase = phase;

    if (!this.takeoffTriggered && this.predictedDistance >= LEVEL10_RAMP_LIP_DISTANCE) {
      this.triggerTakeoffFeedback();
    }

    if (this.flightHintTimer > 0) {
      this.flightHintTimer -= realDt;
      if (this.flightHintTimer <= 0 && this.showFlightHint) {
        this.showFlightHint = false;
        this.pushHud(true);
      }
    }

    const wind = sampleLevel10CrosswindAt(this.level4Crosswinds, this.predictedDistance);
    this.activeGustDirection = wind.activeStrength > 0.05 ? wind.direction : 0;
    this.gustWarningDirection =
      wind.telegraphStrength > 0.05 && wind.activeStrength <= 0.05 ? wind.direction : 0;

    if (wind.zone && wind.telegraphStrength > 0.06 && !this.localGustWarnedIds.has(wind.zone.id)) {
      this.localGustWarnedIds.add(wind.zone.id);
      this.showBanner(
        wind.zone.direction > 0 ? 'STORM WIND →' : '← STORM WIND',
        'info',
        1.25,
      );
    }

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

    const airborne = this.predictedDistance >= LEVEL10_RAMP_LIP_DISTANCE;
    this.gallopPhase += stepDist * (airborne ? 0.36 : 0.62);

    this.gustBankPulse = THREE.MathUtils.damp(this.gustBankPulse, 0, 5.2, realDt);

    if (this.slipRemainingMs > 0) {
      this.slipRemainingMs = Math.max(0, this.slipRemainingMs - simDt * 1000);
    }

    let jumpArc = 0;
    let isGroundAirborne = false;
    const prevY = this.visualY;
    if (airborne) {
      const targetFlightY = level10AltitudeToOffsetY(this.predictedAltitude) - 0.52;
      this.visualY = THREE.MathUtils.damp(this.visualY, targetFlightY, 17.5, realDt);
      this.duckFactor = THREE.MathUtils.damp(this.duckFactor, 0, 16, realDt);
      this.wasAirborne = false;
      jumpArc = 0.28 + Math.sin(this.elapsedClockSec * 3.8) * 0.06;
    } else {
      if (this.jumpRemainingMs > 0) {
        this.jumpRemainingMs = Math.max(0, this.jumpRemainingMs - simDt * 1000);
      }
      if (this.duckRemainingMs > 0) {
        this.duckRemainingMs = Math.max(0, this.duckRemainingMs - simDt * 1000);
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
      jumpArc = Math.max(0, Math.min(1, this.visualY / 2.55));
      isGroundAirborne = this.jumpRemainingMs > 0;
      if (this.wasAirborne && !isGroundAirborne) {
        this.squashX = 1.18;
        this.squashY = 0.82;
        this.spawnBurst(this.visualX, 0.1, 0.3, 7, '#ffffff', '#cbe5ff');
      }
      this.wasAirborne = isGroundAirborne;
      this.duckFactor = THREE.MathUtils.damp(
        this.duckFactor,
        this.duckRemainingMs > 0 ? 1 : 0,
        22,
        realDt,
      );
    }
    this.visualVy = realDt > 0 ? (this.visualY - prevY) / realDt : 0;

    const slipRatio = this.slipRemainingMs / GAME_CONFIG.SLIP_DURATION_MS;
    const isSlipping = !airborne && slipRatio > 0.01 && !isGroundAirborne;
    const laneDamping = isSlipping ? 10.5 : airborne ? 20.5 : 24;
    const targetX = level10LaneToWorldX(this.predictedLane, this.predictedDistance);
    const prevX = this.visualX;
    this.visualX = THREE.MathUtils.damp(this.visualX, targetX, laneDamping, realDt);
    this.visualVx = realDt > 0 ? (this.visualX - prevX) / realDt : 0;

    const slipSwayX = isSlipping ? Math.sin(this.elapsedClockSec * 19) * 0.34 * slipRatio : 0;
    const slipYawVel = isSlipping ? Math.cos(this.elapsedClockSec * 19) * 5.2 * slipRatio : 0;
    const windLeanX = airborne ? wind.direction * wind.activeStrength * 0.24 : 0;

    const targetPitch = airborne
      ? THREE.MathUtils.clamp(elev.pitchRad * 0.85 + this.visualVy * 0.024, -0.2, 0.24)
      : THREE.MathUtils.clamp(elev.pitchRad * 0.92, 0, 0.34);
    this.visualPitch = THREE.MathUtils.damp(this.visualPitch, targetPitch, 13, realDt);

    this.squashX = THREE.MathUtils.damp(this.squashX, 1, 14, realDt);
    this.squashY = THREE.MathUtils.damp(this.squashY, 1, 14, realDt);

    if (!isGroundAirborne && simDt > 0 && Math.random() < (airborne ? 0.44 : isSlipping ? 0.8 : 0.38)) {
      this.spawnBurst(
        this.visualX + slipSwayX + windLeanX + (Math.random() > 0.5 ? 0.65 : -0.65),
        airborne ? this.visualY + 0.15 : 0.1,
        1.7,
        isSlipping ? 2 : 1,
        airborne ? '#72f6d2' : isSlipping ? '#dff6ff' : '#eef7ff',
        airborne ? '#98c8ff' : isSlipping ? '#7ac0e6' : '#c4ddf4',
      );
    }

    // 3-stage atmospheric palette: Level 9 Blizzard Dusk -> Dark Storm Flight -> Radiant Aurora Finish
    const flightBlend = THREE.MathUtils.clamp(
      (this.predictedDistance - (LEVEL10_RAMP_LIP_DISTANCE - 32)) / 80,
      0,
      1,
    );
    const smoothFlight = flightBlend * flightBlend * (3 - 2 * flightBlend);
    const auroraBlend = THREE.MathUtils.clamp(
      (this.predictedDistance - (LEVEL10_AURORA_START_DISTANCE - 105)) / 150,
      0,
      1,
    );
    const smoothAurora = auroraBlend * auroraBlend * (3 - 2 * auroraBlend);

    if (this.scene) {
      (this.scene.background as THREE.Color)
        .lerpColors(_l10BgBlizzard, _l6BgStorm, smoothFlight)
        .lerp(_l6BgAurora, smoothAurora);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color
          .lerpColors(_l10FogBlizzard, _l6FogStorm, smoothFlight)
          .lerp(_l6FogAurora, smoothAurora);
        const escapeToStormFog = THREE.MathUtils.lerp(0.0046, 0.0022, smoothFlight);
        this.scene.fog.density = THREE.MathUtils.lerp(escapeToStormFog, 0.0017, smoothAurora);
      }
    }
    if (this.hemiLight && this.keyLight && this.rimLight) {
      this.hemiLight.intensity = THREE.MathUtils.lerp(0.78, 0.66, smoothFlight);
      this.keyLight.intensity = THREE.MathUtils.lerp(1.26, 1.28, smoothFlight);
      this.rimLight.intensity = THREE.MathUtils.lerp(0.68, 0.62, smoothFlight);
    }

    this.level10Scene?.update(
      this.predictedDistance,
      elev.y,
      this.visualY,
      wind,
      this.elapsedClockSec,
      simDt,
    );

    if (this.playerRig) {
      this.playerRig.root.position.set(this.visualX + slipSwayX + windLeanX, 0, 0);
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
        laneVelocity:
          this.visualVx + slipYawVel + this.gustBankPulse + wind.direction * wind.activeStrength * 2.2,
        jumpRatio: jumpArc,
        duckFactor: this.duckFactor,
        hitFlash: this.hitFlash,
        invulnerable: (this.authState?.invulnerableMs ?? 0) > 0,
        cheerTimer: this.cheerTimer,
      });
    }

    if (this.camera) {
      const shakeAmt = this.shakeTrauma * this.shakeTrauma;
      const shakeX = (Math.random() - 0.5) * 0.72 * shakeAmt;
      const shakeY = (Math.random() - 0.5) * 0.52 * shakeAmt;

      if (airborne) {
        const pose = computeFlightCameraPose({
          visualX: this.visualX,
          visualY: this.visualY,
          shakeX,
          shakeY,
        });
        _camTarget.set(pose.camX, pose.camY, pose.camZ);
        _lookTarget.set(pose.lookX, pose.lookY, pose.lookZ);
      } else {
        _camTarget.set(
          this.visualX * 0.62 + shakeX,
          4.9 + this.visualY * 0.25 - this.duckFactor * 0.35 + shakeY,
          9.35,
        );
        _lookTarget.set(
          this.visualX * 0.48,
          1.6 + elev.pitchRad * 6.5 + this.visualY * 0.16,
          -17.5,
        );
      }
      const camAlpha = 1 - Math.exp(-15 * realDt);
      this.camera.position.lerp(_camTarget, camAlpha);
      this.camera.lookAt(_lookTarget);
    }
  }

  private updateGameOverIdle(dt: number): void {
    if (this.activeLevel === 10) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 18) {
        this.arrivalGlideOffset = Math.min(18, this.arrivalGlideOffset + dt * 9.5);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      const elev = level10PathElevationAt(Math.min(displayDist, LEVEL10_FINISH_DISTANCE + 18));
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 3.2, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 4.0, dt);
      this.level10Scene?.update(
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
          jumpRatio: displayDist >= LEVEL10_RAMP_LIP_DISTANCE ? 0.22 : 0,
          duckFactor: 0,
          hitFlash: 0,
          invulnerable: false,
          cheerTimer: this.outcome === 'completed' ? 0.65 : 0,
        });
      }
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.38;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 7.2,
          this.visualY + 3.6,
          Math.cos(orbitAngle) * 7.2 + 2.2,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 9) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level9Scene?.update(displayDist, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.4;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 6.4,
          3.6,
          Math.cos(orbitAngle) * 6.4 + 1.6,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, 1.35, -1.6);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 8) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level8Scene?.update(displayDist, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.4;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 6.4,
          3.6,
          Math.cos(orbitAngle) * 6.4 + 1.6,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, 1.35, -1.6);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 7) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level7Scene?.update(displayDist, 0, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.4;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 6.4,
          3.6,
          Math.cos(orbitAngle) * 6.4 + 1.6,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, 1.35, -1.6);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 6) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 18) {
        this.arrivalGlideOffset = Math.min(18, this.arrivalGlideOffset + dt * 9.5);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      const elev = level6PathElevationAt(Math.min(displayDist, LEVEL6_FINISH_DISTANCE + 18));
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 3.2, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 4.0, dt);
      this.level6Scene?.update(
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.38;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 7.2,
          this.visualY + 3.6,
          Math.cos(orbitAngle) * 7.2 + 2.2,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 5) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level5Scene?.update(displayDist, 0, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.4;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 6.4,
          3.6,
          Math.cos(orbitAngle) * 6.4 + 1.6,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, 1.35, -1.6);
        this.camera.lookAt(_lookTarget);
      }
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
      this.level4Scene?.update(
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.38;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 7.2,
          this.visualY + 3.6,
          Math.cos(orbitAngle) * 7.2 + 2.2,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    if (this.activeLevel === 3) {
      if (this.outcome === 'completed' && this.arrivalGlideOffset < 14) {
        this.arrivalGlideOffset = Math.min(14, this.arrivalGlideOffset + dt * 9.0);
      }
      const displayDist = this.predictedDistance + this.arrivalGlideOffset;
      this.visualY = THREE.MathUtils.damp(this.visualY, 0, 4.0, dt);
      this.visualPitch = THREE.MathUtils.damp(this.visualPitch, 0, 5.0, dt);
      this.level3Scene?.update(displayDist, 0, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.4;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 6.4,
          3.6,
          Math.cos(orbitAngle) * 6.4 + 1.6,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, 1.35, -1.6);
        this.camera.lookAt(_lookTarget);
      }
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
      this.level2Scene?.update(displayDist, elev.y, this.elapsedClockSec, dt);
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
      if (this.camera) {
        const orbitAngle = this.elapsedClockSec * 0.38;
        _camTarget.set(
          this.visualX + Math.sin(orbitAngle) * 7.2,
          this.visualY + 3.6,
          Math.cos(orbitAngle) * 7.2 + 2.2,
        );
        this.camera.position.lerp(_camTarget, 1 - Math.exp(-2.5 * dt));
        _lookTarget.set(this.visualX, this.visualY + 1.4, -2.5);
        this.camera.lookAt(_lookTarget);
      }
      return;
    }

    this.scenery?.update(this.predictedDistance, this.elapsedClockSec, true);
    if (this.camera) {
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
  }

  private updateParticles(dt: number): void {
    if (!this.burstMesh) return;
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
    const isLevel10Blizzard =
      this.activeLevel === 10 && this.predictedDistance < LEVEL10_RAMP_LIP_DISTANCE;
    const isBlizzard = this.activeLevel === 9 || isLevel10Blizzard;
    const speedFactor =
      this.screen === 'playing'
        ? isBlizzard
          ? 26
          : 18
        : isBlizzard
          ? 11
          : 6;
    const crosswindDrift =
      (this.activeLevel === 4 || this.activeLevel === 6 || (this.activeLevel === 10 && !isLevel10Blizzard)) &&
      this.screen === 'playing'
        ? this.activeGustDirection !== 0
          ? this.activeGustDirection * 18
          : this.gustWarningDirection * 8.5
        : isBlizzard
          ? this.screen === 'playing'
            ? 4.2
            : 2.1
          : 0;
    const fallRate = isBlizzard ? 3.4 : 2.4;
    for (let i = 0; i < SNOW_FLAKES_COUNT; i++) {
      let x = this.snowPositions[i * 3];
      let y = this.snowPositions[i * 3 + 1];
      let z = this.snowPositions[i * 3 + 2];

      x += (Math.sin(this.elapsedClockSec * 1.4 + i) * 0.8 + crosswindDrift) * dt;
      y -= fallRate * dt;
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

      if (this.snowMesh) {
        _pos.set(x, y, z);
        _scale.setScalar(1);
        _mat4.compose(_pos, _quat, _scale);
        this.snowMesh.setMatrixAt(i, _mat4);
      }
    }
    if (this.snowMesh) {
      this.snowMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private pushHud(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastHudPushAt < 120) return;

    const st = this.authState;
    const level: LevelId = st ? st.level : this.activeLevel;
    const durationMs =
      level === 10
        ? LEVEL10_CONFIG.RUN_DURATION_MS
        : level === 9
          ? LEVEL9_CONFIG.RUN_DURATION_MS
          : level === 8
            ? LEVEL8_CONFIG.RUN_DURATION_MS
            : level === 7
              ? LEVEL7_CONFIG.RUN_DURATION_MS
              : level === 6
                ? LEVEL6_CONFIG.RUN_DURATION_MS
                : level === 5
                  ? LEVEL5_CONFIG.RUN_DURATION_MS
                  : level === 4
                    ? LEVEL4_CONFIG.RUN_DURATION_MS
                    : level === 3
                      ? LEVEL3_CONFIG.RUN_DURATION_MS
                      : level === 2
                        ? LEVEL2_CONFIG.RUN_DURATION_MS
                        : GAME_CONFIG.RUN_DURATION_MS;
    const totalDist =
      level === 10
        ? LEVEL10_FINISH_DISTANCE
        : level === 9
          ? LEVEL9_FINISH_DISTANCE
          : level === 8
            ? LEVEL8_FINISH_DISTANCE
            : level === 7
              ? LEVEL7_FINISH_DISTANCE
              : level === 6
                ? LEVEL6_FINISH_DISTANCE
                : level === 5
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
    const phase:
      | 'ground'
      | Level2Phase
      | Level3Phase
      | Level4Phase
      | Level5Phase
      | Level6Phase
      | Level7Phase
      | Level8Phase
      | Level9Phase
      | Level10Phase =
      level === 10
        ? level10PhaseAtDistance(this.predictedDistance)
        : level === 9
          ? level9PhaseAtDistance(this.predictedDistance)
          : level === 8
            ? level8PhaseAtDistance(this.predictedDistance)
            : level === 7
              ? level7PhaseAtDistance(this.predictedDistance)
              : level === 6
                ? level6PhaseAtDistance(this.predictedDistance)
                : level === 5
                  ? level5PhaseAtDistance(this.predictedDistance)
                  : level === 4
                    ? level4PhaseAtDistance(this.predictedDistance)
                    : level === 3
                      ? level3PhaseAtDistance(this.predictedDistance)
                      : level === 2
                        ? level2PhaseAtDistance(this.predictedDistance)
                        : 'ground';
    const muted = this.sound.isMuted();
    const activeGust =
      level === 4 || level === 6 || level === 10 ? this.activeGustDirection : 0;
    const warnGust =
      level === 4 || level === 6 || level === 10 ? this.gustWarningDirection : 0;

    const sig = `${this.screen}|${this.outcome}|${level}|${phase}|${this.predictedAltitude}|${this.level2Unlocked}|${this.level3Unlocked}|${this.level4Unlocked}|${this.level5Unlocked}|${this.level6Unlocked}|${this.level7Unlocked}|${this.level8Unlocked}|${this.level9Unlocked}|${this.level10Unlocked}|${activeGust}|${warnGust}|${this.showFlightHint}|${score}|${bestScore}|${gifts}|${goldenGifts}|${combo}|${lives}|${distance}|${timeRemainingSec}|${muted}|${this.bannerText ?? ''}|${this.modelsReady}|${this.modelError ?? ''}`;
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
      level6Unlocked: this.level6Unlocked,
      level7Unlocked: this.level7Unlocked,
      level8Unlocked: this.level8Unlocked,
      level9Unlocked: this.level9Unlocked,
      level10Unlocked: this.level10Unlocked,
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
          : level === 10
            ? level10SpeedAtSeconds(elapsedMs / 1000)
            : level === 9
              ? level9SpeedAtSeconds(elapsedMs / 1000)
              : level === 8
                ? level8SpeedAtSeconds(elapsedMs / 1000)
                : level === 7
                  ? level7SpeedAtSeconds(elapsedMs / 1000)
                  : level === 6
                    ? level6SpeedAtSeconds(elapsedMs / 1000)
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
    this.sound.stopAllAudio();
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.serverClient.dispose();
    this.scenery?.dispose();
    this.entities?.dispose();
    this.level2Scene?.dispose();
    this.level3Scene?.dispose();
    this.level4Scene?.dispose();
    this.level5Scene?.dispose();
    this.level6Scene?.dispose();
    this.level7Scene?.dispose();
    this.level8Scene?.dispose();
    this.level9Scene?.dispose();
    this.level10Scene?.dispose();
    this.textures?.dispose();
    if (this.renderer) {
      if (this.onContextLostBound) {
        this.renderer.domElement.removeEventListener(
          'webglcontextlost',
          this.onContextLostBound,
          false,
        );
      }
      if (this.onContextRestoredBound) {
        this.renderer.domElement.removeEventListener(
          'webglcontextrestored',
          this.onContextRestoredBound,
          false,
        );
      }
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
    }
    this.fallback2d?.dispose();
  }
}
