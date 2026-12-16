import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sampleRate = 44_100;
const toneSeconds = 0.4;
const silenceSeconds = 0.4;
const finalToneSeconds = 2;
const frequencies = [850, 1050];
const pulseSamples = Math.round(toneSeconds * sampleRate);
const silenceSamples = Math.round(silenceSeconds * sampleRate);
const finalSamples = Math.round(finalToneSeconds * sampleRate);
const totalSamples = 3 * (pulseSamples + silenceSamples) + finalSamples;
const pcm = Buffer.alloc(totalSamples * 2);

function writeTone(start, length) {
  const fadeSamples = Math.round(0.005 * sampleRate);
  for (let i = 0; i < length; i++) {
    const seconds = i / sampleRate;
    const squareSum = frequencies.reduce((sum, frequency) =>
      sum + (Math.sin(2 * Math.PI * frequency * seconds) >= 0 ? 1 : -1), 0);
    const envelope = Math.min(1, i / fadeSamples, (length - 1 - i) / fadeSamples);
    pcm.writeInt16LE(Math.round(squareSum * 0.23 * envelope * 32767), (start + i) * 2);
  }
}

for (let pulse = 0; pulse < 3; pulse++) {
  writeTone(pulse * (pulseSamples + silenceSamples), pulseSamples);
}
writeTone(3 * (pulseSamples + silenceSamples), finalSamples);

const wav = Buffer.alloc(44 + pcm.length);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); // PCM
wav.writeUInt16LE(1, 22); // mono
wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(pcm.length, 40);
pcm.copy(wav, 44);

writeFileSync(fileURLToPath(new URL('../public/assets/eas-alert.wav', import.meta.url)), wav);
