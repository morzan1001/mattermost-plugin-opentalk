import {act, renderHook} from '@testing-library/react';

import {useReducedMotion} from './use_reduced_motion';

interface FakeMediaQueryList {
    matches: boolean;
    media: string;
    listeners: Set<(e: MediaQueryListEvent) => void>;
    addEventListener: jest.Mock;
    removeEventListener: jest.Mock;
}

function mockMatchMedia(matches: boolean): FakeMediaQueryList {
    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const mql: FakeMediaQueryList = {
        matches,
        media: '(prefers-reduced-motion: reduce)',
        listeners,
        addEventListener: jest.fn((_event: string, listener: (e: MediaQueryListEvent) => void) => {
            listeners.add(listener);
        }),
        removeEventListener: jest.fn((_event: string, listener: (e: MediaQueryListEvent) => void) => {
            listeners.delete(listener);
        }),
    };
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: jest.fn(() => mql),
    });
    return mql;
}

function setMatches(mql: FakeMediaQueryList, matches: boolean): void {
    mql.matches = matches;
    act(() => {
        mql.listeners.forEach((listener) => listener({matches} as MediaQueryListEvent));
    });
}

describe('useReducedMotion', () => {
    const original = window.matchMedia;

    afterEach(() => {
        Object.defineProperty(window, 'matchMedia', {writable: true, configurable: true, value: original});
    });

    it('reads the initial preference', () => {
        mockMatchMedia(true);
        const {result} = renderHook(() => useReducedMotion());
        expect(result.current).toBe(true);
    });

    it('follows preference changes and unsubscribes on unmount', () => {
        const mql = mockMatchMedia(false);
        const {result, unmount} = renderHook(() => useReducedMotion());
        expect(result.current).toBe(false);

        setMatches(mql, true);
        expect(result.current).toBe(true);

        setMatches(mql, false);
        expect(result.current).toBe(false);

        unmount();
        expect(mql.removeEventListener).toHaveBeenCalledTimes(1);
    });

    it('stays false when matchMedia is unavailable', () => {
        Object.defineProperty(window, 'matchMedia', {writable: true, configurable: true, value: undefined});
        const {result} = renderHook(() => useReducedMotion());
        expect(result.current).toBe(false);
    });
});
