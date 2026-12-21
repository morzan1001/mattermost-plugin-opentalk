import {participantRemoved} from './slice_participants';
import {
    sessionReducer,
    connectStarted,
    connected,
    participantsChanged,
    disconnected,
    connectError,
    setMicEnabled,
    setCamEnabled,
    setScreenShareEnabled,
    setScreenSharePermitted,
    setLivekitConnected,
    setExpanded,
    setMinimized,
    setRaiseHandsEnabled,
    setIsHost,
    setPinnedParticipant,
    setReconnectAttempt,
    setAudioBlocked,
    waitingForAdmission,
} from './slice_session';

describe('sessionReducer', () => {
    it('starts idle', () => {
        expect(sessionReducer(undefined, {type: '@@INIT'})).toEqual({
            status: 'idle',
            participantCount: 0,
            micEnabled: false,
            isHost: false,
            isRoomOwner: false,
            camEnabled: false,
            screenShareEnabled: false,
            livekitConnected: false,
            screenSharePermitted: false,
            expanded: false,
            minimized: false,
            joinedAt: undefined,
            localParticipantId: undefined,
            raiseHandsEnabled: false,
            reconnectAttempt: 0,
            audioBlocked: false,
        });
    });

    it('reflects connectStarted', () => {
        const next = sessionReducer(undefined, connectStarted({channelID: 'ch', roomID: 'r'}));
        expect(next).toEqual({
            status: 'connecting',
            channelID: 'ch',
            roomID: 'r',
            participantCount: 0,
            micEnabled: false,
            isHost: false,
            isRoomOwner: false,
            camEnabled: false,
            screenShareEnabled: false,
            livekitConnected: false,
            screenSharePermitted: false,
            expanded: false,
            minimized: false,
            joinedAt: undefined,
            localParticipantId: undefined,
            raiseHandsEnabled: false,
            reconnectAttempt: 0,
            audioBlocked: false,
        });
    });

    it('reflects connected and clears error', () => {
        const next = sessionReducer(
            {
                status: 'connecting',
                channelID: 'c',
                roomID: 'r',
                participantCount: 0,
                error: 'old',
                micEnabled: false,
                isHost: false,
                isRoomOwner: false,
                camEnabled: false,
                screenShareEnabled: false,
                livekitConnected: false,
                screenSharePermitted: false,
                expanded: false,
                minimized: false,
                raiseHandsEnabled: true,
                reconnectAttempt: 2,
                audioBlocked: false,
            },
            connected({participantCount: 3, joinedAt: 1234}),
        );
        expect(next.status).toBe('connected');
        expect(next.participantCount).toBe(3);
        expect(next.reconnectAttempt).toBe(0);
        expect(next.error).toBeUndefined();
        expect(next.joinedAt).toBe(1234);
    });

    it('reflects participantsChanged', () => {
        const next = sessionReducer(
            {
                status: 'connected',
                channelID: 'c',
                roomID: 'r',
                participantCount: 3,
                micEnabled: false,
                isHost: false,
                isRoomOwner: false,
                camEnabled: false,
                screenShareEnabled: false,
                livekitConnected: false,
                screenSharePermitted: false,
                expanded: false,
                minimized: false,
                raiseHandsEnabled: true,
                reconnectAttempt: 0,
                audioBlocked: false,
            },
            participantsChanged({participantCount: 4}),
        );
        expect(next.participantCount).toBe(4);
    });

    it('reflects disconnected', () => {
        const next = sessionReducer(
            {
                status: 'connected',
                channelID: 'c',
                roomID: 'r',
                participantCount: 3,
                micEnabled: true,
                isHost: false,
                isRoomOwner: true,
                camEnabled: true,
                screenShareEnabled: true,
                livekitConnected: true,
                screenSharePermitted: true,
                expanded: true,
                minimized: true,
                joinedAt: 12345,
                raiseHandsEnabled: true,
                reconnectAttempt: 3,
                audioBlocked: false,
            },
            disconnected(),
        );
        expect(next).toEqual({
            status: 'idle',
            participantCount: 0,
            micEnabled: false,
            isHost: false,
            isRoomOwner: false,
            camEnabled: false,
            screenShareEnabled: false,
            livekitConnected: false,
            screenSharePermitted: false,
            expanded: false,
            minimized: false,
            joinedAt: undefined,
            localParticipantId: undefined,
            raiseHandsEnabled: false,

            // The banner must survive per-attempt teardowns mid-rejoin.
            reconnectAttempt: 3,
            audioBlocked: false,
        });
    });

    it('reflects connectError back to idle with error', () => {
        const next = sessionReducer(
            {
                status: 'connecting',
                channelID: 'c',
                roomID: 'r',
                participantCount: 0,
                micEnabled: false,
                isHost: false,
                isRoomOwner: false,
                camEnabled: false,
                screenShareEnabled: false,
                livekitConnected: false,
                screenSharePermitted: false,
                expanded: true,
                minimized: false,
                joinedAt: 99999,
                raiseHandsEnabled: true,
                reconnectAttempt: 1,
                audioBlocked: false,
            },
            connectError({error: 'boom'}),
        );
        expect(next.status).toBe('idle');
        expect(next.error).toBe('boom');
        expect(next.expanded).toBe(false);
        expect(next.minimized).toBe(false);
        expect(next.joinedAt).toBeUndefined();
        expect(next.reconnectAttempt).toBe(1);
    });

    it('toggles micEnabled', () => {
        let s = sessionReducer(undefined, setMicEnabled(true));
        expect(s.micEnabled).toBe(true);
        s = sessionReducer(s, setMicEnabled(false));
        expect(s.micEnabled).toBe(false);
    });

    it('toggles camEnabled', () => {
        let s = sessionReducer(undefined, setCamEnabled(true));
        expect(s.camEnabled).toBe(true);
        s = sessionReducer(s, setCamEnabled(false));
        expect(s.camEnabled).toBe(false);
    });

    it('reflects setScreenShareEnabled', () => {
        let s = sessionReducer(undefined, setScreenShareEnabled(true));
        expect(s.screenShareEnabled).toBe(true);
        s = sessionReducer(s, setScreenShareEnabled(false));
        expect(s.screenShareEnabled).toBe(false);
    });

    it('toggles livekitConnected', () => {
        let s = sessionReducer(undefined, setLivekitConnected(true));
        expect(s.livekitConnected).toBe(true);
        s = sessionReducer(s, setLivekitConnected(false));
        expect(s.livekitConnected).toBe(false);
    });

    it('toggles screenSharePermitted', () => {
        let s = sessionReducer(undefined, setScreenSharePermitted(true));
        expect(s.screenSharePermitted).toBe(true);
        s = sessionReducer(s, setScreenSharePermitted(false));
        expect(s.screenSharePermitted).toBe(false);
    });

    it('connected takes the room raise-hands state from the payload', () => {
        expect(sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1, raiseHandsEnabled: true})).raiseHandsEnabled).toBe(true);
        expect(sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1})).raiseHandsEnabled).toBe(false);
    });

    it('waitingForAdmission keeps the session and collapses the expanded view', () => {
        const joined = sessionReducer(sessionReducer(undefined, connectStarted({channelID: 'ch', roomID: 'r'})), connected({participantCount: 2, joinedAt: 1}));
        const next = sessionReducer({...joined, expanded: true}, waitingForAdmission());
        expect(next).toMatchObject({status: 'waiting', channelID: 'ch', roomID: 'r', expanded: false});
    });

    it('setExpanded sets expanded field', () => {
        let s = sessionReducer(undefined, setExpanded(true));
        expect(s.expanded).toBe(true);
        s = sessionReducer(s, setExpanded(false));
        expect(s.expanded).toBe(false);
    });

    it('setMinimized sets minimized field', () => {
        let s = sessionReducer(undefined, setMinimized(true));
        expect(s.minimized).toBe(true);
        s = sessionReducer(s, setMinimized(false));
        expect(s.minimized).toBe(false);
    });

    it('setRaiseHandsEnabled toggles raiseHandsEnabled', () => {
        let s = sessionReducer(undefined, setRaiseHandsEnabled(false));
        expect(s.raiseHandsEnabled).toBe(false);
        s = sessionReducer(s, setRaiseHandsEnabled(true));
        expect(s.raiseHandsEnabled).toBe(true);
    });

    it('setIsHost toggles isHost', () => {
        let s = sessionReducer(undefined, setIsHost(true));
        expect(s.isHost).toBe(true);
        s = sessionReducer(s, setIsHost(false));
        expect(s.isHost).toBe(false);
    });

    it('connected sets isRoomOwner from the payload', () => {
        expect(sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1, isRoomOwner: true})).isRoomOwner).toBe(true);
        expect(sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1, isRoomOwner: false})).isRoomOwner).toBe(false);
        expect(sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1})).isRoomOwner).toBe(false);
    });

    it('setIsHost does not touch isRoomOwner (mid-call moderator promotion)', () => {
        const owned = sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1, isHost: true, isRoomOwner: true}));
        expect(sessionReducer(owned, setIsHost(false)).isRoomOwner).toBe(true);

        const guest = sessionReducer(undefined, connected({participantCount: 1, joinedAt: 1, isHost: false, isRoomOwner: false}));
        expect(sessionReducer(guest, setIsHost(true)).isRoomOwner).toBe(false);
    });

    it('setPinnedParticipant stores and clears the pinned id', () => {
        const pinned = sessionReducer(undefined, setPinnedParticipant('p1'));
        expect(pinned.pinnedParticipantId).toBe('p1');
        expect(sessionReducer(pinned, setPinnedParticipant(null)).pinnedParticipantId).toBeUndefined();
    });

    it('clears the pin when the pinned participant is removed', () => {
        const pinned = sessionReducer(undefined, setPinnedParticipant('p1'));
        const after = sessionReducer(pinned, participantRemoved({id: 'p1'}));
        expect(after.pinnedParticipantId).toBeUndefined();
    });

    it('keeps the pin when a different participant is removed', () => {
        const pinned = sessionReducer(undefined, setPinnedParticipant('p1'));
        expect(sessionReducer(pinned, participantRemoved({id: 'p2'})).pinnedParticipantId).toBe('p1');
    });

    it('clears the pin on disconnect', () => {
        const pinned = sessionReducer(undefined, setPinnedParticipant('p1'));
        expect(sessionReducer(pinned, disconnected()).pinnedParticipantId).toBeUndefined();
    });

    it('setReconnectAttempt stores and resets the attempt number', () => {
        const s = sessionReducer(undefined, setReconnectAttempt(2));
        expect(s.reconnectAttempt).toBe(2);
        expect(sessionReducer(s, setReconnectAttempt(0)).reconnectAttempt).toBe(0);
    });

    it('connectStarted preserves a running rejoin attempt', () => {
        const retrying = sessionReducer(undefined, setReconnectAttempt(3));
        const next = sessionReducer(retrying, connectStarted({channelID: 'ch', roomID: 'r'}));
        expect(next.status).toBe('connecting');
        expect(next.reconnectAttempt).toBe(3);
    });

    it('forgets blocked audio when the session ends, so the next call does not inherit the prompt', () => {
        let state = sessionReducer(undefined, connectStarted({channelID: 'c', roomID: 'r'}));
        state = sessionReducer(state, connected({participantCount: 1, joinedAt: 1}));
        state = sessionReducer(state, setAudioBlocked(true));
        expect(state.audioBlocked).toBe(true);

        state = sessionReducer(state, disconnected());

        expect(state.audioBlocked).toBe(false);
    });

    it('applies the view a rejoin hands over', () => {
        const state = sessionReducer(
            sessionReducer(undefined, connectStarted({channelID: 'c', roomID: 'r'})),
            connected({participantCount: 2, joinedAt: 1, view: {expanded: true, minimized: false, pinnedParticipantId: 'p1'}}),
        );

        expect(state).toMatchObject({status: 'connected', expanded: true, minimized: false, pinnedParticipantId: 'p1', joinedAt: 1});
    });
});
