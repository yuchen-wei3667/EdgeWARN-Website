/**
 * Whether a modal sheet is open. While it is, the dispatcher runs no binding except the one that
 * opens or closes the sheet, so arrows, N, / and the tool keys cannot act behind it.
 */
let open = false;

export const setModalOpen = (next: boolean): void => { open = next; };
export const modalOpen = (): boolean => open;
