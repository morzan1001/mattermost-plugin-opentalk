import {ConferenceRoom, JoinCancelledError, SessionEndedError, type AuthProvider} from './conference_room';

class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    public readyState = 0;
    public onopen?: (e: Event) => void;
    public onmessage?: (e: MessageEvent) => void;
    public onclose?: (e: CloseEvent) => void;
    public onerror?: (e: Event) => void;
    public sent: string[] = [];
    constructor(public url: string, public protocols?: string | string[]) {
        FakeWebSocket.instances.push(this);
    }
    send(d: string) {
        this.sent.push(d);
    }
    close() {
        this.readyState = 3;
        this.onclose?.({code: 1000} as CloseEvent);
    }
}

beforeEach(() => {
    FakeWebSocket.instances = [];
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
});

const SIGNALING_URL = 'wss://ot.example/v1/signaling/tok-1';

function makeFakeAuth(): AuthProvider {
    return {getSignalingURL: jest.fn().mockResolvedValue(SIGNALING_URL)};
}

function getWS(): FakeWebSocket {
    expect(FakeWebSocket.instances.length).toBeGreaterThan(0);
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
}

function emit(ws: FakeWebSocket, raw: object) {
    ws.onmessage?.({data: JSON.stringify(raw)} as MessageEvent);
}

function emitCore(ws: FakeWebSocket, payload: object) {
    emit(ws, {namespace: 'core', timestamp: '2026-12-21T10:00:00Z', payload});
}

function emitModeration(ws: FakeWebSocket, payload: object) {
    emit(ws, {namespace: 'moderation', timestamp: '2026-12-21T10:00:00Z', payload});
}

function joinedLobby(overrides: object = {}): object {
    return {message: 'joined_lobby', connection_id: 'c-self', participant_id: 'self-id', device_id: 'd-self', can_enter: true, ...overrides};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function peer(id: string, core: Record<string, unknown>, connections: string[] = [`c-${id}`]): any {
    return {
        id,
        connections: connections.map((c) => ({connection_id: c, device_id: `d-${c}`})),
        module_data: {core: {role: 'user', participation_kind: 'guest', is_room_owner: false, joined_at: 't', ...core}},
    };
}

// Wire shape of roomserver 0.10.4; 3.0 adds participation_kind and the consent module.
function joinSuccess(overrides: object = {}): object {
    return {
        message: 'join_success',
        connections: [],
        display_name: 'Alice Adams',
        role: 'moderator',
        tariff: {id: 't', name: 'default', quotas: {}, used_quota: {}, disabled_features: []},
        enabled_modules: {core: ['guests_allowed'], livekit: [], moderation: [], raise_hands: [], echo: []},
        module_data: {
            livekit: {room: 'room-1:main', token: 'lk-jwt', public_url: 'https://lk.example', microphone_restriction_state: {type: 'disabled'}},
            raise_hands: {raise_hands_enabled: true},
        },
        participants: [],
        event_info: null,
        room_info: {id: 'room-1'},
        is_room_owner: true,
        ...overrides,
    };
}

function sentFrames(ws: FakeWebSocket): object[] {
    return ws.sent.map((raw) => JSON.parse(raw));
}

function lastSent(ws: FakeWebSocket): object {
    return JSON.parse(ws.sent[ws.sent.length - 1]);
}

async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
}

// Keeps the socket heartbeat satisfied while fake time passes.
function advanceWithEchoes(ws: FakeWebSocket, ms: number): void {
    for (let elapsed = 0; elapsed < ms; elapsed += 10 * 1000) {
        jest.advanceTimersByTime(10 * 1000);
        emit(ws, {namespace: 'echo', timestamp: 't', payload: {message: 'pong'}});
    }
}

async function startRoom(displayName = 'Alice'): Promise<{room: ConferenceRoom; ws: FakeWebSocket; joined: Promise<void>}> {
    const room = new ConferenceRoom(makeFakeAuth());
    const joined = room.connect('room-1', 'ch-1', displayName, 'dev-1');
    await flush();
    const ws = getWS();
    ws.onopen?.({} as Event);
    return {room, ws, joined};
}

async function makeConnectedRoom(participants: object[] = []): Promise<{room: ConferenceRoom; ws: FakeWebSocket}> {
    const {room, ws, joined} = await startRoom();
    emitCore(ws, joinedLobby());
    emitCore(ws, joinSuccess({participants}));
    await joined;
    return {room, ws};
}

describe('ConferenceRoom join', () => {
    it('opens the WS at the URL from the AuthProvider and waits for joined_lobby', async () => {
        const auth = makeFakeAuth();
        const room = new ConferenceRoom(auth);
        room.connect('room-1', 'ch-1', 'Alice', 'dev-1');
        await flush();

        expect(auth.getSignalingURL).toHaveBeenCalledWith('room-1', 'ch-1', 'dev-1');
        const ws = getWS();
        expect(ws.url).toBe(SIGNALING_URL);
        expect(ws.protocols).toBeUndefined();

        ws.onopen?.({} as Event);
        expect(ws.sent).toHaveLength(0);
        expect(room.getState()).toBe('connecting');
    });

    it('enters the room with the display name when joined_lobby allows entry', async () => {
        const {room, ws} = await startRoom('  Alice  ');
        emitCore(ws, joinedLobby());

        expect(sentFrames(ws)).toEqual([{namespace: 'core', payload: {action: 'enter_room', display_name: 'Alice'}}]);
        expect(room.getState()).toBe('lobby');
    });

    it('asks for the waiting room when joined_lobby denies entry', async () => {
        const {ws} = await startRoom();
        emitCore(ws, joinedLobby({can_enter: false}));

        expect(sentFrames(ws)).toEqual([{namespace: 'core', payload: {action: 'enter_waiting_room', display_name: 'Alice'}}]);
    });

    it('omits the display name when the server already holds one', async () => {
        const {ws} = await startRoom();
        emitCore(ws, joinedLobby({display_name: 'Alice from the other tab'}));

        expect(sentFrames(ws)).toEqual([{namespace: 'core', payload: {action: 'enter_room'}}]);
    });

    it('resolves on join_success with self from joined_lobby and visible peers only', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby());
        emitCore(ws, joinSuccess({
            participants: [
                peer('bob', {display_name: 'Bob'}),
                peer('carol', {display_name: 'Carol', role: 'moderator', participation_kind: 'registered'}),
                peer('left', {display_name: 'Gone', left_at: 't'}, []),
                peer('rec', {display_name: 'Recorder', participation_kind: 'recorder'}),
            ],
        }));
        await joined;

        expect(room.getState()).toBe('connected');
        expect(onConnected).toHaveBeenCalledWith({
            self: {id: 'self-id', displayName: 'Alice Adams', role: 'moderator'},
            peers: [
                {id: 'bob', displayName: 'Bob', role: 'user', kind: 'guest'},
                {id: 'carol', displayName: 'Carol', role: 'moderator', kind: 'registered'},
            ],
            isRoomOwner: true,
            livekit: {url: 'https://lk.example', token: 'lk-jwt'},
            capabilities: {consent: false, mediaEncryptionKey: undefined, participationKind: undefined},
        });
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id', 'bob', 'carol']);
    });

    it('reads the 3.0 join_success extras into the capabilities', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby({join_muted_and_camera_off: false}));
        emitCore(ws, joinSuccess({
            role: 'guest',
            participation_kind: 'unregistered',
            is_room_owner: false,
            enabled_modules: {consent: [], core: [], livekit: []},
            participants: [peer('owner', {display_name: 'Owner', role: 'moderator', participation_kind: 'registered'})],
        }));
        await joined;

        const event = onConnected.mock.calls[0][0];
        expect(event.self).toEqual({id: 'self-id', displayName: 'Alice Adams', role: 'guest'});
        expect(event.isRoomOwner).toBe(false);
        expect(event.capabilities).toEqual({consent: true, mediaEncryptionKey: undefined, participationKind: 'guest'});
    });

    it('waits for admission without a deadline, then re-enters without a name', async () => {
        jest.useFakeTimers();
        try {
            const {room, ws, joined} = await startRoom();
            emitCore(ws, joinedLobby({can_enter: false}));
            emitCore(ws, {message: 'in_waiting_room'});
            expect(room.getState()).toBe('waiting');

            advanceWithEchoes(ws, 5 * 60 * 1000);
            expect(room.getState()).toBe('waiting');

            emitModeration(ws, {message: 'accepted'});
            expect(lastSent(ws)).toEqual({namespace: 'core', payload: {action: 'enter_room'}});

            emitCore(ws, joinSuccess({role: 'guest', is_room_owner: false}));
            await expect(joined).resolves.toBeUndefined();
        } finally {
            jest.useRealTimers();
        }
    });

    it.each([
        ['not_accepted', {action: 'enter_waiting_room', display_name: 'Alice'}],
        ['already_accepted', {action: 'enter_room', display_name: 'Alice'}],
    ])('answers a %s race with the other enter command', async (error, payload) => {
        const {ws} = await startRoom();
        emitCore(ws, joinedLobby());
        emitCore(ws, {message: 'error', error});

        expect(lastSent(ws)).toEqual({namespace: 'core', payload});
    });

    it('repeats the enter command without a name when the server derived one', async () => {
        const {ws} = await startRoom();
        emitCore(ws, joinedLobby({can_enter: false}));
        emitCore(ws, {message: 'error', error: 'display_name_already_provided'});

        expect(lastSent(ws)).toEqual({namespace: 'core', payload: {action: 'enter_waiting_room'}});
    });

    it('fails the join on any other core error during entry', async () => {
        const {room, ws, joined} = await startRoom();
        const onError = jest.fn();
        room.on('error', onError);
        emitCore(ws, joinedLobby());
        emitCore(ws, {message: 'error', error: 'display_name_required'});

        await expect(joined).rejects.toThrow('join rejected: display_name_required');
        expect(onError).toHaveBeenCalledTimes(1);
        expect(ws.readyState).toBe(3);
        expect(room.getState()).toBe('closed');
    });

    it('fails the join when no join_success arrives within 20 seconds', async () => {
        jest.useFakeTimers();
        try {
            const {room, ws, joined} = await startRoom();
            const onError = jest.fn();
            room.on('error', onError);
            emitCore(ws, joinedLobby());

            jest.advanceTimersByTime(20 * 1000);

            await expect(joined).rejects.toThrow('no join response from the signaling server');
            expect(onError).toHaveBeenCalledTimes(1);
            expect(ws.readyState).toBe(3);
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it('re-arms the join deadline after admission from the waiting room', async () => {
        jest.useFakeTimers();
        try {
            const {ws, joined} = await startRoom();
            emitCore(ws, joinedLobby({can_enter: false}));
            emitCore(ws, {message: 'in_waiting_room'});
            emitModeration(ws, {message: 'accepted'});

            jest.advanceTimersByTime(20 * 1000);

            await expect(joined).rejects.toThrow('no join response from the signaling server');
        } finally {
            jest.useRealTimers();
        }
    });

    it('keeps a core error after the join non-fatal', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);
        emitCore(ws, {message: 'error', error: 'already_in_room'});

        expect(room.getState()).toBe('connected');
        expect(onClosed).not.toHaveBeenCalled();
    });

    it('ignores a joined_lobby that arrives after the join', async () => {
        const {room, ws} = await makeConnectedRoom();
        const sentBefore = ws.sent.length;
        emitCore(ws, joinedLobby({can_enter: false}));

        expect(ws.sent).toHaveLength(sentBefore);
        expect(room.getState()).toBe('connected');
    });

    it('rejects connect() and closes the room when the REST join fails', async () => {
        const auth: AuthProvider = {getSignalingURL: jest.fn().mockRejectedValue(new Error('joinMeeting 502: start failed'))};
        const room = new ConferenceRoom(auth);
        const onError = jest.fn();
        room.on('error', onError);

        await expect(room.connect('room-1', 'ch-1', 'Alice', 'dev-1')).rejects.toThrow('joinMeeting 502: start failed');
        expect(onError).toHaveBeenCalledTimes(1);
        expect(room.getState()).toBe('closed');
        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    it('rejects connect() when the socket closes before join_success', async () => {
        const {ws, joined} = await startRoom();
        ws.onclose?.({code: 1006} as CloseEvent);

        await expect(joined).rejects.toThrow('signaling closed before join_success');
    });

    it('initial state is idle and getParticipants() returns empty array', () => {
        const room = new ConferenceRoom(makeFakeAuth());
        expect(room.getState()).toBe('idle');
        expect(room.getParticipants()).toEqual([]);
    });
});

describe('ConferenceRoom participant tracking', () => {
    it('adds a peer on its first connection and emits participant_joined once', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onJoined = jest.fn();
        room.on('participant_joined', onJoined);

        const connected = (connectionId: string) => ({
            message: 'participant_connected',
            participant_id: 'dave',
            connection_id: connectionId,
            peer_data: {core: {display_name: 'Dave', role: 'user', participation_kind: 'unregistered', joined_at: 't', is_room_owner: false}},
        });
        emitCore(ws, connected('c-1'));
        emitCore(ws, connected('c-2'));

        expect(onJoined).toHaveBeenCalledTimes(1);
        expect(onJoined).toHaveBeenCalledWith({id: 'dave', displayName: 'Dave', role: 'user', kind: 'guest'});
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id', 'dave']);
    });

    it('drops a peer only when its last connection leaves', async () => {
        const {room, ws} = await makeConnectedRoom([peer('bob', {display_name: 'Bob'}, ['c-1', 'c-2'])]);
        const onLeft = jest.fn();
        room.on('participant_left', onLeft);

        emitCore(ws, {message: 'participant_disconnected', participant_id: 'bob', connection_id: 'c-1', reason: 'leave'});
        expect(onLeft).not.toHaveBeenCalled();

        emitCore(ws, {message: 'participant_disconnected', participant_id: 'bob', connection_id: 'c-2', reason: 'connection_lost'});
        expect(onLeft).toHaveBeenCalledWith({id: 'bob'});
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id']);
    });

    it('ignores participant events about our own other connections', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onJoined = jest.fn();
        const onLeft = jest.fn();
        room.on('participant_joined', onJoined);
        room.on('participant_left', onLeft);

        emitCore(ws, {message: 'participant_connected', participant_id: 'self-id', connection_id: 'c-tab-2', peer_data: {core: {display_name: 'Alice Adams'}}});
        emitCore(ws, {message: 'participant_disconnected', participant_id: 'self-id', connection_id: 'c-stale', reason: 'connection_lost'});

        expect(onJoined).not.toHaveBeenCalled();
        expect(onLeft).not.toHaveBeenCalled();
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id']);
    });

    it('never lists hidden service participants', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onJoined = jest.fn();
        room.on('participant_joined', onJoined);

        emitCore(ws, {message: 'participant_connected', participant_id: 'rec', connection_id: 'c-rec', peer_data: {core: {display_name: 'Recorder', role: 'user', participation_kind: 'transcription'}}});

        expect(onJoined).not.toHaveBeenCalled();
    });
});

describe('ConferenceRoom close classification', () => {
    it.each([1000, 1001, 1005, 1006, 1013, 4999])('reports close %i without an announced end as recoverable', async (code) => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        ws.onclose?.({code} as CloseEvent);

        expect(onClosed).toHaveBeenCalledWith({recoverable: true});
        expect(room.getState()).toBe('closed');
    });

    it.each([
        ['room_deleted'],
        ['time_limit_reached'],
        ['idle_timeout_reached'],
    ])('ends the session on closing{%s}', async (reason) => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitCore(ws, {message: 'closing', reason});
        ws.onclose?.({code: 1000} as CloseEvent);

        expect(onClosed).toHaveBeenCalledTimes(1);
        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason});
        expect(ws.readyState).toBe(3);
    });

    it.each([['graceful_shutdown'], ['immediate_shutdown'], ['fatal_error']])('keeps closing{%s} recoverable', async (reason) => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitCore(ws, {message: 'closing', reason});
        expect(room.getState()).toBe('connected');

        ws.onclose?.({code: 1001} as CloseEvent);
        expect(onClosed).toHaveBeenCalledWith({recoverable: true});
    });

    it.each([['kicked'], ['debriefed'], ['guest_access_disabled']])('ends the session on moderation kicked{%s}', async (reason) => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitModeration(ws, {message: 'kicked', reason});

        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason});
    });

    it('ends the session on moderation banned', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitModeration(ws, {message: 'banned'});

        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason: 'banned'});
    });

    it('rejects the join as room_full on join_blocked', async () => {
        const {room, ws, joined} = await startRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitCore(ws, {message: 'join_blocked', reason: 'participant_limit_reached'});
        ws.onclose?.({code: 1013} as CloseEvent);

        await expect(joined).rejects.toEqual(new SessionEndedError('room_full'));
        expect(onClosed).toHaveBeenCalledTimes(1);
        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason: 'room_full'});
    });

    it('rejects the join with the kick reason when removed from the waiting room', async () => {
        const {ws, joined} = await startRoom();
        emitCore(ws, joinedLobby({can_enter: false}));
        emitCore(ws, {message: 'in_waiting_room'});

        emitModeration(ws, {message: 'kicked', reason: 'kicked'});

        const err = await joined.catch((e: unknown) => e);
        expect(err).toBeInstanceOf(SessionEndedError);
        expect((err as SessionEndedError).reason).toBe('kicked');
    });

    it('leave() closes the socket without a frame or a closed event', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);
        const sentBefore = ws.sent.length;

        await room.leave();

        expect(ws.sent).toHaveLength(sentBefore);
        expect(ws.readyState).toBe(3);
        expect(room.getState()).toBe('closed');
        expect(onClosed).not.toHaveBeenCalled();
    });
});

describe('ConferenceRoom host moderation senders', () => {
    it('forceMute() sends a livekit force_mute frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.forceMute(['u1', 'u2']);
        expect(lastSent(ws)).toEqual({namespace: 'livekit', payload: {action: 'force_mute', participants: ['u1', 'u2']}});
    });

    it('kick() sends a moderation kick frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.kick('u1');
        expect(lastSent(ws)).toEqual({namespace: 'moderation', payload: {action: 'kick', target: 'u1'}});
    });

    it('ban() sends a moderation ban frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.ban('u1');
        expect(lastSent(ws)).toEqual({namespace: 'moderation', payload: {action: 'ban', target: 'u1'}});
    });

    it('resetRaisedHands(target) sends a moderation reset_raised_hands frame with target', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.resetRaisedHands('u1');
        expect(lastSent(ws)).toEqual({namespace: 'moderation', payload: {action: 'reset_raised_hands', target: 'u1'}});
    });

    it('resetRaisedHands() with no arg omits the target key', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.resetRaisedHands();
        expect(lastSent(ws)).toEqual({namespace: 'moderation', payload: {action: 'reset_raised_hands'}});
    });

    it('grantScreenShare() sends a livekit grant_screen_share_permission frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.grantScreenShare(['u1']);
        expect(lastSent(ws)).toEqual({namespace: 'livekit', payload: {action: 'grant_screen_share_permission', participants: ['u1']}});
    });

    it('revokeScreenShare() sends a livekit revoke_screen_share_permission frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.revokeScreenShare(['u1']);
        expect(lastSent(ws)).toEqual({namespace: 'livekit', payload: {action: 'revoke_screen_share_permission', participants: ['u1']}});
    });

    it('senders are no-ops before the room is connected', () => {
        const room = new ConferenceRoom(makeFakeAuth());
        expect(() => room.kick('u1')).not.toThrow();
    });
});

describe('ConferenceRoom host moderation inbound', () => {
    it('emits force_muted on a livekit forceMuted frame', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onForceMuted = jest.fn();
        room.on('force_muted', onForceMuted);
        emit(ws, {namespace: 'livekit', payload: {message: 'force_muted', moderator: 'mod-1'}});
        expect(onForceMuted).toHaveBeenCalledWith({moderator: 'mod-1'});
    });

    it('emits hand_lowered with the local id on moderation raisedHandResetByModerator', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onHandLowered = jest.fn();
        room.on('hand_lowered', onHandLowered);
        emitModeration(ws, {message: 'raised_hand_reset_by_moderator', issued_by: 'mod-1'});
        expect(onHandLowered).toHaveBeenCalledWith({participantId: 'self-id'});
    });
});

describe('ConferenceRoom socket errors', () => {
    it('maps a raw WS error event during join to a descriptive failure', async () => {
        const {room, ws, joined} = await startRoom();
        const onError = jest.fn();
        room.on('error', onError);

        ws.onerror?.(new Event('error'));

        await expect(joined).rejects.toThrow('could not connect to the signaling server');
        expect(onError.mock.calls[0][0].message).toBe('could not connect to the signaling server');
    });

    it('maps a raw WS error event mid-call to a connection-lost error and waits for the close', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onError = jest.fn();
        const onClosed = jest.fn();
        room.on('error', onError);
        room.on('closed', onClosed);

        ws.onerror?.(new Event('error'));
        expect(onError.mock.calls[0][0].message).toBe('signaling connection lost');
        expect(room.getState()).toBe('connected');

        ws.onclose?.({code: 1006} as CloseEvent);
        expect(onClosed).toHaveBeenCalledWith({recoverable: true});
    });

    it('passes a JSON parse error through as the original Error', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onError = jest.fn();
        room.on('error', onError);

        ws.onmessage?.({data: 'not-json'} as MessageEvent);

        expect(onError.mock.calls[0][0]).toBeInstanceOf(SyntaxError);
    });

    it('logs error-namespace frames without ending the session', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const {room, ws} = await makeConnectedRoom();
            emit(ws, {namespace: 'error', timestamp: 't', payload: {error: 'slow_down'}});

            expect(warn).toHaveBeenCalledWith('[opentalk] signaling error:', {action: 'slowDown', error: 'slow_down'});
            expect(room.getState()).toBe('connected');
        } finally {
            warn.mockRestore();
        }
    });
});

describe('ConferenceRoom join cancellation', () => {
    it('rejects with JoinCancelledError when leave() aborts a connecting socket', async () => {
        const {room, ws, joined} = await startRoom();

        await room.leave();

        await expect(joined).rejects.toBeInstanceOf(JoinCancelledError);
        expect(ws.readyState).toBe(3);
    });

    it('rejects with JoinCancelledError and opens no socket when leave() races the REST join', async () => {
        const room = new ConferenceRoom(makeFakeAuth());
        const joined = room.connect('room-1', 'ch-1', 'Alice', 'dev-1');
        room.leave();
        await flush();

        await expect(joined).rejects.toBeInstanceOf(JoinCancelledError);
        expect(FakeWebSocket.instances).toHaveLength(0);
    });

    it('rejects with JoinCancelledError when the REST join rejects after a leave', async () => {
        let rejectJoin!: (err: Error) => void;
        const auth: AuthProvider = {
            getSignalingURL: () => new Promise((_resolve, reject) => {
                rejectJoin = reject;
            }),
        };
        const room = new ConferenceRoom(auth);
        const onError = jest.fn();
        room.on('error', onError);
        const joined = room.connect('room-1', 'ch-1', 'Alice', 'dev-1');
        room.leave();
        rejectJoin(new Error('unauthorized'));

        await expect(joined).rejects.toBeInstanceOf(JoinCancelledError);
        await flush();
        expect(onError).not.toHaveBeenCalled();
    });
});
