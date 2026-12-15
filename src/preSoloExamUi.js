/**
 * Pure helpers for pre-solo exam lesson panel controls (testable without DOM).
 */

/** @returns {'start' | 'review'} */
export function preSoloPrimaryAction({ hasAttempt = false } = {}) {
  return hasAttempt ? 'review' : 'start';
}

/**
 * Whether the lesson panel must render a visible Start / Review control.
 * Always true once exam meta has loaded (attempt or not).
 */
export function preSoloMustShowPrimaryControl({ metaLoaded = false } = {}) {
  return Boolean(metaLoaded);
}

/**
 * Marker attributes the lesson page must expose for the primary control.
 * Used by UI tests to lock the Start-exam path.
 */
export function preSoloPrimaryControlMarkers(action) {
  if (action === 'review') {
    return { buttonAttr: 'data-pre-solo-review', label: 'Review results' };
  }
  return { buttonAttr: 'data-pre-solo-start', label: 'Start exam' };
}
