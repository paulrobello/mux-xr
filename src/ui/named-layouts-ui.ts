import type { NamedLayoutSummary } from '../stores/named-layouts-store';

export interface NamedLayoutsUIOptions {
  panel: HTMLElement;
  save(name: string): boolean;
  apply(name: string): { applied: number; placeholders: number } | null;
  remove(name: string): boolean;
  summaries(): NamedLayoutSummary[];
}

function autoName(taken: readonly string[]): string {
  let index = 1;
  while (taken.includes(`Layout ${index}`)) index += 1;
  return `Layout ${index}`;
}

/** The Workspace settings section that saves and restores named headset layouts by name. */
export function mountNamedLayoutsUI(options: NamedLayoutsUIOptions): { refresh(): void } {
  const section = document.createElement('section');
  section.className = 'named-layouts';
  section.innerHTML = `<strong>Saved layouts</strong><div class="named-layouts-row"><input data-named-layout-name type="text" maxlength="64" placeholder="Layout name" aria-label="Layout name"><button data-action="save-named-layout" class="secondary">Save current</button></div><p class="hint">Saves every open terminal's position, text zoom and glass opacity for this streamer on this headset. Leave the name empty to use the next free Layout number.</p><div class="named-layouts-list" data-named-layout-list></div>`;
  options.panel.append(section);
  const input = section.querySelector<HTMLInputElement>('[data-named-layout-name]');
  const list = section.querySelector<HTMLElement>('[data-named-layout-list]');

  const refresh = (): void => {
    if (!list) return;
    const layouts = options.summaries();
    const rows = layouts.map((layout) => {
      const row = document.createElement('div');
      row.className = 'named-layouts-row';
      const name = document.createElement('span');
      name.className = 'named-layouts-name';
      name.textContent = layout.name;
      name.title = `${layout.paneCount} panes`;
      const apply = document.createElement('button');
      apply.className = 'secondary';
      apply.textContent = 'Apply';
      apply.addEventListener('click', () => {
        options.apply(layout.name);
        refresh();
      });
      const remove = document.createElement('button');
      remove.className = 'text-btn';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => {
        options.remove(layout.name);
        refresh();
      });
      row.append(name, apply, remove);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'No saved layouts yet.';
      rows.push(empty);
    }
    list.replaceChildren(...rows);
  };

  section.querySelector('[data-action="save-named-layout"]')?.addEventListener('click', () => {
    const trimmed = (input?.value ?? '').trim();
    const name = trimmed || autoName(options.summaries().map((entry) => entry.name));
    options.save(name);
    if (input) input.value = '';
    refresh();
  });

  refresh();
  return { refresh };
}
