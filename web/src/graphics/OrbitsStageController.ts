import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as TSL from "three/tsl";
import {
  AdditiveBlending,
  AgXToneMapping,
  AmbientLight,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RepeatWrapping,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  Texture,
  TextureLoader,
  TubeGeometry,
  Vector3,
  WebGPURenderer,
  WireframeGeometry,
} from "three/webgpu";
import { EARTH } from "../physics/orbits";

export type StageMission = "cannonball" | "hohmann" | "ekf";

export interface StageCameraPreset {
  readonly azimuth?: number;
  readonly polar?: number;
  readonly radius?: number;
  /** World-space horizontal framing shift (negative moves camera left -> subject appears right). */
  readonly panOffset?: number;
}

export interface StageSceneUpdate {
  readonly mission: StageMission;
  readonly isDark: boolean;
  readonly showGravityWell: boolean;
  readonly r1Km: number;
  readonly r2Km: number;
  readonly cannonballStates?: Float64Array;
  readonly cannonballOutcome?: "suborbital" | "orbit" | "escape";
  readonly cannonballSpeedKmS?: number;
  readonly transferStates?: Float64Array;
  readonly truthStates?: Float64Array;
  readonly rawXY?: Float64Array;
  readonly stationXY?: Float64Array;
  readonly hasMeasurement?: Uint8Array;
  readonly estStates?: Float64Array;
  readonly covEllipses?: Float64Array;
  readonly meanNees?: number;
  readonly showHudLabels?: boolean;
}

interface StaticHudAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly text: string;
  readonly accent: "gold" | "cyan" | "vermilion" | "neutral";
}

interface LoadedSpaceAssets {
  spacecraftTemplate: Group | null;
  earthDayTex: Texture | null;
  earthNightTex: Texture | null;
  earthNormalTex: Texture | null;
  earthSpecularTex: Texture | null;
  earthCloudsTex: Texture | null;
  marsTex: Texture | null;
  sunTex: Texture | null;
  skyTex: Texture | null;
}

const AU_KM = EARTH.semiMajorAxisKm ?? 149597870.7;
const EKF_UNIT_KM = 10000.0;

function wellHeight(rUnit: number): number {
  return -0.44 / Math.max(0.24, rUnit);
}

function disposeGroupContents(group: Group): void {
  group.traverse((obj) => {
    if ("geometry" in obj && obj.geometry instanceof BufferGeometry) {
      obj.geometry.dispose();
    }
    if ("material" in obj && obj.material) {
      const mat: unknown = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (m && typeof m === "object" && "dispose" in m && typeof m.dispose === "function") {
            m.dispose();
          }
        }
      } else if (
        mat !== null &&
        typeof mat === "object" &&
        "dispose" in mat &&
        typeof mat.dispose === "function"
      ) {
        mat.dispose();
      }
    }
  });
  group.clear();
}

function buildDeepSpaceStarfield(): Points {
  const starCount = 2400;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new Color(0x9ec0ff),
    new Color(0xf4f7ff),
    new Color(0xffe9c7),
    new Color(0xffc996),
  ];

  for (let i = 0; i < starCount; i++) {
    const t = (i + 0.5) / starCount;
    const phi = Math.acos(1 - 2 * t);
    const theta = i * 2.399963229728653;
    const radius = 24 + ((i * 41) % 100) * 0.22;
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const brightness = 0.45 + (((i * 61) % 100) / 100) * 0.55;
    colors[i * 3] = c.r * brightness;
    colors[i * 3 + 1] = c.g * brightness;
    colors[i * 3 + 2] = c.b * brightness;
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const mat = new PointsMaterial({
    size: 0.065,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
  });
  return new Points(geo, mat);
}

async function loadSpaceAssets(): Promise<LoadedSpaceAssets> {
  const texLoader = new TextureLoader();
  const gltfLoader = new GLTFLoader();

  const loadTex = (url: string, srgb = true): Promise<Texture | null> =>
    new Promise((resolve) => {
      texLoader.load(
        url,
        (tex) => {
          if (srgb) tex.colorSpace = SRGBColorSpace;
          tex.wrapS = RepeatWrapping;
          tex.anisotropy = 8;
          resolve(tex);
        },
        undefined,
        () => resolve(null),
      );
    });

  const loadGlb = (url: string): Promise<Group | null> =>
    new Promise((resolve) => {
      gltfLoader.load(
        url,
        (gltf) => resolve(gltf.scene as unknown as Group),
        undefined,
        () => resolve(null),
      );
    });

  const [
    spacecraftTemplate,
    earthDayTex,
    earthNightTex,
    earthNormalTex,
    earthSpecularTex,
    earthCloudsTex,
    marsTex,
    sunTex,
    skyTex,
  ] = await Promise.all([
    loadGlb("/models/nasa_mro.glb"),
    loadTex("/textures/earth_day.jpg", true),
    loadTex("/textures/earth_night.jpg", true),
    loadTex("/textures/earth_normal.jpg", false),
    loadTex("/textures/earth_specular.jpg", false),
    loadTex("/textures/earth_clouds.png", true),
    loadTex("/textures/mars_albedo.jpg", true),
    loadTex("/textures/sun_photosphere.jpg", true),
    loadTex("/textures/milky_way_sky.png", true),
  ]);

  return {
    spacecraftTemplate,
    earthDayTex,
    earthNightTex,
    earthNormalTex,
    earthSpecularTex,
    earthCloudsTex,
    marsTex,
    sunTex,
    skyTex,
  };
}

export class OrbitsStageController {
  private readonly host: HTMLElement;
  private readonly renderer: WebGPURenderer;
  private readonly hudCanvas: HTMLCanvasElement;
  private readonly hudCtx: CanvasRenderingContext2D | null;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  private readonly worldGroup: Group;
  private readonly dynamicGroup: Group;
  private readonly craftGroup: Group;
  private readonly starPoints: Points;
  private readonly skyDomeMesh: Mesh;
  private readonly assets: LoadedSpaceAssets;
  private envRenderTarget: { dispose?: () => void } | null = null;

  private craftMesh: Group | null = null;
  private cloudShellMesh: Mesh | null = null;
  private truthDotMesh: Mesh | null = null;
  private stationDotMesh: Mesh | null = null;
  private covDiscGroup: Group | null = null;
  private radarBeamLine: Line | null = null;
  private radarBeamPositions: Float32Array | null = null;
  private animPath: Float32Array | null = null;
  private animTruthPos: Float32Array | null = null;
  private animRawPos: Float32Array | null = null;
  private animStationPos: Float32Array | null = null;
  private animHasMeas: Uint8Array | null = null;
  private animSpeeds: Float32Array | null = null;
  private animSpeedMin = 0;
  private animSpeedSpan = 1;
  private animCov: Float32Array | null = null;
  private currentMission: StageMission = "hohmann";
  private currentCannonOutcome: "suborbital" | "orbit" | "escape" = "orbit";
  private currentIsDark = true;
  private currentMeanNees = 4.0;
  private currentHasMeasurement = true;
  private showHudLabels = true;
  private staticAnchors: StaticHudAnchor[] = [];

  private readonly scratchProj = new Vector3();
  private readonly scratchLookAt = new Vector3();
  private readonly onSpeedSample?: (normSpeed: number) => void;

  private rafId = 0;
  private disposed = false;
  private paused = false;
  private isVisible = true;
  private needsRender = false;
  private animProgress = 0;
  private lastTimestamp = 0;
  private readonly reduceMotionQuery: MediaQueryList;

  private targetAzimuth = 0.68;
  private targetPolar = 1.04;
  private targetRadius = 4.45;
  private targetPan = -0.38;
  private currentAzimuth = 0.68;
  private currentPolar = 1.04;
  private currentRadius = 4.45;
  private currentPan = -0.38;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private resizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;

  private constructor(
    host: HTMLElement,
    renderer: WebGPURenderer,
    hudCanvas: HTMLCanvasElement,
    assets: LoadedSpaceAssets,
    onSpeedSample?: (normSpeed: number) => void,
  ) {
    this.host = host;
    this.renderer = renderer;
    this.hudCanvas = hudCanvas;
    this.hudCtx = hudCanvas.getContext("2d");
    this.assets = assets;
    this.onSpeedSample = onSpeedSample;
    this.reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.paused = document.hidden;

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(40, 1, 0.05, 140);
    this.worldGroup = new Group();
    this.dynamicGroup = new Group();
    this.craftGroup = new Group();
    this.starPoints = buildDeepSpaceStarfield();

    // Deep-space Milky Way photogrammetry skybox dome
    const skyMat = new MeshBasicMaterial({
      map: assets.skyTex ?? undefined,
      color: assets.skyTex ? 0xdde7ff : 0x050812,
      side: BackSide,
      depthWrite: false,
    });
    this.skyDomeMesh = new Mesh(new SphereGeometry(54, 48, 32), skyMat);

    this.scene.add(this.worldGroup);
    this.worldGroup.add(this.skyDomeMesh, this.starPoints, this.dynamicGroup, this.craftGroup);

    const ambient = new AmbientLight(0xdbeafe, 0.62);
    const keyLight = new DirectionalLight(0xfff4e0, 2.4);
    keyLight.position.set(6, 5, 5);
    const rimLight = new DirectionalLight(0x4dd8e6, 0.9);
    rimLight.position.set(-5, 3, -6);
    this.scene.add(ambient, keyLight, rimLight);

    try {
      const pmrem = new PMREMGenerator(renderer);
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = env.texture;
      this.scene.environmentIntensity = 0.72;
      this.envRenderTarget = env;
      pmrem.dispose();
    } catch {
      // Headless fallback without PMREM
    }

    this.bindEvents();
    this.updateCameraTransform(1.0);
  }

  static async mount(
    host: HTMLElement,
    onSpeedSample?: (normSpeed: number) => void,
  ): Promise<OrbitsStageController> {
    if (getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }

    const renderer = new WebGPURenderer({ antialias: true, alpha: true });
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 240);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    renderer.setSize(width, height, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    host.appendChild(renderer.domElement);

    const overlayParent = host.parentElement ?? host;
    const hudCanvas = document.createElement("canvas");
    hudCanvas.style.position = "absolute";
    hudCanvas.style.inset = "0";
    hudCanvas.style.width = "100%";
    hudCanvas.style.height = "100%";
    hudCanvas.style.pointerEvents = "none";
    hudCanvas.width = Math.round(width * dpr);
    hudCanvas.height = Math.round(height * dpr);
    overlayParent.appendChild(hudCanvas);

    const [, assets] = await Promise.all([renderer.init(), loadSpaceAssets()]);

    const controller = new OrbitsStageController(host, renderer, hudCanvas, assets, onSpeedSample);
    controller.camera.aspect = width / height;
    controller.camera.updateProjectionMatrix();
    controller.startLoop();
    return controller;
  }

  setCameraPreset(preset: StageCameraPreset): void {
    if (typeof preset.azimuth === "number") this.targetAzimuth = preset.azimuth;
    if (typeof preset.polar === "number") this.targetPolar = preset.polar;
    if (typeof preset.radius === "number") this.targetRadius = preset.radius;
    if (typeof preset.panOffset === "number") this.targetPan = preset.panOffset;
    this.requestRender();
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (ev: PointerEvent) => {
      this.isDragging = true;
      this.lastPointerX = ev.clientX;
      this.lastPointerY = ev.clientY;
      dom.setPointerCapture(ev.pointerId);
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!this.isDragging) return;
      const dx = ev.clientX - this.lastPointerX;
      const dy = ev.clientY - this.lastPointerY;
      this.lastPointerX = ev.clientX;
      this.lastPointerY = ev.clientY;
      this.targetAzimuth -= dx * 0.0065;
      this.targetPolar = Math.min(1.48, Math.max(0.22, this.targetPolar - dy * 0.0065));
      this.requestRender();
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      if (dom.hasPointerCapture(ev.pointerId)) {
        dom.releasePointerCapture(ev.pointerId);
      }
    };

    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      this.targetRadius = Math.min(8.5, Math.max(1.4, this.targetRadius + ev.deltaY * 0.005));
      this.requestRender();
    };

    const syncLoopState = () => {
      if (this.paused || !this.isVisible) {
        if (this.rafId !== 0) {
          window.cancelAnimationFrame(this.rafId);
          this.rafId = 0;
        }
        this.lastTimestamp = 0;
        return;
      }
      if (!this.reduceMotionQuery.matches || this.needsRender) {
        this.requestRender();
      }
    };

    const onVisibilityChange = () => {
      this.paused = document.hidden;
      syncLoopState();
    };

    const onMotionChange = () => {
      this.lastTimestamp = 0;
      this.requestRender();
    };

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("visibilitychange", onVisibilityChange);
    this.reduceMotionQuery.addEventListener("change", onMotionChange);

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.renderer.setSize(w, h, false);
        this.hudCanvas.width = Math.round(w * dpr);
        this.hudCanvas.height = Math.round(h * dpr);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      }
      this.requestRender();
    });
    this.resizeObserver.observe(this.host);

    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        this.isVisible = entries.some((e) => e.isIntersecting);
        syncLoopState();
      },
      { threshold: 0.01 },
    );
    this.intersectionObserver.observe(this.host);

    this.cleanupListeners = () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerUp);
      dom.removeEventListener("wheel", onWheel);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      this.reduceMotionQuery.removeEventListener("change", onMotionChange);
    };
  }

  private cleanupListeners: () => void = () => {};

  private updateCameraTransform(alpha: number): void {
    this.currentAzimuth += (this.targetAzimuth - this.currentAzimuth) * alpha;
    this.currentPolar += (this.targetPolar - this.currentPolar) * alpha;
    this.currentRadius += (this.targetRadius - this.currentRadius) * alpha;
    this.currentPan += (this.targetPan - this.currentPan) * alpha;

    const sinP = Math.sin(this.currentPolar);
    const cosP = Math.cos(this.currentPolar);
    const sinA = Math.sin(this.currentAzimuth);
    const cosA = Math.cos(this.currentAzimuth);

    const cx = this.currentRadius * sinP * Math.cos(this.currentAzimuth) + this.currentPan * -sinA;
    const cy = this.currentRadius * cosP;
    const cz = this.currentRadius * sinP * Math.sin(this.currentAzimuth) + this.currentPan * cosA;

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.currentPan * -sinA, 0, this.currentPan * cosA);
  }

  private addPhotorealisticEarth(
    earthRadiusUnit: number,
    isDark: boolean,
    withGraticule: boolean,
  ): void {
    const earthMat = new MeshBasicNodeMaterial();
    const sunDir = TSL.vec3(0.76, 0.32, 0.56).normalize();
    const nDotL = TSL.dot(TSL.normalWorld, sunDir);
    const dayFactor = TSL.smoothstep(-0.14, 0.22, nDotL);
    const nightFactor = TSL.smoothstep(0.08, -0.22, nDotL);
    const twilightBand = TSL.smoothstep(-0.16, 0.02, nDotL).mul(TSL.smoothstep(0.24, -0.02, nDotL));

    if (this.assets.earthDayTex) {
      const daySample = TSL.texture(this.assets.earthDayTex, TSL.uv());
      const nightSample = this.assets.earthNightTex
        ? TSL.texture(this.assets.earthNightTex, TSL.uv()).mul(isDark ? 2.25 : 0.4)
        : TSL.color(0x091322);

      // Subtle topographic relief contrast from 2K NASA normal map
      const reliefBoost = this.assets.earthNormalTex
        ? TSL.texture(this.assets.earthNormalTex, TSL.uv()).r.sub(0.5).mul(0.32).add(1.0)
        : TSL.float(1.0);

      // Physical Blinn-Phong solar glint masked strictly onto ocean surfaces
      const halfVec = sunDir.add(TSL.positionViewDirection).normalize();
      const specAngle = TSL.max(0.0, TSL.dot(TSL.normalWorld, halfVec));
      const oceanMask = this.assets.earthSpecularTex
        ? TSL.texture(this.assets.earthSpecularTex, TSL.uv()).r
        : TSL.float(0.0);
      const oceanGlint = TSL.color(0xfff4e0)
        .mul(TSL.pow(specAngle, 42.0))
        .mul(oceanMask)
        .mul(dayFactor)
        .mul(isDark ? 0.92 : 0.45);

      const twilightGlow = TSL.color(0xff6b2b)
        .mul(twilightBand)
        .mul(isDark ? 0.28 : 0.12);

      const shadedDay = daySample
        .mul(reliefBoost)
        .mul(dayFactor.mul(0.98).add(isDark ? 0.09 : 0.34));

      earthMat.colorNode = shadedDay
        .add(oceanGlint)
        .add(twilightGlow)
        .add(nightSample.mul(nightFactor));
    } else {
      const pLoc = TSL.positionLocal;
      const continentNoise = TSL.sin(pLoc.x.mul(7.2))
        .mul(TSL.cos(pLoc.z.mul(6.4)))
        .add(TSL.sin(pLoc.y.mul(8.6).add(pLoc.z.mul(4.5))).mul(0.55));
      const isLand = TSL.smoothstep(0.12, 0.38, continentNoise);
      const surfaceCol = TSL.mix(TSL.color(0x061b34), TSL.color(0x1f5c3e), isLand);
      earthMat.colorNode = surfaceCol.mul(dayFactor.mul(0.92).add(0.24));
    }
    this.dynamicGroup.add(new Mesh(new SphereGeometry(earthRadiusUnit, 96, 64), earthMat));

    // Day-lit satellite cloud shell (transparent PNG shaded dark on night hemisphere)
    if (this.assets.earthCloudsTex) {
      const cloudNodeMat = new MeshBasicNodeMaterial();
      const cloudTex = TSL.texture(this.assets.earthCloudsTex, TSL.uv());
      const cloudLit = TSL.smoothstep(-0.18, 0.26, TSL.dot(TSL.normalWorld, sunDir));
      cloudNodeMat.colorNode = cloudTex.rgb.mul(cloudLit.mul(0.92).add(isDark ? 0.08 : 0.32));
      cloudNodeMat.opacityNode = cloudTex.a.mul(isDark ? 0.78 : 0.52);
      cloudNodeMat.transparent = true;
      cloudNodeMat.depthWrite = false;
      const clouds = new Mesh(new SphereGeometry(earthRadiusUnit * 1.011, 72, 48), cloudNodeMat);
      this.cloudShellMesh = clouds;
      this.dynamicGroup.add(clouds);
    }

    if (withGraticule) {
      const graticuleGeo = new WireframeGeometry(
        new SphereGeometry(earthRadiusUnit * 1.006, 18, 12),
      );
      this.dynamicGroup.add(
        new LineSegments(
          graticuleGeo,
          new LineBasicMaterial({
            color: isDark ? 0x5ef2e6 : 0x0b7b72,
            transparent: true,
            opacity: 0.08,
          }),
        ),
      );
    }

    // Dual-layer Rayleigh atmospheric blue horizon limb scatter
    for (const [shellScale, colHex, power, op] of [
      [1.036, 0x60d2ff, 3.4, isDark ? 0.92 : 0.44],
      [1.078, 0x2a88ff, 2.2, isDark ? 0.56 : 0.24],
    ] as const) {
      const atmoMat = new MeshBasicNodeMaterial();
      const atmoFresnel = TSL.float(1.0).sub(
        TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)),
      );
      const sunSideBoost = TSL.smoothstep(-0.35, 0.55, TSL.dot(TSL.normalWorld, sunDir))
        .mul(0.65)
        .add(0.35);
      atmoMat.colorNode = TSL.color(colHex);
      atmoMat.opacityNode = TSL.pow(atmoFresnel, power).mul(op).mul(sunSideBoost);
      atmoMat.transparent = true;
      atmoMat.depthWrite = false;
      atmoMat.blending = AdditiveBlending;
      this.dynamicGroup.add(
        new Mesh(new SphereGeometry(earthRadiusUnit * shellScale, 64, 48), atmoMat),
      );
    }
  }

  updateScene(data: StageSceneUpdate): void {
    disposeGroupContents(this.dynamicGroup);
    disposeGroupContents(this.craftGroup);
    this.craftMesh = null;
    this.cloudShellMesh = null;
    this.truthDotMesh = null;
    this.stationDotMesh = null;
    this.covDiscGroup = null;
    this.radarBeamLine = null;
    this.radarBeamPositions = null;
    this.animPath = null;
    this.animTruthPos = null;
    this.animRawPos = null;
    this.animStationPos = null;
    this.animHasMeas = null;
    this.animSpeeds = null;
    this.animCov = null;
    this.animSpeedMin = 0;
    this.animSpeedSpan = 1;
    this.staticAnchors = [];
    this.currentMission = data.mission;
    this.currentCannonOutcome = data.cannonballOutcome ?? "orbit";
    this.currentIsDark = data.isDark;
    this.currentMeanNees = data.meanNees ?? 4.0;
    this.currentHasMeasurement = true;
    this.showHudLabels = data.showHudLabels ?? true;

    this.starPoints.visible = data.isDark;
    this.skyDomeMesh.visible = data.isDark;
    this.scene.background = data.isDark ? null : new Color(0xf5f2eb);

    const gridColor = data.isDark ? 0x20314d : 0xbcc6d4;
    const goldColor = data.isDark ? 0xffb84d : 0xb56d0b;
    const cyanColor = data.isDark ? 0x5ef2e6 : 0x0b7b72;
    const vermilionColor = data.isDark ? 0xff4d5a : 0xc92b1d;

    for (const r of [0.85, 1.55, 2.25, 3.0]) {
      const ringGeo = new RingGeometry(r - 0.002, r + 0.002, 128);
      ringGeo.rotateX(-Math.PI / 2);
      this.dynamicGroup.add(
        new Mesh(
          ringGeo,
          new MeshBasicMaterial({
            color: gridColor,
            side: DoubleSide,
            transparent: true,
            opacity: data.isDark ? 0.22 : 0.34,
          }),
        ),
      );
    }

    if (data.mission === "cannonball") {
      this.buildCannonballScene(data, { goldColor, cyanColor, vermilionColor });
    } else if (data.mission === "hohmann") {
      this.buildHohmannScene(data, { goldColor, cyanColor, vermilionColor });
    } else {
      this.buildEkfScene(data, { goldColor, cyanColor, vermilionColor });
    }

    this.animProgress = 0;
    this.requestRender();
  }

  private buildCannonballScene(
    data: StageSceneUpdate,
    colors: { goldColor: number; cyanColor: number; vermilionColor: number },
  ): void {
    const scale = 1.0 / EKF_UNIT_KM;
    const earthRadiusUnit = EARTH.radiusKm * scale;
    this.addPhotorealisticEarth(earthRadiusUnit, data.isDark, false);

    const states = data.cannonballStates;
    if (!states || states.length < 8) return;

    const count = states.length / 4;
    const curvePts: Vector3[] = [];
    const tickPositions: number[] = [];
    const pathArr = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    let minS = Infinity;
    let maxS = 0;

    for (let i = 0; i < count; i++) {
      const b = i * 4;
      const x = states[b] * scale;
      const z = -states[b + 1] * scale;
      const y = 0.01;
      const spd = Math.hypot(states[b + 2], states[b + 3]);
      speeds[i] = spd;
      if (spd < minS) minS = spd;
      if (spd > maxS) maxS = spd;

      pathArr[i * 3] = x;
      pathArr[i * 3 + 1] = y;
      pathArr[i * 3 + 2] = z;

      if (i % 3 === 0 || i === count - 1) curvePts.push(new Vector3(x, y, z));
      if (i % Math.max(1, Math.floor(count / 14)) === 0) tickPositions.push(x, y, z);
    }

    const lineCol =
      data.cannonballOutcome === "suborbital"
        ? colors.vermilionColor
        : data.cannonballOutcome === "escape"
          ? colors.goldColor
          : colors.cyanColor;

    if (curvePts.length >= 2) {
      this.dynamicGroup.add(
        new Mesh(
          new TubeGeometry(new CatmullRomCurve3(curvePts, false), 140, 0.011, 6, false),
          new MeshBasicMaterial({ color: lineCol, transparent: true, opacity: 0.92 }),
        ),
      );
    }
    if (tickPositions.length > 0) {
      const tGeo = new BufferGeometry();
      tGeo.setAttribute("position", new BufferAttribute(new Float32Array(tickPositions), 3));
      this.dynamicGroup.add(
        new Points(tGeo, new PointsMaterial({ color: colors.goldColor, size: 0.048 })),
      );
    }

    this.animPath = pathArr;
    this.animSpeeds = speeds;
    this.animSpeedMin = Number.isFinite(minS) ? minS : 0;
    this.animSpeedSpan = Math.max(1e-6, maxS - this.animSpeedMin);
    this.spawnSpacecraft(lineCol, 0.62);

    this.staticAnchors = [
      {
        x: pathArr[0],
        y: 0.14,
        z: pathArr[2],
        text: `Launch ${(data.cannonballSpeedKmS ?? 7.7).toFixed(2)} km/s`,
        accent: "gold",
      },
    ];
  }

  private buildHohmannScene(
    data: StageSceneUpdate,
    colors: { goldColor: number; cyanColor: number; vermilionColor: number },
  ): void {
    const scale = 1.0 / AU_KM;
    const r1Unit = data.r1Km * scale;
    const r2Unit = data.r2Km * scale;

    // 1. Photorealistic Solar Photosphere + Fresnel corona
    const sunMat = new MeshBasicNodeMaterial();
    if (this.assets.sunTex) {
      const scrollUv = TSL.uv().add(TSL.vec2(TSL.time.mul(0.015), 0.0));
      const photosphere = TSL.texture(this.assets.sunTex, scrollUv);
      const limb = TSL.clamp(TSL.normalView.dot(TSL.positionViewDirection), 0.2, 1.0);
      sunMat.colorNode = photosphere.mul(limb.pow(0.45).mul(1.8));
    } else {
      const plasmaWave = TSL.sin(TSL.positionLocal.x.mul(24.0).add(TSL.time.mul(2.1)))
        .mul(0.28)
        .add(1.35);
      sunMat.colorNode = TSL.color(colors.goldColor).mul(plasmaWave);
    }
    this.dynamicGroup.add(new Mesh(new SphereGeometry(0.125, 42, 32), sunMat));

    for (const [coronaRadius, power, alpha] of [
      [0.19, 2.2, data.isDark ? 0.85 : 0.42],
      [0.31, 3.3, data.isDark ? 0.46 : 0.18],
    ] as const) {
      const coronaMat = new MeshBasicNodeMaterial();
      const fresnel = TSL.float(1.0).sub(TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)));
      coronaMat.colorNode = TSL.color(colors.goldColor);
      coronaMat.opacityNode = TSL.pow(fresnel, power).mul(alpha);
      coronaMat.transparent = true;
      coronaMat.depthWrite = false;
      coronaMat.blending = AdditiveBlending;
      coronaMat.side = DoubleSide;
      this.dynamicGroup.add(new Mesh(new SphereGeometry(coronaRadius, 32, 24), coronaMat));
    }

    // 2. Orbital rings seated on the -GM/r well
    for (const [radius, col] of [
      [r1Unit, colors.cyanColor],
      [r2Unit, colors.vermilionColor],
    ] as const) {
      const yLevel = data.showGravityWell ? wellHeight(radius) : 0;
      const pts: Vector3[] = [];
      for (let i = 0; i < 64; i++) {
        const th = (i / 64) * Math.PI * 2;
        pts.push(new Vector3(radius * Math.cos(th), yLevel, -radius * Math.sin(th)));
      }
      const orbitTube = new Mesh(
        new TubeGeometry(new CatmullRomCurve3(pts, true), 128, 0.0085, 6, true),
        new MeshBasicMaterial({ color: col, transparent: true, opacity: 0.84 }),
      );
      this.dynamicGroup.add(orbitTube);
    }

    // 3. Sculpted -GM/r equipotential isoline gravity funnel
    if (data.showGravityWell) {
      const planeGeo = new PlaneGeometry(6.4, 6.4, 80, 80);
      planeGeo.rotateX(-Math.PI / 2);
      const pos = planeGeo.attributes.position as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, wellHeight(Math.hypot(vx, vz)));
      }
      planeGeo.computeVertexNormals();

      const funnelMat = new MeshBasicNodeMaterial();
      const isoPhase = TSL.fract(TSL.positionLocal.y.mul(14.0));
      const isoGlow = TSL.smoothstep(0.08, 0.0, TSL.abs(isoPhase.sub(0.5)));
      const radialDist = TSL.positionLocal.x
        .mul(TSL.positionLocal.x)
        .add(TSL.positionLocal.z.mul(TSL.positionLocal.z))
        .sqrt();
      const outerFade = TSL.float(1.0).sub(TSL.smoothstep(1.3, 3.05, radialDist));
      const goldWeight = TSL.clamp(TSL.float(1.0).sub(radialDist.sub(0.25).div(1.7)), 0.0, 1.0);
      funnelMat.colorNode = TSL.mix(
        TSL.color(data.isDark ? 0x3b679e : 0x5c7296),
        TSL.color(colors.goldColor),
        goldWeight,
      );
      funnelMat.opacityNode = isoGlow
        .mul(0.75)
        .add(0.06)
        .mul(outerFade)
        .mul(data.isDark ? 0.62 : 0.4);
      funnelMat.transparent = true;
      funnelMat.depthWrite = false;
      funnelMat.side = DoubleSide;
      this.dynamicGroup.add(new Mesh(planeGeo, funnelMat));
    }

    // 4. Hohmann transfer curve + Blender spacecraft
    if (data.transferStates && data.transferStates.length >= 8) {
      const count = data.transferStates.length / 4;
      const curvePts: Vector3[] = [];
      const tickPositions: number[] = [];
      const pathArr = new Float32Array(count * 3);
      const speeds = new Float32Array(count);
      let minS = Infinity;
      let maxS = 0;

      for (let i = 0; i < count; i++) {
        const b = i * 4;
        const x = data.transferStates[b] * scale;
        const z = -data.transferStates[b + 1] * scale;
        const y = data.showGravityWell ? wellHeight(Math.hypot(x, z)) + 0.01 : 0.01;
        const spd = Math.hypot(data.transferStates[b + 2], data.transferStates[b + 3]);
        speeds[i] = spd;
        if (spd < minS) minS = spd;
        if (spd > maxS) maxS = spd;

        pathArr[i * 3] = x;
        pathArr[i * 3 + 1] = y;
        pathArr[i * 3 + 2] = z;

        if (i % 3 === 0 || i === count - 1) curvePts.push(new Vector3(x, y, z));
        if (i % Math.max(1, Math.floor(count / 14)) === 0) tickPositions.push(x, y, z);
      }

      if (curvePts.length >= 2) {
        this.dynamicGroup.add(
          new Mesh(
            new TubeGeometry(new CatmullRomCurve3(curvePts, false), 120, 0.0125, 6, false),
            new MeshBasicMaterial({ color: colors.goldColor }),
          ),
        );
      }
      if (tickPositions.length > 0) {
        const ticksGeo = new BufferGeometry();
        ticksGeo.setAttribute("position", new BufferAttribute(new Float32Array(tickPositions), 3));
        this.dynamicGroup.add(
          new Points(ticksGeo, new PointsMaterial({ color: colors.goldColor, size: 0.064 })),
        );
      }

      this.animPath = pathArr;
      this.animSpeeds = speeds;
      this.animSpeedMin = Number.isFinite(minS) ? minS : 0;
      this.animSpeedSpan = Math.max(1e-6, maxS - this.animSpeedMin);
      this.spawnSpacecraft(colors.cyanColor, 0.56);
    }

    // 5. Textured Earth and Mars nodes seated on their orbits
    const earthY = data.showGravityWell ? wellHeight(r1Unit) : 0;
    const marsY = data.showGravityWell ? wellHeight(r2Unit) : 0;

    const earthNode = new Mesh(
      new SphereGeometry(0.072, 48, 32),
      new MeshStandardMaterial({
        map: this.assets.earthDayTex ?? undefined,
        normalMap: this.assets.earthNormalTex ?? undefined,
        color: this.assets.earthDayTex ? 0xffffff : colors.cyanColor,
        roughness: 0.42,
      }),
    );
    earthNode.position.set(r1Unit, earthY, 0);

    const marsNode = new Mesh(
      new SphereGeometry(0.06, 48, 32),
      new MeshStandardMaterial({
        map: this.assets.marsTex ?? undefined,
        color: this.assets.marsTex ? 0xffffff : colors.vermilionColor,
        roughness: 0.78,
      }),
    );
    marsNode.position.set(-r2Unit, marsY, 0);
    const marsAtmoMat = new MeshBasicNodeMaterial();
    const marsFres = TSL.float(1.0).sub(TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)));
    marsAtmoMat.colorNode = TSL.color(0xe88b5a);
    marsAtmoMat.opacityNode = TSL.pow(marsFres, 2.6).mul(data.isDark ? 0.72 : 0.35);
    marsAtmoMat.transparent = true;
    marsAtmoMat.depthWrite = false;
    marsAtmoMat.blending = AdditiveBlending;
    const marsAtmo = new Mesh(new SphereGeometry(0.066, 32, 24), marsAtmoMat);
    marsAtmo.position.copy(marsNode.position);
    this.dynamicGroup.add(marsAtmo);

    const burn1Halo = new Mesh(
      new RingGeometry(0.085, 0.11, 32),
      new MeshBasicMaterial({
        color: colors.goldColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    burn1Halo.rotation.x = -Math.PI / 2;
    burn1Halo.position.set(r1Unit, earthY + 0.01, 0);

    const burn2Halo = new Mesh(
      new RingGeometry(0.075, 0.1, 32),
      new MeshBasicMaterial({
        color: colors.vermilionColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    burn2Halo.rotation.x = -Math.PI / 2;
    burn2Halo.position.set(-r2Unit, marsY + 0.01, 0);

    this.dynamicGroup.add(earthNode, burn1Halo, marsNode, burn2Halo);

    this.staticAnchors = [
      { x: 0, y: 0.24, z: 0, text: "Sun", accent: "gold" },
      {
        x: r1Unit,
        y: earthY + 0.16,
        z: 0,
        text: `Earth ${(data.r1Km / AU_KM).toFixed(2)} AU`,
        accent: "cyan",
      },
      {
        x: -r2Unit,
        y: marsY + 0.16,
        z: 0,
        text: `Target ${(data.r2Km / AU_KM).toFixed(2)} AU`,
        accent: "vermilion",
      },
    ];
  }

  private buildEkfScene(
    data: StageSceneUpdate,
    colors: { goldColor: number; cyanColor: number; vermilionColor: number },
  ): void {
    const scale = 1.0 / EKF_UNIT_KM;
    const earthRadiusUnit = EARTH.radiusKm * scale;
    this.addPhotorealisticEarth(earthRadiusUnit, data.isDark, true);

    const stationDot = new Mesh(
      new SphereGeometry(0.032, 14, 10),
      new MeshStandardMaterial({
        color: colors.goldColor,
        emissive: colors.goldColor,
        emissiveIntensity: 1.0,
      }),
    );
    stationDot.position.set(0, 0.02, -earthRadiusUnit);
    this.stationDotMesh = stationDot;
    this.craftGroup.add(stationDot);

    if (data.truthStates && data.rawXY && data.estStates) {
      const count = data.truthStates.length / 4;
      const truthPts: Vector3[] = [];
      const truthPos = new Float32Array(count * 3);
      const rawVisiblePts: number[] = [];
      const rawPos = new Float32Array(count * 3);
      const stationPos = new Float32Array(count * 3);
      const hasMeas = data.hasMeasurement
        ? new Uint8Array(data.hasMeasurement)
        : new Uint8Array(count).fill(1);
      const estPos = new Float32Array(count * 3);
      const estCurvePts: Vector3[] = [];
      const speeds = new Float32Array(count);
      let minS = Infinity;
      let maxS = 0;

      for (let i = 0; i < count; i++) {
        const b4 = i * 4;
        const b2 = i * 2;
        const tx = data.truthStates[b4] * scale;
        const tz = -data.truthStates[b4 + 1] * scale;
        truthPos[i * 3] = tx;
        truthPos[i * 3 + 1] = 0.01;
        truthPos[i * 3 + 2] = tz;
        if (i % 4 === 0 || i === count - 1) truthPts.push(new Vector3(tx, 0.01, tz));

        if (data.stationXY) {
          stationPos[i * 3] = data.stationXY[b2] * scale;
          stationPos[i * 3 + 1] = 0.02;
          stationPos[i * 3 + 2] = -data.stationXY[b2 + 1] * scale;
        } else {
          stationPos[i * 3] = 0;
          stationPos[i * 3 + 1] = 0.02;
          stationPos[i * 3 + 2] = -earthRadiusUnit;
        }

        const rx = data.rawXY[b2] * scale;
        const rz = -data.rawXY[b2 + 1] * scale;
        const visible = hasMeas[i] === 1 && Number.isFinite(rx) && Number.isFinite(rz);
        rawPos[i * 3] = visible ? rx : stationPos[i * 3];
        rawPos[i * 3 + 1] = 0.008;
        rawPos[i * 3 + 2] = visible ? rz : stationPos[i * 3 + 2];
        if (visible) rawVisiblePts.push(rx, 0.008, rz);

        const ex = data.estStates[b4] * scale;
        const ez = -data.estStates[b4 + 1] * scale;
        estPos[i * 3] = ex;
        estPos[i * 3 + 1] = 0.012;
        estPos[i * 3 + 2] = ez;
        if (i % 4 === 0 || i === count - 1) estCurvePts.push(new Vector3(ex, 0.012, ez));

        const spd = Math.hypot(data.estStates[b4 + 2], data.estStates[b4 + 3]);
        speeds[i] = spd;
        if (spd < minS) minS = spd;
        if (spd > maxS) maxS = spd;
      }

      if (truthPts.length >= 2) {
        this.dynamicGroup.add(
          new Line(
            new BufferGeometry().setFromPoints(truthPts),
            new LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.5 }),
          ),
        );
      }
      if (rawVisiblePts.length > 0) {
        const rawGeo = new BufferGeometry();
        rawGeo.setAttribute("position", new BufferAttribute(new Float32Array(rawVisiblePts), 3));
        this.dynamicGroup.add(
          new Points(
            rawGeo,
            new PointsMaterial({
              color: colors.goldColor,
              size: 0.032,
              transparent: true,
              opacity: 0.72,
            }),
          ),
        );
      }

      const neesAlert = (data.meanNees ?? 4.0) > 10.0;
      const trackCol = neesAlert ? colors.vermilionColor : colors.cyanColor;

      if (estCurvePts.length >= 2) {
        this.dynamicGroup.add(
          new Mesh(
            new TubeGeometry(new CatmullRomCurve3(estCurvePts, false), 140, 0.0095, 6, false),
            new MeshBasicMaterial({ color: trackCol, transparent: true, opacity: 0.92 }),
          ),
        );
      }

      const beamPositions = new Float32Array([
        stationPos[0],
        stationPos[1],
        stationPos[2],
        rawPos[0],
        rawPos[1],
        rawPos[2],
      ]);
      const beamGeo = new BufferGeometry();
      beamGeo.setAttribute("position", new BufferAttribute(beamPositions, 3));
      this.radarBeamLine = new Line(
        beamGeo,
        new LineBasicMaterial({ color: colors.goldColor, transparent: true, opacity: 0.88 }),
      );
      this.radarBeamPositions = beamPositions;
      this.craftGroup.add(this.radarBeamLine);

      const truthDot = new Mesh(
        new SphereGeometry(0.022, 12, 10),
        new MeshBasicMaterial({ color: 0xf8fafc }),
      );
      truthDot.position.set(truthPos[0], truthPos[1], truthPos[2]);
      this.truthDotMesh = truthDot;
      this.craftGroup.add(truthDot);

      const discGroup = new Group();
      const fillGeo = new CircleGeometry(1.0, 48);
      fillGeo.rotateX(-Math.PI / 2);
      const fillMat = new MeshBasicMaterial({
        color: trackCol,
        transparent: true,
        opacity: neesAlert ? 0.34 : 0.2,
        side: DoubleSide,
        depthWrite: false,
      });
      const rimGeo = new RingGeometry(0.92, 1.0, 48);
      rimGeo.rotateX(-Math.PI / 2);
      const rimMat = new MeshBasicMaterial({
        color: trackCol,
        transparent: true,
        opacity: 0.95,
        side: DoubleSide,
      });
      discGroup.add(new Mesh(fillGeo, fillMat), new Mesh(rimGeo, rimMat));
      this.covDiscGroup = discGroup;
      this.craftGroup.add(discGroup);

      this.animPath = estPos;
      this.animTruthPos = truthPos;
      this.animRawPos = rawPos;
      this.animStationPos = stationPos;
      this.animHasMeas = hasMeas;
      this.animSpeeds = speeds;
      this.animSpeedMin = Number.isFinite(minS) ? minS : 0;
      this.animSpeedSpan = Math.max(1e-6, maxS - this.animSpeedMin);
      this.animCov = data.covEllipses ? new Float32Array(data.covEllipses) : null;
      this.spawnSpacecraft(trackCol, 0.54);
    }
  }

  private spawnSpacecraft(color: number, targetSpan: number): void {
    const group = new Group();
    if (this.assets.spacecraftTemplate) {
      const model = this.assets.spacecraftTemplate.clone(true);
      // NASA MRO CAD spans 13.18 native units; normalize smoothly to target world span
      model.scale.setScalar(targetSpan / 13.18);
      group.add(model);
    } else {
      const core = new Mesh(
        new SphereGeometry(0.036, 16, 12),
        new MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.95,
          roughness: 0.25,
        }),
      );
      group.add(core);
    }
    const beaconHalo = new Mesh(
      new SphereGeometry(0.032, 16, 12),
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.14,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(beaconHalo);
    this.craftMesh = group;
    this.craftGroup.add(group);
  }

  private drawHudOverlay(
    craftSpeedKmS: number | null,
    craftX: number,
    craftY: number,
    craftZ: number,
    hasCraft: boolean,
  ): void {
    const ctx = this.hudCtx;
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = this.hudCanvas.clientWidth;
    const cssH = this.hudCanvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (!this.showHudLabels) return;

    ctx.font = '500 11px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
    ctx.textBaseline = "middle";

    const accentHex = {
      gold: this.currentIsDark ? "#ffb84d" : "#9a5700",
      cyan: this.currentIsDark ? "#5ef2e6" : "#0b7b72",
      vermilion: this.currentIsDark ? "#ff685c" : "#b91c1c",
      neutral: this.currentIsDark ? "#cbd5e1" : "#334155",
    };

    const drawPill = (
      wx: number,
      wy: number,
      wz: number,
      text: string,
      accent: keyof typeof accentHex,
      offsetY = -12,
    ) => {
      this.scratchProj.set(wx, wy, wz).project(this.camera);
      if (this.scratchProj.z >= 1 || this.scratchProj.z < -1) return;
      const sx = (this.scratchProj.x * 0.5 + 0.5) * cssW;
      const sy = (-this.scratchProj.y * 0.5 + 0.5) * cssH + offsetY;
      if (sy < 54 || sy > cssH - 42) return;

      const padX = 7;
      const tw = ctx.measureText(text).width + padX * 2;
      const h = 20;
      const safeLeft = cssW > 860 && this.targetPan < -0.15 ? 470 : 18;
      const clampedX = Math.max(safeLeft + tw * 0.5, Math.min(cssW - 18 - tw * 0.5, sx));

      ctx.fillStyle = this.currentIsDark ? "rgba(4, 7, 16, 0.8)" : "rgba(255, 255, 255, 0.88)";
      ctx.strokeStyle = accentHex[accent];
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(clampedX - tw * 0.5, sy - h * 0.5, tw, h, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = this.currentIsDark ? "#f1f5f9" : "#0f172a";
      ctx.textAlign = "center";
      ctx.fillText(text, clampedX, sy + 0.5);
    };

    for (const anchor of this.staticAnchors) {
      drawPill(anchor.x, anchor.y, anchor.z, anchor.text, anchor.accent, -10);
    }

    if (this.currentMission === "ekf" && this.stationDotMesh) {
      drawPill(
        this.stationDotMesh.position.x,
        this.stationDotMesh.position.y + 0.1,
        this.stationDotMesh.position.z,
        this.currentHasMeasurement ? "Surface Radar" : "Surface Radar (Blackout)",
        "gold",
        -10,
      );
    }

    if (hasCraft) {
      if (this.currentMission === "cannonball" && craftSpeedKmS !== null) {
        const tag =
          this.currentCannonOutcome === "suborbital"
            ? `Suborbital (${craftSpeedKmS.toFixed(1)} km/s)`
            : this.currentCannonOutcome === "escape"
              ? `Escape (${craftSpeedKmS.toFixed(1)} km/s)`
              : `Orbiting (${craftSpeedKmS.toFixed(1)} km/s)`;
        drawPill(
          craftX,
          craftY,
          craftZ,
          tag,
          this.currentCannonOutcome === "suborbital" ? "vermilion" : "cyan",
          -18,
        );
      } else if (this.currentMission === "hohmann" && craftSpeedKmS !== null) {
        drawPill(craftX, craftY, craftZ, `Craft ${craftSpeedKmS.toFixed(1)} km/s`, "cyan", -16);
      } else if (this.currentMission === "ekf") {
        const tag =
          this.currentMeanNees > 10
            ? `Divergent 3-sigma (NEES ${this.currentMeanNees.toFixed(1)})`
            : this.currentHasMeasurement
              ? "3-sigma Uncertainty Ellipse"
              : "Predict Only (Blackout)";
        drawPill(
          craftX,
          craftY,
          craftZ,
          tag,
          this.currentMeanNees > 10 ? "vermilion" : this.currentHasMeasurement ? "cyan" : "gold",
          -18,
        );
      }
    }
  }

  private requestRender(): void {
    if (this.disposed) return;
    this.needsRender = true;
    if (this.rafId === 0 && !this.paused && this.isVisible) {
      this.rafId = window.requestAnimationFrame(this.onAnimationFrame);
    }
  }

  private startLoop(): void {
    this.requestRender();
  }

  private readonly onAnimationFrame = (now: number): void => {
    this.rafId = 0;
    if (this.disposed) return;

    if (this.paused || !this.isVisible) {
      this.lastTimestamp = 0;
      return;
    }

    const reduced = this.reduceMotionQuery.matches;
    this.needsRender = false;
    const dt = this.lastTimestamp > 0 ? Math.min(0.05, (now - this.lastTimestamp) / 1000) : 0.016;
    this.lastTimestamp = now;

    if (!reduced) {
      this.starPoints.rotation.y += dt * 0.006;
      if (this.cloudShellMesh) this.cloudShellMesh.rotation.y += dt * 0.014;
    }
    this.updateCameraTransform(reduced ? 1.0 : 1.0 - Math.exp(-4.5 * dt));

    let speedKmS: number | null = null;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let hasCraft = false;

    if (this.animPath && this.craftMesh) {
      const count = this.animPath.length / 3;
      if (count > 1) {
        this.animProgress = reduced ? 0.28 : (this.animProgress + dt * 0.14) % 1.0;
        const idx = Math.min(count - 1, Math.floor(this.animProgress * count));
        const b = idx * 3;
        cx = this.animPath[b];
        cy = this.animPath[b + 1];
        cz = this.animPath[b + 2];
        this.craftMesh.position.set(cx, cy, cz);

        // Align sculpted spacecraft along flight tangent
        const nxtIdx = Math.min(count - 1, idx + 1);
        const prevIdx = Math.max(0, idx - 1);
        const dx = this.animPath[nxtIdx * 3] - this.animPath[prevIdx * 3];
        const dy = this.animPath[nxtIdx * 3 + 1] - this.animPath[prevIdx * 3 + 1];
        const dz = this.animPath[nxtIdx * 3 + 2] - this.animPath[prevIdx * 3 + 2];
        if (Math.hypot(dx, dy, dz) > 1e-6) {
          this.scratchLookAt.set(cx + dx, cy + dy, cz + dz);
          this.craftMesh.lookAt(this.scratchLookAt);
        }
        hasCraft = true;

        if (this.truthDotMesh && this.animTruthPos) {
          this.truthDotMesh.position.set(
            this.animTruthPos[b],
            this.animTruthPos[b + 1],
            this.animTruthPos[b + 2],
          );
        }
        if (this.stationDotMesh && this.animStationPos) {
          this.stationDotMesh.position.set(
            this.animStationPos[b],
            this.animStationPos[b + 1],
            this.animStationPos[b + 2],
          );
        }

        const hasMeas = this.animHasMeas ? this.animHasMeas[idx] === 1 : true;
        this.currentHasMeasurement = hasMeas;

        if (this.animSpeeds) {
          speedKmS = this.animSpeeds[idx];
          this.onSpeedSample?.((speedKmS - this.animSpeedMin) / this.animSpeedSpan);
        }

        if (
          this.radarBeamLine &&
          this.radarBeamPositions &&
          this.animRawPos &&
          this.animStationPos
        ) {
          this.radarBeamLine.visible = hasMeas;
          if (hasMeas) {
            this.radarBeamPositions[0] = this.animStationPos[b];
            this.radarBeamPositions[1] = this.animStationPos[b + 1];
            this.radarBeamPositions[2] = this.animStationPos[b + 2];
            this.radarBeamPositions[3] = this.animRawPos[b];
            this.radarBeamPositions[4] = this.animRawPos[b + 1];
            this.radarBeamPositions[5] = this.animRawPos[b + 2];
            const beamAttr = this.radarBeamLine.geometry.getAttribute(
              "position",
            ) as BufferAttribute;
            beamAttr.needsUpdate = true;
          }
        }

        if (this.covDiscGroup && this.animCov) {
          const scale = (1.0 / EKF_UNIT_KM) * 18.0;
          const a = Math.max(0.004, this.animCov[b] * scale);
          const bAxis = Math.max(0.004, this.animCov[b + 1] * scale);
          const ang = this.animCov[b + 2];
          this.covDiscGroup.position.set(cx, cy + 0.015, cz);
          this.covDiscGroup.rotation.y = ang;
          this.covDiscGroup.scale.set(a, 1, bAxis);
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.drawHudOverlay(speedKmS, cx, cy, cz, hasCraft);

    // Render continuously when motion is enabled; in reduced-motion mode, stay idle until state changes.
    if ((!reduced || this.needsRender) && this.rafId === 0) {
      this.rafId = window.requestAnimationFrame(this.onAnimationFrame);
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.cleanupListeners();
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    disposeGroupContents(this.worldGroup);
    this.assets.earthDayTex?.dispose();
    this.assets.earthNightTex?.dispose();
    this.assets.earthNormalTex?.dispose();
    this.assets.earthSpecularTex?.dispose();
    this.assets.earthCloudsTex?.dispose();
    this.assets.marsTex?.dispose();
    this.assets.sunTex?.dispose();
    this.assets.skyTex?.dispose();
    this.envRenderTarget?.dispose?.();
    // WebGPURenderer.dispose() is async; ignore late teardown rejections on unmount.
    void this.renderer.dispose().catch(() => {});
    if (this.renderer.domElement.parentNode === this.host) {
      this.host.removeChild(this.renderer.domElement);
    }
    if (this.hudCanvas.parentNode) {
      this.hudCanvas.parentNode.removeChild(this.hudCanvas);
    }
  }
}
