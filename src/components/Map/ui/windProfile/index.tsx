import { Wind } from 'lucide-react';
import type { FloatingWindowDefinition } from '../floating';
import { WindProfileView, type WindProfileInput } from './WindProfileView';

/** The floating window definition for Wind profile; the station card's button opens it, so it has no side-rail button. */
export function windProfileWindow(input: WindProfileInput): FloatingWindowDefinition {
    return {
        id: 'profile',
        label: 'Wind profile',
        title: 'Wind profile',
        subtitle: input.siteId,
        icon: <Wind aria-hidden="true" />,
        children: <WindProfileView key={input.siteId} {...input} />,
    };
}
