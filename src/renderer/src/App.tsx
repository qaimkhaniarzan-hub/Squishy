import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type FormEvent } from 'react';
import { PetEngine } from './engine';
import { DEFAULT_PET_NAME, GRID, WIN_SIZE } from '../../shared/constants';
import type { PetCommand } from '../../shared/types';

const nowSec = (): number => performance.now() / 1000;

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<PetEngine | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const namingRef = useRef(false);
  const finishRenameRef = useRef<((value: string | null) => void) | null>(null);

  const [naming, setNaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(DEFAULT_PET_NAME);
  const [fatal, setFatal] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let raf = 0;
    const cleanups: Array<() => void> = [];

    (async () => {
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: true });
        if (!ctx) throw new Error('2D canvas is not available');
        const off = document.createElement('canvas');
        off.width = GRID;
        off.height = GRID;
        const octx = off.getContext('2d');
        if (!octx) throw new Error('2D offscreen canvas is not available');
        const img = octx.createImageData(GRID, GRID);

        const payload = await window.squish.ready();
        if (disposed) return;

        let saveTimer: number | null = null;
        const saveNow = (): void => {
          const e = engineRef.current;
          if (e) window.squish.save(e.toSaveData(Date.now()));
        };
        const scheduleSave = (): void => {
          if (saveTimer != null) return;
          saveTimer = window.setTimeout(() => {
            saveTimer = null;
            saveNow();
          }, 220);
        };

        const engine = new PetEngine(payload.save, payload.display, payload.cursor, {
          moveWindow: (x, y) => window.squish.moveWindow(x, y),
          setInteractive: (v) => window.squish.setInteractive(v),
          summarize: (s) => window.squish.reportState(s),
          onChange: scheduleSave,
        });
        engineRef.current = engine;
        engine.setCursor(payload.cursor, nowSec());

        const openRename = (): void => {
          if (namingRef.current) return;
          namingRef.current = true;
          setNaming(true);
          setNameDraft(engine.name);
          engine.setNaming(true, nowSec());
          window.squish.setInteractive(true);
          window.squish.setFocusable(true);
        };

        const finishRename = (value: string | null): void => {
          if (!namingRef.current) return;
          if (value !== null) engine.setName(value);
          else if (!engine.named) engine.setName(DEFAULT_PET_NAME);
          namingRef.current = false;
          setNaming(false);
          engine.setNaming(false, nowSec());
          window.squish.setFocusable(false);
          saveNow();
        };
        finishRenameRef.current = finishRename;

        cleanups.push(window.squish.onCursor((c) => engine.setCursor(c, nowSec())));
        cleanups.push(
          window.squish.onDisplay((d) => {
            engine.setWorkArea(d.workArea, nowSec());
          }),
        );
        cleanups.push(
          window.squish.onCommand((cmd: PetCommand) => {
            if (cmd === 'rename') openRename();
            else engine.command(cmd, nowSec());
          }),
        );

        const resize = (): void => {
          const dpr = Math.max(1, window.devicePixelRatio || 1);
          const size = Math.round(WIN_SIZE * dpr);
          if (canvas.width !== size || canvas.height !== size) {
            canvas.width = size;
            canvas.height = size;
          }
        };
        resize();
        window.addEventListener('resize', resize);
        cleanups.push(() => window.removeEventListener('resize', resize));

        if (!payload.save.named) openRename();

        const onLifecycle = (): void => saveNow();
        window.addEventListener('pagehide', onLifecycle);
        window.addEventListener('beforeunload', onLifecycle);
        window.addEventListener('blur', onLifecycle);
        cleanups.push(() => {
          window.removeEventListener('pagehide', onLifecycle);
          window.removeEventListener('beforeunload', onLifecycle);
          window.removeEventListener('blur', onLifecycle);
        });

        let lastT = nowSec();
        let lastSaveAt = performance.now();
        const loop = (): void => {
          if (disposed) return;
          const t = nowSec();
          const dt = Math.max(0, t - lastT);
          lastT = t;

          engine.frame(t, dt);

          const rgba = engine.renderPixels(t);
          img.data.set(rgba);
          octx.putImageData(img, 0, 0);
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(off, 0, 0, canvas.width, canvas.height);

          const cursorStyle = engine.mode === 'grabbed' ? 'grabbing' : engine.hover ? 'grab' : 'default';
          if (canvas.style.cursor !== cursorStyle) canvas.style.cursor = cursorStyle;

          const now = performance.now();
          if (now - lastSaveAt > 5000) {
            lastSaveAt = now;
            saveNow();
          }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      } catch (err) {
        console.error('[squish] failed to start pet window', err);
        if (!disposed) setFatal(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      for (const fn of cleanups) fn();
    };
  }, []);

  useEffect(() => {
    if (!naming) return;
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(id);
  }, [naming]);

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const engine = engineRef.current;
    if (!engine || namingRef.current || e.button !== 0) return;
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const wp = engine.windowPosition();
    const worldX = wp.x + ((e.clientX - rect.left) / Math.max(1, rect.width)) * WIN_SIZE;
    const worldY = wp.y + ((e.clientY - rect.top) / Math.max(1, rect.height)) * WIN_SIZE;
    engine.pointerDown(e.button, worldX, worldY, nowSec());
    if (engine.mode === 'grabbed') {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const engine = engineRef.current;
    if (engine) engine.pointerUp(nowSec());
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
    }
  };

  const onPointerCancel = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    engineRef.current?.pointerCancel(nowSec());
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
    }
  };

  const onContextMenu = (e: ReactMouseEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    if (namingRef.current) return;
    window.squish.contextMenu();
  };

  const submitName = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    finishRenameRef.current?.(nameDraft);
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={onContextMenu}
      />
      {naming ? (
        <form className="name-card" onSubmit={submitName}>
          <label htmlFor="pet-name">What's my name?</label>
          <div className="name-row">
            <input
              ref={inputRef}
              id="pet-name"
              value={nameDraft}
              maxLength={16}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  finishRenameRef.current?.(null);
                }
              }}
            />
            <button type="submit">OK</button>
          </div>
        </form>
      ) : null}
      {fatal ? <div className="name-card error">Squish hit a snag: {fatal}</div> : null}
    </>
  );
}
