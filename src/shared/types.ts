import type { WorkArea } from './softbody';

export interface PetStats {
  /** 0..1 — drops slowly; feeding restores it. */
  fullness: number;
  /** 0..1 — drops while awake / hopping; naps restore it. */
  energy: number;
  /** 0..1 — grows with petting and feeding. */
  affection: number;
}

export interface PetSettings {
  /** Wander toward the mouse cursor when idle. */
  follow: boolean;
  /** Pause autonomous hopping (the blob still reacts to you and eats). */
  paused: boolean;
}

export interface SavePosition {
  x: number;
  y: number;
}

export interface SaveData {
  version: 1;
  name: string;
  colorway: string;
  named: boolean;
  stats: PetStats;
  settings: PetSettings;
  /** Blob centre in desktop DIP at the last save. */
  position: SavePosition | null;
  lastSeenAt: number;
  savedAt: number;
}

export interface CursorInfo {
  x: number;
  y: number;
  /** Seconds since the last system-wide keyboard / mouse input. */
  idleSeconds: number;
}

export interface DisplayInfo {
  id: number;
  workArea: WorkArea;
  scaleFactor: number;
}

export type PetCommand = 'pet' | 'feed' | 'nap' | 'toggle-follow' | 'toggle-pause' | 'rename' | 'reset-position';

export interface PetSummary {
  name: string;
  stats: PetStats;
  settings: PetSettings;
  sleeping: boolean;
}

export interface ReadyPayload {
  save: SaveData;
  cursor: CursorInfo;
  display: DisplayInfo;
  now: number;
}

/** API exposed to the renderer through the preload script. */
export interface SquishApi {
  ready(): Promise<ReadyPayload>;
  save(data: SaveData): void;
  moveWindow(x: number, y: number): void;
  setInteractive(interactive: boolean): void;
  setFocusable(focusable: boolean): void;
  contextMenu(): void;
  reportState(summary: PetSummary): void;
  getDisplay(x: number, y: number): Promise<DisplayInfo>;
  onCursor(cb: (cursor: CursorInfo) => void): () => void;
  onDisplay(cb: (display: DisplayInfo) => void): () => void;
  onCommand(cb: (command: PetCommand) => void): () => void;
}

declare global {
  interface Window {
    squish: SquishApi;
  }
}
