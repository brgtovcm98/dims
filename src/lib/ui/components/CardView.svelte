<script module lang="ts">
  import { HOST_CONTAINMENT_CSS, sanitizeCss } from '#lib/core/render/css.js';
  import cardCss from '../styles/card-base.css?inline';

  type CachedCardSheet = { sheet: CSSStyleSheet | null; text: string };

  const CARD_SHEET_CACHE_LIMIT = 32;
  const MEDIA_SRC_ATTR = 'data-media-src';
  const MEDIA_SRC_PATTERN = /^\/media\/[0-9a-f]{64}$/;
  const cardSheetCache: Array<{ css: string; entry: CachedCardSheet }> = [];
  let containmentSheet: CSSStyleSheet | null = null;

  /**
   * Post-sanitize step (D 4절 4단계, J 7절 2~3항): move `/media/<sha256>` src
   * references out of live `src` before the HTML enters the DOM so the browser
   * never requests an original URL before media_cache resolution finishes.
   * The sanitized string itself is not modified; only already-validated media
   * attributes are relocated in an inert `<template>`.
   */
  function deferMediaSources(sanitized: string): string {
    const template = document.createElement('template');
    template.innerHTML = sanitized;
    for (const element of template.content.querySelectorAll<HTMLImageElement | HTMLAudioElement>(
      'img[src], audio[src]'
    )) {
      const src = element.getAttribute('src') ?? '';
      if (!MEDIA_SRC_PATTERN.test(src)) continue;
      element.setAttribute(MEDIA_SRC_ATTR, src);
      element.removeAttribute('src');
    }
    return template.innerHTML;
  }

  function getCardSheet(cssSource: string): CachedCardSheet {
    const cachedIndex = cardSheetCache.findIndex((item) => item.css === cssSource);
    if (cachedIndex >= 0) {
      const [cached] = cardSheetCache.splice(cachedIndex, 1);
      cardSheetCache.push(cached!);
      return cached!.entry;
    }

    const sheetText = `${sanitizeCss(cssSource)}\n${cardCss}`;
    let sheet: CSSStyleSheet | null = null;
    if (
      typeof CSSStyleSheet !== 'undefined' &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function'
    ) {
      try {
        const candidate = new CSSStyleSheet();
        candidate.replaceSync(sheetText);
        sheet = candidate;
      } catch {
        sheet = null;
      }
    }
    const entry: CachedCardSheet = { sheet, text: sheetText };

    if (cardSheetCache.length >= CARD_SHEET_CACHE_LIMIT) cardSheetCache.shift();
    cardSheetCache.push({ css: cssSource, entry });
    return entry;
  }

  function getContainmentSheet(): CSSStyleSheet | null {
    if (containmentSheet) return containmentSheet;
    if (
      typeof CSSStyleSheet !== 'undefined' &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function'
    ) {
      try {
        const candidate = new CSSStyleSheet();
        candidate.replaceSync(HOST_CONTAINMENT_CSS);
        containmentSheet = candidate;
        return containmentSheet;
      } catch {
        return null;
      }
    }
    return null;
  }

  function applyCardSheet(shadow: ShadowRoot, cssSource: string): void {
    const entry = getCardSheet(cssSource);
    const containment = getContainmentSheet();
    if (entry.sheet && containment) {
      try {
        shadow.adoptedStyleSheets = [entry.sheet, containment];
        return;
      } catch {
        // jsdom/older browsers may not support constructable stylesheets.
      }
    }
    const style = document.createElement('style');
    style.textContent = entry.text;
    shadow.append(style);
    const containmentStyle = document.createElement('style');
    containmentStyle.textContent = HOST_CONTAINMENT_CSS;
    shadow.append(containmentStyle);
  }
</script>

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
  import { wrapCardFace } from '#lib/core/render/faces.js';
  import type { CardFace, RenderMode } from '#lib/core/render/types.js';
  import type { DimsDB, FetchedMedia } from '#lib/client/index.js';
  import {
    cacheMediaFromNetwork,
    getDimsDB,
    markMediaUsed,
    resolveMediaBlobUrl
  } from '#lib/client/index.js';
  import { getRuntime } from '../runtime.js';

  let {
    html,
    mode,
    face,
    css = '',
    db,
    online = true,
    mediaResolver,
    fetchMedia
  }: {
    html: string;
    mode: RenderMode;
    face: CardFace;
    css?: string;
    db?: DimsDB;
    online?: boolean;
    mediaResolver?: (sha256: string) => Promise<string | null>;
    fetchMedia?: (sha256: string) => Promise<FetchedMedia | null>;
  } = $props();

  interface CardRenderSnapshot {
    html: string;
    mode: RenderMode;
    face: CardFace;
    css: string;
    db?: DimsDB;
    online: boolean;
    mediaResolver?: (sha256: string) => Promise<string | null>;
    fetchMedia?: (sha256: string) => Promise<FetchedMedia | null>;
  }

  let host = $state<HTMLDivElement>();
  let blocksHtml = $state('');
  let renderToken = 0;
  let objectUrls: string[] = [];

  function revokeAll(): void {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
  }

  async function renderCard(token: number, snapshot: CardRenderSnapshot): Promise<void> {
    if (!host) return;
    revokeAll();

    const sanitized = sanitizeHtml(wrapCardFace(snapshot.face, snapshot.html), snapshot.mode);
    if (token !== renderToken) return;
    const prepared = deferMediaSources(sanitized);

    let root: HTMLElement | ShadowRoot;
    if (snapshot.mode === 'html') {
      const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
      shadow.innerHTML = prepared;
      applyCardSheet(shadow, snapshot.css);
      root = shadow;
    } else {
      blocksHtml = prepared;
      root = host;
      await tick();
    }

    if (token !== renderToken) return;
    await resolveMedia(root, token, snapshot);
  }

  async function resolveMedia(
    root: HTMLElement | ShadowRoot,
    token: number,
    snapshot: CardRenderSnapshot
  ): Promise<void> {
    const elements = Array.from(
      root.querySelectorAll<HTMLImageElement | HTMLAudioElement>('img, audio')
    );
    const uncachedOnline: string[] = [];

    for (const element of elements) {
      const src = element.getAttribute(MEDIA_SRC_ATTR) ?? element.getAttribute('src') ?? '';
      const match = /^\/media\/([0-9a-f]{64})$/.exec(src);
      if (!match) continue;
      const sha = match[1]!;
      const store = snapshot.db ?? getDimsDB();

      let url: string | null;
      try {
        url =
          snapshot.mediaResolver !== undefined
            ? await snapshot.mediaResolver(sha)
            : await resolveMediaBlobUrl(store, sha);
      } catch {
        url = null;
      }
      if (token !== renderToken) {
        if (url && snapshot.mediaResolver === undefined) URL.revokeObjectURL(url);
        return;
      }

      if (url) {
        element.setAttribute('src', url);
        element.removeAttribute(MEDIA_SRC_ATTR);
        objectUrls.push(url);
        if (snapshot.mediaResolver === undefined) {
          await markMediaUsed(store, sha, Date.now());
        }
      } else if (!snapshot.online) {
        const placeholder = document.createElement('span');
        placeholder.className = 'media-missing';
        placeholder.textContent = '미디어 없음';
        element.replaceWith(placeholder);
      } else {
        element.setAttribute('src', src);
        element.removeAttribute(MEDIA_SRC_ATTR);
        if (snapshot.mediaResolver === undefined && !uncachedOnline.includes(sha)) {
          uncachedOnline.push(sha);
        }
      }
    }

    const fetcher = snapshot.fetchMedia ?? ((sha: string) => getRuntime().fetchMedia(sha));
    for (const sha of uncachedOnline) {
      void cacheMediaFromNetwork(snapshot.db ?? getDimsDB(), sha, fetcher, Date.now()).catch(
        () => undefined
      );
    }
  }

  $effect(() => {
    const token = ++renderToken;
    const snapshot: CardRenderSnapshot = {
      html,
      mode,
      face,
      css,
      db,
      online,
      mediaResolver,
      fetchMedia
    };
    void renderCard(token, snapshot);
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
