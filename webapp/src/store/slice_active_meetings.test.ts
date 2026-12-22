import {
    activeMeetingsReducer,
    activeMeetingStarted,
    activeMeetingEnded,
    activeMeetingDismissed,
    activeMeetingSnapshot,
    type ActiveMeetingsState,
} from './slice_active_meetings';

const initial: ActiveMeetingsState = {byChannelID: {}, changes: {}};

const am1 = {
    channelID: 'ch1',
    roomID: 'room1',
    hostUserID: 'user1',
    hostName: 'Alice',
    postID: 'post1',
    receivedAt: 1000,
};

const am2 = {
    channelID: 'ch2',
    roomID: 'room2',
    hostUserID: 'user2',
    hostName: 'Bob',
    receivedAt: 2000,
};

function seeded(am = am1) {
    return activeMeetingsReducer(initial, activeMeetingStarted(am));
}

describe('activeMeetingsReducer', () => {
    it('starts with empty state', () => {
        const state = activeMeetingsReducer(undefined, {type: '@@INIT'});
        expect(state).toEqual({byChannelID: {}, changes: {}});
    });

    it('adds a meeting on STARTED', () => {
        const state = activeMeetingsReducer(initial, activeMeetingStarted(am1));
        const entry = state.byChannelID[am1.channelID];
        expect(entry).toEqual({...am1, dismissed: false});
        expect(state.changes[am1.channelID]).toBe(1);
    });

    it('replaces an existing meeting and clears dismissed on STARTED', () => {
        let state = seeded();
        state = activeMeetingsReducer(state, activeMeetingDismissed({channelID: am1.channelID}));
        expect(state.byChannelID[am1.channelID].dismissed).toBe(true);

        const fresh = {...am1, roomID: 'room1b', receivedAt: 9999};
        state = activeMeetingsReducer(state, activeMeetingStarted(fresh));
        const entry = state.byChannelID[am1.channelID];
        expect(entry.roomID).toBe('room1b');
        expect(entry.dismissed).toBe(false);
    });

    it('removes a meeting on ENDED', () => {
        let state = seeded();
        state = activeMeetingsReducer(state, activeMeetingEnded({channelID: am1.channelID, roomID: am1.roomID}));
        expect(state.byChannelID[am1.channelID]).toBeUndefined();
        expect(state.changes[am1.channelID]).toBe(2);
    });

    it('keeps a newer meeting when an older room of the channel ends', () => {
        const before = seeded();
        const after = activeMeetingsReducer(before, activeMeetingEnded({channelID: am1.channelID, roomID: 'an-older-room'}));
        expect(after).toBe(before);
    });

    it('sets dismissed flag on DISMISSED without removing', () => {
        let state = seeded();
        state = activeMeetingsReducer(state, activeMeetingDismissed({channelID: am1.channelID}));
        const entry = state.byChannelID[am1.channelID];
        expect(entry).toBeDefined();
        expect(entry.dismissed).toBe(true);
    });

    it('is a no-op when DISMISSED on absent channelID', () => {
        const state = activeMeetingsReducer(initial, activeMeetingDismissed({channelID: 'nonexistent'}));
        expect(state).toBe(initial);
    });

    it('handles multiple meetings independently', () => {
        let state = activeMeetingsReducer(initial, activeMeetingStarted(am1));
        state = activeMeetingsReducer(state, activeMeetingStarted(am2));
        state = activeMeetingsReducer(state, activeMeetingEnded({channelID: am1.channelID, roomID: am1.roomID}));
        expect(state.byChannelID[am1.channelID]).toBeUndefined();
        expect(state.byChannelID[am2.channelID]).toBeDefined();
        expect(state.changes).toEqual({ch1: 2, ch2: 1});
    });

    it('is a no-op when ENDED on absent channelID', () => {
        const state = activeMeetingsReducer(initial, activeMeetingEnded({channelID: 'nonexistent', roomID: 'room'}));
        expect(state).toBe(initial);
    });

    describe('SNAPSHOT', () => {
        it('seeds a meeting the websocket never announced, such as one for the host', () => {
            const state = activeMeetingsReducer(initial, activeMeetingSnapshot({
                channelID: am1.channelID,
                since: 0,
                meeting: {channelID: am1.channelID, roomID: am1.roomID, hostUserID: 'user1', hostName: 'Alice', postID: 'post1', receivedAt: 5000},
            }));

            expect(state.byChannelID[am1.channelID]).toEqual({...am1, receivedAt: 5000, dismissed: false});
        });

        it('removes a stale entry when the server reports no meeting', () => {
            const before = seeded();
            const after = activeMeetingsReducer(before, activeMeetingSnapshot({channelID: am1.channelID, since: 1, meeting: null}));

            expect(after.byChannelID[am1.channelID]).toBeUndefined();
        });

        it('is a no-op for an empty channel with no entry', () => {
            const state = activeMeetingsReducer(initial, activeMeetingSnapshot({channelID: 'nonexistent', since: 0, meeting: null}));
            expect(state).toBe(initial);
        });

        it('ignores a snapshot requested before a websocket event arrived', () => {
            const before = seeded();
            const after = activeMeetingsReducer(before, activeMeetingSnapshot({
                channelID: am1.channelID,
                since: 0,
                meeting: {channelID: am1.channelID, roomID: 'old-room', hostUserID: 'user1', hostName: 'Alice', receivedAt: 900},
            }));

            expect(after).toBe(before);
        });

        it('ignores a snapshot that would resurrect a meeting ended after the request', () => {
            const ended = activeMeetingsReducer(seeded(), activeMeetingEnded({channelID: am1.channelID, roomID: am1.roomID}));
            const after = activeMeetingsReducer(ended, activeMeetingSnapshot({
                channelID: am1.channelID,
                since: 1,
                meeting: {...am1},
            }));

            expect(after).toBe(ended);
        });

        it('keeps a dismissal across a re-seed of the same room', () => {
            let state = seeded();
            state = activeMeetingsReducer(state, activeMeetingDismissed({channelID: am1.channelID}));
            state = activeMeetingsReducer(state, activeMeetingSnapshot({
                channelID: am1.channelID,
                since: state.changes[am1.channelID],
                meeting: {...am1},
            }));

            expect(state.byChannelID[am1.channelID].dismissed).toBe(true);
        });

        it('clears a dismissal when the snapshot is for a newer room', () => {
            let state = seeded();
            state = activeMeetingsReducer(state, activeMeetingDismissed({channelID: am1.channelID}));
            state = activeMeetingsReducer(state, activeMeetingSnapshot({
                channelID: am1.channelID,
                since: state.changes[am1.channelID],
                meeting: {...am1, roomID: 'room1b'},
            }));

            expect(state.byChannelID[am1.channelID]).toEqual({...am1, roomID: 'room1b', dismissed: false});
        });
    });
});
