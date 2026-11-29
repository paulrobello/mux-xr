import { create } from '@bufbuild/protobuf';
import type { PaneDescriptor, WorkspaceSnapshot } from '../contracts';
import { diagnostics } from '../diagnostics';
import { parsePaneProcess } from '../terminal/lifecycle';
import { decodeServerMessage, encodeClientMessage } from '../terminal/protocol';
import {
  type AgentEntry,
  ClientMessageSchema,
  MuxTreeRequestSchema,
  type MuxTreeSnapshot,
} from '../terminal/vendor/terminal_pb';

export function normalizeTree(tree: MuxTreeSnapshot): WorkspaceSnapshot {
  const panes: PaneDescriptor[] = [];
  for (const workspace of tree.workspaces) {
    for (const session of workspace.sessions) {
      for (const window of session.windows) {
        for (const pane of window.panes) {
          const process = parsePaneProcess(pane.processState, pane.exitCode);
          panes.push({
            id: pane.id,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            sessionId: session.id,
            sessionName: session.name,
            windowId: window.id,
            windowName: window.name,
            title: pane.title || `${window.name} · ${pane.id}`,
            cols: pane.cols,
            rows: pane.rows,
            active: pane.active,
            windowActive: window.active,
            // Zero offsets carry no information (proto3 scalars decode to 0 when the producer
            // omitted them), so omitting keeps an older daemon's panes free of the fields and
            // the whole-window composite feature gated on real geometry.
            ...(pane.x || pane.y ? { windowCellX: pane.x, windowCellY: pane.y } : {}),
            ...(window.layout ? { windowLayout: window.layout } : {}),
            ...(process ? { process } : {}),
          });
        }
      }
    }
  }
  return { panes };
}

export function hierarchyURL(endpoint: string, apiKey?: string): string {
  const url = new URL(endpoint || location.origin, location.href);
  if (!['https:', 'http:', 'ws:', 'wss:'].includes(url.protocol))
    throw new Error('Use an HTTP or WebSocket streamer endpoint.');
  url.protocol = url.protocol === 'http:' || url.protocol === 'ws:' ? 'ws:' : 'wss:';
  if (location.protocol === 'https:' && url.protocol === 'ws:')
    throw new Error('A secure workspace requires a WSS streamer endpoint.');
  if (!url.pathname.endsWith('/ws')) url.pathname = `${url.pathname.replace(/\/$/, '')}/ws`;
  url.searchParams.delete('session');
  url.searchParams.set('metadata', '1');
  // Same rule as paneWebSocketURL: absent or empty appends nothing, keeping the URL byte-identical.
  if (apiKey) url.searchParams.set('api_key', apiKey);
  return url.toString();
}

/** Receives the par-mux agent roster the streamer pushes on the metadata socket. */
export interface RosterHandlers {
  replace(entries: readonly AgentEntry[]): void;
  apply(entry: AgentEntry | undefined, released: boolean): void;
}

export async function connectHierarchy(
  endpoint: string,
  onSnapshot: (snapshot: WorkspaceSnapshot) => void,
  onError: (message: string) => void,
  onRoster?: RosterHandlers,
  apiKey?: string,
): Promise<{ disconnect(): void; refresh(): void }> {
  const url = hierarchyURL(endpoint, apiKey);
  let socket: WebSocket | undefined;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  const start = (): void => {
    if (stopped) return;
    if (retry) {
      clearTimeout(retry);
      retry = undefined;
    }
    let opened = false;
    const current = new WebSocket(url);
    socket = current;
    current.binaryType = 'arraybuffer';
    timer = setTimeout(() => {
      if (socket !== current || stopped) return;
      onError('No mux hierarchy received. Check the streamer version and endpoint.');
      current.close();
    }, 8000);
    current.onopen = () => {
      opened = true;
      current.send(
        encodeClientMessage(
          create(ClientMessageSchema, {
            message: { case: 'muxTreeRequest', value: create(MuxTreeRequestSchema) },
          }),
        ),
      );
    };
    current.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (socket !== current || stopped) return;
      let message: ReturnType<typeof decodeServerMessage>;
      try {
        message = decodeServerMessage(event.data);
      } catch {
        onError('The streamer sent an unsupported message. Check its protocol version.');
        current.close();
        return;
      }
      try {
        if (message.message.case === 'muxTreeSnapshot') {
          clearTimeout(timer);
          attempts = 0;
          onSnapshot(normalizeTree(message.message.value));
        } else if (message.message.case === 'agentRoster')
          onRoster?.replace(message.message.value.agents);
        else if (message.message.case === 'agentStateChanged')
          onRoster?.apply(message.message.value.agent, message.message.value.released);
        else if (message.message.case === 'error') onError(message.message.value.message);
      } catch (cause) {
        diagnostics.report('workspace.hierarchy', cause);
        console.error('[mux-xr] hierarchy consumer failed', cause);
        try {
          onError('The workspace view hit an internal error. Reload the page if panes look wrong.');
        } catch (reportCause) {
          diagnostics.report('workspace.hierarchy', reportCause);
          console.error('[mux-xr] hierarchy error reporter failed', reportCause);
        }
      }
    };
    current.onerror = () => {
      if (!stopped)
        onError(
          apiKey && !opened
            ? 'Cannot reach the streamer. Check the endpoint, its certificate, and the streamer API key.'
            : 'Cannot reach the streamer. Check its LAN address and certificate.',
        );
    };
    current.onclose = () => {
      if (socket !== current || stopped) return;
      clearTimeout(timer);
      attempts += 1;
      retry = setTimeout(start, Math.min(500 * 2 ** attempts, 10000));
    };
  };
  start();
  return {
    disconnect() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(retry);
      socket?.close();
    },
    refresh() {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(
          encodeClientMessage(
            create(ClientMessageSchema, {
              message: { case: 'muxTreeRequest', value: create(MuxTreeRequestSchema) },
            }),
          ),
        );
    },
  };
}
