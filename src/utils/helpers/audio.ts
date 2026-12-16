'use client';

import { isCriticalAlertEvent } from '@edgewarn/web-utils/alerts';

/**
 * Alert sounds. Tornado, severe thunderstorm and flash flood warnings play the tone chosen in Settings › Alerts;
 * every other alert plays the chime. Both follow the Volume setting.
 */

export type AlertTone = 'alarm' | 'eas' | 'chime';

interface SoundOptions {
    tone: AlertTone;
    /** Percent. */
    volume: number;
}

const TONE_FILES: Record<AlertTone, string> = {
    alarm: '/assets/critical-alert.mp3',
    eas: '/assets/eas-alert.wav',
    chime: '/assets/standard-alert.mp3',
};

/** Each tone's level at 100%: the chime is gentler than the warning tones. */
const TONE_LEVEL: Record<AlertTone, number> = { alarm: 1, eas: 0.8, chime: 0.6 };

/** How long each tone plays when synthesised, in ms (the Test button waits this long). */
export const TONE_DURATION_MS: Record<AlertTone, number> = { alarm: 3000, eas: 2000, chime: 500 };

let audioContext: AudioContext | null = null;
const elements = new Map<AlertTone, HTMLAudioElement>();

function getAudioContext(): AudioContext {
    if (!audioContext) {
        audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    }
    if (audioContext.state === 'suspended') void audioContext.resume();
    return audioContext;
}

/** The tone drawn with oscillators, for when its file will not play. */
function synthesise(tone: AlertTone, level: number): void {
    try {
        const ctx = getAudioContext();
        const start = ctx.currentTime;
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        const osc = (type: OscillatorType, frequency: number, from: number, to: number) => {
            const o = ctx.createOscillator();
            o.type = type;
            o.frequency.setValueAtTime(frequency, from);
            o.connect(gain);
            o.start(from);
            o.stop(to);
            return o;
        };
        if (tone === 'chime') {
            const o = osc('sine', 880, start, start + 0.5);
            o.frequency.exponentialRampToValueAtTime(440, start + 0.3);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(0.3 * level, start + 0.05);
            gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
            return;
        }
        if (tone === 'eas') {
            // The EAS attention signal: 853 and 960 Hz together.
            osc('sine', 853, start, start + 2);
            osc('sine', 960, start, start + 2);
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(0.4 * level, start + 0.03);
            gain.gain.setValueAtTime(0.4 * level, start + 1.95);
            gain.gain.linearRampToValueAtTime(0, start + 2);
            return;
        }
        // Alarm: alternating high and low, 300 ms each, for three seconds.
        const step = 0.3;
        for (let i = 0; i < 10; i++) {
            const at = start + i * step;
            osc('sawtooth', i % 2 ? 600 : 1200, at, at + step);
            gain.gain.setValueAtTime(0.8 * level, at);
            gain.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.3 * level), at + step * 0.8);
        }
        gain.gain.exponentialRampToValueAtTime(0.001, start + 3);
    } catch (error) {
        console.warn('Failed to play alert sound:', error);
    }
}

/** Plays one tone at a volume, from its file, falling back to the synthesised tone. */
export function playTone(tone: AlertTone, volume: number): void {
    const level = TONE_LEVEL[tone] * Math.min(1, Math.max(0, volume / 100));
    if (level <= 0) return;
    try {
        let audio = elements.get(tone);
        if (!audio) {
            audio = new Audio(TONE_FILES[tone]);
            elements.set(tone, audio);
        }
        audio.volume = level;
        audio.currentTime = 0;
        audio.play().catch(() => synthesise(tone, level));
    } catch {
        synthesise(tone, level);
    }
}

/** The sound for an alert's event: the chosen tone for the critical warnings, the chime for the rest. */
export function playAlertSound(eventType: string, options: SoundOptions): void {
    playTone(isCriticalAlertEvent(eventType) ? options.tone : 'chime', options.volume);
}

/** Pre-initialize the audio context (call from a user interaction). */
export function initAudioContext(): void {
    try {
        getAudioContext();
    } catch {
        // Audio may not be supported.
    }
}
