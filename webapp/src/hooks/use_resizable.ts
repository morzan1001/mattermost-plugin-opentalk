import {useState, useRef, useCallback, useEffect, useLayoutEffect} from 'react';
import type React from 'react';

import {lockPointerGesture, observeChannelView} from './use_draggable';

export interface ResizeHandle {
    onPointerDown: (e: React.PointerEvent) => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
}

export interface UseResizableResult {
    width: number;
    handleProps: ResizeHandle;
    isResizing: boolean;
}

export interface ResizeOpts {
    storageKey: string;
    defaultWidth: number;
    minWidth: number | ((width: number) => number);
    maxWidth: number | (() => number);
}

const RESIZE_STEP = 16;

function resolveMinWidth(opts: ResizeOpts, width: number): number {
    const {minWidth} = opts;
    if (typeof minWidth !== 'function') {
        return minWidth;
    }

    // A candidate at or past a layout boundary resolves to the other layout's minimum.
    const first = minWidth(width);
    return Math.max(first, minWidth(Math.max(first, width)));
}

function readStoredWidth(storageKey: string): number | null {
    try {
        const raw = localStorage.getItem(storageKey);
        if (raw === null) {
            return null;
        }
        const parsed = JSON.parse(raw) as unknown;
        if (
            parsed !== null &&
            typeof parsed === 'object' &&
            'width' in parsed &&
            typeof (parsed as {width: unknown}).width === 'number' &&
            isFinite((parsed as {width: number}).width) &&
            (parsed as {width: number}).width > 0
        ) {
            return (parsed as {width: number}).width;
        }
        return null;
    } catch {
        return null;
    }
}

function persistWidth(storageKey: string, width: number): void {
    try {
        localStorage.setItem(storageKey, JSON.stringify({width}));
    } catch {
        // Storage may be unavailable — silently ignore
    }
}

// Math.max outermost, so a viewport narrower than the content minimum keeps
// the minimum instead of inverting the range into a negative width.
function clampWidth(opts: ResizeOpts, width: number): number {
    const {maxWidth} = opts;
    const max = typeof maxWidth === 'function' ? maxWidth() : maxWidth;
    return Math.max(resolveMinWidth(opts, width), Math.min(width, max));
}

function clampToMax(opts: ResizeOpts, width: number): number {
    const max = typeof opts.maxWidth === 'function' ? opts.maxWidth() : opts.maxWidth;
    return Math.min(width, max);
}

export function useResizable(opts: ResizeOpts): UseResizableResult {
    const {storageKey} = opts;

    const optsRef = useRef(opts);
    useLayoutEffect(() => {
        optsRef.current = opts;
    });

    const [rawWidth, setRawWidth] = useState<number>(() => {
        const initial = readStoredWidth(storageKey) ?? opts.defaultWidth;
        return clampWidth(opts, initial);
    });

    // Derived so a content minimum growing after a measurement clamps on the same render.
    const width = clampWidth(opts, rawWidth);

    const widthRef = useRef(width);
    useLayoutEffect(() => {
        widthRef.current = width;
    });

    // A stored or dragged width can outgrow the channel column after a viewport
    // shrink or the RHS opening; reapplying the clamp keeps the widget inside.
    const reclaim = useCallback(() => {
        setRawWidth((cur) => {
            const next = clampWidth(optsRef.current, cur);
            return next === cur ? cur : next;
        });
    }, []);

    useEffect(() => {
        window.addEventListener('resize', reclaim);
        const stopObservingChannelView = observeChannelView(reclaim);
        return () => {
            window.removeEventListener('resize', reclaim);
            stopObservingChannelView();
        };
    }, [reclaim]);

    const [isResizing, setIsResizing] = useState(false);

    const resizeStartRef = useRef<{pointerX: number; startWidth: number} | null>(null);
    const onPointerMoveRef = useRef<((e: MouseEvent) => void) | null>(null);
    const onPointerUpRef = useRef<((e: MouseEvent) => void) | null>(null);
    const unlockRef = useRef<(() => void) | null>(null);

    const removeWindowListeners = useCallback(() => {
        if (onPointerMoveRef.current) {
            window.removeEventListener('pointermove', onPointerMoveRef.current);
            onPointerMoveRef.current = null;
        }
        if (onPointerUpRef.current) {
            window.removeEventListener('pointerup', onPointerUpRef.current);
            window.removeEventListener('pointercancel', onPointerUpRef.current);
            onPointerUpRef.current = null;
        }
        unlockRef.current?.();
        unlockRef.current = null;
    }, []);

    useEffect(() => {
        return () => {
            removeWindowListeners();
        };
    }, [removeWindowListeners]);

    const onPointerDown = useCallback(
        (e: React.PointerEvent) => {
            if (e.button !== 0 || resizeStartRef.current) {
                return;
            }
            const unlock = lockPointerGesture('ew-resize');
            if (!unlock) {
                return;
            }
            e.preventDefault();
            const startPointerX = e.pageX;
            resizeStartRef.current = {pointerX: startPointerX, startWidth: widthRef.current};
            setIsResizing(true);
            unlockRef.current = unlock;

            const widthAt = (ev: MouseEvent) => {
                const start = resizeStartRef.current;
                return start ? clampWidth(optsRef.current, start.startWidth + (ev.pageX - start.pointerX)) : widthRef.current;
            };

            const handlePointerUp = (ev: MouseEvent) => {
                if (!resizeStartRef.current) {
                    return;
                }
                const finalWidth = widthAt(ev);
                setRawWidth(finalWidth);
                widthRef.current = finalWidth;
                persistWidth(storageKey, finalWidth);
                setIsResizing(false);
                resizeStartRef.current = null;
                removeWindowListeners();
            };

            const handlePointerMove = (ev: MouseEvent) => {
                if (!resizeStartRef.current) {
                    return;
                }

                // Primary button released without a pointerup reaching us:
                // finish instead of resizing forever against the cursor.
                if ((ev.buttons & 1) === 0) {
                    handlePointerUp(ev);
                    return;
                }
                setRawWidth(widthAt(ev));
            };

            onPointerMoveRef.current = handlePointerMove;
            onPointerUpRef.current = handlePointerUp;

            window.addEventListener('pointermove', handlePointerMove);
            window.addEventListener('pointerup', handlePointerUp);
            window.addEventListener('pointercancel', handlePointerUp);
        },
        [storageKey, removeWindowListeners],
    );

    const onKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            const cur = widthRef.current;
            let next: number;
            switch (e.key) {
            case 'ArrowLeft':
                next = clampWidth(optsRef.current, cur - RESIZE_STEP);
                break;
            case 'ArrowRight':
                next = clampWidth(optsRef.current, cur + RESIZE_STEP);
                break;
            case 'Home':
                // The content minimum belongs to the layout being left; Home must
                // settle on the default width once the compact row re-measures.
                next = clampToMax(optsRef.current, optsRef.current.defaultWidth);
                break;
            default:
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            setRawWidth(next);
            widthRef.current = next;
            persistWidth(storageKey, next);
        },
        [storageKey],
    );

    const handleProps: ResizeHandle = {onPointerDown, onKeyDown};

    return {width, handleProps, isResizing};
}
