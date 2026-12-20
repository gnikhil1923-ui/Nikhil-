let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {
      // Ignore autoplay restrictions when resumed outside gesture
    });
  }
  return sharedAudioCtx;
}

export function unlockAudioContext(): void {
  try {
    getAudioContext();
  } catch {
    // Ignore
  }
}

/**
 * Subtle tactile mechanical pop when adding an item to the sale bill.
 */
export function playAddItemPopSound(enabled = true): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  } catch {
    // Non-blocking fallback
  }
}

/**
 * Crisp two-stage checkout chime (tactile pop + rising C6-E6-G6 major chime)
 * synthesized via Web Audio API so it works offline with 0ms latency.
 */
export function playSaleSuccessSound(enabled = true): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // 1. Subtle crisp POS register pop
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(720, now);
    popOsc.frequency.exponentialRampToValueAtTime(1280, now + 0.045);
    popGain.gain.setValueAtTime(0.001, now);
    popGain.gain.linearRampToValueAtTime(0.08, now + 0.008);
    popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    popOsc.connect(popGain);
    popGain.connect(ctx.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.07);

    // 2. Pleasant rising GPay/POS-style major chime (C6 -> E6 -> G6 -> C7)
    const notes = [
      { freq: 1046.5, delay: 0.02, duration: 0.22, peak: 0.13 },
      { freq: 1318.51, delay: 0.095, duration: 0.26, peak: 0.14 },
      { freq: 1567.98, delay: 0.175, duration: 0.36, peak: 0.16 },
      { freq: 2093.0, delay: 0.25, duration: 0.45, peak: 0.1 },
    ];

    for (const note of notes) {
      const start = now + note.delay;
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      const harmGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, start);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(note.freq * 2, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(note.peak, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);

      harmGain.gain.setValueAtTime(0.0001, start);
      harmGain.gain.linearRampToValueAtTime(note.peak * 0.18, start + 0.01);
      harmGain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration * 0.65);

      osc.connect(gain);
      harmonic.connect(harmGain);
      gain.connect(ctx.destination);
      harmGain.connect(ctx.destination);

      osc.start(start);
      harmonic.start(start);
      osc.stop(start + note.duration + 0.02);
      harmonic.stop(start + note.duration + 0.02);
    }
  } catch {
    // Non-blocking fallback for environments without Web Audio
  }
}

export function triggerTapHaptic(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore haptic errors
  }
}

export function triggerSuccessHaptic(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([22, 38, 34]);
    }
  } catch {
    // Ignore haptic errors
  }
}
