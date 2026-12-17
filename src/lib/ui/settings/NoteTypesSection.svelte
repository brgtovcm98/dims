<script lang="ts">
  import { resolve } from '$app/paths';
</script>

<section class="card placeholder-card">
  <h2>노트 유형</h2>
  <p class="muted">기본·사용자 정의 노트 유형, 필드와 카드 템플릿을 관리합니다.</p>
  <div>
    <a class="link-button" href={resolve('/(local)/note-types')}>노트 유형 관리로 이동</a>
  </div>
</section>

<style>
  .card {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .placeholder-card {
    min-height: 160px;
    justify-content: flex-start;
  }

  h2 {
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.4;
  }

  .link-button {
    display: inline-flex;
    align-items: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }
</style>
