<script lang="ts">
  import Icon from './Icon.svelte';
  import TextField from './TextField.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { upsertDeckLocally } from '#lib/client/write/actions/entities.js';
  import { uuidv7 } from '#lib/core/ids/uuidv7.js';
  import type { DeckRow } from '#lib/client/index.js';
  import { getRuntime } from '../runtime.js';

  let {
    open,
    deck = null,
    groups,
    onclose,
    onsaved
  }: {
    open: boolean;
    deck?: DeckRow | null;
    groups: string[];
    onclose: () => void;
    onsaved: () => void;
  } = $props();

  let name = $state('');
  let group = $state('');
  let description = $state('');
  let error = $state('');
  let saving = $state(false);

  $effect(() => {
    if (!open) return;
    name = deck?.name ?? '';
    group = deck?.group_name ?? '';
    description = deck?.description ?? '';
    error = '';
  });

  async function save(): Promise<void> {
    if (!name.trim()) {
      error = '덱 이름을 입력하세요.';
      return;
    }
    saving = true;
    error = '';
    try {
      await upsertDeckLocally(getRuntime().store, {
        id: deck?.id ?? uuidv7(Date.now()),
        groupName: group.trim() ? group.trim() : null,
        name: name.trim(),
        description: description.trim()
      });
      onsaved();
      onclose();
    } catch (caught) {
      error =
        caught instanceof Error
          ? caught.message === 'deck name already exists in this group'
            ? '같은 그룹에 같은 이름의 덱이 있습니다.'
            : caught.message
          : '덱을 저장하지 못했습니다.';
    } finally {
      saving = false;
    }
  }
</script>

<ConfirmDialog
  {open}
  showClose
  closeLabel="닫기"
  title={deck ? '덱 수정' : '덱 만들기'}
  confirmLabel={deck ? '변경 사항 저장' : '덱 만들기'}
  busy={saving}
  onconfirm={save}
  oncancel={onclose}
>
  <TextField label="덱 이름" requiredMark bind:value={name} maxlength={80} />
  <div class="field">
    <label for="deck-dialog-group-input">그룹 <span class="label-suffix">선택</span></label>
    <div class="group-control" id="deck-dialog-group-control">
      <input
        id="deck-dialog-group-input"
        type="text"
        bind:value={group}
        list="deck-groups"
        maxlength={80}
        aria-describedby="deck-dialog-group-hint"
      />
      <span class="group-chevron" aria-hidden="true">
        <Icon name="chevron" size={16} />
      </span>
    </div>
    <p class="note" id="deck-dialog-group-hint">
      기존 그룹을 선택하거나 새 이름을 입력하세요. 비우면 홈에 바로 표시됩니다.
    </p>
  </div>
  <datalist id="deck-groups">
    {#each groups as groupName (groupName)}
      <option value={groupName}></option>
    {/each}
  </datalist>
  <TextField
    label="설명"
    labelSuffix="선택"
    bind:value={description}
    placeholder="덱에 대한 설명을 입력하세요"
    multiline
    rows={3}
    maxlength={200}
  />
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
</ConfirmDialog>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  label {
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .label-suffix {
    margin-left: 4px;
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-regular);
    color: var(--dims-ink-muted);
  }

  .group-control {
    position: relative;
    display: flex;
    align-items: center;
    height: var(--dims-select-standard-h);
    padding: 0 var(--dims-select-standard-pad-x);
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-select-radius);
    background: var(--dims-paper);
  }

  .group-control:focus-within {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .group-control input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 var(--dims-select-chevron-size) 0 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--dims-ink);
    font-family: inherit;
    font-size: var(--dims-select-standard-font-size);
    font-weight: var(--dims-select-font-weight);
    line-height: var(--dims-select-line-height);
  }

  .group-chevron {
    position: absolute;
    top: 50%;
    right: var(--dims-select-standard-pad-x);
    display: grid;
    place-items: center;
    width: var(--dims-select-chevron-size);
    height: var(--dims-select-chevron-size);
    color: var(--dims-ink-muted);
    transform: translateY(-50%);
    pointer-events: none;
  }

  .group-chevron :global(svg) {
    display: block;
    width: var(--dims-select-chevron-size);
    height: var(--dims-select-chevron-size);
  }

  .note {
    margin: 0;
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink-muted);
  }

  .error {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-regular);
  }
</style>
