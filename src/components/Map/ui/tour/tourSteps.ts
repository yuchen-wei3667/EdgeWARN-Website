/** What the first-visit map tour says and where it points. Pure data, so a test can hold it. */

export type TourTool = 'layers' | 'models' | 'alerts' | 'split';

interface TourToolInfo {
    title: string;
    /** The keyboard shortcut that opens the tool. */
    key: string;
    body: string;
}

/** `part` is null on the rail stop, which asks for the real action; the rest only explain a selector. */
export interface TourStep {
    id: string;
    tool: TourTool;
    part: string | null;
    /** CSS selector of the element to light. The first match in the document is used. */
    anchor: string;
    title: string;
    body: string;
}

export const TOUR_TOOL_ORDER: readonly TourTool[] = ['layers', 'models', 'alerts', 'split'];

export const TOUR_TOOLS: Record<TourTool, TourToolInfo> = {
    layers: { title: 'Map layers', key: 'M', body: 'Turn radar, satellite and other layers on and off.' },
    models: { title: 'Models', key: 'H', body: 'Compare forecast fields from the high-resolution weather models.' },
    alerts: { title: 'Active alerts', key: 'A', body: 'Warnings and watches in force right now.' },
    split: { title: 'Split view', key: 'S', body: 'Show a second map beside this one to compare two products.' },
};

const rail = (tool: TourTool): TourStep => ({
    id: tool,
    tool,
    part: null,
    anchor: `[data-tour="rail-${tool}"]`,
    title: TOUR_TOOLS[tool].title,
    body: TOUR_TOOLS[tool].body,
});

const part = (tool: TourTool, id: string, title: string, body: string): TourStep => ({
    id: `${tool}-${id}`,
    tool,
    part: id,
    anchor: `[data-tour="${tool}-${id}"]`,
    title,
    body,
});

export const TOUR_STEPS: readonly TourStep[] = [
    rail('layers'),
    part('layers', 'search', 'Search', 'Type to filter every layer. Press / on the map to jump straight here.'),
    part('layers', 'category', 'Categories', 'Layers are grouped here. Open a group, then use a switch to turn a layer on and the chips to pick its product.'),
    rail('models'),
    part('models', 'dataset', 'Dataset', 'Each model has its own fields and forecast length.'),
    part('models', 'fields', 'Fields', 'What the model draws: reflectivity, wind, precipitation type and more.'),
    part('models', 'run', 'Run', 'Choose which model run to show. The timeline then continues past now.'),
    rail('alerts'),
    part('alerts', 'list', 'Alert list', 'Pick a warning to zoom to its outline. Alerts also stay drawn on the map.'),
    rail('split'),
    part('split', 'picker', 'Right map layer', 'Choose what the right map shows. The main map keeps its own layers.'),
    part('split', 'hub', 'Divider controls', 'Swap the two sides, link the cursor between them, or close the split.'),
];

/** Where a step sits among the steps of its own tool: "2 of 3". */
export function progressWithinTool(steps: readonly TourStep[], index: number): { at: number; of: number } {
    const tool = steps[index].tool;
    const own = steps.filter((step) => step.tool === tool);
    return { at: own.indexOf(steps[index]) + 1, of: own.length };
}

/** How many tools the tour covers, and which one a step belongs to (for the segmented bar). */
export function toolPosition(steps: readonly TourStep[], index: number): { tool: number; tools: number } {
    const order = steps.map((step) => step.tool).filter((tool, i, all) => all.indexOf(tool) === i);
    return { tool: order.indexOf(steps[index].tool), tools: order.length };
}
