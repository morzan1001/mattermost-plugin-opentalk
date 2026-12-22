import {renderHook, act} from '@testing-library/react';
import type React from 'react';

import {useResizable} from './use_resizable';

type ResizableResult = ReturnType<typeof renderHook<ReturnType<typeof useResizable>, unknown>>['result'];

function setViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', {value: width, configurable: true});
    Object.defineProperty(window, 'innerHeight', {value: height, configurable: true});
}

function firePointerDown(result: ResizableResult, pageX: number, pageY: number, button = 0) {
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

function fireWindowPointerEvent(name: 'pointermove' | 'pointerup', pageX: number, pageY: number, buttons = 1) {
    act(() => {
        const ev = new MouseEvent(name, {bubbles: true});
        Object.defineProperty(ev, 'pageX', {value: pageX, configurable: true});
        Object.defineProperty(ev, 'pageY', {value: pageY, configurable: true});
        Object.defineProperty(ev, 'buttons', {value: buttons, configurable: true});
        window.dispatchEvent(ev);
    });
}

function fireKeyDown(result: ResizableResult, key: string) {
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

function renderResizable(overrides: Partial<Parameters<typeof useResizable>[0]> = {}) {
    return renderHook(() => useResizable({
        storageKey: 'k',
        defaultWidth: 360,
        minWidth: 280,
        maxWidth: 1000,
        ...overrides,
    }));
}

beforeEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
    setViewport(1024, 768);
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
    document.querySelector('#channel_view')?.remove();
});

describe('useResizable', () => {
    it('uses the default width when localStorage is empty', () => {
        const {result} = renderResizable();

        expect(result.current.width).toBe(360);
        expect(result.current.isResizing).toBe(false);
    });

    it('uses a stored width when localStorage has valid JSON', () => {
        localStorage.setItem('k', JSON.stringify({width: 400}));

        const {result} = renderResizable();

        expect(result.current.width).toBe(400);
    });

    it('falls back to the default when localStorage has invalid JSON', () => {
        localStorage.setItem('k', 'not-json');

        const {result} = renderResizable();

        expect(result.current.width).toBe(360);
    });

    it('ignores a stored height from the previous size schema', () => {
        localStorage.setItem('k', JSON.stringify({width: 420, height: 999}));

        const {result} = renderResizable();

        expect(result.current.width).toBe(420);
    });

    it('clamps a stored width of 743 to 568 at a 600 px viewport', () => {
        setViewport(600, 460);
        localStorage.setItem('k', JSON.stringify({width: 743}));

        const {result} = renderResizable({minWidth: 0, maxWidth: () => window.innerWidth - 32});

        expect(result.current.width).toBe(568);
        expect(result.current.width).toBeLessThanOrEqual(568);
    });

    it('re-clamps on window resize', () => {
        localStorage.setItem('k', JSON.stringify({width: 1200}));
        const maxWidth = () => window.innerWidth - 32;
        const {result} = renderResizable({minWidth: 0, maxWidth});

        expect(result.current.width).toBe(992);

        setViewport(600, 460);
        act(() => {
            window.dispatchEvent(new Event('resize'));
        });

        expect(result.current.width).toBe(568);
    });

    it('re-clamps when the channel column shrinks (RHS open)', () => {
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
            private cb: () => void;
            constructor(cb: () => void) {
                this.cb = cb;
                callbacks.push(cb);
            }
            observe() {}
            disconnect() {}
        }
        const previous = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

        try {
            localStorage.setItem('k', JSON.stringify({width: 600}));
            const {result} = renderResizable({minWidth: 200, maxWidth: () => right - 305 - 32});

            expect(result.current.width).toBe(600);

            right = 624;
            act(() => {
                callbacks.forEach((cb) => cb());
            });

            expect(result.current.width).toBe(287);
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
        let view: HTMLDivElement | undefined;
        let right = 600;
        try {
            localStorage.setItem('k', JSON.stringify({width: 600}));
            const {result} = renderResizable({
                minWidth: 200,
                maxWidth: () => (view ? right - 305 - 32 : window.innerWidth - 44 - 16 - 305 - 16),
            });
            expect(result.current.width).toBe(600);

            view = document.createElement('div');
            view.id = 'channel_view';
            await act(async () => {
                document.body.appendChild(view!);
                await Promise.resolve();
            });
            expect(observed).toContain(view);
            expect(result.current.width).toBe(263);

            right = 550;
            act(() => {
                callbacks.forEach((cb) => cb());
            });
            expect(result.current.width).toBe(213);
        } finally {
            globalThis.ResizeObserver = previous;
            view?.remove();
        }
    });

    it('raises the width to the measured minimum when it grows', () => {
        const {result, rerender} = renderHook(({minWidth}) => useResizable({
            storageKey: 'k',
            defaultWidth: 360,
            minWidth,
            maxWidth: 1000,
        }), {initialProps: {minWidth: 280}});

        expect(result.current.width).toBe(360);

        rerender({minWidth: 420});
        expect(result.current.width).toBe(420);
    });

    it('resize updates width and persists to localStorage on pointer-up', () => {
        const {result} = renderResizable();

        firePointerDown(result, 100, 100);
        expect(result.current.isResizing).toBe(true);

        fireWindowPointerEvent('pointermove', 150, 130);
        fireWindowPointerEvent('pointerup', 150, 130);

        expect(result.current.isResizing).toBe(false);
        expect(result.current.width).toBe(410);
        expect(JSON.parse(localStorage.getItem('k') ?? 'null')).toEqual({width: 410});
    });

    it('clamps to minWidth when resize would shrink below minimum', () => {
        const {result} = renderResizable({minWidth: 280});

        firePointerDown(result, 100, 100);
        fireWindowPointerEvent('pointerup', 0, 100);

        expect(result.current.width).toBe(280);
    });

    it('clamps to maxWidth when resize exceeds it', () => {
        const {result} = renderResizable({maxWidth: 600});

        firePointerDown(result, 100, 100);
        fireWindowPointerEvent('pointerup', 1100, 600);

        expect(result.current.width).toBe(600);
    });

    // A viewport narrower than minWidth inverts the clamp range; the minimum has
    // to win, because minWidth is the measured natural content width.
    it('keeps minWidth when the viewport leaves no room for it', () => {
        localStorage.setItem('k', JSON.stringify({width: 340}));
        const {result} = renderResizable({minWidth: 400, maxWidth: 200});

        expect(result.current.width).toBe(400);

        firePointerDown(result, 100, 100);
        fireWindowPointerEvent('pointerup', 100, 100);
        expect(result.current.width).toBe(400);
    });

    it('prevents text selection during a resize and restores the body styles', () => {
        const {result} = renderResizable();

        const preventDefault = firePointerDown(result, 100, 100);
        expect(preventDefault).toHaveBeenCalled();
        expect(document.body.style.userSelect).toBe('none');
        expect(document.body.style.cursor).toBe('ew-resize');

        fireWindowPointerEvent('pointerup', 130, 100);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
        expect(result.current.width).toBe(390);
    });

    it('restores the body styles when unmounted mid-resize', () => {
        const {result, unmount} = renderResizable();

        firePointerDown(result, 100, 100);
        expect(document.body.style.userSelect).toBe('none');

        act(() => {
            unmount();
        });
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('ignores non-primary pointer buttons', () => {
        const {result} = renderResizable();

        const preventDefault = firePointerDown(result, 100, 100, 2);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(result.current.isResizing).toBe(false);
        expect(document.body.style.userSelect).toBe('');
    });

    it('ignores a second pointerdown while a resize is already active', () => {
        const addSpy = jest.spyOn(window, 'addEventListener');
        const removeSpy = jest.spyOn(window, 'removeEventListener');
        const {result} = renderResizable();

        firePointerDown(result, 100, 100);
        const secondPreventDefault = firePointerDown(result, 150, 100);
        expect(secondPreventDefault).not.toHaveBeenCalled();

        fireWindowPointerEvent('pointermove', 130, 100);
        fireWindowPointerEvent('pointerup', 130, 100);

        const windowListenerCalls = (spy: jest.SpyInstance, type: string) =>
            spy.mock.calls.filter(([name]) => name === type).length;
        expect(windowListenerCalls(addSpy, 'pointermove')).toBe(1);
        expect(windowListenerCalls(removeSpy, 'pointermove')).toBe(1);
        expect(windowListenerCalls(addSpy, 'pointerup')).toBe(1);
        expect(windowListenerCalls(removeSpy, 'pointerup')).toBe(1);
        expect(result.current.width).toBe(390);
        expect(document.body.style.userSelect).toBe('');
        expect(document.body.style.cursor).toBe('');
    });

    it('resizes with the arrow keys, clamps, and resets to the default width on Home', () => {
        localStorage.setItem('k', JSON.stringify({width: 400}));
        const {result} = renderResizable();

        fireKeyDown(result, 'ArrowRight');
        expect(result.current.width).toBe(416);
        expect(JSON.parse(localStorage.getItem('k') ?? 'null')).toEqual({width: 416});

        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        expect(result.current.width).toBe(384);

        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        fireKeyDown(result, 'ArrowLeft');
        expect(result.current.width).toBe(280);

        fireKeyDown(result, 'ArrowRight');
        fireKeyDown(result, 'Home');
        expect(result.current.width).toBe(360);
    });

    it('resets Home to the default width even when the current content minimum is larger', () => {
        const {result, rerender} = renderHook(({minWidth}) => useResizable({
            storageKey: 'k',
            defaultWidth: 360,
            minWidth,
            maxWidth: 1000,
        }), {initialProps: {minWidth: 401}});

        expect(result.current.width).toBe(401);
        fireKeyDown(result, 'Home');
        expect(JSON.parse(localStorage.getItem('k') ?? 'null')).toEqual({width: 360});

        rerender({minWidth: 337});
        expect(result.current.width).toBe(360);
    });

    it('settles a single pointer drag across the compact threshold on the compact minimum', () => {
        localStorage.setItem('k', JSON.stringify({width: 488}));
        const minWidth = (width: number) => (width < 420 ? 337 : 401);
        const {result} = renderResizable({minWidth, maxWidth: 1000});
        expect(result.current.width).toBe(488);

        firePointerDown(result, 200, 100);
        fireWindowPointerEvent('pointermove', 72, 100);
        expect(result.current.width).toBe(360);

        fireWindowPointerEvent('pointerup', 72, 100);
        expect(result.current.width).toBe(360);
        expect(JSON.parse(localStorage.getItem('k') ?? 'null')).toEqual({width: 360});
    });

    it('ignores unrelated keys on the resize handle', () => {
        const {result} = renderResizable();

        const preventDefault = fireKeyDown(result, 'Enter');
        expect(preventDefault).not.toHaveBeenCalled();
    });

    it('removes window listeners on unmount even if mid-resize', () => {
        const removeEventListenerSpy = jest.spyOn(window, 'removeEventListener');

        const {result, unmount} = renderResizable();

        firePointerDown(result, 100, 100);

        act(() => {
            unmount();
        });

        const removedEvents = removeEventListenerSpy.mock.calls.map((c) => c[0]);
        expect(removedEvents).toContain('pointermove');
        expect(removedEvents).toContain('pointerup');
    });
});
