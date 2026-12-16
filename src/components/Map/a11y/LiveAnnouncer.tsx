/**
 * A polite status region that stays mounted and is visually hidden. Screen readers announce text that
 * changes inside a region that already exists, so mount this with its parent and change only `text`.
 */
export function LiveAnnouncer({ text }: { text: string }) {
    return <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{text}</div>;
}
