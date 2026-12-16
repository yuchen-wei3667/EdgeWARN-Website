/**
 * Video encoding for the Export studio: WebCodecs `VideoEncoder` frames muxed by mediabunny (MPL-2.0, see
 * THIRD_PARTY_NOTICES.md). H.264 in MP4 where the browser can encode it, VP9 in WebM otherwise. This is the only
 * file that imports mediabunny, and only through `import()`, so the muxer loads when a video starts.
 */

type VideoContainer = 'mp4' | 'webm';
interface VideoChoice { codec: 'avc' | 'vp9'; container: VideoContainer; mimeType: string }

export const NO_VIDEO_ENCODER = 'This browser cannot encode video. Try a current Chrome, Edge, Firefox or Safari.';

/** Codec strings probed for support: H.264 High 4.2 covers every size preset (up to 8,160 macroblocks), then VP9 profile 0. */
const CANDIDATES: readonly (VideoChoice & { probe: string })[] = [
    { codec: 'avc', container: 'mp4', mimeType: 'video/mp4', probe: 'avc1.64002A' },
    { codec: 'vp9', container: 'webm', mimeType: 'video/webm', probe: 'vp09.00.40.08' },
];

type EncoderProbe = { isConfigSupported(config: { codec: string; width: number; height: number; framerate?: number; bitrate?: number }): Promise<{ supported?: boolean }> };

interface CodecPreference {
    /** Tried first. */
    preferred?: VideoContainer;
    /** With `preferred`: fail instead of falling back to the other container. */
    strict?: boolean;
}

const CONTAINER_NAMES: Record<VideoContainer, string> = { mp4: 'MP4', webm: 'WebM' };

/** The first codec the browser can encode at this size, or an error naming what to do. */
export async function pickVideoCodec(size: { width: number; height: number; fps: number }, { preferred, strict }: CodecPreference = {}): Promise<VideoChoice> {
    const encoder = (globalThis as { VideoEncoder?: EncoderProbe }).VideoEncoder;
    if (!encoder?.isConfigSupported) throw new Error(NO_VIDEO_ENCODER);
    const candidates = [...CANDIDATES].sort((a, b) => Number(b.container === preferred) - Number(a.container === preferred));
    const tried = strict && preferred ? candidates.slice(0, 1) : candidates;
    for (const { probe, ...choice } of tried) {
        try {
            const result = await encoder.isConfigSupported({ codec: probe, width: size.width, height: size.height, framerate: size.fps });
            if (result.supported) return choice;
        } catch {
            // An unknown codec string rejects on some browsers; try the next one.
        }
    }
    if (strict && preferred) {
        const other = preferred === 'mp4' ? 'webm' : 'mp4';
        throw new Error(`This browser cannot encode ${CONTAINER_NAMES[preferred]}. Try format=${other}.`);
    }
    throw new Error(NO_VIDEO_ENCODER);
}

/** Presentation time of frame `index`, seconds. */
export const frameTimestamp = (index: number, fps: number) => index / fps;

interface VideoJob {
    choice: VideoChoice;
    /** Encodes what the canvas shows now as frame `index`. Await each call before drawing the next frame. */
    addFrame(index: number): Promise<void>;
    finish(): Promise<Blob>;
    cancel(): Promise<void>;
}

/** Starts an encoder that reads frames from `canvas` (the composited output, already at the output size). */
export async function createVideoEncoder({ canvas, fps, ...preference }: { canvas: HTMLCanvasElement | OffscreenCanvas; fps: number } & CodecPreference): Promise<VideoJob> {
    const choice = await pickVideoCodec({ width: canvas.width, height: canvas.height, fps }, preference);
    const { Output, BufferTarget, CanvasSource, Mp4OutputFormat, WebMOutputFormat, QUALITY_HIGH } = await import('mediabunny');
    const target = new BufferTarget();
    const output = new Output({ format: choice.container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
    const source = new CanvasSource(canvas, { codec: choice.codec, bitrate: QUALITY_HIGH });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    let closed = false;
    return {
        choice,
        addFrame: (index) => {
            if (closed) return Promise.reject(new Error('The video was already finished or cancelled.'));
            return source.add(frameTimestamp(index, fps), 1 / fps);
        },
        async finish() {
            closed = true;
            source.close();
            await output.finalize();
            if (!target.buffer) throw new Error('The video encoder produced no data.');
            return new Blob([target.buffer], { type: choice.mimeType });
        },
        async cancel() {
            closed = true;
            if (output.state === 'finalized' || output.state === 'canceled') return;
            await output.cancel();
        },
    };
}
