import type { ClipStyle } from "../types";

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      audioCtx = new Ctor();
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playClipSound(
  event: "hang" | "clip" | "copy",
  clipStyle: ClipStyle = "wood",
  enabled = false
): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    if (clipStyle === "brass" && event !== "copy") {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1280, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.045);

      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.05);

      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.055);
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = event === "copy" ? "sine" : "triangle";
    const startFreq = event === "copy" ? 420 : 210;
    const endFreq = event === "copy" ? 210 : 95;
    const dur = event === "copy" ? 0.028 : 0.038;

    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);

    gain.gain.setValueAtTime(event === "copy" ? 0.035 : 0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    osc.connect(gain);
    osc.start(now);
    osc.stop(now + dur + 0.005);
  } catch {
    // ignore audio errors
  }
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    channel[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/**
 * Tactile scissors snip + twine release twang.
 * Short band-passed white-noise shear (2.8–6 kHz, 55ms) followed by a subtle twine drop.
 */
export function playRopeCutSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    // 1. Metallic scissors snip (band-passed noise burst)
    const noise = ctx.createBufferSource();
    noise.buffer = createNoiseBuffer(ctx, 0.065);
    const bandpass = ctx.createBiquadFilter();
    bandpass.type = "bandpass";
    bandpass.frequency.setValueAtTime(4200, now);
    bandpass.frequency.exponentialRampToValueAtTime(3100, now + 0.055);
    bandpass.Q.setValueAtTime(2.0, now);
    const snipGain = ctx.createGain();
    snipGain.gain.setValueAtTime(0.001, now);
    snipGain.gain.linearRampToValueAtTime(0.11, now + 0.006);
    snipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);

    noise.connect(bandpass);
    bandpass.connect(snipGain);
    snipGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.062);

    // 2. Crisp blade contact click
    const clickOsc = ctx.createOscillator();
    clickOsc.type = "sine";
    clickOsc.frequency.setValueAtTime(2400, now);
    clickOsc.frequency.exponentialRampToValueAtTime(980, now + 0.022);
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.032, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.025);

    clickOsc.connect(clickGain);
    clickGain.connect(ctx.destination);
    clickOsc.start(now);
    clickOsc.stop(now + 0.028);

    // 3. Low twine twang drop as tension releases
    const twangOsc = ctx.createOscillator();
    twangOsc.type = "triangle";
    twangOsc.frequency.setValueAtTime(190, now + 0.015);
    twangOsc.frequency.exponentialRampToValueAtTime(72, now + 0.11);
    const twangGain = ctx.createGain();
    twangGain.gain.setValueAtTime(0.0008, now);
    twangGain.gain.linearRampToValueAtTime(0.065, now + 0.022);
    twangGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.115);

    twangOsc.connect(twangGain);
    twangGain.connect(ctx.destination);
    twangOsc.start(now + 0.012);
    twangOsc.stop(now + 0.12);
  } catch {
    // ignore audio errors
  }
}

/**
 * Soft ascending twine zip as the fresh rope draws in + dull settle thump on bounce.
 */
export function playRopeRehangSound(enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    // 1. Ascending cotton twine draw-in whisper
    const zipNoise = ctx.createBufferSource();
    zipNoise.buffer = createNoiseBuffer(ctx, 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(1850, now + 0.19);
    filter.Q.setValueAtTime(2.6, now);

    const zipGain = ctx.createGain();
    zipGain.gain.setValueAtTime(0.0008, now);
    zipGain.gain.linearRampToValueAtTime(0.042, now + 0.06);
    zipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

    zipNoise.connect(filter);
    filter.connect(zipGain);
    zipGain.connect(ctx.destination);
    zipNoise.start(now);
    zipNoise.stop(now + 0.22);

    // 2. Gentle dull thump when the midpoint knot meets and settles
    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = "sine";
    thumpOsc.frequency.setValueAtTime(118, now + 0.21);
    thumpOsc.frequency.exponentialRampToValueAtTime(58, now + 0.30);
    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.0008, now + 0.20);
    thumpGain.gain.linearRampToValueAtTime(0.045, now + 0.22);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.31);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(ctx.destination);
    thumpOsc.start(now + 0.20);
    thumpOsc.stop(now + 0.32);
  } catch {
    // ignore audio errors
  }
}
