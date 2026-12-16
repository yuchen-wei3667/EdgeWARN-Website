import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS, EXPORT_REGIONS, EXPORT_SIZES, EXPORT_VIDEO_FORMATS } from '../../../config/models/export.ts';
import { fieldsForModel } from '@edgewarn/web-utils/models';
import { getDataset, VIEWER_MODEL_IDS, type ModelId } from '@edgewarn/web-utils/models';
import { offeredProducts } from '@edgewarn/web-utils/models';
import { AUTOMATION_PARAMS } from './automation.ts';
import { AUTOMATION_MODELS_PATH } from './guideRequest.ts';

/** Example links as queries, built from the first viewer model so no model is named here; a test parses every one. */
export const guideExamples = (): readonly { title: string; query: string }[] => {
    const model = VIEWER_MODEL_IDS[0];
    return [
        { title: 'Image of the first published step of the default field, full model domain', query: `mode=image&model=${model}` },
        { title: 'Image six hours into the latest run, Northeast, portrait, downloaded when ready', query: `mode=image&model=${model}&fh=6&region=northeast&size=portrait&download=1` },
        { title: 'JPEG of the CONUS, landscape', query: `mode=image&format=jpeg&model=${model}&region=conus&size=landscape` },
        { title: 'MP4 of every second step for the first 18 hours', query: `mode=video&model=${model}&fhTo=18&every=2&fps=8&region=conus&size=landscape` },
        { title: 'WebM square video of a drawn box', query: `mode=video&format=webm&model=${model}&region=box&box=-100,30,-90,40&size=square&every=3` },
    ];
};

/** `model` narrows the model list to that model's products and fields. */
export function buildGuide(origin: string, model: string | null = null) {
    const usage = `${AUTOMATION_MODELS_PATH}?<params>`;
    const known = VIEWER_MODEL_IDS.find(id => id === model) as ModelId | undefined;
    return {
        name: 'EdgeWARN model export',
        about: 'Open the link in a browser. It renders the image or video there with WebGL and WebCodecs, then offers it as a download. Nothing is rendered on the server.',
        usage,
        status: {
            attribute: 'data-export-status',
            values: ['idle', 'running', 'done', 'error', 'cancelled'],
            progress: 'data-export-progress (0 to 1)',
            name: 'data-export-name',
            error: 'data-export-error',
            download: 'a#export-download',
            wait: `Wait for [data-export-status="done"] (or "error"), then read the href of a#export-download.`,
        },
        params: AUTOMATION_PARAMS,
        sizes: EXPORT_SIZES.map(({ id, width, height }) => ({ id, width, height })),
        regions: EXPORT_REGIONS.map(({ id, label, group, bounds }) => ({ id, label, group, bounds })),
        formats: { image: EXPORT_IMAGE_FORMATS.map(f => f.id), video: [...EXPORT_VIDEO_FORMATS] },
        models: (known ? [known] : VIEWER_MODEL_IDS).map(id => {
            const dataset = getDataset(id);
            const products = offeredProducts(dataset);
            return {
                id,
                label: dataset.label,
                products,
                defaultField: dataset.defaultField,
                ...(known ? { fields: Object.fromEntries(products.map(p => [p, fieldsForModel(id, p).map(f => f.id)])) } : { fields: `${origin}${AUTOMATION_MODELS_PATH}/guide?model=${id}` }),
            };
        }),
        limits: { maxFrames: EXPORT_LIMITS.maxFrames, fps: EXPORT_LIMITS.fpsChoices, defaultFps: EXPORT_LIMITS.defaultFps },
        examples: guideExamples().map(({ title, query }) => ({ title, url: `${origin}${AUTOMATION_MODELS_PATH}?${query}` })),
        notes: [
            'Needs a browser with WebGL; video also needs WebCodecs (a current Chrome, Edge or Safari).',
            'A bad value stops the export and lists every problem. Nothing falls back to a different export.',
            'A missing forecast step stops the job and names the valid time.',
            'Keep the page visible: a hidden tab renders slower.',
            ...(model && !known ? [`Unknown model '${model}'. Showing every model.`] : []),
        ],
    };
}
