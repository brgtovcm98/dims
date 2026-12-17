<script lang="ts">
  import Button from './Button.svelte';
  import { dialogFocus } from './dialog-focus.js';
  import StatusPill from './StatusPill.svelte';
  import { preservedDataSummary } from '../states.js';

  let {
    pendingChanges = 0,
    pendingMedia = 0,
    onreload
  }: {
    pendingChanges?: number;
    pendingMedia?: number;
    onreload?: () => void;
  } = $props();

  const bodyText =
    '서버와 동기화 형식이 변경되어 최신 버전으로 새로고침해야 합니다. 이 기기에 저장된 미전송 학습 기록과 노트는 그대로 보존됩니다.';

  function reload(): void {
    if (onreload) {
      onreload();
      return;
    }
    window.location.reload();
  }
</script>

<div class="overlay" role="presentation">
  <div
    class="dialog"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="upgrade-title"
    aria-describedby="upgrade-body"
    use:dialogFocus
  >
    <StatusPill class="chip" label="426 · 프로토콜 업데이트 필요" tone="neutral" />
    <h2 id="upgrade-title">앱 업데이트가 필요합니다</h2>
    <p id="upgrade-body" class="body">{bodyText}</p>
    <p class="preserved">{preservedDataSummary(pendingChanges, pendingMedia)}</p>
    <div class="submit">
      <Button variant="primary" full onclick={reload}>지금 새로고침하여 업데이트</Button>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
    background: var(--dims-dialog-scrim);
  }

  .dialog {
    width: min(var(--dims-dialog-width-narrow), 100%);
    max-height: calc(100dvh - var(--dims-space-4));
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    border: 1px solid var(--dims-line);
    background: var(--dims-paper);
    border-radius: var(--dims-dialog-radius);
    box-shadow: var(--dims-shadow-dialog);
  }

  h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-dialog-title-size);
    line-height: var(--dims-dialog-title-line-height);
    font-weight: 700;
  }

  .body {
    margin: 0;
    font-size: var(--dims-text-sm);
    line-height: 1.5;
    color: var(--dims-ink-muted);
  }

  .preserved {
    margin: 0;
    width: 100%;
    padding: var(--dims-space-1) 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    color: var(--dims-ink);
  }

  .submit {
    width: 100%;
    display: flex;
  }

  .submit :global(.btn) {
    height: var(--dims-field-h);
    min-height: var(--dims-field-h);
  }

  @media (max-width: 767px) {
    .dialog {
      padding: var(--dims-space-3);
    }
  }

  :global(html[data-device='phone']) .dialog {
    padding: var(--dims-space-3);
  }
</style>
