// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import DeckDeleteDialog from './DeckDeleteDialog.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function mountDialog(
  overrides: Partial<{
    groupName: string | null;
    deckName: string;
    counts: { notes: number; cards: number } | null;
    onconfirm: () => void;
    oncancel: () => void;
  }> = {}
): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(DeckDeleteDialog, {
      target,
      props: {
        open: true,
        deckName: 'JLPT N2 어휘',
        groupName: '일본어',
        counts: { notes: 124, cards: 186 },
        onconfirm: vi.fn(),
        oncancel: vi.fn(),
        ...overrides
      }
    })
  );
  return target;
}

describe('C3 DeckDeleteDialog (D02)', () => {
  it('shows the group/deck path, real counts and danger warning', async () => {
    const onconfirm = vi.fn();
    const oncancel = vi.fn();
    const target = mountDialog({ onconfirm, oncancel });
    await tick();
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('h2')?.textContent).toBe('덱을 삭제할까요?');
    expect(dialog?.querySelector('.path')?.textContent).toBe('일본어 / JLPT N2 어휘');

    const labels = [...(dialog?.querySelectorAll('.stat-label') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    const values = [...(dialog?.querySelectorAll('.stat-value') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    expect(labels).toEqual(['삭제할 노트', '삭제할 카드']);
    expect(values).toEqual(['124개', '186장']);
    expect(dialog?.querySelector('.warning')?.textContent).toBe(
      '덱에 포함된 노트와 카드가 모두 삭제됩니다. 복구할 수 없습니다.'
    );

    const buttons = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const confirm = buttons.find((button) => button.textContent?.trim() === '덱 삭제');
    const cancel = buttons.find((button) => button.textContent?.trim() === '취소');
    expect(confirm?.classList.contains('danger')).toBe(true);
    confirm?.click();
    cancel?.click();
    expect(onconfirm).toHaveBeenCalledTimes(1);
    expect(oncancel).toHaveBeenCalledTimes(1);
  });

  it('uses only the deck name for an ungrouped deck and shows zero counts', async () => {
    const target = mountDialog({
      groupName: null,
      deckName: '영어 표현',
      counts: { notes: 0, cards: 0 }
    });
    await tick();
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.querySelector('.path')?.textContent).toBe('영어 표현');
    const values = [...(dialog?.querySelectorAll('.stat-value') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    expect(values).toEqual(['0개', '0장']);
  });
});
