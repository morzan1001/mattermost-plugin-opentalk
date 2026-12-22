import {useSyncExternalStore} from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

function mediaQuery(): MediaQueryList | null {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return null;
    }
    return window.matchMedia(QUERY);
}

function subscribe(onChange: () => void): () => void {
    const mql = mediaQuery();
    if (!mql) {
        return () => {};
    }
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
}

function getSnapshot(): boolean {
    return mediaQuery()?.matches ?? false;
}

export function useReducedMotion(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
