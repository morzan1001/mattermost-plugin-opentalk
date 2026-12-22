import type {FocusEvent} from 'react';
import {useCallback, useEffect, useRef, useState} from 'react';

interface AutoHideHoldProps {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
    onBlur: (e: FocusEvent<HTMLElement>) => void;
}

export function useAutoHide(enabled: boolean, idleMs = 4000): {
    visible: boolean;
    holdProps: AutoHideHoldProps;
} {
    const [hidden, setHidden] = useState(false);
    const heldRef = useRef(false);
    const focusHostsRef = useRef<Set<HTMLElement>>(new Set());
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const isFocusHeld = useCallback(() => {
        const active = document.activeElement;
        if (!active) {
            return false;
        }
        for (const host of focusHostsRef.current) {
            if (!host.isConnected) {
                focusHostsRef.current.delete(host);
                continue;
            }
            if (host.contains(active)) {
                return true;
            }
        }
        return false;
    }, []);

    const arm = useCallback(() => {
        clearTimer();
        if (!enabled || heldRef.current) {
            return;
        }
        const tick = (): void => {
            timerRef.current = null;
            if (heldRef.current) {
                return;
            }
            if (isFocusHeld()) {
                timerRef.current = setTimeout(tick, idleMs);
                return;
            }
            setHidden(true);
        };
        timerRef.current = setTimeout(tick, idleMs);
    }, [enabled, idleMs, clearTimer, isFocusHeld]);

    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        const onActivity = () => {
            setHidden(false);
            arm();
        };
        window.addEventListener('pointermove', onActivity);

        // Capture: the call shortcuts stop their keys' propagation on window.
        window.addEventListener('keydown', onActivity, true);
        arm();
        return () => {
            window.removeEventListener('pointermove', onActivity);
            window.removeEventListener('keydown', onActivity, true);
            clearTimer();
        };
    }, [enabled, arm, clearTimer]);

    // A held element can unmount while the pointer rests on it (the control bar's Minimize
    // button), and React fires no pointer-leave for an unmounted node. Keyed on `enabled`
    // alone so an idleMs change cannot drop a live hold.
    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        const focusHosts = focusHostsRef.current;
        return () => {
            heldRef.current = false;
            focusHosts.clear();
            setHidden(false);
        };
    }, [enabled]);

    const onPointerEnter = useCallback(() => {
        heldRef.current = true;
        setHidden(false);
        arm();
    }, [arm]);

    const onPointerLeave = useCallback(() => {
        heldRef.current = false;
        arm();
    }, [arm]);

    // A focused control must never fade out; blur to outside the chrome restarts the idle timer.
    const onFocus = useCallback((e: FocusEvent<HTMLElement>) => {
        focusHostsRef.current.add(e.currentTarget);
        setHidden(false);
        arm();
    }, [arm]);

    const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
        if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
            return;
        }
        focusHostsRef.current.delete(e.currentTarget);
        arm();
    }, [arm]);

    // Derived rather than stored: disabling shows the chrome immediately, and the reset
    // effect above clears `hidden` on the way out so no stale state reaches the next call.
    return {visible: !enabled || !hidden, holdProps: {onPointerEnter, onPointerLeave, onFocus, onBlur}};
}
