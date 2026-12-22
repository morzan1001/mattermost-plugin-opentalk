import {type RefObject, useEffect, useLayoutEffect, useRef} from 'react';

import * as trackRegistry from '../conference/livekit/track_registry';

// Attaches the registry track for trackId to elRef for the element's lifetime,
// detaching on cleanup. onAttached runs after a successful attach (audio uses it
// to kick off play()); it only fires when both track and element are present.
export function useAttachTrack<E extends HTMLMediaElement>(
    trackId: string,
    elRef: RefObject<E | null>,
    warnLabel: string,
    onAttached?: (el: E) => void,
): void {
    // Kept out of the effect's deps: a new callback per render must not detach and re-attach the track.
    const onAttachedRef = useRef(onAttached);
    useLayoutEffect(() => {
        onAttachedRef.current = onAttached;
    });

    useEffect(() => {
        const track = trackRegistry.get(trackId);
        const el = elRef.current;
        if (!track || !el) {
            return undefined;
        }
        try {
            track.attach(el);
        } catch (e) {
            // eslint-disable-next-line no-console
            console.warn(`[opentalk] ${warnLabel} track.attach failed:`, e);
        }
        onAttachedRef.current?.(el);
        return () => {
            try {
                track.detach(el);
            } catch {
                /* track might already be detached */
            }
        };
    }, [trackId, elRef, warnLabel]);
}
