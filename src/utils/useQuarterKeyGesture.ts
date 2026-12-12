import React, { useRef, useEffect, useCallback } from 'react';
import { NoteName, NoteTuning } from '../types';
import { clampScaleCents, getEffectiveNoteCents } from './scaleTuning';

const DRAG_ACTIVATION_PX = 10;
const LONG_PRESS_MS = 420;
const PX_PER_CENT = 1.4;
const DRAG_SEND_THROTTLE_MS = 45;

export interface QuarterKeyGestureOptions {
  tunings: Record<NoteName, NoteTuning>;
  canEdit: boolean;
  onRequirePro: () => void;
  onTapToggle: (note: NoteName) => void;
  onFineTuneCommit: (note: NoteName, nextCents: number, immediateSend: boolean) => void;
  onOpenFineTune: (note: NoteName) => void;
}

interface ActiveKeyGesture {
  note: NoteName;
  pointerId: number;
  startX: number;
  startY: number;
  startCents: number;
  lastCents: number;
  hasDraggedVertical: boolean;
  hasCanceledByHorizontal: boolean;
  longPressTriggered: boolean;
  longPressTimer: number | null;
  lastSentMs: number;
  suppressClickNote: NoteName | null;
  suppressClickUntil: number;
}

export interface QuarterKeyGestureHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
}

/**
 * Unified pointer gesture handler for Quarter-Tone Scale Keys:
 * - Quick Tap (<10px, <420ms): toggles immediately between 0c and -50c.
 * - Vertical Drag (>=10px vertical): adjusts cents smoothly from -99 to +99 and sends live SysEx.
 * - Long Press (>=420ms) or Right-Click: opens the precision Fine-Tune slider & +/- controls.
 */
export function useQuarterKeyGesture(options: QuarterKeyGestureOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const sessionRef = useRef<ActiveKeyGesture>({
    note: 'C',
    pointerId: -1,
    startX: 0,
    startY: 0,
    startCents: 0,
    lastCents: 0,
    hasDraggedVertical: false,
    hasCanceledByHorizontal: false,
    longPressTriggered: false,
    longPressTimer: null,
    lastSentMs: 0,
    suppressClickNote: null,
    suppressClickUntil: 0,
  });

  const windowCleanupRef = useRef<(() => void) | null>(null);
  const trailingSendTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    const s = sessionRef.current;
    if (s.longPressTimer !== null) {
      window.clearTimeout(s.longPressTimer);
      s.longPressTimer = null;
    }
    if (trailingSendTimerRef.current !== null) {
      window.clearTimeout(trailingSendTimerRef.current);
      trailingSendTimerRef.current = null;
    }
  }, []);

  const detachWindowListeners = useCallback(() => {
    if (windowCleanupRef.current) {
      windowCleanupRef.current();
      windowCleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
      detachWindowListeners();
    };
  }, [clearTimers, detachWindowListeners]);

  const getKeyGestureProps = useCallback(
    (note: NoteName): QuarterKeyGestureHandlers => {
      return {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;

          clearTimers();
          detachWindowListeners();

          const opts = optionsRef.current;
          const startCents = getEffectiveNoteCents(opts.tunings[note]);

          const s = sessionRef.current;
          s.note = note;
          s.pointerId = e.pointerId;
          s.startX = e.clientX;
          s.startY = e.clientY;
          s.startCents = startCents;
          s.lastCents = startCents;
          s.hasDraggedVertical = false;
          s.hasCanceledByHorizontal = false;
          s.longPressTriggered = false;
          s.lastSentMs = 0;
          s.suppressClickNote = null;
          s.suppressClickUntil = 0;

          if (opts.canEdit) {
            s.longPressTimer = window.setTimeout(() => {
              s.longPressTimer = null;
              if (
                s.note === note &&
                s.pointerId === e.pointerId &&
                !s.hasDraggedVertical &&
                !s.hasCanceledByHorizontal
              ) {
                s.longPressTriggered = true;
                s.suppressClickNote = note;
                s.suppressClickUntil = performance.now() + 700;
                try {
                  navigator.vibrate?.(12);
                } catch {}
                optionsRef.current.onOpenFineTune(note);
              }
            }, LONG_PRESS_MS);
          }

          const handleWindowMove = (ev: PointerEvent) => {
            const active = sessionRef.current;
            if (active.pointerId !== ev.pointerId || active.note !== note) return;

            const dx = ev.clientX - active.startX;
            const dy = ev.clientY - active.startY;

            if (!active.hasDraggedVertical) {
              if (
                optionsRef.current.canEdit &&
                Math.abs(dy) >= DRAG_ACTIVATION_PX &&
                Math.abs(dy) >= Math.abs(dx) * 0.75
              ) {
                if (active.longPressTimer !== null) {
                  window.clearTimeout(active.longPressTimer);
                  active.longPressTimer = null;
                }
                active.hasDraggedVertical = true;
                optionsRef.current.onOpenFineTune(note);
              } else if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) {
                active.hasCanceledByHorizontal = true;
                if (active.longPressTimer !== null) {
                  window.clearTimeout(active.longPressTimer);
                  active.longPressTimer = null;
                }
                return;
              } else {
                return;
              }
            }

            if (active.hasDraggedVertical) {
              const effectiveDy = dy > 0 ? dy - DRAG_ACTIVATION_PX : dy + DRAG_ACTIVATION_PX;
              const deltaCents = Math.round(-effectiveDy / PX_PER_CENT);
              const nextCents = clampScaleCents(active.startCents + deltaCents);

              if (nextCents !== active.lastCents) {
                active.lastCents = nextCents;
                const now = performance.now();
                if (now - active.lastSentMs >= DRAG_SEND_THROTTLE_MS) {
                  active.lastSentMs = now;
                  if (trailingSendTimerRef.current !== null) {
                    window.clearTimeout(trailingSendTimerRef.current);
                    trailingSendTimerRef.current = null;
                  }
                  optionsRef.current.onFineTuneCommit(note, nextCents, true);
                } else {
                  optionsRef.current.onFineTuneCommit(note, nextCents, false);
                  if (trailingSendTimerRef.current !== null) {
                    window.clearTimeout(trailingSendTimerRef.current);
                  }
                  trailingSendTimerRef.current = window.setTimeout(() => {
                    trailingSendTimerRef.current = null;
                    optionsRef.current.onFineTuneCommit(note, sessionRef.current.lastCents, true);
                  }, DRAG_SEND_THROTTLE_MS);
                }
              }
            }
          };

          const handleWindowUpOrCancel = (ev: PointerEvent, isCancel: boolean) => {
            const active = sessionRef.current;
            if (active.pointerId !== ev.pointerId || active.note !== note) return;

            if (active.longPressTimer !== null) {
              window.clearTimeout(active.longPressTimer);
              active.longPressTimer = null;
            }
            if (trailingSendTimerRef.current !== null) {
              window.clearTimeout(trailingSendTimerRef.current);
              trailingSendTimerRef.current = null;
            }
            detachWindowListeners();

            const dist = Math.hypot(ev.clientX - active.startX, ev.clientY - active.startY);
            const wasVerticalDrag = active.hasDraggedVertical;
            const wasLongPress = active.longPressTriggered;
            const wasHorizontalCancel = active.hasCanceledByHorizontal;
            const finalCents = active.lastCents;

            active.pointerId = -1;
            active.hasDraggedVertical = false;
            active.hasCanceledByHorizontal = false;
            active.longPressTriggered = false;
            active.suppressClickNote = note;
            active.suppressClickUntil = performance.now() + 550;

            if (isCancel) {
              if (wasVerticalDrag) {
                optionsRef.current.onFineTuneCommit(note, finalCents, true);
              }
              return;
            }

            if (wasVerticalDrag) {
              optionsRef.current.onFineTuneCommit(note, finalCents, true);
              return;
            }

            if (wasLongPress || wasHorizontalCancel || dist > DRAG_ACTIVATION_PX) {
              return;
            }

            if (!optionsRef.current.canEdit) {
              optionsRef.current.onRequirePro();
              return;
            }

            optionsRef.current.onTapToggle(note);
          };

          const onWinUp = (ev: PointerEvent) => handleWindowUpOrCancel(ev, false);
          const onWinCancel = (ev: PointerEvent) => handleWindowUpOrCancel(ev, true);

          window.addEventListener('pointermove', handleWindowMove, { passive: true });
          window.addEventListener('pointerup', onWinUp, { passive: true });
          window.addEventListener('pointercancel', onWinCancel, { passive: true });

          windowCleanupRef.current = () => {
            window.removeEventListener('pointermove', handleWindowMove);
            window.removeEventListener('pointerup', onWinUp);
            window.removeEventListener('pointercancel', onWinCancel);
          };
        },

        onClick: (e: React.MouseEvent<HTMLElement>) => {
          const s = sessionRef.current;
          if (s.suppressClickNote === note && performance.now() < s.suppressClickUntil) {
            e.preventDefault();
            s.suppressClickNote = null;
            s.suppressClickUntil = 0;
            return;
          }
          if (!optionsRef.current.canEdit) {
            optionsRef.current.onRequirePro();
            return;
          }
          optionsRef.current.onTapToggle(note);
        },

        onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
          e.preventDefault();
          if (!optionsRef.current.canEdit) {
            optionsRef.current.onRequirePro();
            return;
          }
          optionsRef.current.onOpenFineTune(note);
        },
      };
    },
    [clearTimers, detachWindowListeners]
  );

  return { getKeyGestureProps };
}
