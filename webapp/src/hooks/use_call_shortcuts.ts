import {useEffect, useLayoutEffect, useRef} from 'react';

import type {LayoutMode} from './use_layout_mode';

import {isEditableTarget} from '../util/editable_target';

export interface CallShortcutHandlers {
    onToggleMic: () => void;
    onToggleCam: () => void;
    onToggleScreen: () => void;
    onToggleHand: () => void;
    onToggleFullscreen: () => void;
    onSetLayout: (mode: LayoutMode) => void;
}

const LAYOUT_KEYS: Record<string, LayoutMode> = {
    1: 'speaker',
    2: 'grid',
    3: 'screen-focus',
};

export function useCallShortcuts(enabled: boolean, handlers: CallShortcutHandlers): void {
    // A ref keeps the listener bound once while still calling the latest handlers.
    // Layout effect: must flush before a keydown, delivered outside React's root, can fire.
    const handlersRef = useRef(handlers);
    useLayoutEffect(() => {
        handlersRef.current = handlers;
    });

    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        const run = (e: KeyboardEvent): boolean => {
            const h = handlersRef.current;
            const layout = LAYOUT_KEYS[e.key];
            if (layout) {
                h.onSetLayout(layout);
                return true;
            }
            switch (e.key.toLowerCase()) {
            case 'm':
                h.onToggleMic();
                return true;
            case 'v':
                h.onToggleCam();
                return true;
            case 's':
                h.onToggleScreen();
                return true;
            case 'h':
                h.onToggleHand();
                return true;
            case 'f':
                h.onToggleFullscreen();
                return true;
            default:
                return false;
            }
        };

        // Capture on window runs before Mattermost's document-level type-to-focus,
        // which would otherwise also type the key into the hidden composer.
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || isEditableTarget(e.target)) {
                return;
            }
            if (run(e)) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [enabled]);
}
