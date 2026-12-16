import { describe, expect, it } from 'vitest';
import { detectDevice } from './device.js';

describe('detectDevice (H 2절: device kind, not width alone)', () => {
  it('treats portrait and landscape phones as phone via coarse pointer and short side', () => {
    expect(detectDevice({ coarsePointer: true, shortSide: 360, viewportWidth: 360 })).toBe('phone');
    expect(detectDevice({ coarsePointer: true, shortSide: 390, viewportWidth: 844 })).toBe('phone');
  });

  it('uses desktop navigation at the 768px tablet boundary', () => {
    expect(detectDevice({ coarsePointer: true, shortSide: 768, viewportWidth: 768 })).toBe(
      'desktop'
    );
    expect(detectDevice({ coarsePointer: true, shortSide: 768, viewportWidth: 1024 })).toBe(
      'desktop'
    );
  });

  it('falls back to phone tabs in a narrow desktop window', () => {
    expect(detectDevice({ coarsePointer: false, shortSide: 1080, viewportWidth: 767 })).toBe(
      'phone'
    );
    expect(detectDevice({ coarsePointer: false, shortSide: 1080, viewportWidth: 768 })).toBe(
      'desktop'
    );
  });

  it('keeps non-coarse desktop viewports on the sidebar layout', () => {
    expect(detectDevice({ coarsePointer: false, shortSide: 800, viewportWidth: 1280 })).toBe(
      'desktop'
    );
    expect(detectDevice({ coarsePointer: true, shortSide: 1024, viewportWidth: 1280 })).toBe(
      'desktop'
    );
  });
});
