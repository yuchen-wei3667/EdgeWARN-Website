'use client';

let context: AudioContext | null = null;
let activeOscillators: OscillatorNode[] = [];

function getContext(): AudioContext {
  context ??= new AudioContext();
  return context;
}

/** Call from a pointer or keyboard event so later alerts can sound automatically. */
export async function unlockEASAudio(): Promise<boolean> {
  try {
    const audio = getContext();
    if (audio.state === 'suspended') await audio.resume();
    return audio.state === 'running';
  } catch {
    return false;
  }
}

/** Play three 0.4-second dual-tone pulses with 0.4-second gaps, then a 2-second tone. */
export async function playEASAudio(): Promise<boolean> {
  if (!await unlockEASAudio()) return false;

  const audio = getContext();
  for (const oscillator of activeOscillators) {
    try { oscillator.stop(); } catch { /* It has already finished. */ }
  }

  const start = audio.currentTime;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.connect(audio.destination);

  for (const [offset, duration] of [[0, 0.4], [0.8, 0.4], [1.6, 0.4], [2.4, 2]] as const) {
    const from = start + offset;
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(0.22, from + 0.005);
    gain.gain.setValueAtTime(0.22, from + duration - 0.005);
    gain.gain.linearRampToValueAtTime(0, from + duration);
  }

  activeOscillators = [850, 1050].map(frequency => {
    const oscillator = audio.createOscillator();
    oscillator.type = 'square';
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.connect(gain);
    oscillator.start(start);
    oscillator.stop(start + 4.4);
    return oscillator;
  });
  return true;
}
