// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { DimsDB, FetchedMedia, MediaCacheRow } from '../../client/index.js';
import { createTestDb } from '../../client/__fixtures__/testing.js';
import CardView from './CardView.svelte';

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];
const databases: DimsDB[] = [];

function render(props: {
  html: string;
  mode: 'blocks' | 'html';
  face: 'front' | 'back';
  css?: string;
  db?: DimsDB;
  online?: boolean;
  mediaResolver?: (sha256: string) => Promise<string | null>;
  fetchMedia?: (sha256: string) => Promise<FetchedMedia | null>;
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

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flush();
  }
  throw new Error('condition not reached');
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  for (const db of databases.splice(0)) await db.delete();
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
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

  it('does not render disallowed URLs or schemes in blocks or HTML templates', async () => {
    const sha = 'd'.repeat(64);
    const html =
      `<p><img src="https://evil.test/x.png" alt=""><img src="data:image/png;base64,AAAA" alt="">` +
      `<img src="javascript:alert(1)" alt=""><a href="javascript:alert(2)">link</a>` +
      `<img src="/media/${sha}" alt="ok"></p>`;

    const blocks = render({
      html,
      mode: 'blocks',
      face: 'front',
      mediaResolver: async () => 'blob:allowed-media'
    });
    await waitFor(
      () => blocks.host.querySelector('img[alt="ok"]')?.getAttribute('src') === 'blob:allowed-media'
    );
    expect(blocks.host.innerHTML).not.toContain('evil.test');
    expect(blocks.host.innerHTML).not.toContain('data:image');
    expect(blocks.host.innerHTML).not.toContain('javascript:');
    expect(blocks.host.querySelector('a')?.getAttribute('href') ?? null).toBeNull();
    for (const img of blocks.host.querySelectorAll('img[alt=""]')) {
      expect(img.getAttribute('src')).toBeNull();
    }

    const template = render({
      html,
      mode: 'html',
      face: 'back',
      mediaResolver: async () => 'blob:allowed-media'
    });
    await waitFor(
      () =>
        template.host.shadowRoot?.querySelector('img[alt="ok"]')?.getAttribute('src') ===
        'blob:allowed-media'
    );
    const shadow = template.host.shadowRoot;
    expect(shadow).not.toBeNull();
    expect(shadow?.innerHTML ?? '').not.toContain('evil.test');
    expect(shadow?.innerHTML ?? '').not.toContain('data:image');
    expect(shadow?.innerHTML ?? '').not.toContain('javascript:');
    expect(shadow?.querySelector('a')?.getAttribute('href') ?? null).toBeNull();
    for (const img of shadow?.querySelectorAll('img[alt=""]') ?? []) {
      expect(img.getAttribute('src')).toBeNull();
    }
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

  it('reuses the parsed stylesheet for cards with the same CSS', async () => {
    const replaceSync = vi.fn();
    class FakeStyleSheet {
      replaceSync(text: string): void {
        replaceSync(text);
      }
    }
    vi.stubGlobal('CSSStyleSheet', FakeStyleSheet);
    const css = '.sheet-cache-check { color: rgb(1, 2, 3); }';

    render({ html: '<p>one</p>', mode: 'html', face: 'front', css });
    render({ html: '<p>two</p>', mode: 'html', face: 'front', css });
    await flush();

    expect(replaceSync).toHaveBeenCalledTimes(1);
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

  it('keeps uncached online media at /media and caches it in the background', async () => {
    const db = await createTestDb();
    databases.push(db);
    const sha = 'b'.repeat(64);
    const fetchMedia = vi.fn(async () => ({
      blob: new Blob(['cached-media'], { type: 'image/png' }),
      mime: 'image/png'
    }));
    const { host } = render({
      html: `<p><img src="/media/${sha}" alt=""></p>`,
      mode: 'blocks',
      face: 'front',
      db,
      fetchMedia
    });
    await flush();

    expect(host.querySelector('img')?.getAttribute('src')).toBe(`/media/${sha}`);
    await waitFor(async () => (await db.media_cache.get(sha)) !== undefined);
    expect(fetchMedia).toHaveBeenCalledWith(sha);
    const row = await db.media_cache.get(sha);
    expect(row?.uploaded).toBe(1);
    expect(row?.mime).toBe('image/png');
  });

  it('replaces uncached media with a placeholder when offline', async () => {
    const db = await createTestDb();
    databases.push(db);
    const sha = 'c'.repeat(64);
    const fetchMedia = vi.fn(async () => ({
      blob: new Blob(['never']),
      mime: 'image/png'
    }));
    const { host } = render({
      html: `<p><img src="/media/${sha}" alt=""></p>`,
      mode: 'blocks',
      face: 'front',
      db,
      online: false,
      fetchMedia
    });
    await flush();

    await waitFor(() => host.querySelector('img') === null);
    expect(host.querySelector('.media-missing')?.textContent).toBe('미디어 없음');
    expect(fetchMedia).not.toHaveBeenCalled();
  });

  it('revokes a blob URL created after the card render was superseded', async () => {
    const db = await createTestDb();
    databases.push(db);
    const sha = 'e'.repeat(64);
    const row: MediaCacheRow = {
      sha256: sha,
      mime: 'image/png',
      size: 4,
      blob: new Blob(['row!'], { type: 'image/png' }),
      uploaded: 1,
      upload_error: null,
      last_used_at: 1
    };
    await db.media_cache.put(row);

    let release: (value: MediaCacheRow | undefined) => void = () => undefined;
    const gate = new Promise<MediaCacheRow | undefined>((resolve) => {
      release = resolve;
    });
    let lookupStarted = false;
    const originalGet = db.media_cache.get.bind(db.media_cache);
    const patchedGet = (key: string) => {
      if (key === sha) {
        lookupStarted = true;
        return gate;
      }
      return originalGet(key);
    };
    Object.defineProperty(db.media_cache, 'get', { configurable: true, value: patchedGet });

    const createObjectURL = vi.fn(() => 'blob:late-media');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL
    });

    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    const instance = mount(CardView, {
      target,
      props: {
        html: `<p><img src="/media/${sha}" alt=""></p>`,
        mode: 'blocks',
        face: 'front',
        db
      }
    });
    await waitFor(() => lookupStarted);
    await unmount(instance);
    release(row);
    await flush();
    await waitFor(() => createObjectURL.mock.calls.length > 0);

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:late-media');
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: originalCreate
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: originalRevoke
    });
  });

  it('keeps the card root class for both faces', async () => {
    const { host } = render({ html: '<p>x</p>', mode: 'html', face: 'front' });
    await flush();
    expect(host.shadowRoot?.querySelector('.card.front')).not.toBeNull();
  });
});
