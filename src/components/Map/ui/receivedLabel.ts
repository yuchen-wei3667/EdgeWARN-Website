/** Whole percent of a cut received; 100 only once it is complete. */
const percentOf = (received: number) => (received >= 1 ? 100 : Math.floor(received * 100));

/** How much of an elevation cut has arrived, as load progress: "Loaded", "Loading 40%", "Not loaded". */
export function receivedLabel(value: number | null): { text: string; loading: boolean } {
    if (value === null) return { text: '', loading: false };
    const percent = percentOf(value);
    if (percent === 100) return { text: 'Loaded', loading: false };
    if (percent === 0) return { text: 'Not loaded', loading: false };
    return { text: `Loading ${percent}%`, loading: true };
}
