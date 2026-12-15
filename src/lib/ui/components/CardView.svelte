<script lang="ts">
  /**
   * Card rendering stage 3~5 (D 4절, J 7절).
   *
   * This is the only component allowed to use `{@html}`: the string always goes
   * through `core/render.sanitizeHtml` first. HTML templates additionally live
   * in a Shadow DOM with sanitized CSS, so user CSS cannot reach the app.
   */
  import { onDestroy, tick } from 'svelte';
  import { sanitizeHtml } from '#lib/core/render/sanitize.js';
  import { sanitizeCss } from '#lib/core/render/css.js';
  import { wrapCardFace } from '#lib/core/render/faces.js';
  import type { CardFace, RenderMode } from '#lib/core/render/types.js';
  import type { DimsDB } from '#lib/client/index.js';
  import { getDimsDB, markMediaUsed, resolveMediaBlobUrl } from '#lib/client/index.js';
  import cardCss from '../styles/card-base.css?inline';

  let {
    html,
    mode,
    face,
    css = '',
    db,
    online = true,
    mediaResolver
  }: {
    html: string;
    mode: RenderMode;
    face: CardFace;
    css?: string;
    db?: DimsDB;
    online?: boolean;
    mediaResolver?: (sha256: string) => Promise<string | null>;
  } = $props();

  let host = $state<HTMLDivElement>();
  let blocksHtml = $state('');
  let renderToken = 0;
  let objectUrls: string[] = [];

  function revokeAll(): void {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
  }

  async function renderCard(token: number, source: string, cardMode: RenderMode): Promise<void> {
    if (!host) return;
    revokeAll();

    const sanitized = sanitizeHtml(wrapCardFace(face, source), cardMode);
    if (token !== renderToken) return;

    let root: HTMLElement | ShadowRoot;
    if (cardMode === 'html') {
      const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
      shadow.innerHTML = sanitized;
      const sheetText = `${sanitizeCss(css)}\n${cardCss}`;
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(sheetText);
        shadow.adoptedStyleSheets = [sheet];
      } catch {
        const style = document.createElement('style');
        style.textContent = sheetText;
        shadow.append(style);
      }
      root = shadow;
    } else {
      blocksHtml = sanitized;
      root = host;
      await tick();
    }

    if (token !== renderToken) return;
    await resolveMedia(root, token);
  }

  async function resolveMedia(root: HTMLElement | ShadowRoot, token: number): Promise<void> {
    const elements = Array.from(
      root.querySelectorAll<HTMLImageElement | HTMLAudioElement>('img, audio')
    );

    for (const element of elements) {
      const src = element.getAttribute('src') ?? '';
      const match = /^\/media\/([0-9a-f]{64})$/.exec(src);
      if (!match) continue;
      const sha = match[1];

      let url: string | null;
      try {
        url =
          mediaResolver !== undefined
            ? await mediaResolver(sha)
            : await resolveMediaBlobUrl(db ?? getDimsDB(), sha);
      } catch {
        url = null;
      }
      if (token !== renderToken) return;

      if (url) {
        element.setAttribute('src', url);
        objectUrls.push(url);
        if (mediaResolver === undefined) {
          await markMediaUsed(db ?? getDimsDB(), sha, Date.now());
        }
      } else if (!online) {
        const placeholder = document.createElement('span');
        placeholder.className = 'media-missing';
        placeholder.textContent = '미디어 없음';
        element.replaceWith(placeholder);
      }
    }
  }

  $effect(() => {
    const token = ++renderToken;
    void renderCard(token, html, mode);
    return () => {
      renderToken += 1;
      revokeAll();
    };
  });

  onDestroy(() => {
    renderToken += 1;
    revokeAll();
  });
</script>

{#key mode}
  <div class="card-host" bind:this={host} data-card-mode={mode} data-card-face={face}>
    {#if mode === 'blocks'}
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized by core/render -->
      {@html blocksHtml}
    {/if}
  </div>
{/key}

<style>
  .card-host {
    display: block;
    width: 100%;
  }
</style>
