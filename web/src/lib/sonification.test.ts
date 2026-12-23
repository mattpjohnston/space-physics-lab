import { afterEach, describe, expect, it } from "vitest";
import { OrbitalSonifier } from "./sonification";

class FakeAudioParam {
  value = 0;
  readonly targets: Array<{ target: number; startTime: number; timeConstant: number }> = [];

  setTargetAtTime(target: number, startTime: number, timeConstant: number): void {
    this.value = target;
    this.targets.push({ target, startTime, timeConstant });
  }
}

class FakeAudioContext {
  state: AudioContextState = "running";
  currentTime = 0;
  destination = {};
  readonly osc = {
    type: "sine" as OscillatorType,
    frequency: new FakeAudioParam(),
    connect: () => undefined,
    disconnect: () => undefined,
    start: () => undefined,
    stop: () => undefined,
  };
  readonly gain = {
    gain: new FakeAudioParam(),
    connect: () => undefined,
    disconnect: () => undefined,
  };

  createOscillator() {
    return this.osc;
  }

  createGain() {
    return this.gain;
  }

  async resume(): Promise<void> {
    this.state = "running";
  }

  async close(): Promise<void> {
    this.state = "closed";
  }
}

describe("OrbitalSonifier", () => {
  const origWindow = globalThis.window;

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true });
    }
  });

  it("applies the latest cached orbital speed when enabled without waiting for another render frame", () => {
    const created: FakeAudioContext[] = [];
    class TrackedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        created.push(this);
      }
    }
    Object.defineProperty(globalThis, "window", {
      value: { AudioContext: TrackedAudioContext },
      configurable: true,
    });

    const sonifier = new OrbitalSonifier();
    const normSpeed = 0.7034844518625221;
    const expectedHz = 110 + normSpeed * 190;

    // Sampled while muted (e.g. settled reduced-motion frame before user enables audio).
    sonifier.updateNormalizedSpeed(normSpeed);
    sonifier.setEnabled(true);
    expect(created).toHaveLength(1);
    expect(created[0].osc.frequency.value).toBeCloseTo(expectedHz, 6);

    // Muted, updated again while muted, then re-enabled.
    sonifier.setEnabled(false);
    sonifier.updateNormalizedSpeed(0.25);
    sonifier.setEnabled(true);
    expect(created[0].osc.frequency.value).toBeCloseTo(110 + 0.25 * 190, 6);

    // Non-finite samples do not corrupt the cached frequency.
    sonifier.updateNormalizedSpeed(Number.NaN);
    expect(created[0].osc.frequency.value).toBeCloseTo(110 + 0.25 * 190, 6);

    sonifier.dispose();
  });
});
