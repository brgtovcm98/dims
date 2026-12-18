// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import TypedAnswerBox from './TypedAnswerBox.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function render(runs: Array<{ kind: 'good' | 'bad' | 'missed'; text: string }>, correct: boolean) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(TypedAnswerBox, { target, props: { runs, correct } }));
  return target;
}

describe('TypedAnswerBox', () => {
  it('marks a matching answer as the correct box with diff runs', () => {
    const target = render([{ kind: 'good', text: 'Domain Name System' }], true);
    const box = target.querySelector('.typed-answer');
    expect(box?.classList.contains('correct')).toBe(true);
    expect(box?.classList.contains('wrong')).toBe(false);
    expect(target.textContent).not.toContain('내 답');
    expect(target.querySelector('.typed-answer-label')).toBeNull();
    expect(target.querySelector('.typeGood')?.textContent).toBe('Domain Name System');
    expect(target.getAttribute('aria-label')).toBeNull();
    const group = target.querySelector('[role="group"][aria-label="내 답"]');
    expect(group).not.toBeNull();
    expect(group?.children).toHaveLength(1);
    expect(group?.firstElementChild?.classList.contains('typed-diff')).toBe(true);
  });

  it('marks a missed or wrong answer with danger state and diff spans', () => {
    const target = render(
      [
        { kind: 'bad', text: 'Systam' },
        { kind: 'missed', text: 'e' }
      ],
      false
    );
    const box = target.querySelector('.typed-answer');
    expect(box?.classList.contains('wrong')).toBe(true);
    expect(box?.classList.contains('correct')).toBe(false);
    expect(target.querySelector('.typeBad')?.textContent).toBe('Systam');
    expect(target.querySelector('.typeMissed')?.textContent).toBe('e');
  });
});
