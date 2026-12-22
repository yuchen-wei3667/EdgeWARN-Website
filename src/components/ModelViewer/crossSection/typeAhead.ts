/**
 * Where typing moves the focus in a list, as a native select does it: a word goes to the first label starting with it,
 * from the focused one on; one letter, or the same letter again, goes to the next label starting with that letter.
 * Stays put when nothing matches.
 */
export function typeAhead(labels: readonly string[], typed: string, from: number): number {
    const text = typed.toLowerCase();
    const isOneLetter = [...text].every((letter) => letter === text[0]);
    const word = isOneLetter ? text[0] : text, start = isOneLetter ? from + 1 : Math.max(0, from);
    for (let k = 0; k < labels.length; k++) {
        const at = (start + k) % labels.length;
        if (labels[at].toLowerCase().startsWith(word)) return at;
    }
    return from;
}
