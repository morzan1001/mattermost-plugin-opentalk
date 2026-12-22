import {useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo} from 'react';
import type React from 'react';

export interface DragHandle {
    onPointerDown: (e: React.PointerEvent) => void;
    onKeyDown: (e: React.KeyboardEvent) => void;
}

interface Offsets {
    left: number;
    bottom: number;
}

export interface UseDraggableResult {
    style: React.CSSProperties;
    handleProps: DragHandle;
    isDragging: boolean;
    nodeRef: React.RefObject<HTMLDivElement | null>;
}

interface Box {
    width: number;
    height: number;
}

interface DragStart {
    pointerX: number;
    pointerY: number;
    startLeft: number;
    startBottom: number;
    box: Box;
}

export const MARGIN = 16;
export const WIDGET_GAP = 8;
export const WIDGET_DEFAULT_WIDTH = 360;

// Above the widest non-compact controls row (401px); otherwise crossing it raises the minimum past the width.
export const WIDGET_COMPACT_BELOW = 420;
export const DEFAULT_COMPOSER_INSET = 112;

const MOBILE_BREAKPOINT = 768;
const GLOBAL_HEADER_HEIGHT = 44;
const CHANNEL_HEADER_MAX_HEIGHT = 56;
const APP_BAR_WIDTH = 44;
const TEAM_SIDEBAR_WIDTH = 65;
const LHS_DEFAULT_WIDTH = 240;
const CHANNEL_GUTTER = 24;
const MOBILE_TOP_INSET = GLOBAL_HEADER_HEIGHT + MARGIN;
const DESKTOP_TOP_INSET = GLOBAL_HEADER_HEIGHT + CHANNEL_HEADER_MAX_HEIGHT + 8;

const DRAG_STEP = 16;

interface WidgetArea {

    // The channel column span; RHS and App Bar are already excluded.
    columnLeft: number;
    columnRight: number;

    // Usable horizontal span inside the channel column, inset by the viewport margin.
    left: number;
    right: number;

    // The widget's top edge must stay below this viewport coordinate.
    top: number;
}

function isChannelViewNode(node: Node): boolean {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return false;
    }
    const el = node as Element;
    return el.id === 'channel_view' || el.querySelector('#channel_view') !== null;
}

// The body-level widget hooks run before #channel_view mounts, on routes without it,
// and across team-switch replacements, so the observer has to follow the element.
export function observeChannelView(onResize: () => void): () => void {
    let observer: ResizeObserver | undefined;
    let observed: Element | null = null;
    const attach = () => {
        const view = document.getElementById('channel_view');
        if (view === observed) {
            return;
        }
        observer?.disconnect();
        observer = undefined;
        observed = view;
        if (view && typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(onResize);
            observer.observe(view);
        }
        onResize();
    };
    const mutations = new MutationObserver((records) => {
        const changed = records.some((record) =>
            Array.from(record.addedNodes).some(isChannelViewNode) ||
            Array.from(record.removedNodes).some(isChannelViewNode));
        if (changed) {
            attach();
        }
    });
    mutations.observe(document.body, {childList: true, subtree: true});
    attach();
    return () => {
        mutations.disconnect();
        observer?.disconnect();
    };
}

function elementRect(selector: string): DOMRect | null {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (!el) {
        return null;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 ? rect : null;
}

function isMobile(): boolean {
    return window.innerWidth <= MOBILE_BREAKPOINT;
}

function columnSpan(): {left: number; right: number} {
    const view = elementRect('#channel_view');
    if (view) {
        return {left: view.left, right: view.right};
    }
    const mobile = isMobile();
    const left = mobile ? 0 : TEAM_SIDEBAR_WIDTH + LHS_DEFAULT_WIDTH;
    let right = window.innerWidth;
    if (!mobile) {
        const appBar = elementRect('.app-bar, #app-bar');
        right -= appBar ? appBar.width : APP_BAR_WIDTH;
        const rhs = elementRect('#sidebar-right');
        if (rhs && rhs.left >= left && rhs.left < right) {
            right = rhs.left;
        }
    }
    return {left, right: Math.max(left, right)};
}

function topInset(): number {
    const header = elementRect('#channel_header, .channel-header');
    if (header) {
        return Math.max(GLOBAL_HEADER_HEIGHT, header.bottom) + WIDGET_GAP;
    }
    return isMobile() ? MOBILE_TOP_INSET : DESKTOP_TOP_INSET;
}

function widgetArea(): WidgetArea {
    const column = columnSpan();
    return {
        columnLeft: column.left,
        columnRight: column.right,
        left: column.left + MARGIN,
        right: column.right - MARGIN,
        top: topInset(),
    };
}

export function maxWidgetWidth(): number {
    const area = widgetArea();
    return Math.max(0, area.right - area.left);
}

function defaultBottomOffset(): number {
    const editor = elementRect('.AdvancedTextEditor, #advanced-text-editor') ?? elementRect('#post-create');
    if (editor) {
        return Math.max(DEFAULT_COMPOSER_INSET, (window.innerHeight - editor.top) + WIDGET_GAP);
    }
    return DEFAULT_COMPOSER_INSET;
}

function defaultLeftOffset(area: WidgetArea): number {
    const editor = elementRect('.AdvancedTextEditor, #advanced-text-editor');
    return editor ? Math.max(area.left, editor.left) : Math.max(area.left, area.columnLeft + CHANNEL_GUTTER);
}

function clampOffsets(left: number, bottom: number, box: Box): Offsets {
    const area = widgetArea();
    const maxLeft = area.right - box.width;
    const maxBottom = window.innerHeight - box.height - area.top;

    // Math.max outermost, so a viewport too small for the widget resolves to
    // the top-left margin and overflows instead of inverting into negative offsets.
    return {
        left: Math.max(area.left, Math.min(left, maxLeft)),
        bottom: Math.max(MARGIN, Math.min(bottom, maxBottom)),
    };
}

// Bottom-left inside the channel column, above the composer.
export function defaultWidgetOffsets(box: Box): Offsets {
    const area = widgetArea();
    return clampOffsets(defaultLeftOffset(area), defaultBottomOffset(), box);
}

let pointerGestureActive = false;

// One pointer gesture at a time: drag and resize both lock body selection and cursor.
export function lockPointerGesture(cursor: string): (() => void) | null {
    if (pointerGestureActive) {
        return null;
    }
    pointerGestureActive = true;
    const {userSelect, cursor: previousCursor} = document.body.style;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = cursor;
    return () => {
        pointerGestureActive = false;
        document.body.style.userSelect = userSelect;
        document.body.style.cursor = previousCursor;
    };
}

function readStoredOffsets(storageKey: string): Offsets | null {
    try {
        const raw = localStorage.getItem(storageKey);
        if (raw === null) {
            return null;
        }
        const parsed = JSON.parse(raw) as unknown;
        if (
            parsed !== null &&
            typeof parsed === 'object' &&
            'left' in parsed &&
            'bottom' in parsed &&
            typeof (parsed as Record<string, unknown>).left === 'number' &&
            typeof (parsed as Record<string, unknown>).bottom === 'number' &&
            isFinite((parsed as Offsets).left) &&
            isFinite((parsed as Offsets).bottom)
        ) {
            return {
                left: (parsed as Offsets).left,
                bottom: (parsed as Offsets).bottom,
            };
        }
        return null;
    } catch {
        return null;
    }
}

function persistOffsets(storageKey: string, offsets: Offsets): void {
    try {
        localStorage.setItem(storageKey, JSON.stringify(offsets));
    } catch {
        // Storage may be unavailable — silently ignore
    }
}

function dragOffsets(ev: MouseEvent, start: DragStart): Offsets {
    // bottom grows upward, so it subtracts the vertical pointer delta.
    return clampOffsets(
        start.startLeft + (ev.pageX - start.pointerX),
        start.startBottom - (ev.pageY - start.pointerY),
        start.box,
    );
}

export function useDraggable(opts: {storageKey: string}): UseDraggableResult {
    const {storageKey} = opts;

    const nodeRef = useRef<HTMLDivElement | null>(null);

    const stored = useMemo(() => readStoredOffsets(storageKey), [storageKey]);

    // Unmeasured placeholder until the first layout pass resolves the default corner.
    const [offsets, setOffsets] = useState<Offsets>(() => stored ?? {left: MARGIN, bottom: DEFAULT_COMPOSER_INSET});

    const offsetsRef = useRef(offsets);
    useLayoutEffect(() => {
        offsetsRef.current = offsets;
    });

    // A stored position is already final, so it skips the default placement pass.
    const placedRef = useRef(stored !== null);

    const [isDragging, setIsDragging] = useState(false);

    const currentBox = useCallback((): Box => {
        const rect = nodeRef.current?.getBoundingClientRect();
        return {width: rect?.width ?? 0, height: rect?.height ?? 0};
    }, []);

    const clampToViewport = useCallback(() => {
        const node = nodeRef.current;
        if (!node) {
            return;
        }
        const box = currentBox();

        // The default position is anchored to the composer, not the widget box, so it can be
        // resolved on the first layout pass; later passes only clamp to the measured box.
        const place = !placedRef.current;
        if (place) {
            placedRef.current = true;
        }

        setOffsets((cur) => {
            if (place) {
                return defaultWidgetOffsets(box);
            }
            const next = clampOffsets(cur.left, cur.bottom, box);
            return next.left === cur.left && next.bottom === cur.bottom ? cur : next;
        });
    }, [currentBox]);

    // No dependency array: the box changes with content and width, so every render re-measures.
    useLayoutEffect(clampToViewport);

    useEffect(() => {
        window.addEventListener('resize', clampToViewport);
        const stopObservingChannelView = observeChannelView(clampToViewport);
        return () => {
            window.removeEventListener('resize', clampToViewport);
            stopObservingChannelView();
        };
    }, [clampToViewport]);

    const dragStartRef = useRef<DragStart | null>(null);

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
            if (e.button !== 0 || dragStartRef.current) {
                return;
            }
            const unlock = lockPointerGesture('grabbing');
            if (!unlock) {
                return;
            }
            e.preventDefault();
            const startPointerX = e.pageX;
            const startPointerY = e.pageY;

            // The widget cannot resize mid-drag, so measure once instead of
            // forcing a layout on every pointermove.
            const box = currentBox();

            dragStartRef.current = {
                pointerX: startPointerX,
                pointerY: startPointerY,
                startLeft: offsetsRef.current.left,
                startBottom: offsetsRef.current.bottom,
                box,
            };

            placedRef.current = true;
            setIsDragging(true);
            unlockRef.current = unlock;

            const handlePointerUp = (ev: MouseEvent) => {
                if (!dragStartRef.current) {
                    return;
                }
                const clamped = dragOffsets(ev, dragStartRef.current);
                setOffsets(clamped);
                persistOffsets(storageKey, clamped);
                setIsDragging(false);
                dragStartRef.current = null;
                removeWindowListeners();
            };

            const handlePointerMove = (ev: MouseEvent) => {
                if (!dragStartRef.current) {
                    return;
                }

                // The primary button was released without a pointerup reaching
                // us (released outside the window, or the event was dropped);
                // finish the drag instead of sticking to the cursor.
                if ((ev.buttons & 1) === 0) {
                    handlePointerUp(ev);
                    return;
                }
                setOffsets(dragOffsets(ev, dragStartRef.current));
            };

            onPointerMoveRef.current = handlePointerMove;
            onPointerUpRef.current = handlePointerUp;

            window.addEventListener('pointermove', handlePointerMove);
            window.addEventListener('pointerup', handlePointerUp);
            window.addEventListener('pointercancel', handlePointerUp);
        },
        [storageKey, removeWindowListeners, currentBox],
    );

    const onKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            const cur = offsets;
            const box = currentBox();
            let next: Offsets;
            switch (e.key) {
            case 'ArrowLeft':
                next = clampOffsets(cur.left - DRAG_STEP, cur.bottom, box);
                break;
            case 'ArrowRight':
                next = clampOffsets(cur.left + DRAG_STEP, cur.bottom, box);
                break;
            case 'ArrowUp':
                next = clampOffsets(cur.left, cur.bottom + DRAG_STEP, box);
                break;
            case 'ArrowDown':
                next = clampOffsets(cur.left, cur.bottom - DRAG_STEP, box);
                break;
            case 'Home':
                next = defaultWidgetOffsets(box);
                break;
            default:
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            placedRef.current = true;
            setOffsets(next);
            persistOffsets(storageKey, next);
        },
        [offsets, currentBox, storageKey],
    );

    const style: React.CSSProperties = {
        position: 'fixed' as const,
        left: offsets.left,
        bottom: offsets.bottom,
    };

    const handleProps: DragHandle = {onPointerDown, onKeyDown};

    return {style, handleProps, isDragging, nodeRef};
}
