import type { PaneDescriptor, TerminalStatus, WorkspaceSnapshot } from '../contracts';
import type { PaneCreationState } from '../workspace/pane-create';
import { connectionActionLabel, connectionActionTitle, escapeHtml, icon } from './html';

export interface SidebarDeps {
  root: HTMLElement;
  snapshot(): WorkspaceSnapshot;
  activePaneId(): string | undefined;
  attachedPaneIds(): string[];
  paneCreation(): PaneCreationState;
  /** The exit or stopped badge text for a pane, or null. */
  paneBadge(paneId: string): string | null;
  /** The stream status of an attached pane, or undefined when it is not attached. */
  paneStatus(paneId: string): TerminalStatus | undefined;
  /** Renders the agent roster above the tree. */
  renderAgents(): void;
}

export interface Sidebar {
  /** Redraws the workspace tree, including the agent roster. */
  renderTree(): void;
  updateTreeStatus(id: string, status: TerminalStatus): void;
  /** Redraws the attached-pane selectors in the stage. */
  renderPanes(): void;
}

/** The workspace tree and the attached-pane selectors, redrawn from the presenter's state. */
export function mountSidebar(deps: SidebarDeps): Sidebar {
  const qs = <T extends Element>(selector: string): T => {
    const element = deps.root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing workspace control: ${selector}`);
    return element;
  };
  const exitBadge = (paneId: string): string => {
    const badge = deps.paneBadge(paneId);
    return badge ? `<small class="pane-exit-badge">${escapeHtml(badge)}</small>` : '';
  };
  const paneButton = (pane: PaneDescriptor): string => {
    const selected = pane.id === deps.activePaneId();
    const status = deps.paneStatus(pane.id);
    return `<button class="tree-pane ${selected ? 'selected' : ''}" data-pane="${escapeHtml(pane.id)}" aria-pressed="${selected}">
      <span aria-hidden="true" class="pane-pip ${status ?? ''}"></span>
      <span><b>${escapeHtml(pane.title)}</b><small>${escapeHtml(pane.id)}${status ? ` · ${status}` : ''}</small>${exitBadge(pane.id)}</span>
    </button>`;
  };
  const updateTreeStatus = (id: string, status: TerminalStatus): void => {
    const row = deps.root.querySelector(`[data-tree] [data-pane="${CSS.escape(id)}"]`);
    const pip = row?.querySelector('.pane-pip');
    const detail = row?.querySelector('small');
    if (pip) pip.className = `pane-pip ${status}`;
    if (detail) detail.textContent = `${id} · ${status}`;
  };
  const renderTree = (): void => {
    deps.renderAgents();
    const tree = qs<HTMLElement>('[data-tree]');
    if (!deps.snapshot().panes.length) {
      tree.innerHTML = '<div class="empty-tree">No panes reported</div>';
      return;
    }
    const expanded = new Map(
      [...tree.querySelectorAll<HTMLDetailsElement>('details[data-branch]')].map((node) => [
        node.dataset.branch,
        node.open,
      ]),
    );
    const grouped = (
      panes: PaneDescriptor[],
      field: 'workspaceId' | 'sessionId' | 'windowId',
    ): PaneDescriptor[][] => {
      const groups = new Map<string, PaneDescriptor[]>();
      for (const pane of panes) groups.set(pane[field], [...(groups.get(pane[field]) ?? []), pane]);
      return [...groups.values()];
    };
    const createLabel = deps.paneCreation().pending
      ? 'Creating terminal…'
      : deps.paneCreation().available
        ? 'New terminal'
        : 'Creation unavailable';
    const createButton = (sessionId: string, sessionName: string): string =>
      `<button class="tree-create" data-create-session="${escapeHtml(sessionId)}" ${deps.paneCreation().available && !deps.paneCreation().pending ? '' : 'disabled'} aria-label="Create a new default-shell terminal in ${escapeHtml(sessionName)}" title="${escapeHtml(deps.paneCreation().reason ?? `Create a new default-shell terminal in ${sessionName}`)}">${icon('plus')} ${createLabel}</button>`;
    const creation = deps.paneCreation();
    const createNote =
      creation.reason && (creation.pending || !creation.available)
        ? `<div class="tree-create-note" role="status">${escapeHtml(creation.reason)}</div>`
        : '';
    const branch = (id: string, label: string, content: string): string =>
      `<details data-branch="${escapeHtml(id)}" ${expanded.get(id) !== false ? 'open' : ''}><summary>${escapeHtml(label)}</summary>${content}</details>`;
    tree.innerHTML = `<div class="tree-daemon">Connected computer</div>${createNote}${grouped(
      deps.snapshot().panes,
      'workspaceId',
    )
      .map((workspace) =>
        branch(
          workspace[0].workspaceId,
          workspace[0].workspaceName,
          grouped(workspace, 'sessionId')
            .map((session) =>
              branch(
                session[0].sessionId,
                session[0].sessionName,
                grouped(session, 'windowId')
                  .map((window) =>
                    branch(
                      window[0].windowId,
                      window[0].windowName,
                      window.map(paneButton).join(''),
                    ),
                  )
                  .join('') + createButton(session[0].sessionId, session[0].sessionName),
              ),
            )
            .join(''),
        ),
      )
      .join('')}`;
  };
  const renderPanes = (): void => {
    const host = qs<HTMLElement>('[data-panes]');
    const attached = deps
      .snapshot()
      .panes.filter((pane) => deps.attachedPaneIds().includes(pane.id));
    host.innerHTML = attached.length
      ? attached
          .map(
            (pane) =>
              `<div class="attached-selector ${pane.id === deps.activePaneId() ? 'active' : ''}"><button data-select="${escapeHtml(pane.id)}" aria-pressed="${pane.id === deps.activePaneId()}">${escapeHtml(pane.title)}</button>${exitBadge(pane.id)}<button class="text-btn" data-toggle-connection="${escapeHtml(pane.id)}" aria-label="${escapeHtml(connectionActionLabel(deps.paneStatus(pane.id)))} ${escapeHtml(pane.title)}" title="${escapeHtml(connectionActionTitle(pane.title, deps.paneStatus(pane.id)))}">${escapeHtml(connectionActionLabel(deps.paneStatus(pane.id)))}</button><button class="icon-btn" data-close="${escapeHtml(pane.id)}" aria-label="Close view for ${escapeHtml(pane.title)}" title="Close this viewer and keep the terminal running">${icon('close')}</button></div>`,
          )
          .join('')
      : `<div class="empty-state">
          <svg class="empty-panes" viewBox="0 0 160 92" fill="none" aria-hidden="true">
            <g stroke="#476273" stroke-width="1.5" stroke-linejoin="round">
              <path fill="#111b25" d="M5 16 48 27v50L5 72zM155 16l-43 11v50l43-5z"/>
              <path d="m5 27 43 10m64 0 43-10M14 40l12 2m-12 6 20 3m112-11-12 2m12 6-20 3"/>
              <rect x="40" y="10" width="80" height="62" rx="5" fill="#101923" stroke="#83b6c5"/>
              <path d="M40 23h80M48 17h3m4 0h3m4 0h3"/>
            </g>
            <path d="m56 37 10 9-10 9m17 0h15" stroke="#8be0ea" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <h2>No panes attached</h2>
          <p>${deps.snapshot().panes.length ? 'Select a pane in Workspace to open its terminal.' : 'Your streamer’s panes appear in Workspace. Open Demo to try sample terminals.'}</p>
        </div>`;
  };

  return { renderTree, renderPanes, updateTreeStatus };
}
