import * as TSL from "three/tsl";
import {
  AdditiveBlending,
  AgXToneMapping,
  AmbientLight,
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
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  WebGPURenderer,
  WireframeGeometry,
} from "three/webgpu";
import { EARTH } from "../physics/orbits";

export type StageMission = "hohmann" | "ekf";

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
  const starCount = 3000;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new Color(0x9ec0ff), // O/B blue-white
    new Color(0xf4f7ff), // A crisp white
    new Color(0xffe9c7), // G warm cream
    new Color(0xffc996), // K amber giant
  ];

  for (let i = 0; i < starCount; i++) {
    const t = (i + 0.5) / starCount;
    const phi = Math.acos(1 - 2 * t);
    const theta = i * 2.399963229728653;
    const radius = 22 + ((i * 41) % 100) * 0.24;
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const brightness = 0.42 + (((i * 61) % 100) / 100) * 0.58;
    colors[i * 3] = c.r * brightness;
    colors[i * 3 + 1] = c.g * brightness;
    colors[i * 3 + 2] = c.b * brightness;
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const mat = new PointsMaterial({
    size: 0.085,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    sizeAttenuation: true,
  });
  return new Points(geo, mat);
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

  private craftMesh: Group | null = null;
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
  private currentIsDark = true;
  private currentMeanNees = 4.0;
  private currentHasMeasurement = true;
  private showHudLabels = true;
  private staticAnchors: StaticHudAnchor[] = [];

  private readonly scratchProj = new Vector3();

  private readonly onSpeedSample?: (normSpeed: number) => void;

  private rafId = 0;
  private disposed = false;
  private paused = false;
  private isVisible = true;
  private animProgress = 0;
  private lastTimestamp = 0;

  // Smoothly damped spherical camera choreography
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
    onSpeedSample?: (normSpeed: number) => void,
  ) {
    this.host = host;
    this.renderer = renderer;
    this.hudCanvas = hudCanvas;
    this.hudCtx = hudCanvas.getContext("2d");
    this.onSpeedSample = onSpeedSample;

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(40, 1, 0.05, 120);
    this.worldGroup = new Group();
    this.dynamicGroup = new Group();
    this.craftGroup = new Group();
    this.starPoints = buildDeepSpaceStarfield();

    this.scene.add(this.worldGroup);
    this.worldGroup.add(this.starPoints);
    this.worldGroup.add(this.dynamicGroup);
    this.worldGroup.add(this.craftGroup);

    const ambient = new AmbientLight(0xdbeafe, 0.52);
    const keyLight = new DirectionalLight(0xfff1d6, 2.1);
    keyLight.position.set(5, 8, 6);
    const rimLight = new DirectionalLight(0x38e8d6, 0.95);
    rimLight.position.set(-5, 3, -6);
    this.scene.add(ambient, keyLight, rimLight);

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
    renderer.toneMappingExposure = 1.1;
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

    await renderer.init();

    const controller = new OrbitsStageController(host, renderer, hudCanvas, onSpeedSample);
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
    };

    const onPointerUp = (ev: PointerEvent) => {
      this.isDragging = false;
      if (dom.hasPointerCapture(ev.pointerId)) {
        dom.releasePointerCapture(ev.pointerId);
      }
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      this.targetRadius = Math.min(11.0, Math.max(1.8, this.targetRadius + ev.deltaY * 0.0025));
    };

    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });

    this.resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || this.disposed) return;
      const w = Math.max(entry.contentRect.width, 1);
      const h = Math.max(entry.contentRect.height, 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this.hudCanvas.width = Math.round(w * dpr);
      this.hudCanvas.height = Math.round(h * dpr);
    });
    this.resizeObserver.observe(this.host);

    this.intersectionObserver = new IntersectionObserver((entries) => {
      this.isVisible = entries[0]?.isIntersecting ?? true;
    });
    this.intersectionObserver.observe(this.host);

    const onVis = () => {
      this.paused = document.hidden;
    };
    document.addEventListener("visibilitychange", onVis);

    this.cleanupListeners = () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerUp);
      dom.removeEventListener("wheel", onWheel);
      document.removeEventListener("visibilitychange", onVis);
    };
  }

  private cleanupListeners: () => void = () => {};

  private updateCameraTransform(alpha: number): void {
    this.currentAzimuth += (this.targetAzimuth - this.currentAzimuth) * alpha;
    this.currentPolar += (this.targetPolar - this.currentPolar) * alpha;
    this.currentRadius += (this.targetRadius - this.currentRadius) * alpha;
    this.currentPan += (this.targetPan - this.currentPan) * alpha;

    const cssW = this.hudCanvas.clientWidth || this.host.clientWidth;
    const shift = cssW > 860 ? this.currentPan : 0;
    const rx = Math.sin(this.currentAzimuth) * shift;
    const rz = -Math.cos(this.currentAzimuth) * shift;

    const sinP = Math.sin(this.currentPolar);
    this.camera.position.set(
      rx + this.currentRadius * sinP * Math.cos(this.currentAzimuth),
      this.currentRadius * Math.cos(this.currentPolar),
      rz + this.currentRadius * sinP * Math.sin(this.currentAzimuth),
    );
    this.camera.lookAt(rx, 0, rz);
  }

  updateScene(data: StageSceneUpdate): void {
    if (this.disposed) return;
    disposeGroupContents(this.dynamicGroup);
    disposeGroupContents(this.craftGroup);
    this.craftMesh = null;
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
    this.currentIsDark = data.isDark;
    this.currentMeanNees = data.meanNees ?? 4.0;
    this.currentHasMeasurement = true;
    this.showHudLabels = data.showHudLabels ?? true;
    this.starPoints.visible = data.isDark;

    const gridColor = data.isDark ? 0x20314d : 0xbcc6d4;
    const goldColor = data.isDark ? 0xffb84d : 0xb56d0b;
    const cyanColor = data.isDark ? 0x5ef2e6 : 0x0b7b72;
    const vermilionColor = data.isDark ? 0xff4d5a : 0xc92b1d;

    this.scene.background = null;

    for (const r of [0.8, 1.5, 2.2, 3.0]) {
      const ringGeo = new RingGeometry(r - 0.002, r + 0.002, 128);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new MeshBasicMaterial({
        color: gridColor,
        side: DoubleSide,
        transparent: true,
        opacity: data.isDark ? 0.25 : 0.35,
      });
      this.dynamicGroup.add(new Mesh(ringGeo, ringMat));
    }

    if (data.mission === "hohmann") {
      this.buildHohmannScene(data, { goldColor, cyanColor, vermilionColor, gridColor });
    } else {
      this.buildEkfScene(data, { goldColor, cyanColor, vermilionColor });
    }

    this.animProgress = 0;
  }

  private buildHohmannScene(
    data: StageSceneUpdate,
    colors: {
      goldColor: number;
      cyanColor: number;
      vermilionColor: number;
      gridColor: number;
    },
  ): void {
    const scale = 1.0 / AU_KM;
    const r1Unit = data.r1Km * scale;
    const r2Unit = data.r2Km * scale;

    // 1. Multi-frequency TSL solar plasma surface + dual volumetric Fresnel corona shells
    const sunMat = new MeshStandardNodeMaterial();
    const plasmaWave = TSL.sin(TSL.positionLocal.x.mul(24.0).add(TSL.time.mul(2.1)))
      .mul(TSL.cos(TSL.positionLocal.y.mul(19.0).sub(TSL.time.mul(1.7))))
      .mul(0.28)
      .add(1.42);
    sunMat.colorNode = TSL.color(colors.goldColor);
    sunMat.emissiveNode = TSL.color(colors.goldColor).mul(plasmaWave);
    sunMat.roughnessNode = TSL.float(0.28);
    this.dynamicGroup.add(new Mesh(new SphereGeometry(0.115, 36, 28), sunMat));

    for (const [coronaRadius, power, alpha] of [
      [0.185, 2.1, data.isDark ? 0.85 : 0.45],
      [0.295, 3.2, data.isDark ? 0.48 : 0.2],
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

    // 2. Luminous TubeGeometry orbital ribbons matched to equipotential depth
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
      const curve = new CatmullRomCurve3(pts, true);
      const orbitTube = new Mesh(
        new TubeGeometry(curve, 128, 0.0085, 6, true),
        new MeshBasicMaterial({ color: col, transparent: true, opacity: 0.86 }),
      );
      this.dynamicGroup.add(orbitTube);
    }

    // 3. Translucent sculpted -GM/r equipotential contour isoline funnel (TSL shader)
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

    // 4. Hohmann transfer tube + equal-time Kepler ticks (North-up Z = -y)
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
        const vx = data.transferStates[b + 2];
        const vy = data.transferStates[b + 3];
        const spd = Math.hypot(vx, vy);
        speeds[i] = spd;
        if (spd < minS) minS = spd;
        if (spd > maxS) maxS = spd;

        pathArr[i * 3] = x;
        pathArr[i * 3 + 1] = y;
        pathArr[i * 3 + 2] = z;

        if (i % 3 === 0 || i === count - 1) {
          curvePts.push(new Vector3(x, y, z));
        }
        if (i % Math.max(1, Math.floor(count / 14)) === 0) {
          tickPositions.push(x, y, z);
        }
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
          new Points(ticksGeo, new PointsMaterial({ color: colors.goldColor, size: 0.068 })),
        );
      }

      this.animPath = pathArr;
      this.animSpeeds = speeds;
      this.animSpeedMin = Number.isFinite(minS) ? minS : 0;
      this.animSpeedSpan = Math.max(1e-6, maxS - this.animSpeedMin);
      this.animCov = null;
      this.spawnSpacecraft(colors.cyanColor);
    }

    // 5. Departure & target planetary nodes seated on their equipotential orbits
    const earthY = data.showGravityWell ? wellHeight(r1Unit) : 0;
    const marsY = data.showGravityWell ? wellHeight(r2Unit) : 0;

    const earthDot = new Mesh(
      new SphereGeometry(0.052, 20, 16),
      new MeshStandardMaterial({
        color: colors.cyanColor,
        emissive: colors.cyanColor,
        emissiveIntensity: 0.55,
        roughness: 0.3,
      }),
    );
    earthDot.position.set(r1Unit, earthY, 0);

    const burn1Halo = new Mesh(
      new RingGeometry(0.07, 0.095, 32),
      new MeshBasicMaterial({
        color: colors.goldColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
    );
    burn1Halo.rotation.x = -Math.PI / 2;
    burn1Halo.position.set(r1Unit, earthY + 0.01, 0);

    const marsDot = new Mesh(
      new SphereGeometry(0.044, 20, 16),
      new MeshStandardMaterial({
        color: colors.vermilionColor,
        emissive: colors.vermilionColor,
        emissiveIntensity: 0.5,
        roughness: 0.4,
      }),
    );
    marsDot.position.set(-r2Unit, marsY, 0);

    const burn2Halo = new Mesh(
      new RingGeometry(0.064, 0.088, 32),
      new MeshBasicMaterial({
        color: colors.vermilionColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
    );
    burn2Halo.rotation.x = -Math.PI / 2;
    burn2Halo.position.set(-r2Unit, marsY + 0.01, 0);

    this.dynamicGroup.add(earthDot, burn1Halo, marsDot, burn2Halo);

    this.staticAnchors = [
      { x: 0, y: 0.22, z: 0, text: "Sun", accent: "gold" },
      {
        x: r1Unit,
        y: earthY + 0.16,
        z: 0,
        text: `Departure ${(data.r1Km / AU_KM).toFixed(2)} AU`,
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

    // 1. Procedural TSL Day/Night Shader Planet Earth (continents + sunlit limb + golden night lights)
    const earthMat = new MeshBasicNodeMaterial();
    const pLoc = TSL.positionLocal;
    const continentNoise = TSL.sin(pLoc.x.mul(7.2))
      .mul(TSL.cos(pLoc.z.mul(6.4)))
      .add(TSL.sin(pLoc.y.mul(8.6).add(pLoc.z.mul(4.5))).mul(0.55));
    const isLand = TSL.smoothstep(0.12, 0.38, continentNoise);
    const oceanCol = TSL.color(data.isDark ? 0x051428 : 0x103052);
    const landCol = TSL.color(data.isDark ? 0x113e4e : 0x1d5669);
    const surfaceCol = TSL.mix(oceanCol, landCol, isLand);

    const sunDir = TSL.vec3(0.75, 0.38, 0.54).normalize();
    const nDotL = TSL.dot(TSL.normalWorld, sunDir);
    const dayFactor = TSL.clamp(nDotL.add(0.18), 0.0, 1.0);
    const nightFactor = TSL.clamp(nDotL.negate().sub(0.05), 0.0, 1.0);
    const glintField = TSL.pow(
      TSL.clamp(
        TSL.sin(pLoc.x.mul(46.0))
          .mul(TSL.cos(pLoc.z.mul(43.0)))
          .mul(TSL.sin(pLoc.y.mul(39.0))),
        0.0,
        1.0,
      ),
      7.0,
    );
    const cityGlow = TSL.color(0xf5b942).mul(
      glintField
        .mul(isLand)
        .mul(nightFactor)
        .mul(data.isDark ? 1.8 : 0.45),
    );
    earthMat.colorNode = surfaceCol.mul(dayFactor.mul(0.95).add(0.22)).add(cityGlow);

    this.dynamicGroup.add(new Mesh(new SphereGeometry(earthRadiusUnit, 64, 48), earthMat));

    // Whisper-light latitude/longitude reference graticule
    const graticuleGeo = new WireframeGeometry(new SphereGeometry(earthRadiusUnit * 1.005, 18, 12));
    this.dynamicGroup.add(
      new LineSegments(
        graticuleGeo,
        new LineBasicMaterial({
          color: colors.cyanColor,
          transparent: true,
          opacity: data.isDark ? 0.14 : 0.12,
        }),
      ),
    );

    // 2. TSL Rayleigh Sapphire-Cyan Fresnel Atmospheric Halo
    const atmoMat = new MeshBasicNodeMaterial();
    const atmoFresnel = TSL.float(1.0).sub(TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)));
    atmoMat.colorNode = TSL.color(0x52c4ff);
    atmoMat.opacityNode = TSL.pow(atmoFresnel, 2.5).mul(data.isDark ? 0.98 : 0.58);
    atmoMat.transparent = true;
    atmoMat.depthWrite = false;
    atmoMat.blending = AdditiveBlending;
    this.dynamicGroup.add(new Mesh(new SphereGeometry(earthRadiusUnit * 1.065, 48, 32), atmoMat));

    // 3. Rotating equatorial topocentric radar station beacon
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
        if (visible) {
          rawVisiblePts.push(rx, 0.008, rz);
        }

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

      // Sweeping ground radar tracking beam (hidden during Earth-horizon blackout)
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
        new LineBasicMaterial({
          color: colors.goldColor,
          transparent: true,
          opacity: 0.88,
        }),
      );
      this.radarBeamPositions = beamPositions;
      this.craftGroup.add(this.radarBeamLine);

      // True spacecraft marker so divergence from shrunk overconfident 3-sigma ellipse is directly visible
      const truthDot = new Mesh(
        new SphereGeometry(0.022, 12, 10),
        new MeshBasicMaterial({ color: 0xf8fafc }),
      );
      truthDot.position.set(truthPos[0], truthPos[1], truthPos[2]);
      this.truthDotMesh = truthDot;
      this.craftGroup.add(truthDot);

      // Translucent filled 3-sigma uncertainty disc + crisp perimeter ring (18x magnified proportion)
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
      this.spawnSpacecraft(trackCol);

      this.staticAnchors = [];
    }
  }

  private spawnSpacecraft(color: number): void {
    const group = new Group();
    const core = new Mesh(
      new SphereGeometry(0.036, 16, 12),
      new MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.95,
        roughness: 0.25,
      }),
    );
    const halo = new Mesh(
      new SphereGeometry(0.075, 16, 12),
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.32,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(core, halo);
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
      if (this.currentMission === "hohmann" && craftSpeedKmS !== null) {
        drawPill(craftX, craftY, craftZ, `Craft ${craftSpeedKmS.toFixed(1)} km/s`, "cyan", -16);
      } else if (this.currentMission === "ekf") {
        const tag =
          this.currentMeanNees > 10
            ? `Divergent 3σ (NEES ${this.currentMeanNees.toFixed(1)})`
            : this.currentHasMeasurement
              ? "EKF 3σ Ellipse (18x)"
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

  private startLoop(): void {
    const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = window.requestAnimationFrame(tick);

      if (this.paused || !this.isVisible) {
        this.lastTimestamp = now;
        return;
      }

      const reduced = reduceMotionQuery.matches;
      const dt = this.lastTimestamp > 0 ? Math.min(0.05, (now - this.lastTimestamp) / 1000) : 0.016;
      this.lastTimestamp = now;

      if (!reduced) {
        this.starPoints.rotation.y += dt * 0.008;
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
            if (this.onSpeedSample) {
              this.onSpeedSample((speedKmS - this.animSpeedMin) / this.animSpeedSpan);
            }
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
            // Unclamped proportional 3-sigma Mahalanobis ellipse (18x visual scale so growth & sabotage are visible)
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
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    this.cleanupListeners();
    this.resizeObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    disposeGroupContents(this.worldGroup);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.host) {
      this.host.removeChild(this.renderer.domElement);
    }
    if (this.hudCanvas.parentNode) {
      this.hudCanvas.parentNode.removeChild(this.hudCanvas);
    }
  }
}
