<script lang="ts">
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
  wide
  showClose
  closeLabel="닫기"
  title={deck ? '덱 수정' : '덱 만들기'}
  confirmLabel={deck ? '변경 사항 저장' : '덱 만들기'}
  busy={saving}
  onconfirm={save}
  oncancel={onclose}
>
  <TextField label="덱 이름" requiredMark bind:value={name} maxlength={80} />
  <TextField
    label="그룹"
    labelSuffix="선택"
    bind:value={group}
    list="deck-groups"
    hint="기존 그룹을 선택하거나 새 이름을 입력하세요. 비우면 홈에 바로 표시됩니다."
    maxlength={80}
  />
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
  .error {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
  }
</style>
