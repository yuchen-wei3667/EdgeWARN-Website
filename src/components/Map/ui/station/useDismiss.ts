import { useEffect, type RefObject } from 'react';

/** While `open`, a press outside `root` or Escape closes it. Escape goes no further, so it does not also close a window. */
export function useDismiss(open: boolean, root: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        if (!open) return;
        const onPointerDown = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            close();
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
        };
    }, [close, open, root]);
}
