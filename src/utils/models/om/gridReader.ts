import { OmDataType, OmFileReader } from '@openmeteo/file-reader';
import { levelFromValues } from '@edgewarn/web-utils/grib2';
import { componentAlias, composeTransforms, ModelMissing, modelFileUrl, RangeSource, resolveVariable, type ModelFetcher, type RangeReadStats, type SourceAdapter } from '@edgewarn/web-utils/models';
import { OmSpatialChildren } from './spatialChildren.ts';

/**
 * Largest byte range the OM decoder asks for at once. The reader's 64 KiB default fetches a whole-grid field one block
 * at a time (16 sequential requests for a 1 MB HRDPS West field); this reads it as its index and one data range.
 */
const OM_IO_SIZE_MAX = BigInt(4 * 1024 * 1024);

/** A worker's existing OM range reader, kept separate for each fetcher/cache and its injected network. */
const readers = new WeakMap<ModelFetcher, { source: RangeSource; children: OmSpatialChildren }>();

export const omGridAdapter: SourceAdapter = {
    async readInputs(req, { fetcher, check, onLoading }) {
        let shared = readers.get(fetcher);
        if (!shared) {
            shared = {
                source: new RangeSource({ maxBytes: 16 * 1024 * 1024,
                    fetch: (input, init) => fetcher.slot(() => (fetcher.opts.fetch ?? fetch)(input, init)) }),
                children: new OmSpatialChildren(),
            };
            readers.set(fetcher, shared);
        }
        const stats: RangeReadStats = { bytesFetched: 0, requests: 0, reads: [] };
        const roots = new Map<string, OmFileReader>();
        const controller = new AbortController();
        const signal = controller.signal;
        try {
            const levels = [];
            for (const sel of req.selectors) {
                check();
                const url = modelFileUrl(req.dataset, req.initMs, req.dataset.fileOf(sel.file, req.product), req.step);
                let root = roots.get(url);
                if (!root) {
                    const backend = shared.source.backend(url, 'listed', stats, signal, 16384);
                    root = await OmFileReader.create({ ...backend,
                        getBytes: (offset, size) => { check(); return backend.getBytes(offset, size); } });
                    roots.set(url, root);
                }
                const alias = componentAlias(req.dataset, sel);
                const variable = resolveVariable(req.dataset, sel.variable, sel.exact, sel.level);
                onLoading?.(`Loading forecast inputs: ${levels.length} of ${req.selectors.length}`);
                const child = await shared.children.find(root, `${req.dataset.id}:${sel.file}`, variable);
                if (!child) throw new ModelMissing(`${variable} is not in ${url}`);
                try {
                    const dimensions = child.getDimensions();
                    const { nx, ny } = req.dataset.grid;
                    if (dimensions.length !== 2 || dimensions[0] !== ny || dimensions[1] !== nx) {
                        throw new Error(`${variable} array dimensions ${dimensions.join('x')} differ from ${ny}x${nx}`);
                    }
                    const values = await child.read({ type: OmDataType.FloatArray, signal, ioSizeMax: OM_IO_SIZE_MAX,
                        ranges: [{ start: 0, end: ny }, { start: 0, end: nx }] });
                    check();
                    onLoading?.(`Decoding forecast inputs: ${levels.length + 1} of ${req.selectors.length}`);
                    levels.push(levelFromValues(values, nx, ny, req.level, req.dataset.factors[req.level],
                        sel.reducer ?? req.reducer, composeTransforms(alias?.transform, sel.transform), sel.validMax));
                } finally { child.dispose(); }
            }
            return { grid: req.dataset.grid, levels, reads: stats.reads, fetched: stats.bytesFetched };
        } finally {
            controller.abort();
            for (const root of roots.values()) root.dispose();
            fetcher.stats.bytesFetched += stats.bytesFetched;
            fetcher.stats.requests += stats.requests;
        }
    },
};
