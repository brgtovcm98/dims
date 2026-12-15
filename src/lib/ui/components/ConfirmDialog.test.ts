// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import ConfirmDialog from './ConfirmDialog.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function mountDialog(
  props: Partial<{
    tone: 'primary' | 'danger';
    dismissible: boolean;
    showClose: boolean;
  }> = {}
) {
  const trigger = document.createElement('button');
  trigger.textContent = 'open';
  document.body.append(trigger);
  targets.push(trigger);
  trigger.focus();

  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  const onconfirm = vi.fn();
  const oncancel = vi.fn();
  instances.push(
    mount(ConfirmDialog, {
      target,
      props: {
        open: true,
        title: '확인',
        description: '내용',
        confirmLabel: '확인',
        cancelLabel: '취소',
        onconfirm,
        oncancel,
        ...props
      }
    })
  );
  await flush();
  return { target, trigger, onconfirm, oncancel };
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('ConfirmDialog focus rules (M-5)', () => {
  it('keeps initial focus on the primary action for a normal confirmation', async () => {
    const { target } = await mountDialog();
    expect(document.activeElement).toBe(buttonByText(target, '확인'));

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttonByText(target, '취소'));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(buttonByText(target, '확인'));
  });

  it('focuses cancel first for dangerous confirmations and traps Tab inside', async () => {
    const { target, onconfirm } = await mountDialog({ tone: 'danger' });
    const cancel = buttonByText(target, '취소');
    const confirm = buttonByText(target, '확인');
    expect(document.activeElement).toBe(cancel);

    confirm.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(cancel);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(confirm);
    expect(onconfirm).not.toHaveBeenCalled();
  });

  it('cancels on Escape and restores the previous focus when closed', async () => {
    const { trigger, oncancel } = await mountDialog({ tone: 'danger' });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(oncancel).toHaveBeenCalledTimes(1);

    await unmount(instances.pop()!);
    await flush();
    expect(document.activeElement).toBe(trigger);
  });

  it('does not close on Escape when dismissible is false', async () => {
    const { oncancel } = await mountDialog({ dismissible: false });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(oncancel).not.toHaveBeenCalled();
  });
});
