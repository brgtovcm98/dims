// @vitest-environment jsdom
/**
 * Characterization safety net for editor media attachment and field previews
 * (P05, D 4절): file validation, local media_cache staging, markdown reference
 * insertion, object URL previews and cleanup.
 */
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;
const CUSTOM_ID = '00000000-0000-7000-8000-000000000091';
const CUSTOM_VERSION_ID = `${CUSTOM_ID}@1`;

const customDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'photo', name: '사진', kind: 'image', required: false },
    { id: 'sound', name: '소리', kind: 'audio', required: false },
    { id: 'back', name: '뒷면', kind: 'markdown', required: false }
  ],
  sort_field_id: 'front',
  templates: [
    {
      id: 't1',
      name: '앞면 → 뒷면',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    }
  ],
  css: ''
};

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];
let nextBlobId = 0;
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  nextBlobId = 0;
  createObjectURL = vi.fn(() => `blob:mock-${++nextBlobId}`);
  revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL
  });

  const db = getRuntime().db;
  await Promise.all([
    db.settings.clear(),
    db.deck.clear(),
    db.note_type.clear(),
    db.note_type_version.clear(),
    db.note.clear(),
    db.card.clear(),
    db.note_tag.clear(),
    db.review_log.clear(),
    db.review_undo.clear(),
    db.outbox.clear(),
    db.sync_state.clear(),
    db.media_cache.clear(),
    db.media.clear()
  ]);
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function mountEditor(props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: null, ...props } }));
  return target;
}

function typeInto(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? '').replace(/\s+/g, ' ');
}

function chooseFiles(target: HTMLElement, files: File[]): void {
  const input = target.querySelector<HTMLInputElement>('.media-file-input')!;
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function seedCustomType(): Promise<void> {
  await saveNoteTypeLocally(getRuntime().store, {
    typeId: CUSTOM_ID,
    name: '미디어 유형',
    definition: customDefinition,
    versionId: CUSTOM_VERSION_ID,
    parentId: null,
    now: NOW
  });
}

describe('NoteEditor media characterization', () => {
  it('attaches an image from the toolbar, stores it locally, and inserts a media reference', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(textarea, 'Before ');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    buttonByText(target, '이미지').click();
    await tick();
    chooseFiles(target, [
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'pixel.png', {
        type: 'image/png'
      })
    ]);
    await waitFor(() => /^Before !\[첨부\]\(\/media\/[0-9a-f]{64}\)$/.test(textarea.value));
    const sha = /\/media\/([0-9a-f]{64})/.exec(textarea.value)![1]!;
    const row = await getRuntime().db.media_cache.get(sha);
    expect(row).toMatchObject({ sha256: sha, mime: 'image/png', size: 4, uploaded: 0 });
    expect(normalizedText(target)).toContain('미디어를 첨부했습니다. 동기화할 때 업로드됩니다.');
  });

  it('attaches audio from the toolbar into the active markdown field', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;

    buttonByText(target, '오디오').click();
    await tick();
    chooseFiles(target, [
      new File([new Uint8Array([4, 3, 2])], 'clip.mp3', { type: 'audio/mpeg' })
    ]);
    await waitFor(() => /^\[sound:[0-9a-f]{64}\]$/.test(textarea.value));
    const sha = /\[sound:([0-9a-f]{64})\]/.exec(textarea.value)![1]!;
    expect(await getRuntime().db.media_cache.get(sha)).toMatchObject({
      mime: 'audio/mpeg',
      size: 3,
      uploaded: 0
    });
    expect(normalizedText(target)).toContain('미디어를 첨부했습니다. 동기화할 때 업로드됩니다.');
  });

  it('attaches image and audio into media fields, shows previews, and revokes URLs on close', async () => {
    await seedCustomType();
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    await waitFor(() => [...typeSelect.options].some((option) => option.value === CUSTOM_ID));
    typeSelect.value = CUSTOM_ID;
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLInputElement>('#field-photo') !== null);
    const photoInput = target.querySelector<HTMLInputElement>('#field-photo')!;
    const soundInput = target.querySelector<HTMLInputElement>('#field-sound')!;
    expect(photoInput.readOnly).toBe(true);
    expect(soundInput.readOnly).toBe(true);

    buttonByText(target, '이미지 첨부').click();
    await tick();
    chooseFiles(target, [
      new File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' })
    ]);
    await waitFor(() => /^!\[첨부\]\(\/media\/[0-9a-f]{64}\)$/.test(photoInput.value));
    const photoSha = /\/media\/([0-9a-f]{64})/.exec(photoInput.value)![1]!;
    await waitFor(() => target.querySelector<HTMLImageElement>('img.media-preview') !== null);
    const previewImage = target.querySelector<HTMLImageElement>('img.media-preview')!;
    expect(previewImage.getAttribute('alt')).toBe('사진 미리보기');
    expect(previewImage.src).toMatch(/^blob:mock-/);

    buttonByText(target, '오디오 첨부').click();
    await tick();
    chooseFiles(target, [
      new File([new Uint8Array([5, 6, 7])], 'clip.mp3', { type: 'audio/mpeg' })
    ]);
    await waitFor(() => /^\[sound:[0-9a-f]{64}\]$/.test(soundInput.value));
    const soundSha = /\[sound:([0-9a-f]{64})\]/.exec(soundInput.value)![1]!;
    const audioRow = await getRuntime().db.media_cache.get(soundSha);
    expect(audioRow).toMatchObject({ mime: 'audio/mpeg', size: 3, uploaded: 0 });
    await waitFor(() => target.querySelector<HTMLAudioElement>('audio.media-preview') !== null);
    const previewAudio = target.querySelector<HTMLAudioElement>('audio.media-preview')!;
    expect(previewAudio.hasAttribute('controls')).toBe(true);
    expect(previewAudio.src).toMatch(/^blob:mock-/);

    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();
    const imageUrl = target.querySelector<HTMLImageElement>('img.media-preview')!.src;
    const audioUrl = target.querySelector<HTMLAudioElement>('audio.media-preview')!.src;
    expect(await getRuntime().db.media_cache.get(photoSha)).toBeTruthy();

    await unmount(instances.pop()!);
    expect(revokeObjectURL).toHaveBeenCalledWith(imageUrl);
    expect(revokeObjectURL).toHaveBeenCalledWith(audioUrl);
  });

  it('shows existing cached media previews and skips uncached references', async () => {
    await seedCustomType();
    const db = getRuntime().db;
    const bytes = new Uint8Array([9, 8, 7, 6]);
    const sha = createHash('sha256').update(bytes).digest('hex');
    const missingSha = 'f'.repeat(64);
    await db.media_cache.put({
      sha256: sha,
      mime: 'image/png',
      size: bytes.length,
      blob: new Blob([bytes], { type: 'image/png' }),
      uploaded: 0,
      upload_error: null,
      last_used_at: NOW
    });
    await db.note.put({
      id: 'note-media',
      deck_id: 'deck-1',
      notetype: CUSTOM_ID,
      version_id: CUSTOM_VERSION_ID,
      fields: {
        front: 'Media front',
        photo: `![첨부](/media/${sha})`,
        sound: `[sound:${missingSha}]`,
        back: 'Media back'
      },
      sort_text: 'Media front',
      checksum: 1,
      status: 'active',
      source: 'ui',
      source_ref: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: null,
      server_seq: 0
    });

    const target = mountEditor({ noteId: 'note-media' });
    await waitFor(() => target.querySelector<HTMLImageElement>('img.media-preview') !== null);
    const preview = target.querySelector<HTMLImageElement>('img.media-preview')!;
    expect(preview.src).toBe('blob:mock-1');
    expect(target.querySelector('audio.media-preview')).toBeNull();
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('Media front');

    await unmount(instances.pop()!);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
  });

  it('rejects unsupported files without writing media or changing the field', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(textarea, 'Keep me');
    await flush();

    chooseFiles(target, [new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' })]);
    await waitFor(() => normalizedText(target).includes('지원하지 않는 파일 형식입니다'));
    expect(await getRuntime().db.media_cache.count()).toBe(0);
    expect(textarea.value).toBe('Keep me');
  });
});
