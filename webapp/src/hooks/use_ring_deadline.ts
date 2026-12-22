import {useEffect, useLayoutEffect, useRef} from 'react';
import {useDispatch} from 'react-redux';

import {incomingCallCleared, incomingCallDeadline, type IncomingCall} from '../store/slice_incoming_calls';

function callKey(call: IncomingCall): string {
    return `${call.channelID}:${call.roomID}:${call.receivedAt}`;
}

// Arms one timer per call at its own deadline, so a queued ring keeps its own remaining seconds.
export function useRingDeadlines(calls: IncomingCall[], active: boolean, onTimeout: (call: IncomingCall) => void): void {
    const dispatch = useDispatch();
    const handler = useRef(onTimeout);
    const latestCalls = useRef(calls);
    useLayoutEffect(() => {
        handler.current = onTimeout;
        latestCalls.current = calls;
    });
    const key = calls.map(callKey).join('|');

    useEffect(() => {
        if (!active || key === '') {
            return undefined;
        }
        const timers: number[] = [];
        for (const call of latestCalls.current) {
            const remaining = incomingCallDeadline(call) - Date.now();
            if (remaining <= 0) {
                // Aged out before anyone saw it: drop it without counting a decline.
                dispatch(incomingCallCleared({channelID: call.channelID, roomID: call.roomID}));
                continue;
            }
            timers.push(window.setTimeout(() => handler.current(call), remaining));
        }
        return () => {
            for (const id of timers) {
                window.clearTimeout(id);
            }
        };
    }, [active, key, dispatch]);
}

// A ring lasts its own freshness window from its arrival, whichever prompt shows it.
export function useRingDeadline(call: IncomingCall | null, active: boolean, onTimeout: () => void): void {
    useRingDeadlines(call === null ? [] : [call], active, () => onTimeout());
}
