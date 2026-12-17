<script lang="ts">
  import type { NoteRow } from '../../client/db/tables.js';
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import AlertBanner from '../components/AlertBanner.svelte';

  let {
    mode,
    definition,
    missing,
    nested,
    noCards,
    duplicate,
    previewError,
    error,
    notice
  }: {
    mode: 'page' | 'panel' | 'study';
    definition: NoteTypeDefinition | null;
    missing: string[];
    nested: string[];
    noCards: boolean;
    duplicate: NoteRow | null;
    previewError: string;
    error: string;
    notice: string;
  } = $props();
</script>

{#if missing.length > 0 || nested.length > 0 || noCards || duplicate || previewError || (error && definition) || notice}
  <div class="messages" class:study={mode === 'study'}>
    {#if missing.length > 0}
      <AlertBanner tone="warning">
        필수 값이 비어 있습니다:
        {missing
          .map((id) => definition?.fields.find((field) => field.id === id)?.name ?? id)
          .join(', ')}
      </AlertBanner>
    {/if}
    {#if nested.length > 0}
      <AlertBanner tone="warning">
        중첩 클로즈가 있습니다({nested.length}개 필드). 저장은 가능하지만 렌더링이 의도와 다를 수
        있습니다.
      </AlertBanner>
    {/if}
    {#if noCards}
      <AlertBanner tone="alert">카드가 0장이라 저장할 수 없습니다. 필수 값을 채우세요.</AlertBanner>
    {/if}
    {#if duplicate}
      <AlertBanner tone="warning">
        같은 유형에 정렬 값이 같은 노트가 있습니다. 중복일 수 있습니다(저장 가능).
      </AlertBanner>
    {/if}
    {#if previewError}
      <AlertBanner tone="alert">{previewError}</AlertBanner>
    {/if}
    {#if error && definition}
      <AlertBanner tone="alert">{error}</AlertBanner>
    {/if}
    {#if notice}
      <AlertBanner tone="success">{notice}</AlertBanner>
    {/if}
  </div>
{/if}

<style>
  .messages {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    margin: 0;
  }

  .messages.study {
    gap: var(--dims-space-1);
  }
</style>
