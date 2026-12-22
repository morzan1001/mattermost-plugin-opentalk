import {createStore} from 'redux';

import {clearOutgoingRing, leaveEndedMeetingFlow, resetSessionFlow, syncOutgoingRing, terminalCloseActions} from './session_flow';

import pluginReducer from '../store/reducer';
import {noticeSet} from '../store/slice_notice';
import {
    OUTGOING_CALL_RING_MS,
    connectStarted,
    connected,
    disconnected,
    participantsChanged,
    reconnectFailed,
} from '../store/slice_session';
import {PLUGIN_STATE_KEY, selectDirectCallOutcome, selectIsOutgoingCallRinging, selectKickedFrom, selectNotice, selectOutgoingCallRecipientNames, selectOutgoingRingDeadlineAt, selectSession} from '../util/selectors';

const KEY = PLUGIN_STATE_KEY;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Channel = Record<string, any>;

function makeStore(overrides: {channel?: Channel; session?: Record<string, unknown>; profiles?: Record<string, unknown>} = {}) {
    const channel = overrides.channel ?? {id: 'dm-1', type: 'D', name: 'u1__u2'};
    const entities = {
        users: {
            currentUserId: 'u1',
            profiles: overrides.profiles ?? {u1: {username: 'alice'}, u2: {username: 'bob', first_name: 'Bob', last_name: 'B'}},
        },
        channels: {currentChannelId: channel.id, channels: {[channel.id]: channel}},
    };
    let plugin = pluginReducer(undefined, {type: '@@INIT'});
    plugin = {...plugin, session: {...plugin.session, ...overrides.session}};
    return createStore(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (state: any = {entities, [KEY]: plugin}, action: {type: string; payload?: any}) => ({
            ...state,
            [KEY]: pluginReducer(state[KEY], action),
        }),
    );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sessionOf(store: any) {
    return selectSession(store.getState());
}

function connectedAlone(store: ReturnType<typeof makeStore>, channelID = 'dm-1', roomID = 'room-1') {
    store.dispatch(connectStarted({channelID, roomID}));
    store.dispatch(connected({participantCount: 1, joinedAt: Date.now(), isRoomOwner: true, isHost: true, localParticipantId: 'p1'}));
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    resetSessionFlow();
    jest.useRealTimers();
});

describe('outgoing DM/GM ringing', () => {
    it('rings the DM peer while the host is connected alone and stops after the ring window', () => {
        const store = makeStore();
        connectedAlone(store);

        syncOutgoingRing(store);

        expect(selectIsOutgoingCallRinging(store.getState())).toBe(true);
        expect(sessionOf(store).outgoingRingStartedAt).toBe(sessionOf(store).joinedAt);
        expect(selectOutgoingRingDeadlineAt(store.getState())).toBe((sessionOf(store).joinedAt ?? 0) + OUTGOING_CALL_RING_MS);
        expect(selectOutgoingCallRecipientNames(store.getState())).toEqual(['Bob B']);

        jest.advanceTimersByTime(OUTGOING_CALL_RING_MS);

        expect(selectIsOutgoingCallRinging(store.getState())).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('stops ringing as soon as a remote participant joins', () => {
        const store = makeStore();
        connectedAlone(store);
        syncOutgoingRing(store);

        store.dispatch(participantsChanged({participantCount: 2}));
        syncOutgoingRing(store);

        expect(selectIsOutgoingCallRinging(store.getState())).toBe(false);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('does not ring for a guest or for a channel call', () => {
        const dm = makeStore();
        dm.dispatch(connectStarted({channelID: 'dm-1', roomID: 'room-1'}));
        dm.dispatch(connected({participantCount: 1, joinedAt: Date.now(), isRoomOwner: false}));
        syncOutgoingRing(dm);
        expect(selectIsOutgoingCallRinging(dm.getState())).toBe(false);

        const channel = makeStore({channel: {id: 'dm-1', type: 'O', name: 'town'}});
        connectedAlone(channel);
        syncOutgoingRing(channel);
        expect(selectIsOutgoingCallRinging(channel.getState())).toBe(false);
    });

    it('names GM members or falls back to the channel display name', () => {
        const gm = makeStore({
            channel: {id: 'dm-1', type: 'G', display_name: ''},
            session: {channelID: 'dm-1'},
        });
        (gm.getState() as {entities: {channels: {membersInChannel: Record<string, unknown>}}}).entities.channels.membersInChannel = {
            'dm-1': {u1: {}, u2: {}, u3: {}},
        };
        const state = {
            ...gm.getState(),
            entities: {
                ...gm.getState().entities,
                users: {currentUserId: 'u1', profiles: {u1: {username: 'alice'}, u2: {username: 'bob'}, u3: {first_name: 'Cleo', last_name: 'C'}}},
            },
        };
        expect(selectOutgoingCallRecipientNames(state)).toEqual(['bob', 'Cleo C']);
        expect(selectOutgoingCallRecipientNames({entities: {channels: {channels: {'dm-1': {id: 'dm-1', type: 'G', display_name: 'Team'}}}}, [KEY]: {session: {channelID: 'dm-1'}}})).toEqual(['Team']);
        expect(selectOutgoingCallRecipientNames({})).toEqual([]);
    });

    it('clearOutgoingRing disarms a pending timeout', () => {
        const store = makeStore();
        connectedAlone(store);
        syncOutgoingRing(store);
        clearOutgoingRing();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('terminal close actions', () => {
    it('shows the ended notice once for a server-side end', () => {
        const store = makeStore();
        connectedAlone(store);

        const actions = terminalCloseActions(store, {reason: 'room_deleted', channelID: 'dm-1', roomID: 'room-1', initiatedEnd: false});

        expect(actions).toHaveLength(1);
        expect(actions[0]).toMatchObject({type: 'opentalk/notice/set', payload: {kind: 'info', message: 'The meeting has ended'}});
    });

    it('shows nothing for the end the local user initiated', () => {
        const store = makeStore();
        connectedAlone(store);

        const actions = terminalCloseActions(store, {reason: 'room_deleted', channelID: 'dm-1', roomID: 'room-1', initiatedEnd: true});

        expect(actions).toEqual([]);
    });

    it('records a kick next to the kicked notice', () => {
        const store = makeStore();
        connectedAlone(store);

        const actions = terminalCloseActions(store, {reason: 'kicked', channelID: 'dm-1', roomID: 'room-1', initiatedEnd: false});
        expect(actions.map((a) => a.type)).toEqual([
            'opentalk/session/kicked_from_room',
            'opentalk/notice/set',
        ]);

        // Teardown resets the session first, the kicked state lands after it.
        store.dispatch(disconnected());
        actions.forEach((a) => store.dispatch(a));

        expect(selectKickedFrom(store.getState())).toMatchObject({channelID: 'dm-1', roomID: 'room-1'});
        expect(selectNotice(store.getState()).kind).toBe('error');
    });
});

describe('meeting ended outcomes', () => {
    it('leaves the call and names the peer who declined', () => {
        const store = makeStore();
        connectedAlone(store);
        const leave = jest.fn(() => {
            store.dispatch(disconnected());
        });

        leaveEndedMeetingFlow(store, 'room-1', {outcome: 'declined', declinedUserIDs: ['u2']}, false, leave);

        expect(leave).toHaveBeenCalledTimes(1);
        expect(selectDirectCallOutcome(store.getState())).toEqual({
            channelID: 'dm-1',
            roomID: 'room-1',
            outcome: 'declined',
            declinedUserIDs: ['u2'],
        });
        expect(selectNotice(store.getState())).toMatchObject({kind: 'info', message: 'Bob B declined the call'});
    });

    it('names no answer when nobody declined', () => {
        const store = makeStore();
        connectedAlone(store);

        leaveEndedMeetingFlow(store, 'room-1', {outcome: 'no_answer'}, false, () => {
            store.dispatch(disconnected());
        });

        expect(selectDirectCallOutcome(store.getState())).toMatchObject({outcome: 'no_answer'});
        expect(selectNotice(store.getState())).toMatchObject({kind: 'info', message: 'No answer'});
    });

    it('still reports the outcome when the in-band close tore the call down first', () => {
        const store = makeStore();
        connectedAlone(store);
        terminalCloseActions(store, {reason: 'room_deleted', channelID: 'dm-1', roomID: 'room-1', initiatedEnd: false});
        store.dispatch(disconnected());
        const leave = jest.fn();

        leaveEndedMeetingFlow(store, 'room-1', {outcome: 'declined', declinedUserIDs: ['u2']}, false, leave);

        expect(leave).not.toHaveBeenCalled();
        expect(selectDirectCallOutcome(store.getState())?.outcome).toBe('declined');
        expect(selectNotice(store.getState()).message).toBe('Bob B declined the call');
    });

    it('ignores an outcome for a call that is not a DM/GM or had participants', () => {
        const channelStore = makeStore({channel: {id: 'dm-1', type: 'O', name: 'town'}});
        connectedAlone(channelStore);
        leaveEndedMeetingFlow(channelStore, 'room-1', {outcome: 'declined'}, false, () => {});
        expect(selectDirectCallOutcome(channelStore.getState())).toBeNull();
        expect(selectNotice(channelStore.getState()).message).toBeNull();

        const joinedStore = makeStore();
        connectedAlone(joinedStore);
        joinedStore.dispatch(participantsChanged({participantCount: 2}));
        leaveEndedMeetingFlow(joinedStore, 'room-1', {outcome: 'declined'}, false, () => {});
        expect(selectDirectCallOutcome(joinedStore.getState())).toBeNull();
    });

    it('leaves the user alone on their own end', () => {
        const store = makeStore();
        connectedAlone(store);
        const leave = jest.fn();

        leaveEndedMeetingFlow(store, 'room-1', {outcome: 'declined'}, true, leave);

        expect(leave).not.toHaveBeenCalled();
        expect(selectDirectCallOutcome(store.getState())).toBeNull();
    });

    it('clears a give-up retry offer when its meeting ends', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'dm-1', roomID: 'room-1', reason: 'attempts_exhausted'}));
        store.dispatch(noticeSet({kind: 'error', message: 'Could not restore the call connection', action: 'rejoin'}));

        leaveEndedMeetingFlow(store, 'room-1', undefined, false, jest.fn());

        expect(sessionOf(store).reconnectFailed).toBeUndefined();
        expect(selectNotice(store.getState()).message).toBeNull();
    });

    it('keeps a retry offer when another room ends', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'dm-1', roomID: 'room-1', reason: 'too_many_drops'}));

        leaveEndedMeetingFlow(store, 'room-2', undefined, false, jest.fn());

        expect(sessionOf(store).reconnectFailed?.roomID).toBe('room-1');
    });
});
