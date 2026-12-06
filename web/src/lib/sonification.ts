/** Optional, muted-by-default Web Audio Doppler sonification for orbital velocity. */
export class OrbitalSonifier {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private enabled = false;

  setEnabled(next: boolean): void {
    this.enabled = next;
    if (typeof window === "undefined") return;

    if (!next) {
      if (this.gain && this.ctx) {
        this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      }
      return;
    }

    if (!this.ctx) {
      const AudioCtx = window.AudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.osc = this.ctx.createOscillator();
      this.gain = this.ctx.createGain();
      this.osc.type = "triangle";
      this.osc.frequency.value = 130;
      this.gain.gain.value = 0;
      this.osc.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.osc.start();
    }

    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    if (this.gain) {
      this.gain.gain.setTargetAtTime(0.025, this.ctx.currentTime, 0.06);
    }
  }

  updateNormalizedSpeed(normSpeed: number): void {
    if (!this.enabled || !this.osc || !this.ctx) return;
    const clamped = Math.min(1, Math.max(0, normSpeed));
    const hz = 110 + clamped * 190;
    this.osc.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.05);
  }

  dispose(): void {
    if (this.osc) {
      try {
        this.osc.stop();
      } catch {
        // Ignore already-stopped oscillator
      }
      this.osc.disconnect();
      this.osc = null;
    }
    if (this.gain) {
      this.gain.disconnect();
      this.gain = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
