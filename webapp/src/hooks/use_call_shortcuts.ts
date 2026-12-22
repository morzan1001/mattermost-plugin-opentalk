import {useEffect, useLayoutEffect, useRef, useSyncExternalStore} from 'react';

import type {LayoutMode} from './use_layout_mode';

import type {TooltipShortcut} from '../components/ui/tooltip';
import {isEditableTarget} from '../util/editable_target';

export interface CallShortcutHandlers {
    onToggleMic: () => void;
    onToggleCam: () => void;
    onToggleScreen: () => void;
    onToggleHand: () => void;
    onToggleFullscreen: () => void;
    onTogglePanel: () => void;
    onSetLayout: (mode: LayoutMode) => void;
    onLeave: () => void;
}

const SHORTCUTS_STORAGE_KEY = 'opentalk:call-shortcuts:v1';

let settingRevision = 0;
let memoryOverride: boolean | null = null;
const settingListeners = new Set<() => void>();

export function isCallShortcutsEnabled(): boolean {
    if (memoryOverride !== null) {
        return memoryOverride;
    }
    try {
        return localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== 'false';
    } catch {
        return true;
    }
}

export function setCallShortcutsEnabled(enabled: boolean): void {
    try {
        localStorage.setItem(SHORTCUTS_STORAGE_KEY, String(enabled));
        memoryOverride = null;
    } catch {
        memoryOverride = enabled;
    }
    settingRevision += 1;
    settingListeners.forEach((listener) => listener());
}

function subscribeSetting(onChange: () => void): () => void {
    settingListeners.add(onChange);
    return () => {
        settingListeners.delete(onChange);
    };
}

function useSettingRevision(): number {
    return useSyncExternalStore(subscribeSetting, () => settingRevision, () => 0);
}

export function useCallShortcutsEnabled(): boolean {
    useSettingRevision();
    return isCallShortcutsEnabled();
}

function chord(...keys: string[]): TooltipShortcut {
    return {default: ['Ctrl', ...keys], mac: ['Cmd', ...keys]};
}

export const CALL_SHORTCUTS: Partial<Record<'mic' | 'cam' | 'screen' | 'hand' | 'minimize' | 'leave', TooltipShortcut>> = {
    mic: chord('Shift', 'Space'),
    cam: chord('Shift', 'V'),
    screen: chord('Shift', 'E'),
    hand: chord('Shift', 'Y'),
    minimize: {default: ['Esc'], mac: ['Esc']},
    leave: chord('Shift', 'L'),
};

export const PANEL_SHORTCUT = chord('Shift', 'P');

export const FULLSCREEN_SHORTCUT = chord('Shift', 'F');

export const LAYOUT_SHORTCUTS: Record<LayoutMode, TooltipShortcut> = {
    speaker: chord('1'),
    grid: chord('2'),
    'screen-focus': chord('3'),
};

type ShortcutAction = (handlers: CallShortcutHandlers) => void;

interface ShiftChord {
    key: string;
    code: string;
    run: ShortcutAction;
}

const SHIFT_CHORDS: ShiftChord[] = [
    {key: ' ', code: 'Space', run: (h) => h.onToggleMic()},
    {key: 'y', code: 'KeyY', run: (h) => h.onToggleHand()},
    {key: 'e', code: 'KeyE', run: (h) => h.onToggleScreen()},
    {key: 'p', code: 'KeyP', run: (h) => h.onTogglePanel()},
    {key: 'l', code: 'KeyL', run: (h) => h.onLeave()},
    {key: 'v', code: 'KeyV', run: (h) => h.onToggleCam()},
    {key: 'f', code: 'KeyF', run: (h) => h.onToggleFullscreen()},
];

const LAYOUT_CHORDS: Record<string, LayoutMode> = {
    1: 'speaker',
    2: 'grid',
    3: 'screen-focus',
};

function matchShiftChord(e: KeyboardEvent, chordEntry: ShiftChord): boolean {
    const key = e.key.toLowerCase();
    return key === chordEntry.key || e.code === chordEntry.code;
}

function matchLayoutChord(e: KeyboardEvent): LayoutMode | undefined {
    const layout = LAYOUT_CHORDS[e.key] ?? LAYOUT_CHORDS[e.code.replace(/^(Digit|Numpad)/, '')];
    return layout;
}

// Layout 1-3 would clash with other single-key handlers, so every call shortcut requires Ctrl/Cmd.
function runShortcut(e: KeyboardEvent, handlers: CallShortcutHandlers): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) {
        return false;
    }
    if (e.shiftKey) {
        const match = SHIFT_CHORDS.find((entry) => matchShiftChord(e, entry));
        if (!match) {
            return false;
        }
        match.run(handlers);
        return true;
    }
    const layout = matchLayoutChord(e);
    if (!layout) {
        return false;
    }
    handlers.onSetLayout(layout);
    return true;
}

export function useCallShortcuts(enabled: boolean, handlers: CallShortcutHandlers): void {
    const revision = useSettingRevision();

    // A ref keeps the listener bound once while still calling the latest handlers.
    // Layout effect: must flush before a keydown, delivered outside React's root, can fire.
    const handlersRef = useRef(handlers);
    useLayoutEffect(() => {
        handlersRef.current = handlers;
    });

    useEffect(() => {
        if (!enabled || !isCallShortcutsEnabled()) {
            return undefined;
        }

        // Capture on window runs before Mattermost's document-level type-to-focus,
        // which would otherwise also type the key into the hidden composer.
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.repeat || e.isComposing || isEditableTarget(e.target)) {
                return;
            }
            if (runShortcut(e, handlersRef.current)) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [enabled, revision]);
}
