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
            rungAt: call1.rungAt + 1,
            receivedAt: 9999,
        };
        state = incomingCallsReducer(state, incomingCallReceived(updatedCall));
        expect(state.byChannelID[call1.channelID].hostName).toBe('Alice Updated');
        expect(state.byChannelID[call1.channelID].receivedAt).toBe(9999);
        expect(state.byChannelID[call1.channelID].dismissed).toBe(false);
    });

    it('received — collapses a duplicate delivery of the same ring and keeps its state', () => {
        let state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        state = incomingCallsReducer(state, incomingCallDismissed({channelID: call1.channelID}));

        const duplicate = incomingCallsReducer(state, incomingCallReceived({
            ...call1,
            receivedAt: call1.receivedAt + 50,
            dismissed: false,
        }));
        expect(duplicate).toBe(state);
        expect(duplicate.byChannelID[call1.channelID]).toMatchObject({
            receivedAt: call1.receivedAt,
            dismissed: true,
        });

        let answered = incomingCallsReducer(undefined, incomingCallReceived(call1));
        answered = incomingCallsReducer(answered, incomingCallAnswered({channelID: call1.channelID, roomID: call1.roomID}));
        const duplicateAnswered = incomingCallsReducer(answered, incomingCallReceived(call1));
        expect(duplicateAnswered).toBe(answered);
        expect(duplicateAnswered.byChannelID[call1.channelID].answered).toBe(true);
    });

    it('received — replaces a ring whose rungAt changed', () => {
        const state = incomingCallsReducer(undefined, incomingCallReceived(call1));
        const rerung = incomingCallReceived({...call1, rungAt: call1.rungAt + 1, receivedAt: call1.receivedAt + 5000});

        const next = incomingCallsReducer(state, rerung);
        expect(next.byChannelID[call1.channelID].rungAt).toBe(call1.rungAt + 1);
        expect(next.byChannelID[call1.channelID].receivedAt).toBe(call1.receivedAt + 5000);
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

        state = incomingCallsReducer(state, incomingCallReceived({...call1, rungAt: call1.rungAt + 1, receivedAt: call1.receivedAt + 1}));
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
