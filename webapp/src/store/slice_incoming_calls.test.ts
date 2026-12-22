import {
    incomingCallsReducer,
    incomingCallAnswered,
    incomingCallReceived,
    incomingCallDismissed,
    incomingCallCleared,
    incomingCallsExpired,
    incomingCallDeadline,
    INCOMING_CALL_FRESHNESS_MS,
} from './slice_incoming_calls';
import type {IncomingCall} from './slice_incoming_calls';

const call1: IncomingCall = {
    channelID: 'chan1',
    roomID: 'room1',
    hostUserID: 'user1',
    hostName: 'Alice',
    rungAt: 1111,
    receivedAt: 1000,
};

const call2: IncomingCall = {
    channelID: 'chan2',
    roomID: 'room2',
    hostUserID: 'user2',
    hostName: 'Bob',
    rungAt: 2222,
    receivedAt: 2000,
};

describe('incomingCallsReducer', () => {
    it('starts with empty state', () => {
        expect(incomingCallsReducer(undefined, {type: '@@INIT'})).toEqual({
            byChannelID: {},
        });
    });

    it('received — adds a call to byChannelID', () => {
        const state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        expect(state.byChannelID[call1.channelID]).toMatchObject({
            channelID: call1.channelID,
            roomID: call1.roomID,
            hostUserID: call1.hostUserID,
            hostName: call1.hostName,
            receivedAt: call1.receivedAt,
            dismissed: false,
        });
    });

    it('received — replaces existing entry for the same channel (and resets dismissed)', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallDismissed({channelID: call1.channelID}));
        expect(state.byChannelID[call1.channelID].dismissed).toBe(true);

        const updatedCall: IncomingCall = {
            ...call1,
            hostName: 'Alice Updated',
            rungAt: (call1.rungAt ?? 0) + 1,
            receivedAt: 9999,
        };
        state = incomingCallsReducer(state, incomingCallReceived(updatedCall));
        expect(state.byChannelID[call1.channelID].hostName).toBe('Alice Updated');
        expect(state.byChannelID[call1.channelID].receivedAt).toBe(9999);
        expect(state.byChannelID[call1.channelID].dismissed).toBe(false);
    });

    it('received — ignores a duplicate delivery for the same room and rung_at', () => {
        const rung: IncomingCall = {...call1, rungAt: 5000};
        const before = incomingCallsReducer(undefined, incomingCallReceived(rung));

        const after = incomingCallsReducer(before, incomingCallReceived({
            ...rung,
            hostName: 'Alice Again',
            receivedAt: rung.receivedAt + 5000,
        }));

        expect(after).toBe(before);
        expect(after.byChannelID[call1.channelID].receivedAt).toBe(rung.receivedAt);
    });

    it('received — keeps a declined duplicate dismissed without resetting its deadline', () => {
        const rung: IncomingCall = {...call1, rungAt: 5000};
        let state = incomingCallsReducer(undefined, incomingCallReceived(rung));
        state = incomingCallsReducer(state, incomingCallDismissed({channelID: call1.channelID}));

        state = incomingCallsReducer(state, incomingCallReceived({...rung, receivedAt: rung.receivedAt + 5000}));

        const stored = state.byChannelID[call1.channelID];
        expect(stored.dismissed).toBe(true);
        expect(stored.receivedAt).toBe(rung.receivedAt);
        expect(incomingCallDeadline(stored)).toBe(rung.receivedAt + INCOMING_CALL_FRESHNESS_MS);
    });

    it('received — keeps an answered duplicate answered', () => {
        const rung: IncomingCall = {...call1, rungAt: 5000};
        let state = incomingCallsReducer(undefined, incomingCallReceived(rung));
        state = incomingCallsReducer(state, incomingCallAnswered({channelID: call1.channelID, roomID: call1.roomID}));

        state = incomingCallsReducer(state, incomingCallReceived({...rung, receivedAt: rung.receivedAt + 5000}));

        expect(state.byChannelID[call1.channelID]).toMatchObject({answered: true, receivedAt: rung.receivedAt});
    });

    it('received — starts a new ring for a changed rung_at', () => {
        const first: IncomingCall = {...call1, rungAt: 5000};
        let state = incomingCallsReducer(undefined, incomingCallReceived(first));
        state = incomingCallsReducer(state, incomingCallDismissed({channelID: call1.channelID}));
        state = incomingCallsReducer(state, incomingCallAnswered({channelID: call1.channelID, roomID: call1.roomID}));

        state = incomingCallsReducer(state, incomingCallReceived({...call1, rungAt: 6000, receivedAt: 9000}));

        expect(state.byChannelID[call1.channelID]).toMatchObject({rungAt: 6000, receivedAt: 9000, dismissed: false});
        expect(state.byChannelID[call1.channelID].answered).toBeUndefined();
    });

    it('dismissed — flips the dismissed flag to true', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallDismissed({channelID: call1.channelID}));
        expect(state.byChannelID[call1.channelID].dismissed).toBe(true);
    });

    it('dismissed — no-op when channel is absent', () => {
        const before = incomingCallsReducer(undefined, {type: '@@INIT'});
        const after = incomingCallsReducer(before, incomingCallDismissed({channelID: 'nonexistent'}));
        expect(after).toEqual(before);
        expect(after).toBe(before);
    });

    it('answered — marks the ring of that room only', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        expect(incomingCallsReducer(state, incomingCallAnswered({channelID: call1.channelID, roomID: 'an-older-room'}))).toBe(state);

        state = incomingCallsReducer(state, incomingCallAnswered({channelID: call1.channelID, roomID: call1.roomID}));
        expect(state.byChannelID[call1.channelID].answered).toBe(true);

        state = incomingCallsReducer(state, incomingCallReceived({...call1, rungAt: (call1.rungAt ?? 0) + 1, receivedAt: call1.receivedAt + 1}));
        expect(state.byChannelID[call1.channelID].answered).toBeUndefined();
    });

    it('cleared — removes the entry entirely', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallCleared({channelID: call1.channelID, roomID: call1.roomID}));
        expect(state.byChannelID[call1.channelID]).toBeUndefined();
    });

    it('cleared — keeps a newer call that replaced the cleared room in the channel', () => {
        const before = incomingCallsReducer(undefined, incomingCallReceived(call1));
        const after = incomingCallsReducer(before, incomingCallCleared({channelID: call1.channelID, roomID: 'an-older-room'}));
        expect(after).toBe(before);
    });

    it('cleared — no-op when channel is absent', () => {
        const before = incomingCallsReducer(undefined, {type: '@@INIT'});
        const after = incomingCallsReducer(before, incomingCallCleared({channelID: 'nonexistent', roomID: 'room'}));
        expect(after).toEqual(before);
        expect(after).toBe(before);
    });

    it('expired — drops rings past their freshness window and keeps the rest', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallReceived(call2));

        state = incomingCallsReducer(state, incomingCallsExpired({now: call1.receivedAt + INCOMING_CALL_FRESHNESS_MS}));

        expect(Object.keys(state.byChannelID)).toEqual([call2.channelID]);
    });

    it('expired — returns the same state when every ring is still fresh', () => {
        const before = incomingCallsReducer(undefined, incomingCallReceived(call1));
        expect(incomingCallsReducer(before, incomingCallsExpired({now: call1.receivedAt}))).toBe(before);
    });

    it('reset — empties the map', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallReceived(call2));
        expect(Object.keys(state.byChannelID)).toHaveLength(2);

        state = incomingCallsReducer(state, {type: 'opentalk/incoming_calls/reset'});
        expect(state).toEqual({byChannelID: {}});
    });

    it('gives every ring its own deadline from its arrival', () => {
        expect(incomingCallDeadline(call1)).toBe(call1.receivedAt + INCOMING_CALL_FRESHNESS_MS);
        expect(incomingCallDeadline(call2)).toBe(call2.receivedAt + INCOMING_CALL_FRESHNESS_MS);
    });
});
