import { SoundingRunner } from '../utils/sounding/soundingRunner';
import type { SoundingRequest, SoundingResponse } from '../utils/sounding/protocol';

/** Point profiles from Open-Meteo's copy, and the sounding science over them: its own worker, so the GPL reader and WASM load only for a sounding. */
const runner = new SoundingRunner({
    post: (message: SoundingResponse) => (self as unknown as Worker).postMessage(message),
});

self.onmessage = (event: MessageEvent<SoundingRequest>) => {
    void runner.handle(event.data);
};
