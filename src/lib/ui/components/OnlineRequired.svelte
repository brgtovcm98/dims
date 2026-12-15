<script lang="ts">
  import { resolve } from '$app/paths';
  import { app } from '../state/app.svelte.js';
  import { recheckOnline } from '../online.js';

  const offlineBody =
    '이 화면은 서버와 통신해야 합니다. 오프라인에서도 홈, 학습, 노트 편집은 평소처럼 이용할 수 있습니다.';

  function recheck(): void {
    recheckOnline({
      setOnline: (value) => {
        app.online = value;
      }
    });
  }
</script>

<div class="online-required dims-page" role="status" aria-live="polite">
  <div class="box">
    <span class="chip">오프라인 · 온라인 전용</span>
    <h1>인터넷에 연결되면 사용할 수 있습니다</h1>
    <p class="muted">{offlineBody}</p>
    <div class="actions">
      <a class="home-link" href={resolve('/(local)')}>홈으로</a>
      <button type="button" class="recheck" onclick={recheck}>연결 다시 확인</button>
    </div>
  </div>
</div>

<style>
  .online-required {
    display: grid;
    place-items: center;
    min-height: 60dvh;
  }

  .box {
    width: min(440px, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4) var(--dims-space-2);
    text-align: center;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .actions {
    display: flex;
    gap: var(--dims-space-1);
  }

  .home-link,
  .recheck {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .home-link {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .recheck {
    border: 1px solid var(--dims-border);
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .recheck:hover {
    background: var(--dims-soft);
  }
</style>
