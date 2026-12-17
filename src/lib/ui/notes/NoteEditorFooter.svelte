<script lang="ts">
  import Icon from '../components/Icon.svelte';

  let {
    mode,
    sheet,
    saving,
    saveLabel,
    onRequestClose,
    onSave
  }: {
    mode: 'page' | 'panel' | 'study';
    sheet: boolean;
    saving: boolean;
    saveLabel: string;
    onRequestClose: () => void;
    onSave: () => void | Promise<void>;
  } = $props();
</script>

{#if mode === 'panel'}
  <footer class="panel-footer">
    <button type="button" class="btn secondary" onclick={onRequestClose} disabled={saving}>
      취소
    </button>
    <button type="button" class="btn primary save-btn" onclick={onSave} disabled={saving}>
      {#if saving}
        <span class="spinner" aria-hidden="true"></span>
      {:else}
        <Icon name="check" />
      {/if}
      {saving ? '저장 중…' : saveLabel}
    </button>
  </footer>
{:else if mode === 'study'}
  <footer class="study-footer" class:sheet>
    <p class="study-footer-note">닫으면 현재 카드를 다시 렌더링합니다.</p>
    {#if !sheet}
      <div class="study-footer-actions">
        <button type="button" class="btn secondary" onclick={onRequestClose} disabled={saving}>
          취소
        </button>
        <button type="button" class="btn primary save-btn" onclick={onSave} disabled={saving}>
          {#if saving}<span class="spinner" aria-hidden="true"></span>{/if}
          {saving ? '저장 중…' : '저장 후 돌아가기'}
        </button>
      </div>
    {/if}
  </footer>
{/if}

<style>
  .panel-footer {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0 var(--dims-space-3);
    border-top: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid transparent;
    border-radius: var(--dims-button-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    cursor: pointer;
    white-space: nowrap;
  }

  .btn.secondary {
    border-color: var(--dims-border);
  }

  .btn.secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .btn.primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .btn.primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .btn:disabled,
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .study-footer {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0 20px;
    border-top: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .study-footer-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .study-footer-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--dims-space-1);
  }

  .study-footer.sheet {
    position: static;
    padding: 0 var(--dims-space-2) calc(var(--dims-space-3) + env(safe-area-inset-bottom));
    border-top: 0;
    margin-top: 4px;
  }

  .study-footer.sheet .study-footer-note {
    font-size: var(--dims-text-xs);
  }

  @media (max-width: 767px) {
    .btn {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .btn {
    min-height: var(--dims-field-h);
  }
</style>
