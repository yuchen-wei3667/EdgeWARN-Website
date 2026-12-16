import type { ReceivingState } from '@edgewarn/web-utils/nexrad/feed';

/**
 * What a screen reader says when the Receiving state changes. The angle and the fraction are progress,
 * so they stay out of it: a new sweep does not re-announce, a new state does.
 */
export function receivingAnnouncement(state: ReceivingState): string {
    return state.kind === 'receiving' ? 'Receiving' : state.text;
}
