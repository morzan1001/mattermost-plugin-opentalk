import type {RefObject} from 'react';
import {useEffect} from 'react';

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusableIn(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true',
    );
}

type Trap = (e: KeyboardEvent) => void;

// Dialogs stack over the expanded view; only the topmost trap handles Tab.
const traps: Trap[] = [];

function onKeyDown(e: KeyboardEvent): void {
    if (traps.length === 0) {
        return;
    }
    traps[traps.length - 1](e);
}

export function useFocusTrap(active: boolean, containerRef: RefObject<HTMLElement | null>, initialFocusRef?: RefObject<HTMLElement | null>): void {
    useEffect(() => {
        if (!active) {
            return undefined;
        }
        const container = containerRef.current;
        if (!container) {
            return undefined;
        }

        const previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        const initial = initialFocusRef?.current ?? container;
        initial.focus();
        if (document.activeElement !== initial && initial !== container) {
            container.focus();
        }

        const handleKeyDown: Trap = (e) => {
            if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) {
                return;
            }
            const focusable = focusableIn(container);
            if (focusable.length === 0) {
                e.preventDefault();
                container.focus();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const current = document.activeElement;

            if (current === container || !container.contains(current)) {
                e.preventDefault();
                (e.shiftKey ? last : first).focus();
            } else if (current === first && e.shiftKey) {
                e.preventDefault();
                last.focus();
            } else if (current === last && !e.shiftKey) {
                e.preventDefault();
                first.focus();
            }
        };

        traps.push(handleKeyDown);
        if (traps.length === 1) {
            window.addEventListener('keydown', onKeyDown);
        }
        return () => {
            const index = traps.indexOf(handleKeyDown);
            const wasTopmost = index === traps.length - 1;
            if (index !== -1) {
                traps.splice(index, 1);
            }
            if (traps.length === 0) {
                window.removeEventListener('keydown', onKeyDown);
            }
            if (wasTopmost && previous?.isConnected) {
                previous.focus();
            }
        };
    }, [active, containerRef, initialFocusRef]);
}
