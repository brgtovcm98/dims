/**
 * Dexie schema for the local copy (B 6절, J 3절).
 *
 * Version 1 mirrors the M2 synced tables and client-only tables. Column meaning
 * changes must bump the Dexie version and follow B 5절's add → migrate → drop.
 */
import Dexie, { type Table } from 'dexie';
import type {
  CardRow,
  DeckRow,
  MediaCacheRow,
  MediaRow,
  NoteRow,
  NoteTagRow,
  NoteTypeRow,
  NoteTypeVersionRow,
  OutboxRow,
  ReviewLogRow,
  ReviewUndoRow,
  SchemaConflictRow,
  SchemaInboxRow,
  SettingsRow,
  SyncStateRow
} from './tables.js';

export class DimsDB extends Dexie {
  settings!: Table<SettingsRow, string>;
  deck!: Table<DeckRow, string>;
  note_type!: Table<NoteTypeRow, string>;
  note_type_version!: Table<NoteTypeVersionRow, string>;
  note!: Table<NoteRow, string>;
  card!: Table<CardRow, string>;
  note_tag!: Table<NoteTagRow, [string, string]>;
  review_log!: Table<ReviewLogRow, string>;
  review_undo!: Table<ReviewUndoRow, string>;
  media!: Table<MediaRow, string>;
  outbox!: Table<OutboxRow, number>;
  media_cache!: Table<MediaCacheRow, string>;
  schema_inbox!: Table<SchemaInboxRow, [number, string]>;
  schema_conflict!: Table<SchemaConflictRow, number>;
  sync_state!: Table<SyncStateRow, string>;

  constructor(name = 'dims') {
    super(name);
    this.version(1).stores({
      settings: 'id',
      deck: 'id, group_name, server_seq',
      note_type: 'id, server_seq',
      note_type_version: 'id, type_id, server_seq',
      note: 'id, deck_id, status, [notetype+checksum], updated_at, server_seq',
      card: 'id, note_id, [deck_id+suspended+state+due_at], buried_until, server_seq',
      note_tag: '[note_id+tag], tag, note_id, server_seq',
      review_log: 'id, card_id, review_time, [card_id+review_time], server_seq',
      review_undo: 'id, review_id, server_seq',
      media: 'sha256, server_seq',
      outbox: 'device_seq, entity_id',
      media_cache: 'sha256, uploaded, last_used_at',
      schema_inbox: '[server_seq+entity], entity',
      schema_conflict: 'device_seq, note_id',
      sync_state: 'id'
    });
    // v2 adds deleted_at indexes so countActiveRows (F 4절 "건수 확인") can
    // count tombstones without reading rows. IndexedDB omits null index keys,
    // so active rows (deleted_at === null) are not indexed while tombstones are.
    this.version(2).stores({
      settings: 'id',
      deck: 'id, group_name, server_seq, deleted_at',
      note_type: 'id, server_seq',
      note_type_version: 'id, type_id, server_seq',
      note: 'id, deck_id, status, [notetype+checksum], updated_at, server_seq, deleted_at',
      card: 'id, note_id, [deck_id+suspended+state+due_at], buried_until, server_seq, deleted_at',
      note_tag: '[note_id+tag], tag, note_id, server_seq, deleted_at',
      review_log: 'id, card_id, review_time, [card_id+review_time], server_seq',
      review_undo: 'id, review_id, server_seq',
      media: 'sha256, server_seq',
      outbox: 'device_seq, entity_id',
      media_cache: 'sha256, uploaded, last_used_at',
      schema_inbox: '[server_seq+entity], entity',
      schema_conflict: 'device_seq, note_id',
      sync_state: 'id'
    });
  }
}

let defaultDb: DimsDB | undefined;

/** Shared app database; tests create isolated `new DimsDB(uniqueName)` instead. */
export function getDimsDB(): DimsDB {
  defaultDb ??= new DimsDB();
  return defaultDb;
}

export function createDimsDB(name: string): DimsDB {
  return new DimsDB(name);
}
