// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import { Rating } from 'ts-fsrs';
import RatingBar from './RatingBar.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('RatingBar', () => {
  it('shows the four ratings with their next interval', () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(RatingBar, {
        target,
        props: {
          intervals: [
            { rating: Rating.Again, intervalMs: 60_000 },
            { rating: Rating.Hard, intervalMs: 10 * 60_000 },
            { rating: Rating.Good, intervalMs: 86_400_000 },
            { rating: Rating.Easy, intervalMs: 4 * 86_400_000 }
          ],
          onrate: () => undefined
        }
      })
    );

    const buttons = target.querySelectorAll('button');
    expect(buttons).toHaveLength(4);
    expect(buttons[0].textContent).toContain('다시');
    expect(buttons[0].textContent).toContain('1분 후');
    expect(buttons[2].textContent).toContain('좋음');
    expect(buttons[2].textContent).toContain('1일 후');
    expect(buttons[3].textContent).toContain('4일 후');
    expect([...target.querySelectorAll('.badge')].map((badge) => badge.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4'
    ]);
    expect(buttons[0].getAttribute('aria-label')).toBe('다시 1분 후');
  });

  it('reports the chosen rating and respects disabled', () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    let chosen: Rating | null = null;
    const instance = mount(RatingBar, {
      target,
      props: {
        intervals: [{ rating: Rating.Good, intervalMs: 1000 }],
        onrate: (rating: Rating) => {
          chosen = rating;
        }
      }
    });
    instances.push(instance);

    const good = target.querySelectorAll('button')[2] as HTMLButtonElement;
    good.click();
    expect(chosen).toBe(Rating.Good);

    unmount(instance);
    instances.pop();
    const disabledTarget = document.createElement('div');
    document.body.append(disabledTarget);
    targets.push(disabledTarget);
    instances.push(
      mount(RatingBar, {
        target: disabledTarget,
        props: {
          intervals: [{ rating: Rating.Good, intervalMs: 1000 }],
          disabled: true,
          onrate: () => {
            chosen = Rating.Easy;
          }
        }
      })
    );
    (disabledTarget.querySelectorAll('button')[2] as HTMLButtonElement).click();
    expect(chosen).toBe(Rating.Good);
  });
});
