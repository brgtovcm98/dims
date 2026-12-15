// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getByRole } from '@testing-library/dom';
import type {
  CardRow,
  DeckRow,
  NoteRow,
  NoteTypeRow,
  NoteTypeVersionRow
} from '../../client/db/tables.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import ReviewPanel from './ReviewPanel.svelte';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

const notes: NoteRow[] = [
  {
    id: 'draft-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: '초안 제목', back: '답' },
    sort_text: '초안 제목',
    checksum: 1,
    status: 'draft',
    source: 'mcp',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  },
  {
    id: 'pending-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: '삭제 제목', back: '답' },
    sort_text: '삭제 제목',
    checksum: 2,
    status: 'pending_delete',
    source: 'mcp',
    source_ref: null,
    created_at: NOW + 1,
    updated_at: NOW + 1,
    deleted_at: null,
    device_id: null,
    server_seq: 2
  }
];

const cards: CardRow[] = notes.map((row, index) => ({
  id: `card-${index}`,
  note_id: row.id,
  template_id: null,
  card_ord: 0,
  deck_id: 'deck-1',
  state: 0,
  due_at: NOW,
  stability: null,
  stability_fast: null,
  difficulty: null,
  step: 0,
  reps: 0,
  lapses: 0,
  last_review_at: null,
  suspended: 0,
  buried_until: null,
  model_version: 'FSRS-7',
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
  device_id: null,
  server_seq: 1
}));

const decks: DeckRow[] = [
  {
    id: 'deck-1',
    group_name: 'JLPT',
    name: 'Vocabulary',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  }
];

const types: NoteTypeRow[] = [
  {
    id: 'basic',
    name: '기본',
    current_version_id: 'basic@1',
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  }
];

const mounted: Array<{ instance: ReturnType<typeof mount>; target: HTMLElement }> = [];

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function mountPanel(
  online: boolean,
  overrides: Record<string, unknown> = {}
): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  const instance = mount(ReviewPanel, {
    target,
    props: {
      notes,
      cards,
      tags: [],
      decks,
      types,
      versions: [],
      online,
      onRefresh: vi.fn(),
      ...overrides
    }
  });
  mounted.push({ instance, target });
  await flush();
  return target;
}

const htmlType: NoteTypeRow = {
  id: 'html-type',
  name: 'HTML 유형',
  current_version_id: 'html-v1',
  archived_at: null,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
  device_id: null,
  server_seq: 1
};

const basicDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'back', name: '뒷면', kind: 'markdown', required: false }
  ],
  sort_field_id: 'front',
  templates: [
    {
      id: 'card-1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    }
  ],
  css: ''
};

const htmlDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'f1', name: '앞', kind: 'markdown', required: true },
    { id: 'f2', name: '뒤', kind: 'markdown', required: false }
  ],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: 'HTML',
      mode: 'html',
      front_html: '<div class="html-front">{{f:f1}}</div>',
      back_html: '<div class="html-back">{{f:f2}}</div>'
    }
  ],
  css: '.html-front { color: rgb(1, 2, 3); }'
};

const versions: NoteTypeVersionRow[] = [
  {
    id: 'basic@1',
    type_id: 'basic',
    parent_id: null,
    definition: basicDefinition,
    created_at: NOW,
    device_id: null,
    server_seq: 1
  },
  {
    id: 'html-v1',
    type_id: 'html-type',
    parent_id: null,
    definition: htmlDefinition,
    created_at: NOW,
    device_id: null,
    server_seq: 1
  }
];

afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await unmount(item.instance);
    item.target.remove();
  }
});

describe('ReviewPanel (H P04 AI 검토 탭)', () => {
  it('shows draft and pending_delete sections with local metadata', async () => {
    const target = await mountPanel(true);
    const text = target.textContent ?? '';
    expect(text).toContain('초안 제목');
    expect(text).toContain('삭제 제목');
    expect(text).toContain('생성 출처 MCP');
    expect(text).toContain('카드 1장');
    expect(text).toContain('추가 제안');
    expect(text).toContain('삭제 제안');
    expect(text).toContain('복구 불가 주의');
    expect(text).toContain('검토 중인 노트는 학습에 포함되지 않습니다.');
  });

  it('keeps the list visible offline but disables review action buttons and shows the notice', async () => {
    const target = await mountPanel(false);
    const text = target.textContent ?? '';
    expect(text).toContain('초안 제목');
    expect(text).toContain('인터넷에 연결되면 처리할 수 있습니다');

    for (const name of [
      '초안 제목 초안 삭제',
      '초안 제목 추가 승인',
      '삭제 제목 삭제 취소',
      '삭제 제목 삭제 확정'
    ]) {
      const button = getByRole(target, 'button', { name }) as HTMLButtonElement;
      expect(button.disabled, name).toBe(true);
    }
    const preview = getByRole(target, 'button', {
      name: '초안 제목 앞뒤 미리보기'
    }) as HTMLButtonElement;
    expect(preview.disabled).toBe(false);

    const checkbox = getByRole(target, 'checkbox', { name: '초안 제목 선택' }) as HTMLInputElement;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(target.textContent).toContain('1개 선택됨');
    expect((getByRole(target, 'button', { name: '일괄 승인' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect((getByRole(target, 'button', { name: '일괄 거부' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('enables action buttons when online', async () => {
    const target = await mountPanel(true);
    expect(target.textContent).not.toContain('인터넷에 연결되면 처리할 수 있습니다');
    for (const name of [
      '초안 제목 초안 삭제',
      '초안 제목 추가 승인',
      '삭제 제목 삭제 취소',
      '삭제 제목 삭제 확정'
    ]) {
      const button = getByRole(target, 'button', { name }) as HTMLButtonElement;
      expect(button.disabled, name).toBe(false);
    }
  });

  it('switches from an HTML template preview to a blocks preview without stale Shadow DOM', async () => {
    const htmlNote: NoteRow = {
      ...notes[0]!,
      id: 'html-note',
      notetype: 'html-type',
      version_id: 'html-v1',
      fields: { f1: 'HTML 앞면', f2: 'HTML 뒷면' },
      sort_text: 'HTML 초안',
      checksum: 3,
      created_at: NOW + 2
    };
    const target = await mountPanel(true, {
      notes: [...notes, htmlNote],
      types: [...types, htmlType],
      versions
    });

    (getByRole(target, 'button', { name: 'HTML 초안 앞뒤 미리보기' }) as HTMLButtonElement).click();
    await flush();
    const detail = target.querySelector<HTMLElement>('aside[aria-label="제안 미리보기"]')!;
    const htmlHost = detail.querySelector<HTMLElement>('.face-card .card-host')!;
    expect(htmlHost.shadowRoot).not.toBeNull();
    expect(htmlHost.shadowRoot?.textContent).toContain('HTML 앞면');

    (getByRole(target, 'button', { name: '초안 제목 앞뒤 미리보기' }) as HTMLButtonElement).click();
    await flush();
    const host = detail.querySelector<HTMLElement>('.face-card .card-host')!;
    expect(host.shadowRoot).toBeNull();
    expect(host.textContent).toContain('초안 제목');
    expect(detail.textContent).not.toContain('HTML 앞면');
  });
});
