/**
 * P04 note list model (H P04, J 8절 "노트 목록").
 *
 * Pure helpers over the local IndexedDB rows: row projection, text/structured
 * filters, status labels and badge counts. The screen keeps only view state.
 */
import type {
  CardRow,
  DeckRow,
  NoteRow,
  NoteTagRow,
  NoteTypeRow,
  SettingsRow
} from '../../client/db/tables.js';
import { plainText } from '../../core/text/plain.js';
import { normalizeSortText } from '../../core/text/normalize.js';
import { isReviewStatus } from './review-count.js';

export type NoteTab = 'notes' | 'review';

/** E 3절 `/notes?tab=review` deep link; unknown or missing values fall back to notes. */
export function parseNoteTab(value: string | null | undefined): NoteTab {
  return value === 'review' ? 'review' : 'notes';
}

export type NoteStatusFilter = 'all' | 'active' | 'draft' | 'pending_delete';
export type CardStateFilter = 'all' | 'new' | 'learning' | 'review' | 'relearning';
export type SuspendedFilter = 'all' | 'yes' | 'no';

export interface NoteFilters {
  tab: NoteTab;
  search: string;
  deck: string;
  tag: string;
  notetype: string;
  status: NoteStatusFilter;
  cardState: CardStateFilter;
  suspended: SuspendedFilter;
  leech: boolean;
}

/**
 * P04 layout breakpoint (H 2절·P04, J 8절): below 768px uses the phone card
 * list; 768px and up uses the desktop table with the fixed editor panel. CSS
 * and click handling share these queries so the panel cannot become dead UI.
 */
export const NOTE_LIST_PHONE_MAX_WIDTH = 767;
export const NOTE_LIST_PHONE_QUERY = `(max-width: ${NOTE_LIST_PHONE_MAX_WIDTH}px)`;
export const NOTE_LIST_PANEL_QUERY = `(min-width: ${NOTE_LIST_PHONE_MAX_WIDTH + 1}px)`;

export const EMPTY_FILTERS: NoteFilters = {
  tab: 'notes',
  search: '',
  deck: 'all',
  tag: 'all',
  notetype: 'all',
  status: 'all',
  cardState: 'all',
  suspended: 'all',
  leech: false
};

export interface NoteListItem {
  id: string;
  sortText: string;
  subtitle: string;
  notetype: string;
  notetypeName: string;
  deckId: string;
  deckLabel: string;
  groupName: string | null;
  tags: string[];
  status: string;
  nextDueAt: number | null;
  cardStates: number[];
  suspended: boolean;
  leech: boolean;
  updatedAt: number;
  searchText: string;
}

const STATUS_LABELS: Record<string, string> = {
  active: '활성',
  draft: '초안',
  pending_delete: '삭제 대기'
};

const CARD_STATE_LABELS: Record<number, string> = {
  0: '신규',
  1: '학습 중',
  2: '복습',
  3: '재학습'
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function cardStateLabel(state: number): string {
  return CARD_STATE_LABELS[state] ?? String(state);
}

/** P05 new note default: built-in `basic` when active, else the first active type. */
export function defaultNoteTypeId(
  types: readonly Pick<NoteTypeRow, 'id' | 'archived_at'>[]
): string {
  const active = types.filter((type) => type.archived_at === null);
  if (active.some((type) => type.id === 'basic')) return 'basic';
  return active[0]?.id ?? '';
}

export function deckLabel(deck: Pick<DeckRow, 'group_name' | 'name'> | undefined): string {
  if (!deck) return '알 수 없는 덱';
  return deck.group_name ? `${deck.group_name} / ${deck.name}` : deck.name;
}

export function countAdvancedFilters(filters: NoteFilters): number {
  return [
    filters.status !== 'all',
    filters.cardState !== 'all',
    filters.suspended !== 'all',
    filters.leech
  ].filter(Boolean).length;
}

export function noteSubtitle(
  fields: Record<string, string> | null | undefined,
  sortText: string
): string {
  const normalizedSort = normalizeSortText(sortText);
  for (const value of Object.values(fields ?? {})) {
    if (typeof value !== 'string') continue;
    const plain = plainText(value).trim();
    if (plain.length === 0) continue;
    if (normalizeSortText(plain) === normalizedSort) continue;
    return plain;
  }
  return '';
}

function noteSearchText(
  fields: Record<string, string> | null | undefined,
  sortText: string
): string {
  return normalizeSortText(
    `${sortText} ${Object.values(fields ?? {})
      .map(plainText)
      .join(' ')}`
  );
}

export function buildNoteListItems(input: {
  notes: readonly NoteRow[];
  cards: readonly CardRow[];
  tags: readonly NoteTagRow[];
  decks: readonly DeckRow[];
  types: readonly NoteTypeRow[];
  settings: SettingsRow | null;
}): NoteListItem[] {
  const deckById = new Map(input.decks.map((row) => [row.id, row]));
  const typeNameById = new Map(input.types.map((row) => [row.id, row.name]));
  const tagsByNote = new Map<string, string[]>();
  for (const row of input.tags) {
    if (row.deleted_at !== null) continue;
    const list = tagsByNote.get(row.note_id) ?? [];
    list.push(row.tag);
    tagsByNote.set(row.note_id, list);
  }

  const cardsByNote = new Map<string, CardRow[]>();
  for (const row of input.cards) {
    if (row.deleted_at !== null) continue;
    const list = cardsByNote.get(row.note_id) ?? [];
    list.push(row);
    cardsByNote.set(row.note_id, list);
  }

  const threshold = input.settings?.leech_threshold ?? 8;

  return input.notes
    .filter((row) => row.deleted_at === null)
    .map((row) => {
      const cards = cardsByNote.get(row.id) ?? [];
      const tags = (tagsByNote.get(row.id) ?? []).sort();
      const deck = deckById.get(row.deck_id);
      const dueValues = cards
        .map((card) => card.due_at)
        .filter((value): value is number => Number.isFinite(value));

      const fields = row.fields;
      const sortText = row.sort_text;
      let cachedSubtitle: string | undefined;
      let cachedSearchText: string | undefined;
      const item = {
        id: row.id,
        sortText: row.sort_text,
        notetype: row.notetype,
        notetypeName: typeNameById.get(row.notetype) ?? row.notetype,
        deckId: row.deck_id,
        deckLabel: deckLabel(deck),
        groupName: deck?.group_name ?? null,
        tags,
        status: row.status,
        nextDueAt: dueValues.length > 0 ? Math.min(...dueValues) : null,
        cardStates: [...new Set(cards.map((card) => card.state))].sort(),
        suspended: cards.some((card) => card.suspended === 1),
        leech: tags.includes('leech') || cards.some((card) => card.lapses >= threshold),
        updatedAt: row.updated_at
      };
      Object.defineProperty(item, 'subtitle', {
        enumerable: true,
        configurable: true,
        get() {
          cachedSubtitle ??= noteSubtitle(fields, sortText);
          return cachedSubtitle;
        }
      });
      Object.defineProperty(item, 'searchText', {
        enumerable: true,
        configurable: true,
        get() {
          cachedSearchText ??= noteSearchText(fields, sortText);
          return cachedSearchText;
        }
      });
      return item as NoteListItem;
    });
}

export function filterNoteItems(
  items: readonly NoteListItem[],
  filters: NoteFilters
): NoteListItem[] {
  const search = normalizeSortText(filters.search);

  return items
    .filter((item) => {
      const reviewStatus = isReviewStatus(item.status);
      if (filters.tab === 'review' && !reviewStatus) return false;
      if (filters.tab === 'notes' && filters.status !== 'all' && item.status !== filters.status) {
        return false;
      }

      if (filters.deck.startsWith('deck:') && item.deckId !== filters.deck.slice(5)) {
        return false;
      }
      if (filters.deck.startsWith('group:') && item.groupName !== filters.deck.slice(6)) {
        return false;
      }
      if (filters.tag !== 'all' && !item.tags.includes(filters.tag)) return false;
      if (filters.notetype !== 'all' && item.notetype !== filters.notetype) return false;

      if (filters.cardState !== 'all') {
        const state = { new: 0, learning: 1, review: 2, relearning: 3 }[filters.cardState];
        if (!item.cardStates.includes(state)) return false;
      }

      if (filters.suspended === 'yes' && !item.suspended) return false;
      if (filters.suspended === 'no' && item.suspended) return false;
      if (filters.leech && !item.leech) return false;
      if (search.length > 0 && !item.searchText.includes(search)) return false;

      return true;
    })
    .sort((left, right) =>
      left.sortText === right.sortText
        ? left.id.localeCompare(right.id)
        : left.sortText.localeCompare(right.sortText)
    );
}

/** Immutable selection updates for the virtualized note list. */
export function toggleSelection(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllSelection(
  selected: ReadonlySet<string>,
  rows: readonly Pick<NoteListItem, 'id'>[],
  deselect: boolean
): Set<string> {
  const next = new Set(selected);
  if (deselect) {
    for (const row of rows) next.delete(row.id);
  } else {
    for (const row of rows) next.add(row.id);
  }
  return next;
}

export function removeFromSelection(
  selected: ReadonlySet<string>,
  ids: readonly string[]
): Set<string> {
  const idSet = new Set(ids);
  const next = new Set<string>();
  for (const id of selected) {
    if (!idSet.has(id)) next.add(id);
  }
  return next;
}

export function countReviewBadge(items: readonly NoteListItem[]): number {
  let count = 0;
  for (const item of items) {
    if (isReviewStatus(item.status)) count += 1;
  }
  return count;
}

export function collectTags(items: readonly NoteListItem[]): string[] {
  return [...new Set(items.flatMap((item) => item.tags))].sort();
}

export interface DeckFilterOption {
  value: string;
  label: string;
  group: string | null;
}

export function buildDeckFilterOptions(decks: readonly DeckRow[]): DeckFilterOption[] {
  const active = decks.filter((row) => row.deleted_at === null);
  const groups = [
    ...new Set(active.map((row) => row.group_name).filter((name) => name !== null))
  ].sort();
  const options: DeckFilterOption[] = groups.map((group) => ({
    value: `group:${group}`,
    label: `${group} (그룹 전체)`,
    group
  }));
  for (const deck of active.sort((left, right) =>
    deckLabel(left).localeCompare(deckLabel(right))
  )) {
    options.push({ value: `deck:${deck.id}`, label: deckLabel(deck), group: deck.group_name });
  }
  return options;
}

/** Next review label in the settings timezone; `null` means no active card. */
export function formatDue(dueAt: number | null, now: number, timezone: string): string {
  if (dueAt === null) return '—';
  if (dueAt <= now) return '지금';
  const formatter = new Intl.DateTimeFormat('ko-KR', {
    timeZone: timezone,
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  return formatter.format(new Date(dueAt));
}

export function findDuplicateNote(
  notes: readonly NoteRow[],
  notetype: string,
  checksum: number,
  excludeId: string
): NoteRow | undefined {
  return notes.find(
    (row) =>
      row.deleted_at === null &&
      row.id !== excludeId &&
      row.notetype === notetype &&
      row.checksum === checksum
  );
}
