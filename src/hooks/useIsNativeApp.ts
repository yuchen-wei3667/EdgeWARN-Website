'use client';

import { useSyncExternalStore } from 'react';
import { isNativeApp } from '@/utils/nativeApp';

const subscribeNever = () => () => {};

/** True inside the EdgeWARN Android app. False on the server and during hydration, so both render the same markup. */
export function useIsNativeApp(): boolean {
  return useSyncExternalStore(subscribeNever, isNativeApp, () => false);
}
