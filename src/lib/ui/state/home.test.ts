import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { State } from 'ts-fsrs';
import { getRuntime } from '../runtime.js';
import { homeState } from './home.svelte.js';

const NOW = Date.parse('2026-06-15T12:00:00.000Z');
const DAY = 86_400_000;

async function seedDueReviews(count: number): Promise<void> {
  const db = getRuntime().db;
  await Promise.all([
    db.settings.clear(),
    db.deck.clear(),
    db.note.clear(),
    db.card.clear(),
    db.note_type.clear(),
    db.note_type_version.clear(),
    db.note_tag.clear(),
    db.review_log.clear(),
    db.review_undo.clear()
  ]);
  await db.settings.put({
    id: 'singleton',
    timezone: 'UTC',
    day_start_hour: 0,
    theme: 'system',
    mcp_notes_as_draft: 1,
    desired_retention: 0.9,
    learning_steps: '1m 10m',
    relearning_steps: '10m',
    maximum_interval: 36500,
    enable_fuzz: 1,
    new_per_day: 20,
    reviews_per_day: 200,
    bury_siblings: 1,
    leech_threshold: 8,
    leech_action: 'tag_and_suspend',
    model: 'FSRS-7',
    weights: [],
    weights_version: 1,
    updated_at: NOW
  });
  await db.deck.put({
    id: 'deck-1',
    group_name: null,
    name: 'Deck',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  });
  await db.note.put({
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'Front', back: 'Back' },
    sort_text: 'Front',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  });
  await db.card.bulkPut(
    Array.from({ length: count }, (_, index) => ({
      id: `card-${index.toString().padStart(3, '0')}`,
      note_id: 'note-1',
      template_id: null,
      card_ord: 0,
      deck_id: 'deck-1',
      state: State.Review,
      due_at: NOW - DAY,
      stability: 1,
      stability_fast: null,
      difficulty: 5,
      step: 0,
      reps: 1,
      lapses: 0,
      last_review_at: NOW - DAY,
      suspended: 0,
      buried_until: null,
      model_version: 'FSRS-7',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    }))
  );
}

async function reloadHome(): Promise<void> {
  const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  try {
    await homeState.reload();
  } finally {
    nowSpy.mockRestore();
  }
}

beforeEach(async () => {
  await seedDueReviews(0);
});

afterEach(() => {
  homeState.stop();
});

describe('P02 home C9 limit warning (C 4절)', () => {
  it('warns when a single deck has more due reviews than the daily review limit', async () => {
    await seedDueReviews(201);
    await reloadHome();

    expect(homeState.error).toBe('');
    expect(homeState.decks[0]?.reviewCount).toBe(200);
    expect(homeState.limitWarning).toBe(true);
  });

  it('does not warn at exactly newPerDay × 10 due reviews', async () => {
    await seedDueReviews(200);
    await reloadHome();

    expect(homeState.decks[0]?.reviewCount).toBe(200);
    expect(homeState.limitWarning).toBe(false);
  });
});
