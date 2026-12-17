<script lang="ts">
  import { tick } from 'svelte';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import Checkbox from '../components/Checkbox.svelte';
  import {
    formatTokenScopeSummary,
    tokenScopeLabel,
    validateTokenForm,
    type IssuedTokenResponse,
    type TokenFormErrors
  } from './tokens-model.js';
  import type { TokensApi } from './tokens-api.js';

  let {
    api,
    onClose,
    onIssued
  }: {
    api: TokensApi;
    onClose: () => void;
    onIssued: (issued: IssuedTokenResponse) => Promise<void> | void;
  } = $props();

  let phase = $state<'form' | 'result'>('form');
  let name = $state('');
  let scopes = $state<string[]>(['read']);
  let errors = $state<TokenFormErrors>({});
  let submitting = $state(false);
  let submitError = $state('');
  let issued = $state<IssuedTokenResponse | null>(null);
  let copied = $state(false);
  let copyError = $state('');
  let dialogElement = $state<HTMLDivElement>();
  let nameInput = $state<HTMLInputElement>();

  $effect(() => {
    if (phase === 'form') {
      void tick().then(() => nameInput?.focus());
    }
  });

  function toggleScope(scope: string): void {
    if (scopes.includes(scope)) scopes = scopes.filter((value) => value !== scope);
    else scopes = [...scopes, scope];
  }

  async function submit(): Promise<void> {
    if (submitting) return;
    const validation = validateTokenForm({ name, scopes });
    errors = validation;
    if (validation.name || validation.scopes) return;
    submitting = true;
    submitError = '';
    const outcome = await api.issue({ name: name.trim(), scopes: [...scopes] });
    submitting = false;
    if (!outcome.ok) {
      submitError = outcome.message;
      return;
    }
    issued = outcome.data;
    phase = 'result';
    copied = false;
    copyError = '';
    await onIssued(outcome.data);
  }

  async function copyToken(): Promise<void> {
    if (!issued) return;
    copyError = '';
    try {
      await navigator.clipboard.writeText(issued.token);
      copied = true;
      return;
    } catch {
      // Fall back to selecting the readonly field below.
    }
    const input = dialogElement?.querySelector<HTMLInputElement>('input[aria-label="토큰 원문"]');
    if (input) {
      input.focus();
      input.select();
      try {
        if (document.execCommand('copy')) {
          copied = true;
          return;
        }
      } catch {
        // ignore
      }
    }
    copyError = '복사하지 못했습니다. 토큰 원문을 직접 선택해 복사하세요.';
  }

  function close(): void {
    if (submitting) return;
    issued = null;
    name = '';
    scopes = ['read'];
    errors = {};
    submitError = '';
    copied = false;
    copyError = '';
    onClose();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    if (event.key === 'Tab' && dialogElement) {
      const focusable = dialogElement.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="overlay" role="presentation">
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="token-dialog-title"
    bind:this={dialogElement}
  >
    {#if phase === 'form'}
      <h2 id="token-dialog-title">MCP 토큰 발급</h2>
      <p class="description">
        AI 클라이언트가 초안 추가·삭제 제안을 보낼 때 사용할 이름과 권한 범위를 정합니다.
      </p>
      <form
        class="form"
        onsubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label class="field">
          <span>이름</span>
          <input
            bind:this={nameInput}
            type="text"
            maxlength="100"
            autocomplete="off"
            placeholder="예: Claude Code · MacBook"
            bind:value={name}
            aria-invalid={errors.name ? 'true' : undefined}
          />
          {#if errors.name}<span class="field-error" role="alert">{errors.name}</span>{/if}
        </label>
        <fieldset class="scopes">
          <legend>권한 범위</legend>
          <label class="check">
            <Checkbox checked={scopes.includes('read')} onchange={() => toggleScope('read')} />
            <span>read <span class="muted">— 노트·덱·통계 읽기</span></span>
          </label>
          <label class="check">
            <Checkbox checked={scopes.includes('write')} onchange={() => toggleScope('write')} />
            <span>write <span class="muted">— 쓰기·삭제 제안 (읽기 포함)</span></span>
          </label>
          {#if errors.scopes}<span class="field-error" role="alert">{errors.scopes}</span>{/if}
        </fieldset>
        {#if submitError}
          <AlertBanner tone="alert" title="토큰을 발급하지 못했습니다">{submitError}</AlertBanner>
        {/if}
        <div class="actions">
          <Button variant="secondary" disabled={submitting} onclick={close}>취소</Button>
          <Button variant="primary" type="submit" loading={submitting}>토큰 발급</Button>
        </div>
      </form>
    {:else if issued}
      <h2 id="token-dialog-title">새 MCP 토큰이 발급되었습니다</h2>
      <p class="description">
        {issued.name}
        {formatTokenScopeSummary(issued.scopes)}
      </p>
      <div class="token-box">
        <input
          type="text"
          readonly
          aria-label="토큰 원문"
          value={issued.token}
          spellcheck="false"
          autocomplete="off"
        />
        <Button variant="secondary" onclick={() => void copyToken()}>
          {copied ? '복사 완료' : '복사'}
        </Button>
      </div>
      <AlertBanner tone="warning" title="토큰 원문은 지금 한 번만 표시됩니다">
        보안을 위해 창을 닫으면 토큰 원문을 다시 볼 수 없습니다.
      </AlertBanner>
      {#if copyError}
        <p class="field-error" role="alert">{copyError}</p>
      {/if}
      <div class="result-meta">
        <span>권한 범위 {tokenScopeLabel(issued.scopes)}</span>
      </div>
      <div class="actions">
        <Button variant="primary" onclick={close}>
          {copied ? '복사 완료 · 닫기' : '닫기'}
        </Button>
      </div>
    {/if}
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
    background: var(--dims-dialog-scrim);
  }

  .dialog {
    width: min(var(--dims-dialog-width-help), 100%);
    max-height: min(86vh, 640px);
    overflow: auto;
    padding: var(--dims-space-4);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-dialog-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    box-shadow: var(--dims-shadow-dialog);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-dialog-title-size);
    font-weight: 700;
    line-height: var(--dims-dialog-title-line-height);
  }

  .description {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .field input {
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

  .field input[aria-invalid='true'] {
    border-color: var(--dims-danger);
  }

  .scopes {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .scopes legend {
    padding: 0 0 6px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
    cursor: pointer;
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .field-error {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-xs);
    font-weight: 400;
  }

  .token-box {
    display: flex;
    gap: var(--dims-space-1);
    align-items: center;
    padding: 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
  }

  .token-box input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    padding: 4px 0;
  }

  .result-meta {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    padding-top: var(--dims-dialog-footer-padding-y);
    border-top: 1px solid var(--dims-line);
  }

  @media (max-width: 767px) {
    .overlay {
      place-items: end center;
      padding: 0;
    }

    .dialog {
      width: 100%;
      max-height: 90vh;
      border-radius: var(--dims-dialog-radius) var(--dims-dialog-radius) 0 0;
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }

    .token-box {
      flex-direction: column;
      align-items: stretch;
    }

    .actions :global(.btn) {
      flex: 1 1 auto;
    }
  }

  :global(html[data-device='phone']) .overlay {
    place-items: end center;
    padding: 0;
  }

  :global(html[data-device='phone']) .dialog {
    width: 100%;
    max-height: 90vh;
    border-radius: var(--dims-dialog-radius) var(--dims-dialog-radius) 0 0;
    padding: var(--dims-space-2);
    padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) .token-box {
    flex-direction: column;
    align-items: stretch;
  }

  :global(html[data-device='phone']) .actions :global(.btn) {
    flex: 1 1 auto;
  }
</style>
