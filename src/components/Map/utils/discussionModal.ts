export interface DiscussionModalOptions {
    title: string;
    sourceLabel: 'NWS' | 'SPC' | 'WPC';
    accentColor: string;
    loadContent: (signal: AbortSignal) => Promise<string>;
    footerLink?: {
        href: string;
        label: string;
    };
}

let closeActiveModal: (() => void) | null = null;

function createElement<K extends keyof HTMLElementTagNameMap>(
    tagName: K,
    className: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tagName);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

export function openDiscussionModal({
    title,
    sourceLabel,
    accentColor,
    loadContent,
    footerLink,
}: DiscussionModalOptions): void {
    closeActiveModal?.();

    const previouslyFocused = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const controller = new AbortController();
    const overlay = createElement('div', 'discussion-modal-overlay');
    overlay.style.setProperty('--discussion-modal-accent', accentColor);

    const dialog = createElement('section', 'discussion-modal');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'discussion-modal-title');

    const header = createElement('header', 'discussion-modal__header');
    const headingGroup = createElement('div', 'discussion-modal__heading');
    const kicker = createElement(
        'div',
        'discussion-modal__kicker',
        sourceLabel === 'NWS' ? 'NWS alert' : `${sourceLabel} discussion`,
    );
    const heading = createElement('h2', 'discussion-modal__title', title);
    heading.id = 'discussion-modal-title';
    headingGroup.append(kicker, heading);

    const closeButton = createElement('button', 'discussion-modal__close');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close discussion');
    closeButton.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
        </svg>`;
    header.append(headingGroup, closeButton);

    const body = createElement('div', 'discussion-modal__body custom-scrollbar');
    body.setAttribute('aria-live', 'polite');
    const loading = createElement('div', 'discussion-modal__status');
    loading.innerHTML = `
        <svg class="discussion-modal__spinner" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
        </svg>
        <span>Loading discussion…</span>`;
    body.append(loading);
    dialog.append(header, body);

    if (footerLink) {
        const footer = createElement('footer', 'discussion-modal__footer');
        const link = createElement('a', 'discussion-modal__footer-link', footerLink.label);
        link.href = footerLink.href;
        footer.append(link);
        dialog.append(footer);
    }
    overlay.append(dialog);

    let closed = false;
    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') close();
    };
    const close = () => {
        if (closed) return;
        closed = true;
        controller.abort();
        document.removeEventListener('keydown', handleKeyDown);
        overlay.remove();
        if (closeActiveModal === close) closeActiveModal = null;
        previouslyFocused?.focus();
    };

    closeActiveModal = close;
    closeButton.addEventListener('click', close);
    overlay.addEventListener('pointerdown', (event) => {
        if (event.target === overlay) close();
    });
    document.addEventListener('keydown', handleKeyDown);
    document.body.append(overlay);
    closeButton.focus();

    void loadContent(controller.signal)
        .then((content) => {
            if (closed) return;
            const text = createElement('pre', 'discussion-modal__text', content);
            body.replaceChildren(text);
        })
        .catch((error: unknown) => {
            if (closed || controller.signal.aborted) return;
            const message = error instanceof Error
                ? error.message
                : 'The discussion text could not be loaded.';
            const errorState = createElement('div', 'discussion-modal__status discussion-modal__status--error');
            errorState.append(
                createElement('strong', '', 'Unable to load discussion'),
                createElement('span', '', message),
            );
            body.replaceChildren(errorState);
        });
}
