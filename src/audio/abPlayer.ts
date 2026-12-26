/**
 * Real-time synchronized A/B Web Audio API player.
 * Allows instant glitch-free switching between Original (A) and Denoised (B)
 * during playback with 15ms smooth gain crossfade.
 */

import { ListenMode } from '../types/audio';

export class ABWebAudioPlayer {
  private ctx: AudioContext | null = null;
  private originalBuffer: AudioBuffer | null = null;
  private processedBuffer: AudioBuffer | null = null;

  private origSource: AudioBufferSourceNode | null = null;
  private procSource: AudioBufferSourceNode | null = null;
  private origGain: GainNode | null = null;
  private procGain: GainNode | null = null;

  private mode: ListenMode = 'processed';
  private isPlaying = false;
  private startContextTime = 0;
  private offsetSec = 0;
  private durationSec = 0;
  private rafId: number | null = null;

  private onProgress: ((sec: number, playing: boolean) => void) | null = null;

  public setProgressListener(cb: (sec: number, playing: boolean) => void): void {
    this.onProgress = cb;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    this.ctx = new AudioCtx();
    return this.ctx;
  }

  private buildBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer | null {
    const ctx = this.ensureContext();
    if (!ctx || channels.length === 0) return null;
    const length = channels[0].length;
    const buffer = ctx.createBuffer(channels.length, length, sampleRate);
    for (let ch = 0; ch < channels.length; ch++) {
      buffer.copyToChannel(new Float32Array(channels[ch]), ch);
    }
    return buffer;
  }

  public loadTrack(
    originalChannels: Float32Array[],
    processedChannels: Float32Array[] | null,
    sampleRate: number,
    durationSec: number
  ): void {
    this.stop();
    this.durationSec = durationSec;
    this.offsetSec = 0;
    this.originalBuffer = this.buildBuffer(originalChannels, sampleRate);
    this.processedBuffer = processedChannels
      ? this.buildBuffer(processedChannels, sampleRate)
      : null;
  }

  public updateProcessed(processedChannels: Float32Array[], sampleRate: number): void {
    const wasPlaying = this.isPlaying;
    const currentPos = this.getCurrentTime();
    this.processedBuffer = this.buildBuffer(processedChannels, sampleRate);
    if (wasPlaying) {
      this.play(currentPos);
    }
  }

  public setMode(mode: ListenMode): void {
    this.mode = mode;
    if (!this.ctx || !this.origGain || !this.procGain) return;
    const now = this.ctx.currentTime;
    const useProcessed = mode === 'processed' && this.processedBuffer !== null;
    this.origGain.gain.cancelScheduledValues(now);
    this.procGain.gain.cancelScheduledValues(now);
    this.origGain.gain.setTargetAtTime(useProcessed ? 0 : 1, now, 0.015);
    this.procGain.gain.setTargetAtTime(useProcessed ? 1 : 0, now, 0.015);
  }

  public getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) return this.offsetSec;
    const elapsed = this.ctx.currentTime - this.startContextTime;
    return Math.max(0, Math.min(this.durationSec, this.offsetSec + elapsed));
  }

  public play(fromSec?: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.originalBuffer) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    this.stopSourcesOnly();
    const startOffset =
      typeof fromSec === 'number'
        ? Math.max(0, Math.min(this.durationSec, fromSec))
        : this.offsetSec >= this.durationSec - 0.05
          ? 0
          : this.offsetSec;

    this.offsetSec = startOffset;
    this.startContextTime = ctx.currentTime;

    const origSrc = ctx.createBufferSource();
    origSrc.buffer = this.originalBuffer;
    const origGain = ctx.createGain();

    const procSrc = ctx.createBufferSource();
    procSrc.buffer = this.processedBuffer ?? this.originalBuffer;
    const procGain = ctx.createGain();

    const useProcessed = this.mode === 'processed' && this.processedBuffer !== null;
    origGain.gain.setValueAtTime(useProcessed ? 0 : 1, ctx.currentTime);
    procGain.gain.setValueAtTime(useProcessed ? 1 : 0, ctx.currentTime);

    origSrc.connect(origGain).connect(ctx.destination);
    procSrc.connect(procGain).connect(ctx.destination);

    origSrc.onended = () => {
      if (this.origSource === origSrc && this.isPlaying) {
        const nowPos = this.getCurrentTime();
        if (nowPos >= this.durationSec - 0.08) {
          this.isPlaying = false;
          this.offsetSec = 0;
          this.cancelRaf();
          this.onProgress?.(0, false);
        }
      }
    };

    origSrc.start(0, startOffset);
    procSrc.start(0, startOffset);

    this.origSource = origSrc;
    this.procSource = procSrc;
    this.origGain = origGain;
    this.procGain = procGain;
    this.isPlaying = true;
    this.tickProgress();
  }

  public pause(): void {
    if (!this.isPlaying) return;
    this.offsetSec = this.getCurrentTime();
    this.stopSourcesOnly();
    this.isPlaying = false;
    this.cancelRaf();
    this.onProgress?.(this.offsetSec, false);
  }

  public seek(sec: number): void {
    const clamped = Math.max(0, Math.min(this.durationSec, sec));
    if (this.isPlaying) {
      this.play(clamped);
    } else {
      this.offsetSec = clamped;
      this.onProgress?.(clamped, false);
    }
  }

  public stop(): void {
    this.stopSourcesOnly();
    this.isPlaying = false;
    this.offsetSec = 0;
    this.cancelRaf();
    this.onProgress?.(0, false);
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }

  private stopSourcesOnly(): void {
    if (this.origSource) {
      this.origSource.onended = null;
      try {
        this.origSource.stop();
      } catch {
        // Already stopped
      }
      this.origSource.disconnect();
      this.origSource = null;
    }
    if (this.procSource) {
      try {
        this.procSource.stop();
      } catch {
        // Already stopped
      }
      this.procSource.disconnect();
      this.procSource = null;
    }
  }

  private cancelRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tickProgress(): void {
    this.cancelRaf();
    const step = () => {
      if (!this.isPlaying) return;
      const current = this.getCurrentTime();
      this.onProgress?.(current, true);
      if (current < this.durationSec && typeof requestAnimationFrame !== 'undefined') {
        this.rafId = requestAnimationFrame(step);
      }
    };
    step();
  }
}
