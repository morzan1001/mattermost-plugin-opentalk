import {renderHook, act} from '@testing-library/react';
import type React from 'react';

import {defaultWidgetOffsets, useDraggable} from './use_draggable';
import {useResizable} from './use_resizable';

type DraggableResult = ReturnType<typeof renderHook<ReturnType<typeof useDraggable>, unknown>>['result'];

function setViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', {value: width, configurable: true});
    Object.defineProperty(window, 'innerHeight', {value: height, configurable: true});
}

function stubRect(width: number, height: number): DOMRect {
    return {
        width,
        height,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
    } as DOMRect;
}

// renderHook mounts no DOM node, so box-aware cases have to hand the hook a
// detached element with a stubbed rect. Returns a remeasure function, since the
// widget's box changes size between layout passes.
function attachBox(result: DraggableResult, width: number, height: number) {
    const el = document.createElement('div');
    const spy = jest.spyOn(el, 'getBoundingClientRect').mockReturnValue(stubRect(width, height));
    result.current.nodeRef.current = el;

    return (nextWidth: number, nextHeight: number) => {
        spy.mockReturnValue(stubRect(nextWidth, nextHeight));
    };
}

beforeEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
    setViewport(1024, 768);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
});

// Helper: simulate a pointer-down on the handle
function firePointerDown(result: DraggableResult, pageX: number, pageY: number, button = 0) {
    const preventDefault = jest.fn();
    act(() => {
        result.current.handleProps.onPointerDown({
            pageX,
            pageY,
            button,
            preventDefault,
            stopPropagation: () => {},
        } as unknown as React.PointerEvent);
    });
    return preventDefault;
}

// Helper: dispatch a pointermove or pointerup on window
function fireWindowPointerEvent(name: 'pointermove' | 'pointerup', pageX: number, pageY: number, buttons = 1) {
    act(() => {
        // jsdom does not honour pageX/pageY in the MouseEvent constructor,
        // so we build the event and override those properties manually.
        const ev = new MouseEvent(name, {bubbles: true});
        Object.defineProperty(ev, 'pageX', {value: pageX, configurable: true});
        Object.defineProperty(ev, 'pageY', {value: pageY, configurable: true});
        Object.defineProperty(ev, 'buttons', {value: buttons, configurable: true});
        window.dispatchEvent(ev);
    });
}

function fireKeyDown(result: DraggableResult, key: string) {
    const preventDefault = jest.fn();
    act(() => {
        result.current.handleProps.onKeyDown({
            key,
            preventDefault,
            stopPropagation: () => {},
        } as unknown as React.KeyboardEvent);
    });
    return preventDefault;
}

describe('useDraggable', () => {
    it('defaults bottom-left inside the channel column above the composer', () => {
        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        // Desktop column starts after LHS (65 + 240) and the composer gutter is 24.
        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
        expect(result.current.style).not.toHaveProperty('top');
        expect(result.current.style).not.toHaveProperty('right');
        expect(result.current.isDragging).toBe(false);
    });

    it('defaults inside the mobile channel column at 600x460', () => {
        setViewport(600, 460);
        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 360, 120);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 24, bottom: 112});
    });

    it('keeps the default bottom above the composer so it never overlaps Send', () => {
        for (const [width, height] of [[1440, 900], [600, 460]]) {
            setViewport(width, height);
            const box = {width: Math.min(360, width - 32), height: 40};
            const offsets = defaultWidgetOffsets(box);
            expect(offsets.bottom).toBeGreaterThanOrEqual(112);

            // Widget rect in viewport coordinates.
            const widgetTop = height - offsets.bottom - box.height;
            const widgetBottom = height - offsets.bottom;

            // Composer Send sits in the bottom-right corner of the composer.
            const sendTop = height - 24 - 40;
            const sendLeft = width - 24 - 40;
            const intersects = offsets.left + box.width > sendLeft && widgetBottom > sendTop;
            expect(intersects).toBe(false);
            expect(widgetTop).toBeGreaterThan(44);
        }
    });

    it('places the default position even before the widget box is measured', () => {
        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 0, 0);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
    });

    it('clamps the placed default upward when the measured box reaches the header', () => {
        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        const remeasure = attachBox(result, 360, 120);
        rerender();

        expect(result.current.style.bottom).toBe(112);

        remeasure(360, 600);
        rerender();

        // 768 - 600 box - (44 global + 56 channel header + 8) inset
        expect(result.current.style.bottom).toBe(60);
    });

    it('uses stored offsets when localStorage has valid JSON', () => {
        localStorage.setItem('k', JSON.stringify({left: 500, bottom: 200}));

        const {result} = renderHook(() => useDraggable({storageKey: 'k'}));

        expect(result.current.style).toEqual({position: 'fixed', left: 500, bottom: 200});
    });

    it('does not override a stored position with the default corner', () => {
        localStorage.setItem('k', JSON.stringify({left: 500, bottom: 200}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 500, bottom: 200});
    });

    it('falls back to the default when localStorage has invalid JSON', () => {
        localStorage.setItem('k', 'not-json');

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
    });

    it('falls back to the default when localStorage has non-finite numbers', () => {
        localStorage.setItem('k', JSON.stringify({left: Infinity, bottom: 0}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
    });

    it('rejects a stored payload in the previous {x, y} shape', () => {
        localStorage.setItem('k', JSON.stringify({x: 900, y: 40}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
    });

    it('never produces offsets outside the margins at a degenerate 0x0 viewport', () => {
        setViewport(0, 0);
        localStorage.setItem('k', JSON.stringify({left: 1200, bottom: 700}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style.left).toBe(16);
        expect(result.current.style.bottom).toBe(16);
    });

    it('clamps stored left into the channel column, not over the LHS', () => {
        localStorage.setItem('k', JSON.stringify({left: 20, bottom: 112}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        // 65 team sidebar + 240 LHS + 16 margin
        expect(result.current.style.left).toBe(321);
    });

    it('clamps left against the right edge of the channel column, not the viewport', () => {
        localStorage.setItem('k', JSON.stringify({left: 1200, bottom: 112}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        // 1024 - 44 App Bar - 16 margin - 400 box
        expect(result.current.style.left).toBe(564);
    });

    it('clamps bottom so the top edge stays below the header stack', () => {
        localStorage.setItem('k', JSON.stringify({left: 345, bottom: 700}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        // 768 - 120 box - (44 global + 56 channel header + 8) inset
        expect(result.current.style.bottom).toBe(540);
    });

    it('re-clamps on window resize into the mobile column without the App Bar inset', () => {
        localStorage.setItem('k', JSON.stringify({left: 500, bottom: 112}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        expect(result.current.style.left).toBe(500);

        setViewport(600, 460);
        act(() => {
            window.dispatchEvent(new Event('resize'));
        });

        // Mobile column 0..600, margin 16, box 400 → max left 184
        expect(result.current.style.left).toBe(184);
    });

    it('re-clamps inside the channel column when the RHS opens', () => {
        const view = document.createElement('div');
        view.id = 'channel_view';
        document.body.appendChild(view);
        let right = 1024;
        jest.spyOn(view, 'getBoundingClientRect').mockImplementation(() => ({
            width: right - 305,
            height: 700,
            top: 44,
            left: 305,
            right,
            bottom: 744,
            x: 305,
            y: 44,
            toJSON: () => ({}),
        }) as DOMRect);
        const callbacks: Array<() => void> = [];
        class FakeResizeObserver {
            constructor(cb: () => void) {
                callbacks.push(cb);
            }
            observe() {}
            disconnect() {}
        }
        const previous = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

        try {
            localStorage.setItem('k', JSON.stringify({left: 600, bottom: 112}));
            const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));
            attachBox(result, 360, 120);
            rerender();

            expect(result.current.style.left).toBe(600);

            right = 700;
            act(() => {
                callbacks.forEach((cb) => cb());
            });

            // 700 channel right - 16 margin - 360 box
            expect(result.current.style.left).toBe(324);
        } finally {
            globalThis.ResizeObserver = previous;
            view.remove();
        }
    });

    it('attaches to a channel view that mounts after the hook and re-clamps on its resize', async () => {
        const observed: Element[] = [];
        const callbacks: Array<() => void> = [];
        class FakeResizeObserver {
            constructor(cb: () => void) {
                callbacks.push(cb);
            }
            observe(el: Element) {
                observed.push(el);
            }
            disconnect() {}
        }
        const previous = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
        let right = 760;
        let view: HTMLDivElement | undefined;
        try {
            localStorage.setItem('k', JSON.stringify({left: 600, bottom: 112}));
            const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));
            attachBox(result, 360, 120);
            rerender();
            expect(result.current.style.left).toBe(600);

            view = document.createElement('div');
            view.id = 'channel_view';
            jest.spyOn(view, 'getBoundingClientRect').mockImplementation(() => ({
                width: right - 305,
                height: 700,
                top: 44,
                left: 305,
                right,
                bottom: 744,
                x: 305,
                y: 44,
                toJSON: () => ({}),
            }) as DOMRect);
            await act(async () => {
                document.body.appendChild(view!);
                await Promise.resolve();
            });
            expect(observed).toContain(view);
            expect(result.current.style.left).toBe(384);

            right = 700;
            act(() => {
                callbacks.forEach((cb) => cb());
            });
            expect(result.current.style.left).toBe(324);
        } finally {
            globalThis.ResizeObserver = previous;
            view?.remove();
        }
    });

    it('does not persist a clamp caused by a shrinking viewport', () => {
        localStorage.setItem('k', JSON.stringify({left: 500, bottom: 112}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'k'}));

        attachBox(result, 400, 120);
        rerender();

        setViewport(300, 768);
        act(() => {
            window.dispatchEvent(new Event('resize'));
        });

        expect(JSON.parse(localStorage.getItem('k') ?? 'null')).toEqual({left: 500, bottom: 112});
    });

    it('drag updates offsets along the inverted vertical axis and persists on pointer-up', () => {
        localStorage.setItem('drag-key', JSON.stringify({left: 400, bottom: 100}));

        const {result} = renderHook(() => useDraggable({storageKey: 'drag-key'}));

        firePointerDown(result, 100, 100);

        expect(result.current.isDragging).toBe(true);

        // Move pointer to (150, 130) — delta: +50 across, +30 down
        fireWindowPointerEvent('pointermove', 150, 130);
        fireWindowPointerEvent('pointerup', 150, 130);

        expect(result.current.isDragging).toBe(false);

        // bottom grows upward, so a downward pointer delta lowers it
        expect(result.current.style.left).toBe(450);
        expect(result.current.style.bottom).toBe(70);

        const stored = JSON.parse(localStorage.getItem('drag-key') ?? 'null') as {
            left: number;
            bottom: number;
        } | null;
        expect(stored).toEqual({left: 450, bottom: 70});
    });

    it('clamps a drag against the channel column and persists the clamped value', () => {
        localStorage.setItem('drag-box-key', JSON.stringify({left: 400, bottom: 100}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'drag-box-key'}));

        attachBox(result, 400, 120);
        rerender();

        firePointerDown(result, 100, 100);
        fireWindowPointerEvent('pointerup', 2000, 100);

        expect(result.current.style.left).toBe(564);
        expect(JSON.parse(localStorage.getItem('drag-box-key') ?? 'null')).toEqual({
            left: 564,
            bottom: 100,
        });
    });

    it('prevents text selection during a drag and restores the body styles', () => {
        const {result} = renderHook(() => useDraggable({storageKey: 'drag-select-key'}));

        const preventDefault = firePointerDown(result, 100, 100);
        expect(preventDefault).toHaveBeenCalled();
        expect(document.body.style.userSelect).toBe('none');
        expect(document.body.style.cursor).toBe('grabbing');

        fireWindowPointerEvent('pointerup', 120, 100);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('restores the body styles when unmounted mid-drag', () => {
        const {result, unmount} = renderHook(() => useDraggable({storageKey: 'drag-unmount-select-key'}));

        firePointerDown(result, 100, 100);
        expect(document.body.style.userSelect).toBe('none');

        act(() => {
            unmount();
        });
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('ignores non-primary pointer buttons', () => {
        const {result} = renderHook(() => useDraggable({storageKey: 'drag-button-key'}));

        const preventDefault = firePointerDown(result, 100, 100, 2);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(result.current.isDragging).toBe(false);
        expect(document.body.style.userSelect).toBe('');
    });

    it('ignores a second pointerdown while a drag is already active', () => {
        localStorage.setItem('drag-second-pointer-key', JSON.stringify({left: 400, bottom: 100}));
        const addSpy = jest.spyOn(window, 'addEventListener');
        const removeSpy = jest.spyOn(window, 'removeEventListener');
        const {result} = renderHook(() => useDraggable({storageKey: 'drag-second-pointer-key'}));

        firePointerDown(result, 100, 100);
        const secondPreventDefault = firePointerDown(result, 150, 150);
        expect(secondPreventDefault).not.toHaveBeenCalled();

        fireWindowPointerEvent('pointermove', 170, 100);
        fireWindowPointerEvent('pointerup', 170, 100);

        const windowListenerCalls = (spy: jest.SpyInstance, type: string) =>
            spy.mock.calls.filter(([name]) => name === type).length;
        expect(windowListenerCalls(addSpy, 'pointermove')).toBe(1);
        expect(windowListenerCalls(removeSpy, 'pointermove')).toBe(1);
        expect(windowListenerCalls(addSpy, 'pointerup')).toBe(1);
        expect(windowListenerCalls(removeSpy, 'pointerup')).toBe(1);
        expect(result.current.style.left).toBe(470);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('rejects a resize while dragging and a drag while resizing', () => {
        const {result} = renderHook(() => ({
            drag: useDraggable({storageKey: 'drag-overlap-key'}),
            resize: useResizable({
                storageKey: 'resize-overlap-key',
                defaultWidth: 360,
                minWidth: 280,
                maxWidth: 1000,
            }),
        }));
        const pointerDown = (handle: {onPointerDown: (e: React.PointerEvent) => void}, pageX: number) => {
            const preventDefault = jest.fn();
            act(() => {
                handle.onPointerDown({
                    pageX,
                    pageY: 100,
                    button: 0,
                    preventDefault,
                    stopPropagation: () => {},
                } as unknown as React.PointerEvent);
            });
            return preventDefault;
        };

        expect(pointerDown(result.current.drag.handleProps, 100)).toHaveBeenCalled();
        expect(document.body.style.cursor).toBe('grabbing');
        expect(pointerDown(result.current.resize.handleProps, 100)).not.toHaveBeenCalled();
        expect(result.current.resize.isResizing).toBe(false);
        expect(document.body.style.cursor).toBe('grabbing');
        fireWindowPointerEvent('pointerup', 100, 100);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');

        expect(pointerDown(result.current.resize.handleProps, 100)).toHaveBeenCalled();
        expect(document.body.style.cursor).toBe('ew-resize');
        expect(pointerDown(result.current.drag.handleProps, 100)).not.toHaveBeenCalled();
        expect(result.current.drag.isDragging).toBe(false);
        fireWindowPointerEvent('pointermove', 120, 100);
        fireWindowPointerEvent('pointerup', 120, 100);
        expect(result.current.resize.width).toBe(380);
        expect(result.current.drag.isDragging).toBe(false);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('moves with the arrow keys, clamps, and resets to the default corner on Home', () => {
        localStorage.setItem('drag-keys-key', JSON.stringify({left: 400, bottom: 200}));

        const {result, rerender} = renderHook(() => useDraggable({storageKey: 'drag-keys-key'}));

        attachBox(result, 400, 120);
        rerender();

        fireKeyDown(result, 'ArrowRight');
        expect(result.current.style.left).toBe(416);
        expect(JSON.parse(localStorage.getItem('drag-keys-key') ?? 'null')).toEqual({left: 416, bottom: 200});

        fireKeyDown(result, 'ArrowUp');
        expect(result.current.style.bottom).toBe(216);

        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowDown');
        expect(result.current.style.left).toBe(400);
        expect(result.current.style.bottom).toBe(200);

        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'ArrowRight');
        expect(result.current.style.left).toBe(564);

        fireKeyDown(result, 'Home');
        expect(result.current.style).toEqual({position: 'fixed', left: 329, bottom: 112});
    });

    it('ignores unrelated keys on the drag handle', () => {
        const {result} = renderHook(() => useDraggable({storageKey: 'drag-other-key'}));

        const preventDefault = fireKeyDown(result, 'Enter');
        expect(preventDefault).not.toHaveBeenCalled();
    });

    it('removes window listeners on unmount even if mid-drag', () => {
        const removeEventListenerSpy = jest.spyOn(window, 'removeEventListener');

        const {result, unmount} = renderHook(() => useDraggable({storageKey: 'unmount-key'}));

        firePointerDown(result, 100, 100);

        act(() => {
            unmount();
        });

        const removedEvents = removeEventListenerSpy.mock.calls.map((c) => c[0]);
        expect(removedEvents).toContain('pointermove');
        expect(removedEvents).toContain('pointerup');
        expect(removedEvents).toContain('resize');
    });
});
