/**
 * Preload bridge: exposes a narrow, typed API on window.squish.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CursorInfo, DisplayInfo, PetCommand, PetSummary, ReadyPayload, SaveData, SquishApi } from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: SquishApi = {
  ready: () => ipcRenderer.invoke('squish:ready') as Promise<ReadyPayload>,
  save: (data: SaveData) => ipcRenderer.send('squish:save', data),
  moveWindow: (x: number, y: number) => ipcRenderer.send('squish:move', { x, y }),
  setInteractive: (interactive: boolean) => ipcRenderer.send('squish:interactive', interactive),
  setFocusable: (focusable: boolean) => ipcRenderer.send('squish:focus', focusable),
  contextMenu: () => ipcRenderer.send('squish:context-menu'),
  reportState: (summary: PetSummary) => ipcRenderer.send('squish:state', summary),
  getDisplay: (x: number, y: number) => ipcRenderer.invoke('squish:display', { x, y }) as Promise<DisplayInfo>,
  onCursor: (cb: (cursor: CursorInfo) => void) => subscribe('squish:cursor', cb),
  onDisplay: (cb: (display: DisplayInfo) => void) => subscribe('squish:display', cb),
  onCommand: (cb: (command: PetCommand) => void) => subscribe('squish:command', cb),
};

contextBridge.exposeInMainWorld('squish', api);
