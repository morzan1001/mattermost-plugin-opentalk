import {useCallback, useEffect, useState, useSyncExternalStore} from 'react';

const STORAGE_KEY = 'opentalk:panel-open:v1';

export const NARROW_VIEWPORT_BREAKPOINT = 900;

function isNarrowWidth(): boolean {
    return typeof window !== 'undefined' && window.innerWidth < NARROW_VIEWPORT_BREAKPOINT;
}

function subscribeResize(onChange: () => void): () => void {
    window.addEventListener('resize', onChange);
    return () => window.removeEventListener('resize', onChange);
}

// Below the breakpoint the panel is an overlay drawer and filmstrips run along the bottom.
export function useIsNarrowViewport(): boolean {
    return useSyncExternalStore(subscribeResize, isNarrowWidth, () => false);
}

function readStoredOpen(): boolean {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw === 'true' || raw === 'false') {
            return raw === 'true';
        }
    } catch {
        // localStorage unavailable
    }
    return true;
}

export function usePanelOpen(): [boolean, (open: boolean) => void] {
    const narrow = useIsNarrowViewport();
    const [storedOpen, setStoredOpen] = useState<boolean>(() => readStoredOpen());
    const [drawerOpen, setDrawerOpen] = useState(false);

    // Leaving the narrow layout discards the transient drawer so it does not reappear open later.
    useEffect(() => {
        const onResize = () => {
            if (!isNarrowWidth()) {
                setDrawerOpen(false);
            }
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    const setPanelOpen = useCallback((next: boolean) => {
        // The drawer is transient: narrow-view toggles must not overwrite the desktop preference.
        if (isNarrowWidth()) {
            setDrawerOpen(next);
            return;
        }
        try {
            localStorage.setItem(STORAGE_KEY, String(next));
        } catch {
            // Storage may be unavailable - silently ignore
        }
        setStoredOpen(next);
    }, []);

    return [narrow ? drawerOpen : storedOpen, setPanelOpen];
}
