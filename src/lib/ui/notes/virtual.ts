/**
 * Pure virtual-scroll window calculations for the P04 note list
 * (H P04 "목록 가상 스크롤", J 8절 "노트 목록").
 *
 * Row heights are fixed so the visible slice and spacer heights are a simple
 * arithmetic result of the scroll offset and viewport height.
 */

export const NOTE_TABLE_ROW_HEIGHT = 84;
export const NOTE_CARD_HEIGHT = 122;
export const NOTE_CARD_GAP = 10;
export const NOTE_CARD_ROW_HEIGHT = NOTE_CARD_HEIGHT + NOTE_CARD_GAP;
export const NOTE_LIST_OVERSCAN = 6;

export interface VirtualWindowInput {
  total: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  overscan?: number;
}

export interface VirtualWindow {
  /** First rendered index (inclusive). */
  start: number;
  /** Last rendered index (exclusive). */
  end: number;
  padTop: number;
  padBottom: number;
  totalHeight: number;
}

export interface VirtualPlanSlice {
  start: number;
  end: number;
  padBefore: number;
}

export interface VirtualPlan {
  slices: VirtualPlanSlice[];
  padAfter: number;
  totalHeight: number;
}

function safeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function safeScroll(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/** Visible range plus overscan over a fixed-height list. */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const total = safeCount(input.total);
  const rowHeight = Number.isFinite(input.rowHeight) && input.rowHeight > 0 ? input.rowHeight : 0;
  const overscan = safeCount(input.overscan ?? 0);
  if (total === 0 || rowHeight === 0) {
    return { start: 0, end: 0, padTop: 0, padBottom: 0, totalHeight: 0 };
  }

  const totalHeight = total * rowHeight;
  const scrollTop = Math.min(safeScroll(input.scrollTop), totalHeight);
  const viewportHeight = Number.isFinite(input.viewportHeight)
    ? Math.max(0, input.viewportHeight)
    : 0;
  const visibleStart = Math.floor(scrollTop / rowHeight);
  const visibleEnd = Math.ceil((scrollTop + viewportHeight) / rowHeight);
  const start = Math.max(0, Math.min(total, visibleStart - overscan));
  const end = Math.max(start, Math.min(total, Math.max(visibleStart + 1, visibleEnd) + overscan));

  return {
    start,
    end,
    padTop: start * rowHeight,
    padBottom: (total - end) * rowHeight,
    totalHeight
  };
}

/**
 * Splits the window into at most two slices so a focused row scrolled outside
 * the visible range stays mounted (and keeps DOM focus) at its exact offset.
 */
export function buildVirtualPlan(
  window: Pick<VirtualWindow, 'start' | 'end' | 'totalHeight'>,
  pinnedIndex: number | null,
  total: number,
  rowHeight: number
): VirtualPlan {
  if (!Number.isFinite(rowHeight) || rowHeight <= 0 || total <= 0) {
    return { slices: [], padAfter: 0, totalHeight: 0 };
  }
  const totalCount = safeCount(total);
  const ranges: Array<{ start: number; end: number }> = [];
  if (window.start < window.end) {
    ranges.push({ start: window.start, end: window.end });
  }
  if (
    pinnedIndex !== null &&
    Number.isInteger(pinnedIndex) &&
    pinnedIndex >= 0 &&
    pinnedIndex < totalCount &&
    (pinnedIndex < window.start || pinnedIndex >= window.end)
  ) {
    const pinned = { start: pinnedIndex, end: pinnedIndex + 1 };
    ranges.push(pinned);
  }
  ranges.sort((left, right) => left.start - right.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  let cursor = 0;
  const slices: VirtualPlanSlice[] = merged.map((range) => {
    const padBefore = range.start * rowHeight - cursor;
    cursor = range.end * rowHeight;
    return { start: range.start, end: range.end, padBefore };
  });
  const totalHeight = totalCount * rowHeight;
  return {
    slices,
    padAfter: Math.max(0, totalHeight - cursor),
    totalHeight
  };
}

export type RowNavigationKey = 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown';

export function isRowNavigationKey(key: string): key is RowNavigationKey {
  return (
    key === 'ArrowUp' ||
    key === 'ArrowDown' ||
    key === 'Home' ||
    key === 'End' ||
    key === 'PageUp' ||
    key === 'PageDown'
  );
}

export function pageSizeForViewport(viewportHeight: number, rowHeight: number): number {
  if (!Number.isFinite(viewportHeight) || !Number.isFinite(rowHeight) || rowHeight <= 0) return 1;
  return Math.max(1, Math.floor(viewportHeight / rowHeight));
}

/** Next focused row index for Up/Down/Home/End/PageUp/PageDown. */
export function nextRowIndex(
  current: number,
  key: RowNavigationKey,
  total: number,
  pageSize: number
): number {
  if (total <= 0) return -1;
  const clamped = Math.max(0, Math.min(total - 1, current));
  const page = Math.max(1, safeCount(pageSize));
  switch (key) {
    case 'ArrowUp':
      return Math.max(0, clamped - 1);
    case 'ArrowDown':
      return Math.min(total - 1, clamped + 1);
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
    case 'PageUp':
      return Math.max(0, clamped - page);
    case 'PageDown':
      return Math.min(total - 1, clamped + page);
  }
}

/** New scrollTop that brings a row fully into view, or leaves it unchanged. */
export function scrollTopForRow(
  index: number,
  currentScrollTop: number,
  viewportHeight: number,
  rowHeight: number
): number {
  if (!Number.isFinite(rowHeight) || rowHeight <= 0 || index < 0) {
    return Math.max(0, currentScrollTop);
  }
  const current = safeScroll(currentScrollTop);
  const viewport = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < current) return top;
  if (viewport > 0 && bottom > current + viewport) return Math.max(0, bottom - viewport);
  return current;
}
