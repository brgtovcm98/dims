// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import StudyHelpDialog from './StudyHelpDialog.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('StudyHelpDialog (D07)', () => {
  it('shows the chip, title, warning, four graded rows and a single confirm button', () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(StudyHelpDialog, {
        target,
        props: { open: true, onclose: () => undefined }
      })
    );

    const dialog = target.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector('.chip')?.textContent).toBe('단축키 1–4 · FSRS 평가 기준');
    expect(dialog?.querySelector('h2')?.textContent).toBe('어떻게 평가해야 할까요?');
    expect(dialog?.querySelector('.warning')?.textContent).toContain(
      '기억하지 못했으면 어려움(Hard)이 아니라 반드시 다시(Again)를 선택하세요.'
    );
    const rows = [...(dialog?.querySelectorAll('.grade') ?? [])];
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual([
      '1 · 다시 (Again)',
      '2 · 어려움 (Hard)',
      '3 · 좋음 (Good)',
      '4 · 쉬움 (Easy)'
    ]);
    expect(rows[2]?.textContent).toContain('(기본 선택)');
    const buttons = [...(dialog?.querySelectorAll('button') ?? [])];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent?.trim()).toBe('확인');
  });
});
