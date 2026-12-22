import {participantRemoved} from './slice_participants';
import {
    sessionReducer,
    connectStarted,
    connected,
    participantsChanged,
    disconnected,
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
    reconnecting,
    reconnectScheduled,
    rejoinStopped,
    reconnectFailed,
    reconnectFailureCleared,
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

    it('reflects connected', () => {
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
                reconnectRetryAt: 999,
                reconnectFailed: {channelID: 'c', roomID: 'r', reason: 'too_many_drops'},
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
            reconnectAttempt: 0,
            audioBlocked: false,
        });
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

    it('connectStarted starts a fresh session even after a reconnect attempt', () => {
        const retrying = sessionReducer(undefined, reconnectScheduled({attempt: 3, retryAt: 1000}));
        const next = sessionReducer(retrying, connectStarted({channelID: 'ch', roomID: 'r'}));
        expect(next.status).toBe('connecting');
        expect(next.reconnectAttempt).toBe(0);
        expect(next.reconnectRetryAt).toBeUndefined();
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

    describe('rejoining', () => {
        function connectedState() {
            let state = sessionReducer(undefined, connectStarted({channelID: 'c', roomID: 'r'}));
            state = sessionReducer(state, connected({
                participantCount: 3,
                joinedAt: 12345,
                isHost: true,
                isRoomOwner: true,
                localParticipantId: 'p1',
                raiseHandsEnabled: true,
                view: {expanded: true, minimized: false, pinnedParticipantId: 'p2'},
            }));
            return sessionReducer(state, setMicEnabled(true));
        }

        it('reconnecting keeps the call, timer and view but drops live media state', () => {
            const state = sessionReducer(connectedState(), reconnecting());

            expect(state).toMatchObject({
                status: 'reconnecting',
                channelID: 'c',
                roomID: 'r',
                joinedAt: 12345,
                participantCount: 3,
                isHost: true,
                isRoomOwner: true,
                raiseHandsEnabled: true,
                minimized: false,
                pinnedParticipantId: 'p2',
                expanded: false,
                micEnabled: false,
                localParticipantId: undefined,
                reconnectAttempt: 0,
            });
        });

        it('schedules a retry with its attempt number and back-off deadline', () => {
            const state = sessionReducer(sessionReducer(connectedState(), reconnecting()), reconnectScheduled({attempt: 2, retryAt: 5000}));

            expect(state).toMatchObject({status: 'reconnecting', reconnectAttempt: 2, reconnectRetryAt: 5000});
        });

        it('starting an attempt clears the back-off deadline', () => {
            const waiting = sessionReducer(sessionReducer(connectedState(), reconnecting()), reconnectScheduled({attempt: 2, retryAt: 5000}));
            const running = sessionReducer(waiting, setReconnectAttempt(3));

            expect(running).toMatchObject({status: 'reconnecting', reconnectAttempt: 3, reconnectRetryAt: undefined});
        });

        it('connected after a rejoin clears the attempt and back-off state', () => {
            const waiting = sessionReducer(sessionReducer(connectedState(), reconnecting()), reconnectScheduled({attempt: 2, retryAt: 5000}));
            const state = sessionReducer(waiting, connected({participantCount: 2, joinedAt: 12345}));

            expect(state).toMatchObject({status: 'connected', reconnectAttempt: 0, reconnectRetryAt: undefined, reconnectFailed: undefined});
        });

        it('rejoinStopped ends the call in idle', () => {
            const state = sessionReducer(sessionReducer(connectedState(), reconnecting()), rejoinStopped());

            expect(state).toMatchObject({status: 'idle', reconnectAttempt: 0});
            expect(state.channelID).toBeUndefined();
        });

        it('reconnectFailed keeps the call target for a direct retry', () => {
            const state = sessionReducer(connectedState(), reconnectFailed({channelID: 'c', roomID: 'r', reason: 'attempts_exhausted'}));

            expect(state).toMatchObject({
                status: 'idle',
                joinedAt: undefined,
                reconnectAttempt: 0,
                reconnectFailed: {channelID: 'c', roomID: 'r', reason: 'attempts_exhausted'},
            });
        });

        it('reconnectFailureCleared removes the retry offer', () => {
            const failed = sessionReducer(connectedState(), reconnectFailed({channelID: 'c', roomID: 'r', reason: 'too_many_drops'}));

            expect(sessionReducer(failed, reconnectFailureCleared()).reconnectFailed).toBeUndefined();
        });
    });
});
