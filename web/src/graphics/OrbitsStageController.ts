import {
  AgXToneMapping,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  SphereGeometry,
  Vector3,
  WebGPURenderer,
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

export class OrbitsStageController {
  private readonly host: HTMLElement;
  private readonly renderer: WebGPURenderer;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  private readonly worldGroup: Group;
  private readonly dynamicGroup: Group;
  private readonly craftGroup: Group;

  private craftMesh: Mesh | null = null;
  private covEllipseLoop: Line | null = null;
  private covLoopPositions: Float32Array | null = null;
  private animPath: Float32Array | null = null;
  private animSpeeds: Float32Array | null = null;
  private animCov: Float32Array | null = null;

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
    onSpeedSample?: (normSpeed: number) => void,
  ) {
    this.host = host;
    this.renderer = renderer;
    this.onSpeedSample = onSpeedSample;

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(42, 1, 0.05, 80);
    this.worldGroup = new Group();
    this.dynamicGroup = new Group();
    this.craftGroup = new Group();
    this.scene.add(this.worldGroup);
    this.worldGroup.add(this.dynamicGroup);
    this.worldGroup.add(this.craftGroup);

    const ambient = new AmbientLight(0xffffff, 0.45);
    const keyLight = new DirectionalLight(0xfff1d6, 1.8);
    keyLight.position.set(4, 7, 5);
    this.scene.add(ambient, keyLight);

    this.bindEvents();
    this.updateCameraTransform(1.0);
  }

  static async mount(
    host: HTMLElement,
    onSpeedSample?: (normSpeed: number) => void,
  ): Promise<OrbitsStageController> {
    const renderer = new WebGPURenderer({ antialias: true, alpha: true });
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 240);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    host.appendChild(renderer.domElement);

    await renderer.init();

    const controller = new OrbitsStageController(host, renderer, onSpeedSample);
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
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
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

    const sinP = Math.sin(this.currentPolar);
    this.camera.position.set(
      this.currentRadius * sinP * Math.cos(this.currentAzimuth),
      this.currentRadius * Math.cos(this.currentPolar),
      this.currentRadius * sinP * Math.sin(this.currentAzimuth),
    );
    this.camera.lookAt(0, 0, 0);
  }

  updateScene(data: StageSceneUpdate): void {
    if (this.disposed) return;
    disposeGroupContents(this.dynamicGroup);
    disposeGroupContents(this.craftGroup);
    this.craftMesh = null;
    this.covEllipseLoop = null;
    this.covLoopPositions = null;

    const gridColor = data.isDark ? 0x263246 : 0xc6c0b2;
    const goldColor = data.isDark ? 0xf4b860 : 0xb56d0b;
    const cyanColor = data.isDark ? 0x38e8d6 : 0x0b7b72;
    const vermilionColor = data.isDark ? 0xff4d3d : 0xc92b1d;

    this.scene.background = null;

    // Subtle polar reference rings
    for (const r of [0.8, 1.5, 2.2, 3.0]) {
      const ringGeo = new RingGeometry(r - 0.003, r + 0.003, 96);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new MeshBasicMaterial({
        color: gridColor,
        side: DoubleSide,
        transparent: true,
        opacity: 0.45,
      });
      this.dynamicGroup.add(new Mesh(ringGeo, ringMat));
    }

    if (data.mission === "hohmann") {
      this.targetRadius = 4.6;
      this.buildHohmannScene(data, { goldColor, cyanColor, vermilionColor, gridColor });
    } else {
      this.targetRadius = 3.0;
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

    // Sun
    const sunMesh = new Mesh(
      new SphereGeometry(0.11, 28, 20),
      new MeshStandardMaterial({
        color: colors.goldColor,
        emissive: colors.goldColor,
        emissiveIntensity: data.isDark ? 1.4 : 0.45,
        roughness: 0.35,
      }),
    );
    this.dynamicGroup.add(sunMesh);

    // Earth and target orbit circles (closed Line; WebGPURenderer does not support LineLoop)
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
        new LineBasicMaterial({ color: col, transparent: true, opacity: 0.72 }),
      );
      this.dynamicGroup.add(orbitLoop);
    }

    // Optional 3D -GM/r gravity-well funnel
    if (data.showGravityWell) {
      const planeGeo = new PlaneGeometry(5.6, 5.6, 56, 56);
      planeGeo.rotateX(-Math.PI / 2);
      const pos = planeGeo.attributes.position as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const r = Math.max(0.24, Math.hypot(vx, vz));
        pos.setY(i, -0.46 / r + 0.14);
      }
      planeGeo.computeVertexNormals();
      const wellMesh = new Mesh(
        planeGeo,
        new MeshBasicMaterial({
          color: colors.gridColor,
          wireframe: true,
          transparent: true,
          opacity: 0.35,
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
          new Points(ticksGeo, new PointsMaterial({ color: colors.goldColor, size: 0.045 })),
        );
      }

      this.animPath = pathArr;
      this.animSpeeds = speeds;
      this.animCov = null;
      this.spawnSpacecraft(colors.cyanColor);
    }

    // Reference planet markers at departure & arrival
    const earthDot = new Mesh(
      new SphereGeometry(0.045, 16, 12),
      new MeshStandardMaterial({ color: colors.cyanColor, roughness: 0.4 }),
    );
    earthDot.position.set(r1Unit, 0, 0);
    const marsDot = new Mesh(
      new SphereGeometry(0.04, 16, 12),
      new MeshStandardMaterial({ color: colors.vermilionColor, roughness: 0.5 }),
    );
    marsDot.position.set(-r2Unit, 0, 0);
    this.dynamicGroup.add(earthDot, marsDot);
  }

  private buildEkfScene(
    data: StageSceneUpdate,
    colors: { goldColor: number; cyanColor: number; vermilionColor: number },
  ): void {
    const scale = 1.0 / EKF_UNIT_KM;

    // Earth center
    const earthRadiusUnit = EARTH.radiusKm * scale;
    const earthMesh = new Mesh(
      new SphereGeometry(earthRadiusUnit, 32, 24),
      new MeshStandardMaterial({
        color: colors.cyanColor,
        roughness: 0.5,
        metalness: 0.15,
      }),
    );
    this.dynamicGroup.add(earthMesh);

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
          new LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.65 }),
        ),
      );

      const rawGeo = new BufferGeometry();
      rawGeo.setAttribute("position", new BufferAttribute(rawPos, 3));
      this.dynamicGroup.add(
        new Points(
          rawGeo,
          new PointsMaterial({
            color: colors.goldColor,
            size: 0.024,
            transparent: true,
            opacity: 0.65,
          }),
        ),
      );

      const estGeo = new BufferGeometry();
      estGeo.setAttribute("position", new BufferAttribute(estPos, 3));
      this.dynamicGroup.add(new Line(estGeo, new LineBasicMaterial({ color: colors.cyanColor })));

      // Breathing 3-sigma covariance ellipse around active spacecraft (closed Line)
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
      this.animSpeeds = speeds;
      this.animCov = data.covEllipses ? new Float32Array(data.covEllipses) : null;
      this.spawnSpacecraft(colors.cyanColor);
    }
  }

  private spawnSpacecraft(color: number): void {
    const craft = new Mesh(
      new SphereGeometry(0.036, 16, 12),
      new MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.8,
        roughness: 0.25,
      }),
    );
    this.craftMesh = craft;
    this.craftGroup.add(craft);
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

      if (this.animPath && this.craftMesh) {
        const count = this.animPath.length / 3;
        if (count > 1) {
          this.animProgress = (this.animProgress + dt * 0.16) % 1.0;
          const idx = Math.min(count - 1, Math.floor(this.animProgress * count));
          const b = idx * 3;
          const cx = this.animPath[b];
          const cy = this.animPath[b + 1];
          const cz = this.animPath[b + 2];
          this.craftMesh.position.set(cx, cy, cz);

          if (this.animSpeeds && this.onSpeedSample) {
            let maxS = 0;
            let minS = Infinity;
            for (let i = 0; i < this.animSpeeds.length; i++) {
              if (this.animSpeeds[i] > maxS) maxS = this.animSpeeds[i];
              if (this.animSpeeds[i] < minS) minS = this.animSpeeds[i];
            }
            const span = Math.max(1e-6, maxS - minS);
            this.onSpeedSample((this.animSpeeds[idx] - minS) / span);
          }

          if (this.covEllipseLoop && this.covLoopPositions && this.animCov) {
            const scale = (1.0 / EKF_UNIT_KM) * 2.5; // Visual 2.5x magnification for 3-sigma ring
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
  }
}
