/** Bridge to the EdgeWARN Android app's WebView. Absent in a normal browser. */
declare global {
  interface Window {
    EdgeWarnApp?: {
      postMessage: (message: string) => void;
    };
  }
}

export function isNativeApp(): boolean {
  return typeof window !== 'undefined' && typeof window.EdgeWarnApp?.postMessage === 'function';
}

/** Ask the app to open its native settings. Returns false outside the app. */
export function openNativeSettings(): boolean {
  if (!isNativeApp()) return false;
  window.EdgeWarnApp!.postMessage('open-settings');
  return true;
}
