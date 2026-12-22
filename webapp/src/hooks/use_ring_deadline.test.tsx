import {act, renderHook} from '@testing-library/react';
import type {ReactNode} from 'react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import {useRingDeadline, useRingDeadlines} from './use_ring_deadline';

import {INCOMING_CALL_FRESHNESS_MS, type IncomingCall} from '../store/slice_incoming_calls';

function call(overrides: Partial<IncomingCall> = {}): IncomingCall {
    return {channelID: 'ch-1', roomID: 'room-1', hostUserID: 'host', hostName: 'Bob', receivedAt: Date.now(), ...overrides};
}

function setup() {
    const dispatched: Array<{type: string; payload?: unknown}> = [];
    const store = createStore((state = {}, action: {type: string; payload?: unknown}) => {
        if (!action.type.startsWith('@@')) {
            dispatched.push(action);
        }
        return state;
    });
    const wrapper = ({children}: {children: ReactNode}) => (
        <Provider store={store}>{children}</Provider>
    );
    return {dispatched, wrapper};
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('useRingDeadlines', () => {
    it('arms every call at its own deadline and hands the expired call to onTimeout', () => {
        const {dispatched, wrapper} = setup();
        const now = Date.now();
        const older = call({channelID: 'ch-old', roomID: 'room-old', receivedAt: now - 10000});
        const newer = call({channelID: 'ch-new', roomID: 'room-new', receivedAt: now});
        const onTimeout = jest.fn();

        renderHook(() => useRingDeadlines([newer, older], true, onTimeout), {wrapper});

        act(() => {
            jest.advanceTimersByTime(INCOMING_CALL_FRESHNESS_MS - 10001);
        });
        expect(onTimeout).not.toHaveBeenCalled();

        // The older ring keeps only the seconds it had left when the newer one arrived.
        act(() => {
            jest.advanceTimersByTime(1);
        });
        expect(onTimeout).toHaveBeenCalledWith(older);

        act(() => {
            jest.advanceTimersByTime(10000);
        });
        expect(onTimeout).toHaveBeenLastCalledWith(newer);
        expect(dispatched).toEqual([]);
    });

    it('drops a call that had already aged out before it was shown without counting a decline', () => {
        const {dispatched, wrapper} = setup();
        const stale = call({receivedAt: Date.now() - INCOMING_CALL_FRESHNESS_MS - 1});
        const onTimeout = jest.fn();

        renderHook(() => useRingDeadlines([stale], true, onTimeout), {wrapper});

        expect(onTimeout).not.toHaveBeenCalled();
        expect(dispatched).toContainEqual({
            type: 'opentalk/incoming_calls/cleared',
            payload: {channelID: stale.channelID, roomID: stale.roomID},
        });
    });

    it('stays silent while inactive', () => {
        const {wrapper} = setup();
        const onTimeout = jest.fn();

        renderHook(() => useRingDeadlines([call()], false, onTimeout), {wrapper});

        act(() => {
            jest.advanceTimersByTime(INCOMING_CALL_FRESHNESS_MS + 1000);
        });
        expect(onTimeout).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('useRingDeadline', () => {
    it('keeps the single-call signature for one prompt', () => {
        const {wrapper} = setup();
        const ring = call({receivedAt: Date.now()});
        const onTimeout = jest.fn();

        renderHook(() => useRingDeadline(ring, true, onTimeout), {wrapper});

        act(() => {
            jest.advanceTimersByTime(INCOMING_CALL_FRESHNESS_MS);
        });
        expect(onTimeout).toHaveBeenCalledTimes(1);
    });
});
