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
