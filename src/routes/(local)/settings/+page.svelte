<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SettingsScreen from '#lib/ui/settings/SettingsScreen.svelte';
  import { parseSettingsTab, type SettingsTab } from '#lib/ui/settings/model.js';
  import { hrefSuffix } from '#lib/ui/paths.js';

  const tab = $derived(parseSettingsTab(page.url.searchParams.get('tab')));

  async function changeTab(next: SettingsTab): Promise<void> {
    if (next === tab) return;
    await goto(resolve(`/(local)/settings${hrefSuffix({ query: { tab: next } })}`), {
      replaceState: true
    });
  }
</script>

<SettingsScreen {tab} ontabchange={(next) => void changeTab(next)} />
