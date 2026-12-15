<script lang="ts">
  /** 16px line icons from the design system ("Icon/Default/*"). */
  type IconName =
    | 'home'
    | 'plus'
    | 'notes'
    | 'settings'
    | 'chevron'
    | 'pencil'
    | 'trash'
    | 'undo'
    | 'bury'
    | 'suspend'
    | 'more'
    | 'help'
    | 'lock'
    | 'close'
    | 'check'
    | 'back'
    | 'sync'
    | 'clock'
    | 'external'
    | 'alert'
    | 'eye'
    | 'eyeOff'
    | 'panel'
    | 'cloud-check'
    | 'tag'
    | 'image'
    | 'audio'
    | 'chevronLeft'
    | 'chevronRight'
    | 'folder'
    | 'layers'
    | 'target'
    | 'deck'
    | 'play'
    | 'layoutTemplate'
    | 'copy'
    | 'search'
    | 'filter';

  let { name, size = 16, label }: { name: IconName; size?: number; label?: string } = $props();

  const paths: Record<IconName, string> = {
    home: 'M3 11.5 12 4l9 7.5M5 10v10h14V10',
    plus: 'M12 5v14M5 12h14',
    notes: 'M6 3h9l3 3v15H6zM14 3v4h4M9 12h6M9 16h6',
    settings:
      'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
    chevron: 'm8 10 4 4 4-4',
    pencil: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
    trash: 'M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6',
    undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12',
    bury: 'M5 12h14M12 5v14',
    suspend: 'M8 5v14M16 5v14',
    more: 'M5 12h1.5M11.25 12h1.5M17.5 12h1.5',
    help: 'M9.5 9a2.5 2.5 0 1 1 4 2c-.9.7-1.5 1.2-1.5 2.5M12 17h.01',
    lock: 'M6 10h12v10H6zM9 10V7a3 3 0 0 1 6 0v3',
    close: 'M6 6l12 12M18 6 6 18',
    check: 'm5 12 5 5L20 7',
    back: 'M19 12H5M11 6l-6 6 6 6',
    sync: 'M20 7v5h-5M4 17v-5h5M6.5 9a7 7 0 0 1 11.5-2L20 12M4 12l2 5a7 7 0 0 0 11.5-2',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
    external: 'M14 4h6v6M20 4l-9 9M19 14v5H5V5h5',
    alert: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5v5.5M12 16.5h.01',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    eyeOff:
      'M3 3l18 18M10.6 6.3A9.4 9.4 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3.2 3.8M6.5 6.9C3.9 8.7 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.7 0 3.2-.4 4.5-1M9.9 9.9a3 3 0 0 0 4.2 4.2',
    panel: 'M4 5h16v14H4zM9 5v14',
    'cloud-check':
      'M7 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.2 9.1 4.5 4.5 0 0 1 17.5 18H7ZM9.5 13.5l2 2 3.5-4',
    tag: 'M3 12V4h8l10 10-8 8L3 12ZM7.5 8.5h.01',
    image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
    audio: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
    chevronLeft: 'm15 6-6 6 6 6',
    chevronRight: 'm9 6 6 6-6 6',
    folder: 'M3 6h6l2 2h10v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6z',
    layers: 'm12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
    target:
      'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
    deck: 'M5 7h14v12H5zM7 4h10M9 10h6M9 13h6M9 16h4',
    play: 'm8 5 11 7-11 7V5z',
    layoutTemplate: 'M4 5h16v14H4zM4 10h16M10 10v9M14 7h.01M17 7h.01',
    copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
    filter: 'M4 6h16M7 12h10M10 18h4'
  };
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden={label ? undefined : 'true'}
  aria-label={label}
  role={label ? 'img' : undefined}
>
  <path d={paths[name]} />
</svg>
