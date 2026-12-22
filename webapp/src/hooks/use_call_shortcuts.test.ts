import {act, render, renderHook} from '@testing-library/react';
import React, {useLayoutEffect} from 'react';

import {CALL_SHORTCUTS, LAYOUT_SHORTCUTS, PANEL_SHORTCUT, FULLSCREEN_SHORTCUT, isCallShortcutsEnabled, setCallShortcutsEnabled, useCallShortcuts, useCallShortcutsEnabled} from './use_call_shortcuts';
import type {CallShortcutHandlers} from './use_call_shortcuts';

function makeHandlers(): CallShortcutHandlers {
    return {
        onToggleMic: jest.fn(),
        onToggleCam: jest.fn(),
        onToggleScreen: jest.fn(),
        onToggleHand: jest.fn(),
        onToggleFullscreen: jest.fn(),
        onTogglePanel: jest.fn(),
        onSetLayout: jest.fn(),
        onLeave: jest.fn(),
    };
}

function press(key: string, init: KeyboardEventInit = {}): void {
    window.dispatchEvent(new KeyboardEvent('keydown', {key, ctrlKey: true, shiftKey: true, ...init}));
}

beforeEach(() => {
    localStorage.clear();
    setCallShortcutsEnabled(true);
});

it('maps Calls modifier chords to their actions', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));

    press(' ');
    expect(h.onToggleMic).toHaveBeenCalled();
    press('y');
    expect(h.onToggleHand).toHaveBeenCalled();
    press('e');
    expect(h.onToggleScreen).toHaveBeenCalled();
    press('p');
    expect(h.onTogglePanel).toHaveBeenCalled();
    press('l');
    expect(h.onLeave).toHaveBeenCalled();
    press('v');
    expect(h.onToggleCam).toHaveBeenCalled();
    press('f');
    expect(h.onToggleFullscreen).toHaveBeenCalled();
});

it('accepts Cmd instead of Ctrl and falls back to the physical key code', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));

    press(' ', {ctrlKey: false, metaKey: true});
    expect(h.onToggleMic).toHaveBeenCalledTimes(1);

    // Non-Latin keyboard layouts leave key unrecognised but keep code.
    press('о', {key: 'о', code: 'KeyE'} as KeyboardEventInit);
    expect(h.onToggleScreen).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Unidentified', code: 'Space', ctrlKey: true, shiftKey: true}));
    expect(h.onToggleMic).toHaveBeenCalledTimes(2);
});

it('switches the layout only with Ctrl/Cmd and a bare digit', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));

    window.dispatchEvent(new KeyboardEvent('keydown', {key: '1', ctrlKey: true}));
    expect(h.onSetLayout).toHaveBeenLastCalledWith('speaker');
    window.dispatchEvent(new KeyboardEvent('keydown', {key: '2', metaKey: true}));
    expect(h.onSetLayout).toHaveBeenLastCalledWith('grid');
    window.dispatchEvent(new KeyboardEvent('keydown', {key: '3', ctrlKey: true, code: 'Digit3'}));
    expect(h.onSetLayout).toHaveBeenLastCalledWith('screen-focus');

    press('2');
    window.dispatchEvent(new KeyboardEvent('keydown', {key: '2'}));
    expect(h.onSetLayout).toHaveBeenCalledTimes(3);
});

it('ignores bare single keys and keys with Alt', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));

    for (const key of ['m', 'v', 's', 'h', 'f', '1', '2', '3', ' ']) {
        window.dispatchEvent(new KeyboardEvent('keydown', {key}));
    }
    press('y', {altKey: true});
    press('y', {ctrlKey: false, metaKey: false});
    press('y', {shiftKey: false});

    expect(h.onToggleMic).not.toHaveBeenCalled();
    expect(h.onToggleCam).not.toHaveBeenCalled();
    expect(h.onToggleScreen).not.toHaveBeenCalled();
    expect(h.onToggleHand).not.toHaveBeenCalled();
    expect(h.onToggleFullscreen).not.toHaveBeenCalled();
    expect(h.onSetLayout).not.toHaveBeenCalled();
});

it('ignores keys typed into a text field, held down or composed', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));
    const quickSwitcher = document.createElement('input');
    document.body.appendChild(quickSwitcher);
    try {
        quickSwitcher.dispatchEvent(new KeyboardEvent('keydown', {key: 'e', ctrlKey: true, shiftKey: true, bubbles: true}));
    } finally {
        quickSwitcher.remove();
    }
    press(' ', {repeat: true});
    press(' ', {isComposing: true});

    expect(h.onToggleScreen).not.toHaveBeenCalled();
    expect(h.onToggleMic).not.toHaveBeenCalled();
});

it('keeps a handled key from Mattermost type-to-focus and the page', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));
    const typeToFocus = jest.fn();
    document.addEventListener('keydown', typeToFocus);
    try {
        const handled = new KeyboardEvent('keydown', {key: ' ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true});
        document.body.dispatchEvent(handled);
        const other = new KeyboardEvent('keydown', {key: 'x', bubbles: true, cancelable: true});
        document.body.dispatchEvent(other);

        expect(h.onToggleMic).toHaveBeenCalledTimes(1);
        expect(handled.defaultPrevented).toBe(true);
        expect(other.defaultPrevented).toBe(false);
        expect(typeToFocus).toHaveBeenCalledTimes(1);
        expect(typeToFocus).toHaveBeenCalledWith(other);
    } finally {
        document.removeEventListener('keydown', typeToFocus);
    }
});

it('binds nothing when disabled', () => {
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(false, h));
    press(' ');
    expect(h.onToggleMic).not.toHaveBeenCalled();
});

it('turns shortcuts off and back on through the stored setting', () => {
    const h = makeHandlers();
    const {result} = renderHook(() => useCallShortcuts(true, h));

    act(() => setCallShortcutsEnabled(false));
    expect(isCallShortcutsEnabled()).toBe(false);
    press(' ');
    expect(h.onToggleMic).not.toHaveBeenCalled();

    act(() => setCallShortcutsEnabled(true));
    press(' ');
    expect(h.onToggleMic).toHaveBeenCalledTimes(1);
    expect(result).toBeDefined();
});

it('stays off on a later mount when the setting is stored as off', () => {
    localStorage.setItem('opentalk:call-shortcuts:v1', 'false');
    const h = makeHandlers();
    renderHook(() => useCallShortcuts(true, h));
    press(' ');
    expect(h.onToggleMic).not.toHaveBeenCalled();
});

it('keeps the toggle in memory when localStorage throws', () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('storage blocked');
    });
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('storage blocked');
    });
    try {
        act(() => setCallShortcutsEnabled(false));
        expect(isCallShortcutsEnabled()).toBe(false);

        const h = makeHandlers();
        renderHook(() => useCallShortcuts(true, h));
        press(' ');
        expect(h.onToggleMic).not.toHaveBeenCalled();

        act(() => setCallShortcutsEnabled(true));
        expect(isCallShortcutsEnabled()).toBe(true);
    } finally {
        setItem.mockRestore();
        getItem.mockRestore();
        setCallShortcutsEnabled(true);
    }
});

it('publishes the shortcut setting reactively', () => {
    const {result} = renderHook(() => useCallShortcutsEnabled());
    expect(result.current).toBe(true);

    act(() => setCallShortcutsEnabled(false));
    expect(result.current).toBe(false);

    act(() => setCallShortcutsEnabled(true));
    expect(result.current).toBe(true);
});

it('publishes tooltip hints for every chord it handles', () => {
    expect(CALL_SHORTCUTS.mic).toEqual({default: ['Ctrl', 'Shift', 'Space'], mac: ['Cmd', 'Shift', 'Space']});
    expect(CALL_SHORTCUTS.hand?.default).toEqual(['Ctrl', 'Shift', 'Y']);
    expect(CALL_SHORTCUTS.screen?.default).toEqual(['Ctrl', 'Shift', 'E']);
    expect(CALL_SHORTCUTS.leave?.default).toEqual(['Ctrl', 'Shift', 'L']);
    expect(PANEL_SHORTCUT.default).toEqual(['Ctrl', 'Shift', 'P']);
    expect(FULLSCREEN_SHORTCUT.default).toEqual(['Ctrl', 'Shift', 'F']);
    expect(LAYOUT_SHORTCUTS.grid).toEqual({default: ['Ctrl', '2'], mac: ['Cmd', '2']});
});

function ShortcutHarness({handlers}: {handlers: CallShortcutHandlers}) {
    useCallShortcuts(true, handlers);
    return null;
}

// Fires after the harness's layout effects but before its passive ones, as a real keydown can.
function KeydownInLayoutPhase() {
    useLayoutEffect(() => {
        press(' ');
    });
    return null;
}

it('uses the latest handlers even when a keydown races the passive-effect flush', () => {
    const h1 = makeHandlers();
    const h2 = makeHandlers();

    const {rerender} = render(React.createElement(ShortcutHarness, {handlers: h1}));
    rerender(
        React.createElement(
            React.Fragment,
            null,
            React.createElement(ShortcutHarness, {handlers: h2}),
            React.createElement(KeydownInLayoutPhase),
        ),
    );

    expect(h2.onToggleMic).toHaveBeenCalled();
    expect(h1.onToggleMic).not.toHaveBeenCalled();
});
