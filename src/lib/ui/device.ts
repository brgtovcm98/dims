/** Device-kind detection for navigation (H 2절: width is not enough). */

export interface DeviceEnvironment {
  coarsePointer: boolean;
  shortSide: number;
  viewportWidth: number;
}

export function detectDevice(environment?: Partial<DeviceEnvironment>): 'phone' | 'desktop' {
  if (typeof window === 'undefined' && environment === undefined) return 'desktop';
  const coarsePointer =
    environment?.coarsePointer ??
    (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
  const shortSide =
    environment?.shortSide ??
    (typeof window !== 'undefined'
      ? Math.min(window.screen.width, window.screen.height)
      : Number.POSITIVE_INFINITY);
  const viewportWidth =
    environment?.viewportWidth ??
    (typeof window !== 'undefined' ? window.innerWidth : Number.POSITIVE_INFINITY);
  // H 2절 keys on device kind; a narrow desktop window also uses the tabs so
  // the 224px sidebar never squeezes page content below 768px.
  return (coarsePointer && shortSide < 768) || viewportWidth < 768 ? 'phone' : 'desktop';
}

export function isPhoneViewport(): boolean {
  return detectDevice() === 'phone';
}
