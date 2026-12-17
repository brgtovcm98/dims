<script lang="ts">
  import Button from '../components/Button.svelte';
  import { app } from '../state/app.svelte.js';
  import { installGuide } from '../state/pwa.svelte.js';
  import { persistedStorageLabel } from './model.js';
  import type { SettingsState } from './state.svelte.js';

  let { settingsState }: { settingsState: SettingsState } = $props();

  async function install(): Promise<void> {
    const outcome = await installGuide.promptInstall();
    if (outcome === 'unavailable') {
      app.toast('브라우저 메뉴에서 앱 설치를 선택하세요.');
    } else if (outcome === 'accepted') {
      app.toast('앱을 설치했습니다.');
    }
  }
</script>

<section id="install-guide" class="card settings-card" aria-label="앱 설치">
  <div class="section-intro">
    <h2>앱 설치</h2>
    <p class="muted small">홈 화면에 추가하면 앱처럼 열고 오프라인에서도 사용할 수 있습니다.</p>
  </div>

  {#if installGuide.standalone}
    <p class="muted small">홈 화면 앱으로 실행 중입니다.</p>
  {:else if installGuide.platform === 'ios'}
    <div class="install-guide">
      <strong>iPhone · iPad</strong>
      <p class="muted small">Safari의 공유 버튼을 누른 뒤 “홈 화면에 추가”를 선택하세요.</p>
    </div>
  {:else if installGuide.canPrompt}
    <div class="actions">
      <Button variant="primary" onclick={() => void install()}>앱 설치</Button>
    </div>
  {:else}
    <p class="muted small">
      브라우저 메뉴의 “앱 설치” 또는 주소 표시줄의 설치 아이콘을 선택하세요.
    </p>
  {/if}

  {#if settingsState.persistSupported}
    <div class="persist-row">
      <div class="persist-desc">
        <strong>지속 저장</strong>
        <p class="muted small">{persistedStorageLabel(settingsState.persistedStorage)}</p>
      </div>
      {#if settingsState.persistedStorage !== 'persisted'}
        <Button
          variant="secondary"
          loading={settingsState.persistRequesting}
          onclick={() => void settingsState.requestPersist()}
        >
          지속 저장 요청
        </Button>
      {/if}
    </div>
    {#if settingsState.persistNotice}
      <p class="persist-notice" role="status">{settingsState.persistNotice}</p>
    {/if}
  {/if}
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    padding: var(--dims-space-3);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
  }

  .section-intro {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .section-intro h2 {
    margin: 0;
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.4;
  }

  h2 {
    color: var(--dims-ink);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .small {
    margin: 0;
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .install-guide {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .install-guide strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    align-items: center;
  }

  .persist-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding-top: var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
    flex-wrap: wrap;
  }

  .persist-desc {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .persist-desc strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .persist-notice {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }
</style>
