import {
    selectSessionStatus,
    selectIsHost,
    selectIsRoomOwner,
    selectLocalParticipantId,
    selectIsExpanded,
    selectIsMinimized,
    selectCurrentDisplayName,
    selectPinnedParticipantId,
    selectScreenSharerId,
    selectCurrentChannelType,
    selectSessionChannelDisplayName,
    selectSessionChannelType,
    selectCurrentUserId,
    selectCurrentUserLocale,
    selectOAuthConnection,
    selectMicBlockedByConsent,
    selectVideoBlockedByConsent,
    selectWaitingParticipants,
    selectChannel,
    selectChannelCallBlock,
    selectCurrentChannelCallBlock,
    selectCurrentChannelActiveMeeting,
    selectActiveMeetingChanges,
    selectCallEntry,
    selectRingingCalls,
    selectRingingCallStack,
    selectRingingCall,
    selectReconnect,
    selectReconnectFailed,
    selectKickedFromRoom,
    selectUserDisplayName,
    selectOutgoingCallRecipientNames,
    selectDirectCallOutcome,
    PLUGIN_STATE_KEY,
} from './selectors';

import {INCOMING_CALL_FRESHNESS_MS} from '../store/slice_incoming_calls';

const KEY = PLUGIN_STATE_KEY;

// Helper: build a minimal state object with the plugin slice populated.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withSession(session: Record<string, any>) {
    return {[KEY]: {session}};
}

describe('PLUGIN_STATE_KEY', () => {
    it('equals the expected plugin identifier', () => {
        expect(KEY).toBe('plugins-com.github.morzan1001.mattermost-plugin-opentalk');
    });
});

describe('selectSessionStatus', () => {
    it('returns the session status when present', () => {
        expect(selectSessionStatus(withSession({status: 'connected'}))).toBe('connected');
    });

    it('returns "idle" when status is absent', () => {
        expect(selectSessionStatus(withSession({}))).toBe('idle');
    });

    it('returns "idle" for null / undefined state', () => {
        expect(selectSessionStatus(null)).toBe('idle');
        expect(selectSessionStatus(undefined)).toBe('idle');
    });

    it('returns "idle" for a completely empty object', () => {
        expect(selectSessionStatus({})).toBe('idle');
    });
});

describe('selectIsHost', () => {
    it('returns true when isHost is true', () => {
        expect(selectIsHost(withSession({isHost: true}))).toBe(true);
    });

    it('returns false when isHost is false', () => {
        expect(selectIsHost(withSession({isHost: false}))).toBe(false);
    });

    it('returns false when isHost is absent', () => {
        expect(selectIsHost(withSession({}))).toBe(false);
    });

    it('returns false for null state', () => {
        expect(selectIsHost(null)).toBe(false);
    });
});

describe('selectIsRoomOwner', () => {
    it('returns true when isRoomOwner is true', () => {
        expect(selectIsRoomOwner(withSession({isRoomOwner: true}))).toBe(true);
    });

    it('returns false when isRoomOwner is false', () => {
        expect(selectIsRoomOwner(withSession({isRoomOwner: false}))).toBe(false);
    });

    it('returns false when isRoomOwner is absent (moderator promoted mid-call, not the owner)', () => {
        expect(selectIsRoomOwner(withSession({isHost: true}))).toBe(false);
    });

    it('returns false for null state', () => {
        expect(selectIsRoomOwner(null)).toBe(false);
    });
});

describe('selectLocalParticipantId', () => {
    it('returns the localParticipantId when present', () => {
        expect(selectLocalParticipantId(withSession({localParticipantId: 'p-42'}))).toBe('p-42');
    });

    it('returns undefined when localParticipantId is absent', () => {
        expect(selectLocalParticipantId(withSession({}))).toBeUndefined();
    });

    it('returns undefined for null state', () => {
        expect(selectLocalParticipantId(null)).toBeUndefined();
    });
});

describe('selectPinnedParticipantId', () => {
    it('selectPinnedParticipantId reads the pinned id', () => {
        expect(selectPinnedParticipantId({[PLUGIN_STATE_KEY]: {session: {pinnedParticipantId: 'p1'}}})).toBe('p1');
        expect(selectPinnedParticipantId({})).toBeUndefined();
    });
});

describe('selectScreenSharerId', () => {
    it('selectScreenSharerId finds the participant with a screen track', () => {
        const state = {[PLUGIN_STATE_KEY]: {
            participants: {byId: {p1: {id: 'p1'}, p2: {id: 'p2'}}, order: ['p1', 'p2']},
            tracks: {perParticipant: {p2: {screenTrackId: 's1'}}},
        }};
        expect(selectScreenSharerId(state)).toBe('p2');
        expect(selectScreenSharerId({})).toBeUndefined();
    });
});

describe('channel selectors', () => {
    const state = {
        entities: {channels: {currentChannelId: 'c2', channels: {c1: {type: 'O', display_name: 'Team'}, c2: {type: 'D', display_name: 'alice'}}}},
        [PLUGIN_STATE_KEY]: {session: {channelID: 'c1'}},
    };

    it('read the channel of the session', () => {
        expect(selectSessionChannelType(state)).toBe('O');
        expect(selectSessionChannelDisplayName(state)).toBe('Team');
        expect(selectSessionChannelType({})).toBeUndefined();
    });

    it('read the channel Mattermost shows', () => {
        expect(selectCurrentChannelType(state)).toBe('D');
        expect(selectCurrentChannelType({})).toBeUndefined();
    });
});

describe('selectOAuthConnection', () => {
    it('reads the connection and treats a missing slice as unknown', () => {
        expect(selectOAuthConnection({[PLUGIN_STATE_KEY]: {oauth: {connection: 'connected'}}})).toBe('connected');
        expect(selectOAuthConnection({[PLUGIN_STATE_KEY]: {oauth: {connection: 'disconnected'}}})).toBe('disconnected');
        expect(selectOAuthConnection({})).toBe('unknown');
    });
});

describe('selectCurrentUserId', () => {
    it('reads the Mattermost current user id', () => {
        expect(selectCurrentUserId({entities: {users: {currentUserId: 'u1'}}})).toBe('u1');
        expect(selectCurrentUserId({})).toBeUndefined();
    });
});

describe('selectCurrentUserLocale', () => {
    it("reads the current user's profile locale", () => {
        const state = {entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'de'}, u2: {locale: 'fr'}}}}};
        expect(selectCurrentUserLocale(state)).toBe('de');
    });

    it('returns undefined without a current user or profile', () => {
        expect(selectCurrentUserLocale({entities: {users: {profiles: {u1: {locale: 'de'}}}}})).toBeUndefined();
        expect(selectCurrentUserLocale({entities: {users: {currentUserId: 'u1', profiles: {}}}})).toBeUndefined();
        expect(selectCurrentUserLocale(null)).toBeUndefined();
    });
});

describe('selectIsExpanded', () => {
    it('returns true when expanded is true', () => {
        expect(selectIsExpanded(withSession({expanded: true}))).toBe(true);
    });

    it('returns false when expanded is false', () => {
        expect(selectIsExpanded(withSession({expanded: false}))).toBe(false);
    });

    it('returns false when expanded is absent', () => {
        expect(selectIsExpanded(withSession({}))).toBe(false);
    });

    it('returns false for null state', () => {
        expect(selectIsExpanded(null)).toBe(false);
    });
});

describe('selectIsMinimized', () => {
    it('returns true when minimized is true', () => {
        expect(selectIsMinimized(withSession({minimized: true}))).toBe(true);
    });

    it('returns false when minimized is false', () => {
        expect(selectIsMinimized(withSession({minimized: false}))).toBe(false);
    });

    it('returns false when minimized is absent', () => {
        expect(selectIsMinimized(withSession({}))).toBe(false);
    });

    it('returns false for null state', () => {
        expect(selectIsMinimized(null)).toBe(false);
    });
});

describe('selectCurrentDisplayName (re-export from display_name)', () => {
    it('returns nickname when set', () => {
        const state = {
            entities: {users: {currentUserId: 'u1', profiles: {u1: {nickname: 'Nicki', first_name: 'First', last_name: 'Last', username: 'user1'}}}},
        };
        expect(selectCurrentDisplayName(state)).toBe('Nicki');
    });

    it('returns first+last when nickname is empty', () => {
        const state = {
            entities: {users: {currentUserId: 'u1', profiles: {u1: {nickname: '', first_name: 'Alice', last_name: 'Smith', username: 'asmith'}}}},
        };
        expect(selectCurrentDisplayName(state)).toBe('Alice Smith');
    });

    it('returns username when nickname and name are both empty', () => {
        const state = {
            entities: {users: {currentUserId: 'u1', profiles: {u1: {nickname: '', first_name: '', last_name: '', username: 'jdoe'}}}},
        };
        expect(selectCurrentDisplayName(state)).toBe('jdoe');
    });

    it('returns empty string when no currentUserId', () => {
        const state = {entities: {users: {currentUserId: undefined, profiles: {}}}};
        expect(selectCurrentDisplayName(state)).toBe('');
    });

    it('returns empty string for null state', () => {
        expect(selectCurrentDisplayName(null)).toBe('');
    });
});

describe('consent media blocks', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const withConsent = (consent: Record<string, any>) => ({[KEY]: {consent}});

    it('blocks nothing without a consent slice (controller 0.35)', () => {
        expect(selectMicBlockedByConsent({})).toBe(false);
        expect(selectVideoBlockedByConsent({})).toBe(false);
    });

    it('blocks only the mic for audio-only features', () => {
        const state = withConsent({features: [{feature: 'live_subtitles'}], given: false});
        expect(selectMicBlockedByConsent(state)).toBe(true);
        expect(selectVideoBlockedByConsent(state)).toBe(false);
    });

    it('blocks mic and video while a recording waits for consent', () => {
        const state = withConsent({features: [{feature: 'recording'}], given: false});
        expect(selectMicBlockedByConsent(state)).toBe(true);
        expect(selectVideoBlockedByConsent(state)).toBe(true);
    });

    it('lifts every block once consent is given', () => {
        const state = withConsent({features: [{feature: 'recording'}], given: true});
        expect(selectMicBlockedByConsent(state)).toBe(false);
        expect(selectVideoBlockedByConsent(state)).toBe(false);
    });
});

describe('selectWaitingParticipants', () => {
    it('returns the waiting list or an empty list', () => {
        expect(selectWaitingParticipants({})).toEqual([]);
        expect(selectWaitingParticipants({[KEY]: {waitingRoom: {participants: [{id: 'g1', displayName: 'G'}]}}})).toHaveLength(1);
    });
});

describe('channel call block reasons', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function channelState(channel: Record<string, any>, extra: Record<string, any> = {}) {
        return {
            entities: {
                users: {
                    currentUserId: 'u1',
                    profiles: {u1: {username: 'alice'}, u2: {username: 'bob', ...extra.u2}},
                },
                channels: {currentChannelId: channel.id, channels: {[channel.id]: channel}},
            },
            [KEY]: {session: {status: 'idle', ...extra.session}},
        };
    }

    it('finds the channel entity by id and the current one', () => {
        const state = channelState({id: 'ch-1', type: 'O', display_name: 'Town'});
        expect(selectChannel(state, 'ch-1')?.display_name).toBe('Town');
        expect(selectChannel(state, 'missing')).toBeUndefined();
        expect(selectCurrentChannelCallBlock(state)).toBeNull();
    });

    it('blocks an archived channel', () => {
        expect(selectChannelCallBlock(channelState({id: 'ch-1', type: 'O', delete_at: 5}), 'ch-1')).toBe('archived');
    });

    it('blocks a DM whose other user is deactivated', () => {
        const state = channelState({id: 'dm-1', type: 'D', name: 'u1__u2'}, {u2: {delete_at: 3}});
        expect(selectChannelCallBlock(state, 'dm-1')).toBe('deactivated_dm');
        expect(selectChannelCallBlock(channelState({id: 'dm-1', type: 'D', name: 'u1__u2'}), 'dm-1')).toBeNull();
    });

    it('does not treat an open channel with two words in its name as a DM', () => {
        const state = channelState({id: 'ch-1', type: 'O', name: 'u1__u2'}, {u2: {delete_at: 3}});
        expect(selectChannelCallBlock(state, 'ch-1')).toBeNull();
    });

    it('blocks only the connected call of that channel', () => {
        expect(selectChannelCallBlock(channelState({id: 'ch-1', type: 'O'}, {session: {status: 'connected', channelID: 'ch-1'}}), 'ch-1')).toBe('in_call');
        expect(selectChannelCallBlock(channelState({id: 'ch-1', type: 'O'}, {session: {status: 'connected', channelID: 'ch-2'}}), 'ch-1')).toBeNull();
        expect(selectChannelCallBlock(channelState({id: 'ch-1', type: 'O'}, {session: {status: 'connecting', channelID: 'ch-1'}}), 'ch-1')).toBeNull();
    });
});

describe('active meetings and call entry selectors', () => {
    it("reads the current channel's active meeting and its change count", () => {
        const state = {
            entities: {channels: {currentChannelId: 'ch-1'}},
            [KEY]: {
                activeMeetings: {
                    byChannelID: {'ch-1': {channelID: 'ch-1', roomID: 'room-1', hostUserID: 'h', hostName: 'Bob', receivedAt: 1}},
                    changes: {'ch-1': 2},
                },
            },
        };
        expect(selectCurrentChannelActiveMeeting(state)?.roomID).toBe('room-1');
        expect(selectActiveMeetingChanges(state, 'ch-1')).toBe(2);
        expect(selectActiveMeetingChanges(state, 'ch-2')).toBe(0);
        expect(selectCurrentChannelActiveMeeting({})).toBeUndefined();
    });

    it('reads the pending header call entry', () => {
        expect(selectCallEntry({[KEY]: {callButton: {pending: {channelID: 'ch-1', joining: true}}}})).toEqual({channelID: 'ch-1', joining: true});
        expect(selectCallEntry({})).toBeUndefined();
    });
});

describe('ringing call stack', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function ringState(calls: Array<Record<string, any>>) {
        return {[KEY]: {incomingCalls: {byChannelID: Object.fromEntries(calls.map((c) => [c.channelID, c]))}}};
    }
    const ring = (channelID: string, receivedAt: number, extra: Record<string, unknown> = {}) => ({
        channelID, roomID: `room-${channelID}`, hostUserID: 'host', hostName: channelID, receivedAt, ...extra,
    });

    it('orders ringing calls newest first and condenses older ones behind the full card', () => {
        const state = ringState([ring('ch-old', 1000), ring('ch-new', 5000), ring('ch-mid', 3000)]);

        const stack = selectRingingCallStack(state);
        expect(stack.map((entry) => entry.call.channelID)).toEqual(['ch-new', 'ch-mid', 'ch-old']);
        expect(stack.map((entry) => entry.condensed)).toEqual([false, true, true]);
        expect(stack.map((entry) => entry.deadlineAt)).toEqual([
            5000 + INCOMING_CALL_FRESHNESS_MS,
            3000 + INCOMING_CALL_FRESHNESS_MS,
            1000 + INCOMING_CALL_FRESHNESS_MS,
        ]);
        expect(selectRingingCall(state)?.channelID).toBe('ch-new');
        expect(selectRingingCalls(state).map((c) => c.channelID)).toEqual(['ch-new', 'ch-mid', 'ch-old']);
    });

    it('skips dismissed calls so the next ring surfaces immediately', () => {
        const state = ringState([
            ring('ch-old', 1000),
            ring('ch-new', 5000, {dismissed: true}),
        ]);

        expect(selectRingingCall(state)?.channelID).toBe('ch-old');
        expect(selectRingingCallStack(state)).toHaveLength(1);
    });

    it('treats a later arrival in the same millisecond as newer', () => {
        const state = ringState([ring('ch-first', 2000), ring('ch-second', 2000)]);
        expect(selectRingingCall(state)?.channelID).toBe('ch-second');
    });

    it('returns an empty stack without rings', () => {
        expect(selectRingingCallStack({})).toEqual([]);
        expect(selectRingingCall({})).toBeNull();
    });

    it('keeps the stack reference while the ringing calls are unchanged', () => {
        const state = ringState([ring('ch-1', 1000)]);
        const first = selectRingingCallStack(state);
        expect(selectRingingCallStack({...state, unrelated: {}})).toBe(first);

        const changed = selectRingingCallStack(ringState([ring('ch-1', 2000)]));
        expect(changed).not.toBe(first);
        expect(selectRingingCallStack({})).toBe(selectRingingCallStack({}));
    });

    it('keeps a stable stack per store while two stores alternate', () => {
        const storeA = ringState([ring('ch-a', 1000)]);
        const storeB = ringState([ring('ch-b', 2000)]);
        const firstA = selectRingingCallStack(storeA);
        const firstB = selectRingingCallStack(storeB);

        expect(selectRingingCallStack(storeA)).toBe(firstA);
        expect(selectRingingCallStack(storeB)).toBe(firstB);
        expect(firstA).not.toBe(firstB);
    });
});

describe('reconnect state', () => {
    it('exposes the attempt, retry deadline and attempt limit while reconnecting', () => {
        const state = withSession({status: 'reconnecting', reconnectAttempt: 2, reconnectRetryAt: 5000});
        expect(selectReconnect(state)).toEqual({active: true, attempt: 2, maxAttempts: 5, retryAt: 5000});
    });

    it('is inactive when the session is not reconnecting', () => {
        expect(selectReconnect(withSession({status: 'idle', reconnectAttempt: 0}))).toEqual({
            active: false, attempt: 0, maxAttempts: 5, retryAt: undefined,
        });
        expect(selectReconnect({}).active).toBe(false);
    });

    it('reads the give-up retry offer', () => {
        const failed = {channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'};
        expect(selectReconnectFailed({[KEY]: {session: {reconnectFailed: failed}}})).toEqual(failed);
        expect(selectReconnectFailed({})).toBeNull();
    });
});

describe('kick and direct-call selectors', () => {
    it('matches a kick only to the meeting it came from', () => {
        const kicked = {channelID: 'ch-1', roomID: 'room-1', at: 100};
        const state = {[KEY]: {session: {kickedFrom: kicked}}};
        expect(selectKickedFromRoom(state, 'ch-1', 'room-1')).toEqual(kicked);
        expect(selectKickedFromRoom(state, 'ch-1', 'room-2')).toBeNull();
        expect(selectKickedFromRoom({}, 'ch-1', 'room-1')).toBeNull();
    });

    it('resolves user display names', () => {
        const state = {entities: {users: {profiles: {u1: {nickname: 'Nick', username: 'a'}, u2: {first_name: 'Bob', last_name: 'B', username: 'b'}, u3: {username: 'c'}}}}};
        expect(selectUserDisplayName(state, 'u1')).toBe('Nick');
        expect(selectUserDisplayName(state, 'u2')).toBe('Bob B');
        expect(selectUserDisplayName(state, 'u3')).toBe('c');
        expect(selectUserDisplayName(state, 'missing')).toBeUndefined();
    });

    it('names the other DM peer and reads the stored outcome', () => {
        const state = {
            entities: {
                users: {currentUserId: 'u1', profiles: {u1: {username: 'alice'}, u2: {username: 'bob'}}},
                channels: {channels: {'dm-1': {id: 'dm-1', type: 'D', name: 'u1__u2'}}},
            },
            [KEY]: {session: {channelID: 'dm-1', directCallOutcome: {channelID: 'dm-1', roomID: 'room-1', outcome: 'no_answer'}}},
        };
        expect(selectOutgoingCallRecipientNames(state)).toEqual(['bob']);
        expect(selectDirectCallOutcome(state)).toEqual({channelID: 'dm-1', roomID: 'room-1', outcome: 'no_answer'});
        expect(selectDirectCallOutcome({})).toBeNull();
    });
});
