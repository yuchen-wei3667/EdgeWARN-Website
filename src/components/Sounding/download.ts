const REVOKE_DELAY_MS = 1000;

/** Offers text as a file download through a temporary link. */
export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
