<script lang="ts">
  import Dialog from '../components/ConfirmDialog.svelte';
  import DeckPicker from '../components/DeckPicker.svelte';
  import type { DeckPickerOption } from '../components/deck-picker.js';

  let {
    open,
    count,
    decks,
    busy = false,
    onapply,
    oncancel
  }: {
    open: boolean;
    count: number;
    decks: readonly DeckPickerOption[];
    busy?: boolean;
    onapply: (input: { deckId: string; addTags: string; removeTags: string }) => void;
    oncancel: () => void;
  } = $props();

  let deckId = $state('');
  let addTags = $state('');
  let removeTags = $state('');
  let wasOpen = false;

  $effect(() => {
    if (open && !wasOpen) {
      deckId = '';
      addTags = '';
      removeTags = '';
    }
    wasOpen = open;
  });

  const canApply = $derived(
    deckId !== '' || addTags.trim().length > 0 || removeTags.trim().length > 0
  );
</script>

<Dialog
  {open}
  title="일괄 덱 이동 · 태그 편집"
  confirmLabel={`${count}개 노트에 적용`}
  cancelLabel="취소"
  {busy}
  confirmDisabled={!canApply}
  onconfirm={() => onapply({ deckId, addTags, removeTags })}
  {oncancel}
>
  <div class="bulk-dialog">
    <span class="count-pill">선택된 노트 {count}건</span>

    <div class="field">
      <label for="bulk-deck">대상 덱</label>
      <DeckPicker
        size="standard"
        id="bulk-deck"
        options={decks}
        placeholder="변경 안 함"
        bind:value={deckId}
      />
      <small>이동하지 않으려면 변경 안 함을 유지하세요.</small>
    </div>

    <label class="field">
      <span>추가할 태그</span>
      <input bind:value={addTags} placeholder="태그 입력 (:: 계층 지원)" />
    </label>

    <label class="field">
      <span>제거할 태그</span>
      <input bind:value={removeTags} placeholder="제거할 태그 입력" />
    </label>
  </div>
</Dialog>

<style>
  .bulk-dialog {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  .count-pill {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .field {
    display: grid;
    gap: 6px;
    min-width: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
  }

  .field input {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    height: var(--dims-field-h);
    min-height: var(--dims-field-h);
    padding: 0 var(--dims-field-pad-x);
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
  }

  .field small {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
  }
</style>
