import type { WorkArea } from './softbody';

export interface PetStats {
  fullness: number;
  energy: number;
  affection: number;
}

export interface PetSettings {
  follow: boolean;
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
  position: SavePosition | null;
  lastSeenAt: number;
  savedAt: number;
}

export interface CursorInfo {
  x: number;
  y: number;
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
