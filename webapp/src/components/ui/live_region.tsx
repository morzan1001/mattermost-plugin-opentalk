import type {ReactElement} from 'react';
import {useSyncExternalStore} from 'react';

export interface AnnounceOptions {
    assertive?: boolean;
}

interface Announcement {
    text: string;
    version: number;
}

interface LiveRegionState {
    polite: Announcement;
    assertive: Announcement;
}

const listeners = new Set<() => void>();
let state: LiveRegionState = {
    polite: {text: '', version: 0},
    assertive: {text: '', version: 0},
};

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getSnapshot(): LiveRegionState {
    return state;
}

function emit(next: Partial<LiveRegionState>): void {
    state = {...state, ...next};
    listeners.forEach((listener) => listener());
}

export function announce(message: string, options?: AnnounceOptions): void {
    if (options?.assertive) {
        emit({assertive: {text: message, version: state.assertive.version + 1}});
    } else {
        emit({polite: {text: message, version: state.polite.version + 1}});
    }
}

export function clearAnnouncements(): void {
    emit({
        polite: {text: '', version: state.polite.version + 1},
        assertive: {text: '', version: state.assertive.version + 1},
    });
}

// Mount once in the persistent root; content mounted with its text is not announced by screen readers.
export function LiveRegion(): ReactElement {
    const {polite, assertive} = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    return (
        <>
            <div
                className='ot-sr-only'
                role='status'
                aria-live='polite'
                aria-atomic='true'
            >
                {polite.text ? <span key={polite.version}>{polite.text}</span> : null}
            </div>
            <div
                className='ot-sr-only'
                role='alert'
                aria-live='assertive'
                aria-atomic='true'
            >
                {assertive.text ? <span key={assertive.version}>{assertive.text}</span> : null}
            </div>
        </>
    );
}
