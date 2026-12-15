// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import UpgradeRequiredModal from './UpgradeRequiredModal.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('C4 UpgradeRequiredModal', () => {
  it('renders the 426 modal with the preserved local data summary', () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    const onreload = vi.fn();
    instances.push(
      mount(UpgradeRequiredModal, {
        target,
        props: { pendingChanges: 3, pendingMedia: 1, onreload }
      })
    );

    const dialog = target.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(target.querySelector('.chip')?.textContent).toBe('426 · 프로토콜 업데이트 필요');
    expect(target.querySelector('h2')?.textContent).toBe('앱 업데이트가 필요합니다');
    expect(target.textContent).toContain(
      '서버와 동기화 형식이 변경되어 최신 버전으로 새로고침해야 합니다. 이 기기에 저장된 미전송 학습 기록과 노트는 그대로 보존됩니다.'
    );
    expect(target.querySelector('.preserved')?.textContent).toBe(
      '보존되는 로컬 데이터: 미전송 변경 3건 · 미디어 1개'
    );
    const button = target.querySelector('button');
    expect(button?.textContent?.trim()).toBe('지금 새로고침하여 업데이트');
    button?.click();
    expect(onreload).toHaveBeenCalledTimes(1);
  });
});
