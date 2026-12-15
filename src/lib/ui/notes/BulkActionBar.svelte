<script lang="ts">
  import Icon from '../components/Icon.svelte';

  let {
    selectedCount,
    busy = false,
    deleteReady = true,
    onClear,
    onMoveDeck,
    onEditTags,
    onSuspend,
    onReset,
    onDelete,
    onUnsuspend,
    onEdit
  }: {
    selectedCount: number;
    busy?: boolean;
    deleteReady?: boolean;
    onClear?: () => void;
    onMoveDeck?: () => void;
    onEditTags?: () => void;
    onSuspend?: () => void;
    onReset?: () => void;
    onDelete?: () => void;
    onUnsuspend?: () => void;
    onEdit?: () => void;
  } = $props();

  let menuOpen = $state(false);

  function run(action: (() => void) | undefined): void {
    menuOpen = false;
    action?.();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && menuOpen) menuOpen = false;
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if selectedCount > 0}
  <section class="bulk" aria-label="선택한 노트 작업">
    <div class="bulk-selection">
      <strong>{selectedCount}개 선택됨</strong>
      <button type="button" class="clear" onclick={onClear} disabled={busy}>선택 해제</button>
    </div>

    <div class="bulk-actions">
      <button type="button" onclick={() => run(onMoveDeck)} disabled={busy}>덱 이동</button>
      <button type="button" onclick={() => run(onEditTags)} disabled={busy}>태그 편집</button>
      <button type="button" onclick={() => run(onSuspend)} disabled={busy}>보류</button>
      <button type="button" onclick={() => run(onReset)} disabled={busy}>기억 초기화</button>
      <button
        type="button"
        class="danger"
        onclick={() => run(onDelete)}
        disabled={busy || !deleteReady}
        title={deleteReady ? undefined : '삭제 동작 연결 대기 중'}
      >
        삭제
      </button>

      <div class="bulk-more">
        <button
          type="button"
          class="more-button"
          aria-label="더보기 작업"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          onclick={() => (menuOpen = !menuOpen)}
          disabled={busy}
        >
          <Icon name="more" />
        </button>
        {#if menuOpen}
          <div class="more-pop" aria-label="더 많은 일괄 작업">
            <button type="button" onclick={() => run(onUnsuspend)} disabled={busy}>
              보류 해제
            </button>
            <button
              type="button"
              onclick={() => run(onEdit)}
              disabled={busy || selectedCount !== 1}
              title={selectedCount === 1 ? undefined : '노트 1개를 선택하세요'}
            >
              편집
            </button>
          </div>
        {/if}
      </div>
    </div>
  </section>
{/if}

<style>
  .bulk {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    z-index: 45;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    width: max-content;
    max-width: calc(100vw - 32px);
    min-width: 0;
    min-height: 56px;
    padding: 10px var(--dims-space-2);
    border-radius: 12px;
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    box-shadow: var(--dims-shadow-popover);
    box-sizing: border-box;
  }

  .bulk-selection {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    white-space: nowrap;
  }

  .bulk-selection strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .bulk-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .bulk button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid color-mix(in srgb, var(--dims-on-primary) 16%, transparent);
    border-radius: var(--dims-radius);
    background: color-mix(in srgb, var(--dims-on-primary) 10%, transparent);
    color: var(--dims-on-primary);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .bulk button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-on-primary) 20%, transparent);
  }

  .bulk button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .bulk .clear {
    min-height: 28px;
    padding: 0;
    border: 0;
    background: transparent;
    color: color-mix(in srgb, var(--dims-on-primary) 78%, transparent);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .bulk .clear:hover:not(:disabled) {
    background: transparent;
    color: var(--dims-on-primary);
  }

  .bulk .danger {
    border-color: var(--dims-danger);
    background: var(--dims-danger);
    color: var(--dims-on-danger);
  }

  .bulk .danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-danger) 88%, var(--dims-ink));
  }

  .bulk-more {
    position: relative;
  }

  .bulk .more-button {
    min-width: 34px;
    padding: 0 var(--dims-space-1);
  }

  .more-pop {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: 46;
    display: flex;
    flex-direction: column;
    min-width: 120px;
    padding: 6px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
  }

  .bulk .more-pop button {
    justify-content: flex-start;
    min-height: 34px;
    border-color: transparent;
    background: transparent;
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    font-weight: 500;
  }

  .bulk .more-pop button:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  @media (max-width: 767px) {
    .bulk {
      left: 12px;
      right: 12px;
      bottom: calc(68px + env(safe-area-inset-bottom));
      transform: none;
      width: auto;
      max-width: none;
      flex-wrap: wrap;
      gap: var(--dims-space-2);
      padding: 10px 12px;
    }

    .bulk-selection {
      justify-content: space-between;
      width: 100%;
    }

    .bulk-actions {
      flex-wrap: wrap;
      width: 100%;
      row-gap: var(--dims-space-2);
      column-gap: var(--dims-space-1);
    }

    .bulk button {
      min-height: 32px;
      padding: 0 7px;
      font-size: 11px;
    }

    .bulk .clear::after,
    .bulk .bulk-actions > button::after,
    .bulk .more-button::after {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      width: max(100%, var(--dims-field-h));
      height: max(100%, var(--dims-field-h));
      transform: translate(-50%, -50%);
    }

    .bulk .more-pop button {
      min-height: var(--dims-field-h);
    }

    .bulk .more-button {
      min-width: 30px;
      padding: 0 6px;
    }

    .bulk .more-pop {
      right: 0;
    }
  }
</style>
