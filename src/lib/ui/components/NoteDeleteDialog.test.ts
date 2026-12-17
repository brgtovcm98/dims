// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import NoteDeleteDialog from './NoteDeleteDialog.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function mountDialog(
  overrides: Partial<{
    info: { path: string; notes: number; cards: number | null } | null;
    onconfirm: () => void;
    oncancel: () => void;
  }> = {}
): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(NoteDeleteDialog, {
      target,
      props: {
        open: true,
        info: {
          path: 'JLPT N2 어휘 / 見直す · 다시 검토하다',
          notes: 1,
          cards: 2
        },
        onconfirm: vi.fn(),
        oncancel: vi.fn(),
        ...overrides
      }
    })
  );
  return target;
}

describe('D04 NoteDeleteDialog', () => {
  it('shows the note path, source counts, danger warning and trash confirm button', async () => {
    const onconfirm = vi.fn();
    const oncancel = vi.fn();
    const target = mountDialog({ onconfirm, oncancel });
    await tick();
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('h2')?.textContent).toBe('노트를 삭제할까요?');
    expect(dialog?.querySelector('.path')?.textContent).toBe(
      'JLPT N2 어휘 / 見直す · 다시 검토하다'
    );

    const labels = [...(dialog?.querySelectorAll('.stat-label') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    const values = [...(dialog?.querySelectorAll('.stat-value') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    expect(labels).toEqual(['삭제할 노트', '삭제할 카드']);
    expect(values).toEqual(['1개', '2장']);
    expect(dialog?.querySelector('.warning')?.textContent).toBe(
      '이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.'
    );

    const buttons = [...(dialog?.querySelectorAll<HTMLButtonElement>('.actions button') ?? [])];
    const cancel = buttons.find((button) => button.textContent?.trim() === '취소');
    const confirm = buttons.find((button) => button.textContent?.trim() === '노트 삭제');
    expect(confirm?.classList.contains('danger')).toBe(true);
    expect(confirm?.querySelector('svg')).not.toBeNull();

    cancel?.click();
    expect(onconfirm).not.toHaveBeenCalled();
    expect(oncancel).toHaveBeenCalledTimes(1);

    confirm?.click();
    expect(onconfirm).toHaveBeenCalledTimes(1);
  });

  it('shows dash placeholders until the source counts are available', async () => {
    const target = mountDialog({ info: null });
    await tick();
    const values = [...(target.querySelectorAll('.stat-value') ?? [])].map((item) =>
      item.textContent?.trim()
    );
    expect(values).toEqual(['—', '—']);
  });
});
