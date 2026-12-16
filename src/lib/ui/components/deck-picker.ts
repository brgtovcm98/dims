export interface DeckPickerOption {
  id: string;
  label: string;
  group: string | null;
  disabled?: boolean;
  suffix?: string;
}

export interface DeckPickerGroup {
  name: string;
  options: DeckPickerOption[];
}

export interface GroupedDeckOptions {
  ungrouped: DeckPickerOption[];
  groups: DeckPickerGroup[];
}

export function deckPickerOptionLabel(option: DeckPickerOption): string {
  return `${option.label}${option.suffix ?? ''}`;
}

export function groupDeckPickerOptions(options: readonly DeckPickerOption[]): GroupedDeckOptions {
  const ungrouped: DeckPickerOption[] = [];
  const groups = new Map<string, DeckPickerOption[]>();
  for (const option of options) {
    const group = option.group?.trim() ? option.group.trim() : null;
    if (!group) {
      ungrouped.push(option);
      continue;
    }
    const list = groups.get(group) ?? [];
    list.push(option);
    groups.set(group, list);
  }
  return {
    ungrouped,
    groups: [...groups.entries()]
      .sort(([left], [right]) => left.localeCompare(right, 'ko'))
      .map(([name, list]) => ({ name, options: list }))
  };
}
