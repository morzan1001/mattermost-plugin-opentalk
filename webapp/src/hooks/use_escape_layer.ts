import {useEffect, useLayoutEffect, useRef} from 'react';

import {isEditableTarget} from '../util/editable_target';

type Layer = {current: () => void};

// The expanded view, its menus and prompts and the ring dialogs stack; one Escape closes only the topmost.
const layers: Layer[] = [];

function onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || layers.length === 0 || isEditableTarget(e.target)) {
        return;
    }
    layers[layers.length - 1].current();
}

export function useEscapeLayer(active: boolean, onEscape: () => void): void {
    const handler = useRef(onEscape);
    useLayoutEffect(() => {
        handler.current = onEscape;
    });

    useEffect(() => {
        if (!active) {
            return undefined;
        }
        layers.push(handler);
        if (layers.length === 1) {
            window.addEventListener('keydown', onKeyDown);
        }
        return () => {
            layers.splice(layers.indexOf(handler), 1);
            if (layers.length === 0) {
                window.removeEventListener('keydown', onKeyDown);
            }
        };
    }, [active]);
}
