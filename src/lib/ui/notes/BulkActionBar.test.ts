// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount, type ComponentProps } from 'svelte';
import BulkActionBar from './BulkActionBar.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function mountBar(props: ComponentProps<typeof BulkActionBar>): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(BulkActionBar, { target, props }));
  return target;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('BulkActionBar (P04 C6)', () => {
  it('shows the floating actions and only enables edit for a single selection', async () => {
    const target = mountBar({
      selectedCount: 2,
      onEdit: vi.fn(),
      onUnsuspend: vi.fn(),
      onDelete: vi.fn()
    });
    await tick();

    expect(target.textContent).toContain('2개 선택됨');
    for (const name of ['덱 이동', '태그 편집', '보류', '기억 초기화', '삭제', '선택 해제']) {
      expect(buttonByText(target, name).disabled).toBe(false);
    }

    target.querySelector<HTMLButtonElement>('button[aria-label="더보기 작업"]')?.click();
    await tick();
    expect(buttonByText(target, '편집').disabled).toBe(true);
    expect(buttonByText(target, '보류 해제').disabled).toBe(false);
  });

  it('enables edit for one note and disables actions while busy or when delete is unavailable', async () => {
    const onEdit = vi.fn();
    const target = mountBar({ selectedCount: 1, onEdit });
    await tick();
    target.querySelector<HTMLButtonElement>('button[aria-label="더보기 작업"]')?.click();
    await tick();
    const edit = buttonByText(target, '편집');
    expect(edit.disabled).toBe(false);
    edit.click();
    await tick();
    expect(onEdit).toHaveBeenCalledTimes(1);

    const busyTarget = mountBar({ selectedCount: 1, busy: true, deleteReady: false });
    await tick();
    for (const name of ['덱 이동', '태그 편집', '보류', '기억 초기화', '삭제', '선택 해제']) {
      expect(buttonByText(busyTarget, name).disabled).toBe(true);
    }
  });
});
