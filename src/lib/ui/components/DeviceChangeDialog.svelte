<script lang="ts">
  import AlertBanner from './AlertBanner.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { deviceChange } from '../state/device-change.svelte.js';
</script>

<ConfirmDialog
  open={deviceChange.open}
  title="기기 변경 확인"
  description="로그인한 기기가 이전과 다릅니다. 이 기기에 남은 미전송 변경을 어떻게 할까요?"
  confirmLabel="새 기기로 보내기"
  cancelLabel="버리기"
  busy={deviceChange.busy}
  dismissible={false}
  onconfirm={() => deviceChange.confirm()}
  oncancel={() => deviceChange.cancel()}
>
  {#if deviceChange.open}
    <AlertBanner tone="warning" title="미전송 데이터">
      변경 {deviceChange.pending}건 · 미업로드 미디어 {deviceChange.mediaPending}개
    </AlertBanner>
    <p class="small">
      "새 기기로 보내기"는 대기 중인 변경을 새 기기 번호로 다시 보냅니다. "버리기"는 이 기기의 로컬
      사본을 서버 상태로 되돌립니다.
    </p>
  {/if}
</ConfirmDialog>

<style>
  .small {
    font-size: var(--dims-text-xs);
  }
</style>
