import { describe, expect, it } from 'vitest';
import {
  buildVirtualPlan,
  computeVirtualWindow,
  nextRowIndex,
  pageSizeForViewport,
  scrollTopForRow,
  NOTE_LIST_OVERSCAN
} from './virtual.js';

describe('computeVirtualWindow', () => {
  const base = { rowHeight: 100, viewportHeight: 500, overscan: 2 };

  it('returns an empty window for an empty list', () => {
    expect(computeVirtualWindow({ ...base, total: 0, scrollTop: 0 })).toEqual({
      start: 0,
      end: 0,
      padTop: 0,
      padBottom: 0,
      totalHeight: 0
    });
    expect(computeVirtualWindow({ ...base, total: -3, scrollTop: 0 }).end).toBe(0);
  });

  it('starts at the top with overscan and matches total height', () => {
    const window = computeVirtualWindow({ ...base, total: 1000, scrollTop: 0 });
    expect(window.start).toBe(0);
    expect(window.end).toBe(7);
    expect(window.padTop).toBe(0);
    expect(window.padBottom).toBe((1000 - 7) * 100);
    expect(window.totalHeight).toBe(100_000);
  });

  it('centers the window on mid-list scrollTop', () => {
    const window = computeVirtualWindow({ ...base, total: 1000, scrollTop: 25_000 });
    expect(window.start).toBe(248);
    expect(window.end).toBe(257);
    expect(window.padTop).toBe(24_800);
    expect(window.padBottom).toBe((1000 - 257) * 100);
  });

  it('clamps at the bottom boundary and beyond total height', () => {
    const atBottom = computeVirtualWindow({ ...base, total: 10, scrollTop: 500 });
    expect(atBottom.start).toBe(3);
    expect(atBottom.end).toBe(10);
    expect(atBottom.padBottom).toBe(0);

    const pastBottom = computeVirtualWindow({ ...base, total: 10, scrollTop: 99_999 });
    expect(pastBottom.start).toBe(8);
    expect(pastBottom.end).toBe(10);
    expect(pastBottom.padBottom).toBe(0);
  });

  it('handles fractional scroll positions and negative scroll', () => {
    const fractional = computeVirtualWindow({ ...base, total: 100, scrollTop: 250.5 });
    expect(fractional.start).toBe(0);
    expect(fractional.end).toBe(10);
    expect(computeVirtualWindow({ ...base, total: 100, scrollTop: -50 }).start).toBe(0);
  });

  it('shows at least one visible row when the viewport height is zero', () => {
    const window = computeVirtualWindow({
      total: 10,
      scrollTop: 300,
      viewportHeight: 0,
      rowHeight: 100,
      overscan: 0
    });
    expect(window.start).toBe(3);
    expect(window.end).toBe(4);
  });

  it('uses the 6-row overscan constant by default in the list', () => {
    expect(NOTE_LIST_OVERSCAN).toBe(6);
  });
});

describe('buildVirtualPlan', () => {
  const window = { start: 10, end: 16, totalHeight: 10_000 };

  it('renders one slice with padding before and after', () => {
    expect(buildVirtualPlan(window, null, 100, 100)).toEqual({
      slices: [{ start: 10, end: 16, padBefore: 1000 }],
      padAfter: 8400,
      totalHeight: 10_000
    });
  });

  it('keeps a pinned row outside the window as a separate slice', () => {
    const before = buildVirtualPlan(window, 2, 100, 100);
    expect(before.slices).toEqual([
      { start: 2, end: 3, padBefore: 200 },
      { start: 10, end: 16, padBefore: 700 }
    ]);
    expect(before.padAfter).toBe(8400);

    const after = buildVirtualPlan(window, 50, 100, 100);
    expect(after.slices).toEqual([
      { start: 10, end: 16, padBefore: 1000 },
      { start: 50, end: 51, padBefore: 3400 }
    ]);
    expect(after.padAfter).toBe(4900);
  });

  it('merges a pinned row adjacent to the window', () => {
    expect(buildVirtualPlan(window, 9, 100, 100).slices).toEqual([
      { start: 9, end: 16, padBefore: 900 }
    ]);
    expect(buildVirtualPlan(window, 16, 100, 100).slices).toEqual([
      { start: 10, end: 17, padBefore: 1000 }
    ]);
  });

  it('ignores out-of-range pinned rows and empty windows', () => {
    expect(buildVirtualPlan(window, 100, 100, 100).slices).toHaveLength(1);
    expect(buildVirtualPlan({ start: 0, end: 0, totalHeight: 0 }, null, 0, 100)).toEqual({
      slices: [],
      padAfter: 0,
      totalHeight: 0
    });
  });
});

describe('row keyboard navigation helpers', () => {
  it('moves by one, jumps to bounds, and pages by viewport', () => {
    expect(nextRowIndex(5, 'ArrowUp', 10, 4)).toBe(4);
    expect(nextRowIndex(0, 'ArrowUp', 10, 4)).toBe(0);
    expect(nextRowIndex(9, 'ArrowDown', 10, 4)).toBe(9);
    expect(nextRowIndex(5, 'Home', 10, 4)).toBe(0);
    expect(nextRowIndex(5, 'End', 10, 4)).toBe(9);
    expect(nextRowIndex(5, 'PageUp', 10, 4)).toBe(1);
    expect(nextRowIndex(1, 'PageUp', 10, 4)).toBe(0);
    expect(nextRowIndex(5, 'PageDown', 10, 4)).toBe(9);
    expect(nextRowIndex(2, 'PageDown', 5000, 4)).toBe(6);
  });

  it('returns -1 for an empty list and never uses a zero page size', () => {
    expect(nextRowIndex(0, 'ArrowDown', 0, 4)).toBe(-1);
    expect(pageSizeForViewport(0, 84)).toBe(1);
    expect(pageSizeForViewport(84 * 7.5, 84)).toBe(7);
  });

  it('scrolls only when the row is outside the viewport', () => {
    expect(scrollTopForRow(10, 0, 400, 100)).toBe(700);
    expect(scrollTopForRow(2, 500, 400, 100)).toBe(200);
    expect(scrollTopForRow(6, 400, 400, 100)).toBe(400);
  });
});
