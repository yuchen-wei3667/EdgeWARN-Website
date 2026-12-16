'use client';

import { useCallback, useState } from 'react';

export interface FamilyMemory {
    /** Last product shown in each family, by family id. */
    last: Record<string, string>;
    remember: (familyId: string, productId: string) => void;
}

/**
 * Remembers the last product shown in each family, so a family's switch can bring it back. Lives above
 * the Map layers window so closing the window keeps it.
 */
export function useFamilyMemory(): FamilyMemory {
    const [last, setLast] = useState<Record<string, string>>({});
    const remember = useCallback((familyId: string, productId: string) => {
        setLast((previous) => (previous[familyId] === productId ? previous : { ...previous, [familyId]: productId }));
    }, []);
    return { last, remember };
}
