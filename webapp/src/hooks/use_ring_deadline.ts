import {useEffect, useLayoutEffect, useRef} from 'react';
import {useDispatch} from 'react-redux';

import {incomingCallCleared, INCOMING_CALL_FRESHNESS_MS, type IncomingCall} from '../store/slice_incoming_calls';

// A ring lasts INCOMING_CALL_FRESHNESS_MS from its arrival, whichever prompt shows it.
export function useRingDeadline(call: IncomingCall | null, active: boolean, onTimeout: () => void): void {
    const dispatch = useDispatch();
    const handler = useRef(onTimeout);
    useLayoutEffect(() => {
        handler.current = onTimeout;
    });

    useEffect(() => {
        if (!active || call === null) {
            return undefined;
        }
        const remaining = (call.receivedAt + INCOMING_CALL_FRESHNESS_MS) - Date.now();
        if (remaining <= 0) {
            // Aged out before anyone saw it: drop it without counting a decline.
            dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
            return undefined;
        }
        const id = window.setTimeout(() => handler.current(), remaining);
        return () => window.clearTimeout(id);
    }, [active, call, dispatch]);
}
