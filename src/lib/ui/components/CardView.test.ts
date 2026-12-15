// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import CardView from './CardView.svelte';

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

function render(props: {
  html: string;
  mode: 'blocks' | 'html';
  face: 'front' | 'back';
  css?: string;
  mediaResolver?: (sha256: string) => Promise<string | null>;
}): { target: HTMLElement; host: HTMLElement } {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(CardView, { target, props }));
  const host = target.querySelector<HTMLElement>('.card-host');
  if (!host) throw new Error('card host not mounted');
  return { target, host };
}

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.documentElement.removeAttribute('data-theme');
});

describe('CardView', () => {
  it('sanitizes block cards and drops scripts/handlers', async () => {
    const { host } = render({
      html: '<p onclick="alert(1)">ok</p><script>alert(2)</script><img src="https://evil.test/x.png" alt="">',
      mode: 'blocks',
      face: 'front'
    });
    await flush();

    expect(host.textContent).toContain('ok');
    expect(host.innerHTML).not.toContain('<script');
    expect(host.innerHTML).not.toContain('onclick');
    expect(host.innerHTML).not.toContain('evil.test');
  });

  it('renders HTML templates in a shadow root with sanitized CSS and containment', async () => {
    const { host } = render({
      html: '<div class="answer">Shadow answer</div>',
      mode: 'html',
      face: 'back',
      css:
        '.answer { color: rgb(255, 0, 0); } ' +
        ':host { contain: none; } ' +
        ':host(.card-host) { contain: none !important; overflow: visible !important; } ' +
        '@layer evil { .answer { display: none; } }'
    });
    await flush();

    const shadow = host.shadowRoot;
    expect(shadow).not.toBeNull();
    expect(shadow?.querySelector('.answer')?.textContent).toBe('Shadow answer');
    expect(shadow?.querySelector('.card.back')).not.toBeNull();

    const sheetText =
      shadow?.querySelector('style')?.textContent ??
      Array.from(shadow?.adoptedStyleSheets ?? [])
        .map((sheet) =>
          Array.from(sheet.cssRules)
            .map((rule) => rule.cssText)
            .join('\n')
        )
        .join('\n');
    expect(sheetText).toContain('contain: layout paint !important');
    expect(sheetText).toContain('overflow: hidden !important');
    expect(sheetText).toContain('.answer');
    expect(sheetText).not.toContain('contain: none');
    expect(sheetText).not.toContain('overflow: visible');
    expect(sheetText).not.toContain('@layer');

    // User CSS stays inside the shadow tree, never in the document.
    const appStyles = Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent ?? '')
      .join('\n');
    expect(appStyles).not.toContain('.answer { color: rgb(255, 0, 0)');
  });

  it('resolves media through the injected resolver', async () => {
    const sha = 'a'.repeat(64);
    const { host } = render({
      html: `<p><img src="/media/${sha}" alt=""></p>`,
      mode: 'blocks',
      face: 'front',
      mediaResolver: async () => 'blob:card-media'
    });
    await flush();

    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:card-media');
  });

  it('keeps the card root class for both faces', async () => {
    const { host } = render({ html: '<p>x</p>', mode: 'html', face: 'front' });
    await flush();
    expect(host.shadowRoot?.querySelector('.card.front')).not.toBeNull();
  });
});
