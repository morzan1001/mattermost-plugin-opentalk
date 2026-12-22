import {renderHook, act} from '@testing-library/react';

import {usePanelOpen} from './use_panel_open';

const STORAGE_KEY = 'opentalk:panel-open:v1';
const originalWidth = window.innerWidth;

function setViewportWidth(width: number): void {
    Object.defineProperty(window, 'innerWidth', {configurable: true, writable: true, value: width});
    act(() => {
        window.dispatchEvent(new Event('resize'));
    });
}

beforeEach(() => {
    localStorage.clear();
    setViewportWidth(originalWidth);
});

afterAll(() => {
    Object.defineProperty(window, 'innerWidth', {configurable: true, writable: true, value: originalWidth});
});

it('defaults to open', () => {
    expect(renderHook(() => usePanelOpen()).result.current[0]).toBe(true);
});

it('persists the choice', () => {
    const {result} = renderHook(() => usePanelOpen());
    act(() => result.current[1](false));
    expect(localStorage.getItem(STORAGE_KEY)).toBe('false');
    expect(renderHook(() => usePanelOpen()).result.current[0]).toBe(false);
});

it('falls back to the default on a corrupt stored value', () => {
    localStorage.setItem(STORAGE_KEY, 'nonsense');
    expect(renderHook(() => usePanelOpen()).result.current[0]).toBe(true);
});

it('does not apply a stored open preference below the narrow breakpoint', () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    setViewportWidth(600);
    expect(renderHook(() => usePanelOpen()).result.current[0]).toBe(false);
});

it('opens the narrow drawer without overwriting the persisted preference', () => {
    localStorage.setItem(STORAGE_KEY, 'false');
    setViewportWidth(600);
    const {result} = renderHook(() => usePanelOpen());

    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('false');

    setViewportWidth(1200);
    expect(result.current[0]).toBe(false);

    setViewportWidth(600);
    expect(result.current[0]).toBe(false);
});

it('returns to the stored preference when the viewport widens', () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    setViewportWidth(600);
    const {result} = renderHook(() => usePanelOpen());
    expect(result.current[0]).toBe(false);

    setViewportWidth(1200);
    expect(result.current[0]).toBe(true);
});

it('keeps a wide-viewport close across narrow cycles', () => {
    const {result} = renderHook(() => usePanelOpen());
    act(() => result.current[1](false));

    setViewportWidth(600);
    expect(result.current[0]).toBe(false);
    setViewportWidth(1200);
    expect(result.current[0]).toBe(false);
});

it('resets the transient drawer when the view becomes inactive', () => {
    localStorage.setItem(STORAGE_KEY, 'true');
    setViewportWidth(600);
    const {result, rerender} = renderHook(({active}) => usePanelOpen(active), {
        initialProps: {active: true},
    });
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);

    rerender({active: false});
    expect(result.current[0]).toBe(false);

    rerender({active: true});
    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('true');
});
