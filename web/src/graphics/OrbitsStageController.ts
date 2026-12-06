import * as TSL from "three/tsl";
import {
  AdditiveBlending,
  AgXToneMapping,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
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
  Vector3,
  WebGPURenderer,
  WireframeGeometry,
} from "three/webgpu";
import { EARTH } from "../physics/orbits";

export type StageMission = "hohmann" | "ekf";

export interface StageSceneUpdate {
  readonly mission: StageMission;
  readonly isDark: boolean;
  readonly showGravityWell: boolean;
  readonly r1Km: number;
  readonly r2Km: number;
  readonly transferStates?: Float64Array;
  readonly truthStates?: Float64Array;
  readonly rawXY?: Float64Array;
  readonly estStates?: Float64Array;
  readonly covEllipses?: Float64Array;
  readonly meanNees?: number;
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
  const starCount = 2200;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new Color(0x9bb8ff), // O/B blue-white
    new Color(0xeef4ff), // A crisp white
    new Color(0xffe7c2), // G solar cream
    new Color(0xffc994), // K warm amber
  ];

  // Deterministic Fibonacci-jittered sphere for stable crisp star placement
  for (let i = 0; i < starCount; i++) {
    const t = (i + 0.5) / starCount;
    const phi = Math.acos(1 - 2 * t);
    const theta = i * 2.399963229728653;
    const radius = 18 + ((i * 37) % 100) * 0.18;
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const dim = 0.55 + (((i * 53) % 100) / 100) * 0.45;
    colors[i * 3] = c.r * dim;
    colors[i * 3 + 1] = c.g * dim;
    colors[i * 3 + 2] = c.b * dim;
  }

  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const mat = new PointsMaterial({
    size: 0.085,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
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
  private covEllipseLoop: Line | null = null;
  private covLoopPositions: Float32Array | null = null;
  private radarBeamLine: Line | null = null;
  private radarBeamPositions: Float32Array | null = null;
  private animPath: Float32Array | null = null;
  private animRawPos: Float32Array | null = null;
  private animSpeeds: Float32Array | null = null;
  private animCov: Float32Array | null = null;
  private currentMission: StageMission = "hohmann";
  private currentIsDark = true;
  private currentMeanNees = 4.0;
  private staticAnchors: StaticHudAnchor[] = [];

  private readonly scratchProj = new Vector3();

  private readonly onSpeedSample?: (normSpeed: number) => void;

  private rafId = 0;
  private disposed = false;
  private paused = false;
  private isVisible = true;
  private animProgress = 0;
  private lastTimestamp = 0;

  // Damped spherical camera state (allocated once, zero rAF churn)
  private targetAzimuth = 0.65;
  private targetPolar = 1.02;
  private targetRadius = 4.6;
  private currentAzimuth = 0.65;
  private currentPolar = 1.02;
  private currentRadius = 4.6;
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
    this.camera = new PerspectiveCamera(42, 1, 0.05, 100);
    this.worldGroup = new Group();
    this.dynamicGroup = new Group();
    this.craftGroup = new Group();
    this.starPoints = buildDeepSpaceStarfield();

    this.scene.add(this.worldGroup);
    this.worldGroup.add(this.starPoints);
    this.worldGroup.add(this.dynamicGroup);
    this.worldGroup.add(this.craftGroup);

    const ambient = new AmbientLight(0xdbeafe, 0.55);
    const keyLight = new DirectionalLight(0xfff1d6, 2.0);
    keyLight.position.set(4, 7, 5);
    const rimLight = new DirectionalLight(0x38e8d6, 0.9);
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

    await renderer.init();

    const controller = new OrbitsStageController(host, renderer, hudCanvas, onSpeedSample);
    controller.camera.aspect = width / height;
    controller.camera.updateProjectionMatrix();
    controller.startLoop();
    return controller;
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

    // Shift camera frame slightly left on wide viewports so orbits center beside the left rail
    const cssW = this.hudCanvas.clientWidth || this.host.clientWidth;
    const leftShift = cssW > 860 ? -0.34 : 0;
    const rx = Math.sin(this.currentAzimuth) * leftShift;
    const rz = -Math.cos(this.currentAzimuth) * leftShift;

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
    this.covEllipseLoop = null;
    this.covLoopPositions = null;
    this.radarBeamLine = null;
    this.radarBeamPositions = null;
    this.animRawPos = null;
    this.staticAnchors = [];
    this.currentMission = data.mission;
    this.currentIsDark = data.isDark;
    this.currentMeanNees = data.meanNees ?? 4.0;
    this.starPoints.visible = data.isDark;

    const gridColor = data.isDark ? 0x26344d : 0xb8c0cc;
    const goldColor = data.isDark ? 0xf4b860 : 0xb56d0b;
    const cyanColor = data.isDark ? 0x38e8d6 : 0x0b7b72;
    const vermilionColor = data.isDark ? 0xff5247 : 0xc92b1d;

    this.scene.background = null;

    // Subtle ecliptic reference rings
    for (const r of [0.8, 1.5, 2.2, 3.0]) {
      const ringGeo = new RingGeometry(r - 0.0025, r + 0.0025, 96);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new MeshBasicMaterial({
        color: gridColor,
        side: DoubleSide,
        transparent: true,
        opacity: data.isDark ? 0.38 : 0.42,
      });
      this.dynamicGroup.add(new Mesh(ringGeo, ringMat));
    }

    if (data.mission === "hohmann") {
      this.targetRadius = 4.55;
      this.buildHohmannScene(data, { goldColor, cyanColor, vermilionColor, gridColor });
    } else {
      this.targetRadius = 3.7;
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

    // Animated TSL solar plasma sphere + additive Fresnel corona
    const sunMat = new MeshStandardNodeMaterial();
    const sunPulse = TSL.sin(TSL.time.mul(2.4)).mul(0.25).add(1.35);
    sunMat.colorNode = TSL.color(colors.goldColor);
    sunMat.emissiveNode = TSL.color(colors.goldColor).mul(sunPulse);
    sunMat.roughnessNode = TSL.float(0.32);

    const sunMesh = new Mesh(new SphereGeometry(0.11, 32, 24), sunMat);
    this.dynamicGroup.add(sunMesh);

    const coronaMat = new MeshBasicNodeMaterial();
    const fresnel = TSL.float(1.0).sub(TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)));
    coronaMat.colorNode = TSL.color(colors.goldColor);
    coronaMat.opacityNode = TSL.pow(fresnel, 2.2).mul(data.isDark ? 0.85 : 0.42);
    coronaMat.transparent = true;
    coronaMat.depthWrite = false;
    coronaMat.blending = AdditiveBlending;
    coronaMat.side = DoubleSide;
    this.dynamicGroup.add(new Mesh(new SphereGeometry(0.185, 32, 24), coronaMat));

    // Earth and target orbit circles
    for (const [radius, col] of [
      [r1Unit, colors.cyanColor],
      [r2Unit, colors.vermilionColor],
    ] as const) {
      const pts: Vector3[] = [];
      for (let i = 0; i <= 128; i++) {
        const th = (i / 128) * Math.PI * 2;
        pts.push(new Vector3(radius * Math.cos(th), 0, radius * Math.sin(th)));
      }
      const orbitLoop = new Line(
        new BufferGeometry().setFromPoints(pts),
        new LineBasicMaterial({ color: col, transparent: true, opacity: 0.78 }),
      );
      this.dynamicGroup.add(orbitLoop);
    }

    // Color-mapped -GM/r gravity-well funnel
    if (data.showGravityWell) {
      const planeGeo = new PlaneGeometry(6.2, 6.2, 64, 64);
      planeGeo.rotateX(-Math.PI / 2);
      const pos = planeGeo.attributes.position as BufferAttribute;
      const vColors = new Float32Array(pos.count * 3);
      const hotCol = new Color(colors.goldColor);
      const rimCol = new Color(data.isDark ? 0x2c4b7a : 0x7385a3);
      const mixCol = new Color();

      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const r = Math.max(0.24, Math.hypot(vx, vz));
        pos.setY(i, -0.46 / r + 0.14);

        const blend = Math.min(1.0, Math.max(0.0, (r - 0.3) / 1.9));
        mixCol.copy(hotCol).lerp(rimCol, blend);
        vColors[i * 3] = mixCol.r;
        vColors[i * 3 + 1] = mixCol.g;
        vColors[i * 3 + 2] = mixCol.b;
      }
      planeGeo.setAttribute("color", new Float32BufferAttribute(vColors, 3));
      planeGeo.computeVertexNormals();
      const wellMesh = new Mesh(
        planeGeo,
        new MeshBasicMaterial({
          vertexColors: true,
          wireframe: true,
          transparent: true,
          opacity: data.isDark ? 0.34 : 0.28,
        }),
      );
      this.dynamicGroup.add(wellMesh);
    }

    // Transfer trajectory + equal-time Kepler ticks
    if (data.transferStates && data.transferStates.length >= 8) {
      const count = data.transferStates.length / 4;
      const linePositions = new Float32Array(count * 3);
      const tickPositions: number[] = [];
      const pathArr = new Float32Array(count * 3);
      const speeds = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const b = i * 4;
        const x = data.transferStates[b] * scale;
        const z = data.transferStates[b + 1] * scale;
        const y = data.showGravityWell ? -0.46 / Math.max(0.24, Math.hypot(x, z)) + 0.15 : 0.01;
        const vx = data.transferStates[b + 2];
        const vy = data.transferStates[b + 3];
        speeds[i] = Math.hypot(vx, vy);

        linePositions[i * 3] = x;
        linePositions[i * 3 + 1] = y;
        linePositions[i * 3 + 2] = z;

        pathArr[i * 3] = x;
        pathArr[i * 3 + 1] = y;
        pathArr[i * 3 + 2] = z;

        if (i % Math.max(1, Math.floor(count / 14)) === 0) {
          tickPositions.push(x, y, z);
        }
      }

      const transGeo = new BufferGeometry();
      transGeo.setAttribute("position", new BufferAttribute(linePositions, 3));
      this.dynamicGroup.add(new Line(transGeo, new LineBasicMaterial({ color: colors.goldColor })));

      if (tickPositions.length > 0) {
        const ticksGeo = new BufferGeometry();
        ticksGeo.setAttribute("position", new BufferAttribute(new Float32Array(tickPositions), 3));
        this.dynamicGroup.add(
          new Points(ticksGeo, new PointsMaterial({ color: colors.goldColor, size: 0.065 })),
        );
      }

      this.animPath = pathArr;
      this.animSpeeds = speeds;
      this.animCov = null;
      this.spawnSpacecraft(colors.cyanColor);
    }

    // Reference planets + impulse burn node halos at Δv1 (periapsis) & Δv2 (apoapsis)
    const earthDot = new Mesh(
      new SphereGeometry(0.048, 18, 14),
      new MeshStandardMaterial({
        color: colors.cyanColor,
        emissive: colors.cyanColor,
        emissiveIntensity: 0.45,
        roughness: 0.35,
      }),
    );
    earthDot.position.set(r1Unit, 0, 0);

    const burn1Halo = new Mesh(
      new RingGeometry(0.065, 0.088, 28),
      new MeshBasicMaterial({
        color: colors.goldColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    burn1Halo.rotation.x = -Math.PI / 2;
    burn1Halo.position.set(r1Unit, 0.01, 0);

    const marsDot = new Mesh(
      new SphereGeometry(0.042, 18, 14),
      new MeshStandardMaterial({
        color: colors.vermilionColor,
        emissive: colors.vermilionColor,
        emissiveIntensity: 0.4,
        roughness: 0.45,
      }),
    );
    marsDot.position.set(-r2Unit, 0, 0);

    const burn2Halo = new Mesh(
      new RingGeometry(0.06, 0.082, 28),
      new MeshBasicMaterial({
        color: colors.vermilionColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    burn2Halo.rotation.x = -Math.PI / 2;
    burn2Halo.position.set(-r2Unit, 0.01, 0);

    this.dynamicGroup.add(earthDot, burn1Halo, marsDot, burn2Halo);

    this.staticAnchors = [
      { x: 0, y: 0.18, z: 0, text: "Sun", accent: "gold" },
      { x: r1Unit, y: 0.14, z: 0, text: "Earth · 1.00 AU · Burn Δv1", accent: "cyan" },
      {
        x: -r2Unit,
        y: 0.14,
        z: 0,
        text: `Target · ${(data.r2Km / AU_KM).toFixed(2)} AU · Burn Δv2`,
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

    // 1. Deep ocean planetary core
    const coreMesh = new Mesh(
      new SphereGeometry(earthRadiusUnit, 40, 28),
      new MeshStandardMaterial({
        color: data.isDark ? 0x0b223d : 0x163d61,
        roughness: 0.48,
        metalness: 0.18,
      }),
    );
    this.dynamicGroup.add(coreMesh);

    // 2. Geodesic latitude/longitude graticule wireframe
    const graticuleGeo = new WireframeGeometry(new SphereGeometry(earthRadiusUnit * 1.006, 20, 14));
    const graticuleMat = new LineBasicMaterial({
      color: colors.cyanColor,
      transparent: true,
      opacity: data.isDark ? 0.28 : 0.24,
    });
    this.dynamicGroup.add(new LineSegments(graticuleGeo, graticuleMat));

    // 3. TSL Fresnel atmospheric limb glow
    const atmoMat = new MeshBasicNodeMaterial();
    const atmoFresnel = TSL.float(1.0).sub(TSL.abs(TSL.normalView.dot(TSL.positionViewDirection)));
    atmoMat.colorNode = TSL.color(colors.cyanColor);
    atmoMat.opacityNode = TSL.pow(atmoFresnel, 2.6).mul(data.isDark ? 0.92 : 0.55);
    atmoMat.transparent = true;
    atmoMat.depthWrite = false;
    atmoMat.blending = AdditiveBlending;
    this.dynamicGroup.add(new Mesh(new SphereGeometry(earthRadiusUnit * 1.055, 32, 24), atmoMat));

    // 4. Polar radar tracking station beacon on equator limb
    const stationDot = new Mesh(
      new SphereGeometry(0.026, 12, 10),
      new MeshStandardMaterial({
        color: colors.goldColor,
        emissive: colors.goldColor,
        emissiveIntensity: 0.9,
      }),
    );
    stationDot.position.set(earthRadiusUnit, 0.02, 0);
    this.dynamicGroup.add(stationDot);

    if (data.truthStates && data.rawXY && data.estStates) {
      const count = data.truthStates.length / 4;
      const truthPos = new Float32Array(count * 3);
      const rawPos = new Float32Array(count * 3);
      const estPos = new Float32Array(count * 3);
      const speeds = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const b4 = i * 4;
        const b2 = i * 2;
        truthPos[i * 3] = data.truthStates[b4] * scale;
        truthPos[i * 3 + 1] = 0.0;
        truthPos[i * 3 + 2] = data.truthStates[b4 + 1] * scale;

        rawPos[i * 3] = data.rawXY[b2] * scale;
        rawPos[i * 3 + 1] = 0.008;
        rawPos[i * 3 + 2] = data.rawXY[b2 + 1] * scale;

        estPos[i * 3] = data.estStates[b4] * scale;
        estPos[i * 3 + 1] = 0.012;
        estPos[i * 3 + 2] = data.estStates[b4 + 1] * scale;

        speeds[i] = Math.hypot(data.estStates[b4 + 2], data.estStates[b4 + 3]);
      }

      const truthGeo = new BufferGeometry();
      truthGeo.setAttribute("position", new BufferAttribute(truthPos, 3));
      this.dynamicGroup.add(
        new Line(
          truthGeo,
          new LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.68 }),
        ),
      );

      const rawGeo = new BufferGeometry();
      rawGeo.setAttribute("position", new BufferAttribute(rawPos, 3));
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

      const estGeo = new BufferGeometry();
      estGeo.setAttribute("position", new BufferAttribute(estPos, 3));
      this.dynamicGroup.add(new Line(estGeo, new LineBasicMaterial({ color: colors.cyanColor })));

      // Active polar radar sweeping beam (ground station -> active noisy radar fix)
      const beamPositions = new Float32Array([
        earthRadiusUnit,
        0.02,
        0,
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
          opacity: 0.78,
        }),
      );
      this.radarBeamPositions = beamPositions;
      this.craftGroup.add(this.radarBeamLine);

      // Breathing 3-sigma covariance ellipse around active spacecraft (3.5x visual scale)
      const ellSegs = 40;
      const ellPts = new Float32Array((ellSegs + 1) * 3);
      const ellGeo = new BufferGeometry();
      ellGeo.setAttribute("position", new BufferAttribute(ellPts, 3));
      const neesAlert = (data.meanNees ?? 4.0) > 10.0;
      const ellMat = new LineBasicMaterial({
        color: neesAlert ? colors.vermilionColor : colors.cyanColor,
      });
      this.covEllipseLoop = new Line(ellGeo, ellMat);
      this.covLoopPositions = ellPts;
      this.craftGroup.add(this.covEllipseLoop);

      this.animPath = estPos;
      this.animRawPos = rawPos;
      this.animSpeeds = speeds;
      this.animCov = data.covEllipses ? new Float32Array(data.covEllipses) : null;
      this.spawnSpacecraft(neesAlert ? colors.vermilionColor : colors.cyanColor);

      this.staticAnchors = [
        { x: earthRadiusUnit, y: 0.11, z: 0, text: "Ground Radar Station", accent: "gold" },
      ];
    }
  }

  private spawnSpacecraft(color: number): void {
    const group = new Group();
    const core = new Mesh(
      new SphereGeometry(0.036, 16, 12),
      new MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.9,
        roughness: 0.25,
      }),
    );
    const halo = new Mesh(
      new SphereGeometry(0.072, 16, 12),
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.28,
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
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
    ctx.textBaseline = "middle";

    const accentHex = {
      gold: this.currentIsDark ? "#f4b860" : "#9a5700",
      cyan: this.currentIsDark ? "#38e8d6" : "#0b7b72",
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
      if (sx < 36 || sx > cssW - 36 || sy < 24 || sy > cssH - 24) return;

      const padX = 7;
      const tw = ctx.measureText(text).width + padX * 2;
      const h = 20;
      const minX = (cssW > 860 ? 416 : 12) + tw * 0.5;
      const maxX = cssW - 14 - tw * 0.5;
      const clampedX = Math.max(minX, Math.min(maxX, sx));
      ctx.fillStyle = this.currentIsDark ? "rgba(7, 13, 24, 0.82)" : "rgba(255, 255, 255, 0.88)";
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

    if (hasCraft) {
      if (this.currentMission === "hohmann" && craftSpeedKmS !== null) {
        drawPill(craftX, craftY, craftZ, `Craft · ${craftSpeedKmS.toFixed(1)} km/s`, "cyan", -16);
      } else if (this.currentMission === "ekf") {
        const tag =
          this.currentMeanNees > 10
            ? `EKF · Divergent 3σ (NEES ${this.currentMeanNees.toFixed(1)})`
            : "EKF Track · 3σ Ellipse";
        drawPill(
          craftX,
          craftY,
          craftZ,
          tag,
          this.currentMeanNees > 10 ? "vermilion" : "cyan",
          -18,
        );
      }
    }
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = window.requestAnimationFrame(tick);

      if (this.paused || !this.isVisible) {
        this.lastTimestamp = now;
        return;
      }

      const dt = this.lastTimestamp > 0 ? Math.min(0.05, (now - this.lastTimestamp) / 1000) : 0.016;
      this.lastTimestamp = now;

      this.updateCameraTransform(1.0 - Math.exp(-8.5 * dt));

      let speedKmS: number | null = null;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let hasCraft = false;

      if (this.animPath && this.craftMesh) {
        const count = this.animPath.length / 3;
        if (count > 1) {
          this.animProgress = (this.animProgress + dt * 0.16) % 1.0;
          const idx = Math.min(count - 1, Math.floor(this.animProgress * count));
          const b = idx * 3;
          cx = this.animPath[b];
          cy = this.animPath[b + 1];
          cz = this.animPath[b + 2];
          this.craftMesh.position.set(cx, cy, cz);
          hasCraft = true;

          if (this.animSpeeds) {
            speedKmS = this.animSpeeds[idx];
            if (this.onSpeedSample) {
              let maxS = 0;
              let minS = Infinity;
              for (let i = 0; i < this.animSpeeds.length; i++) {
                if (this.animSpeeds[i] > maxS) maxS = this.animSpeeds[i];
                if (this.animSpeeds[i] < minS) minS = this.animSpeeds[i];
              }
              const span = Math.max(1e-6, maxS - minS);
              this.onSpeedSample((speedKmS - minS) / span);
            }
          }

          if (this.radarBeamLine && this.radarBeamPositions && this.animRawPos) {
            this.radarBeamPositions[3] = this.animRawPos[b];
            this.radarBeamPositions[4] = this.animRawPos[b + 1];
            this.radarBeamPositions[5] = this.animRawPos[b + 2];
            const beamAttr = this.radarBeamLine.geometry.getAttribute(
              "position",
            ) as BufferAttribute;
            beamAttr.needsUpdate = true;
          }

          if (this.covEllipseLoop && this.covLoopPositions && this.animCov) {
            const scale = (1.0 / EKF_UNIT_KM) * 3.5; // Clear 3.5x 3-sigma ring magnification
            const a = this.animCov[b] * scale;
            const bAxis = this.animCov[b + 1] * scale;
            const ang = this.animCov[b + 2];
            const cosA = Math.cos(ang);
            const sinA = Math.sin(ang);
            const totalVerts = this.covLoopPositions.length / 3;
            const segs = totalVerts - 1;
            for (let k = 0; k < totalVerts; k++) {
              const t = (k / segs) * Math.PI * 2;
              const lx = a * Math.cos(t);
              const ly = bAxis * Math.sin(t);
              this.covLoopPositions[k * 3] = cx + lx * cosA - ly * sinA;
              this.covLoopPositions[k * 3 + 1] = cy + 0.015;
              this.covLoopPositions[k * 3 + 2] = cz + lx * sinA + ly * cosA;
            }
            const attr = this.covEllipseLoop.geometry.getAttribute("position") as BufferAttribute;
            attr.needsUpdate = true;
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
