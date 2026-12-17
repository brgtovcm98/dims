<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import Button from './Button.svelte';
  import StatusPill from './StatusPill.svelte';
  import { app } from '../state/app.svelte.js';
  import { recheckOnline } from '../online.js';
  import { formatSyncAge, offlineStripLabel } from '../states.js';

  const offlineBody =
    '이 화면은 서버와 통신해야 합니다. 오프라인에서도 홈, 학습, 노트 편집은 평소처럼 이용할 수 있습니다.';

  let now = $state(Date.now());
  const syncAge = $derived(formatSyncAge(app.status.lastSyncedAt, now));
  const stripLabel = $derived(offlineStripLabel(app.status.pending));

  onMount(() => {
    now = Date.now();
    const timer = window.setInterval(() => {
      now = Date.now();
    }, 60_000);
    return () => window.clearInterval(timer);
  });

  function recheck(): void {
    recheckOnline({
      setOnline: (value) => {
        app.online = value;
      }
    });
  }
</script>

<div class="online-required" role="status" aria-live="polite">
  <div class="offline-strip">
    <span class="strip-left">
      <span class="dot" aria-hidden="true"></span>
      <span>{stripLabel}</span>
    </span>
    {#if syncAge}
      <span class="strip-age">{syncAge}</span>
    {/if}
  </div>

  <div class="center">
    <div class="box">
      <StatusPill class="chip" label="오프라인 · 온라인 전용" tone="learning" />
      <h1>인터넷에 연결되면 사용할 수 있습니다</h1>
      <p class="body muted">{offlineBody}</p>
      <div class="actions">
        <a class="home-link" href={resolve('/(local)')}>홈으로</a>
        <Button variant="secondary" onclick={recheck}>연결 다시 확인</Button>
      </div>
      <hr class="divider" />
      <p class="help">오프라인 가능 화면: 홈, 학습, 노트 목록·편집, 설정(일반·학습)</p>
    </div>
  </div>
</div>

<style>
  .online-required {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
  }

  .offline-strip {
    display: none;
  }

  .center {
    flex: 1;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
  }

  .box {
    width: min(480px, 100%);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
  }

  .body {
    font-size: var(--dims-text-sm);
    line-height: 1.5;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  .home-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .divider {
    width: 100%;
    margin: var(--dims-space-1) 0 0;
    border: 0;
    border-top: 1px solid var(--dims-line);
  }

  .help {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  @media (max-width: 767px) {
    .online-required {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
    }

    .offline-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--dims-space-1);
      min-height: var(--dims-banner-min-h);
      padding: var(--dims-banner-pad-y) var(--dims-banner-pad-x);
      border: 1px solid var(--dims-banner-warning-border);
      border-radius: var(--dims-banner-radius);
      background: var(--dims-banner-warning-bg);
      color: var(--dims-banner-warning-color);
      font-size: var(--dims-banner-font-size);
      font-weight: var(--dims-banner-font-weight);
      line-height: var(--dims-banner-line-height);
    }

    .strip-left {
      display: inline-flex;
      align-items: center;
      gap: var(--dims-space-1);
    }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
    }

    .strip-age {
      font-size: var(--dims-banner-action-font-size);
      font-weight: var(--dims-banner-action-font-weight);
      line-height: var(--dims-banner-action-line-height);
    }

    .center {
      padding: var(--dims-space-2) 0;
    }

    .box {
      padding: var(--dims-space-3);
    }

    .actions {
      width: 100%;
      flex-direction: column;
      align-items: stretch;
    }

    .home-link {
      width: 100%;
      min-height: var(--dims-field-h);
    }

    .actions :global(.btn) {
      width: 100%;
      height: var(--dims-field-h);
      min-height: var(--dims-field-h);
    }

    .divider,
    .help {
      display: none;
    }
  }

  :global(html[data-device='phone']) .online-required {
    padding: var(--dims-space-2);
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) .offline-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-height: var(--dims-banner-min-h);
    padding: var(--dims-banner-pad-y) var(--dims-banner-pad-x);
    border: 1px solid var(--dims-banner-warning-border);
    border-radius: var(--dims-banner-radius);
    background: var(--dims-banner-warning-bg);
    color: var(--dims-banner-warning-color);
    font-size: var(--dims-banner-font-size);
    font-weight: var(--dims-banner-font-weight);
    line-height: var(--dims-banner-line-height);
  }

  :global(html[data-device='phone']) .strip-left {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
  }

  :global(html[data-device='phone']) .strip-age {
    font-size: var(--dims-banner-action-font-size);
    font-weight: var(--dims-banner-action-font-weight);
    line-height: var(--dims-banner-action-line-height);
  }

  :global(html[data-device='phone']) .center {
    padding: var(--dims-space-2) 0;
  }

  :global(html[data-device='phone']) .box {
    padding: var(--dims-space-3);
  }

  :global(html[data-device='phone']) .actions {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
  }

  :global(html[data-device='phone']) .home-link {
    width: 100%;
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .actions :global(.btn) {
    width: 100%;
    height: var(--dims-field-h);
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .divider,
  :global(html[data-device='phone']) .help {
    display: none;
  }
</style>
