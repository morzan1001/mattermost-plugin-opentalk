import {ConferenceRoom, JoinCancelledError, SessionEndedError, SignalingError, type AuthProvider} from './conference_room';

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

    it('opens a signaling URL the caller already holds without a REST join', async () => {
        const auth = makeFakeAuth();
        const room = new ConferenceRoom(auth);
        room.connect('room-1', 'ch-1', 'Alice', 'dev-1', 'wss://ot.example/v1/signaling/host-tok');
        await flush();

        expect(auth.getSignalingURL).not.toHaveBeenCalled();
        expect(getWS().url).toBe('wss://ot.example/v1/signaling/host-tok');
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
            self: {id: 'self-id', displayName: 'Alice Adams', role: 'moderator', kind: undefined, isRoomOwner: true, handRaised: false},
            peers: [
                {id: 'bob', displayName: 'Bob', role: 'user', kind: 'guest', isRoomOwner: false, handRaised: false},
                {id: 'carol', displayName: 'Carol', role: 'moderator', kind: 'registered', isRoomOwner: false, handRaised: false},
            ],
            isRoomOwner: true,
            livekit: {url: 'https://lk.example', token: 'lk-jwt'},
            raiseHandsEnabled: true,
            joinMutedAndCameraOff: false,
            waitingRoom: [],
            consent: undefined,
        });
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id', 'bob', 'carol']);
    });

    it('reads the 3.0 join_success extras: own kind, guest role, consent state, join muted', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby({join_muted_and_camera_off: true}));
        emitCore(ws, joinSuccess({
            role: 'guest',
            participation_kind: 'unregistered',
            is_room_owner: false,
            enabled_modules: {consent: [], core: [], livekit: []},
            module_data: {consent: {features: [{feature: 'recording'}], consent_given: false}},
            participants: [peer('owner', {display_name: 'Owner', role: 'moderator', participation_kind: 'registered', is_room_owner: true})],
        }));
        await joined;

        const event = onConnected.mock.calls[0][0];
        expect(event.self).toEqual({id: 'self-id', displayName: 'Alice Adams', role: 'guest', kind: 'guest', isRoomOwner: false, handRaised: false});
        expect(event.peers[0]).toMatchObject({id: 'owner', role: 'moderator', kind: 'registered', isRoomOwner: true});
        expect(event.isRoomOwner).toBe(false);
        expect(event.consent).toEqual({features: [{feature: 'recording'}], given: false});
        expect(event.joinMutedAndCameraOff).toBe(true);
        expect(event.livekit).toBeUndefined();
        expect(event.raiseHandsEnabled).toBe(false);
    });

    it('takes a lobby parameter change of join_muted_and_camera_off into the join', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby({can_enter: false, join_muted_and_camera_off: false}));
        emitCore(ws, {message: 'in_waiting_room'});
        emitCore(ws, {message: 'lobby_room_parameters_changed', change: {join_muted_and_camera_off: true}});
        emitModeration(ws, {message: 'accepted'});
        emitCore(ws, joinSuccess({role: 'guest', is_room_owner: false}));
        await joined;

        expect(onConnected.mock.calls[0][0].joinMutedAndCameraOff).toBe(true);
    });

    it.each([
        ['a media_encryption key (3.0)', {module_data: {media_encryption: {key: 'a2V5'}, livekit: {token: 'jwt', public_url: 'u'}}}],
        ['an e2e-encrypted event (0.35)', {event_info: {id: 'e', e2e_encryption: true}}],
    ])('refuses a room with %s before connecting media', async (_name, overrides) => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby());
        emitCore(ws, joinSuccess(overrides));

        await expect(joined).rejects.toEqual(new SessionEndedError('encrypted'));
        expect(onConnected).not.toHaveBeenCalled();
        expect(ws.readyState).toBe(3);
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
        emitCore(ws, joinedLobby());
        emitCore(ws, {message: 'error', error: 'display_name_required'});

        await expect(joined).rejects.toThrow(new SignalingError('join rejected: display_name_required'));
        expect(ws.readyState).toBe(3);
        expect(room.getState()).toBe('closed');
    });

    it('fails the join when no join_success arrives within 20 seconds', async () => {
        jest.useFakeTimers();
        try {
            const {ws, joined} = await startRoom();
            emitCore(ws, joinedLobby());

            jest.advanceTimersByTime(20 * 1000);

            await expect(joined).rejects.toThrow(new SignalingError('no join response from the signaling server'));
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

    it('clears the join deadline once re-entry after the waiting room succeeds', async () => {
        jest.useFakeTimers();
        try {
            const {room, ws} = await makeConnectedRoom();
            const onClosed = jest.fn();
            room.on('closed', onClosed);

            emitModeration(ws, {message: 'sent_to_waiting_room'});
            emitModeration(ws, {message: 'accepted'});
            emitCore(ws, joinSuccess({role: 'guest', is_room_owner: false}));
            advanceWithEchoes(ws, 20 * 1000);

            expect(room.getState()).toBe('connected');
            expect(onClosed).not.toHaveBeenCalled();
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

        await expect(room.connect('room-1', 'ch-1', 'Alice', 'dev-1')).rejects.toThrow('joinMeeting 502: start failed');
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
        expect(onJoined).toHaveBeenCalledWith({id: 'dave', displayName: 'Dave', role: 'user', kind: 'guest', isRoomOwner: false, handRaised: false});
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

    it('ends the session as a kick for a reason this client does not know', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        emitModeration(ws, {message: 'kicked', reason: 'some_future_reason'});

        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason: 'kicked'});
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

// Commands carry a transaction id; the payload is what the roomserver acts on.
function lastCommand(ws: FakeWebSocket): {namespace: string; payload: object} {
    const {namespace, payload, transaction_id: transactionId} = lastSent(ws) as {namespace: string; payload: object; transaction_id?: number};
    expect(typeof transactionId).toBe('number');
    return {namespace, payload};
}

function lastTransactionId(ws: FakeWebSocket): number {
    return (lastSent(ws) as {transaction_id: number}).transaction_id;
}

function lkToken(sub: string): string {
    const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/[=]+$/, '');
    return `${b64url({alg: 'HS256'})}.${b64url({sub, name: sub})}.sig`;
}

describe('ConferenceRoom raise hands', () => {
    it.each([
        ['raiseHand', {action: 'raise_hand'}],
        ['lowerHand', {action: 'lower_hand'}],
        ['enableRaiseHands', {action: 'enable_raise_hands'}],
        ['disableRaiseHands', {action: 'disable_raise_hands'}],
    ] as const)('%s() sends a raise_hands command', async (method, payload) => {
        const {room, ws} = await makeConnectedRoom();
        room[method]();
        expect(lastCommand(ws)).toEqual({namespace: 'raise_hands', payload});
    });

    it('resets one hand or every hand', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.resetRaisedHands('bob');
        expect(lastCommand(ws)).toEqual({namespace: 'raise_hands', payload: {action: 'reset_raised_hands', target: 'bob'}});
        room.resetRaisedHands();
        expect(lastCommand(ws)).toEqual({namespace: 'raise_hands', payload: {action: 'reset_raised_hands'}});
    });

    it('seeds own and peer hands and the room toggle from join_success', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby());
        const bob = peer('bob', {display_name: 'Bob'});
        bob.module_data.raise_hands = {raised_at: 't'};
        emitCore(ws, joinSuccess({
            module_data: {raise_hands: {raise_hands_enabled: false, state: {raised_at: 't'}}},
            participants: [bob, peer('carol', {display_name: 'Carol'})],
        }));
        await joined;

        const event = onConnected.mock.calls[0][0];
        expect(event.raiseHandsEnabled).toBe(false);
        expect(event.self.handRaised).toBe(true);
        expect(event.peers.map((p: {id: string; handRaised: boolean}) => [p.id, p.handRaised])).toEqual([['bob', true], ['carol', false]]);
    });

    it('marks a joining peer whose hand is already up', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onJoined = jest.fn();
        room.on('participant_joined', onJoined);
        emitCore(ws, {
            message: 'participant_connected',
            participant_id: 'dave',
            connection_id: 'c-d',
            peer_data: {core: {display_name: 'Dave', role: 'user', participation_kind: 'guest'}, raise_hands: {raised_at: 't'}},
        });
        expect(onJoined.mock.calls[0][0].handRaised).toBe(true);
    });

    it('maps hand events, keyed by `participant`', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onRaised = jest.fn();
        const onLowered = jest.fn();
        room.on('hand_raised', onRaised);
        room.on('hand_lowered', onLowered);

        emit(ws, {namespace: 'raise_hands', payload: {message: 'hand_raised', participant: 'bob'}});
        emit(ws, {namespace: 'raise_hands', payload: {message: 'hand_lowered', participant: 'bob'}});
        emit(ws, {namespace: 'raise_hands', payload: {message: 'raised_hand_reset_by_moderator', issued_by: 'mod', participants: ['carol', 'self-id']}});

        expect(onRaised.mock.calls).toEqual([[{participantId: 'bob'}]]);
        expect(onLowered.mock.calls).toEqual([[{participantId: 'bob'}], [{participantId: 'carol'}], [{participantId: 'self-id'}]]);
    });

    it('reports the room toggle', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onToggled = jest.fn();
        room.on('raise_hands_toggled', onToggled);

        emit(ws, {namespace: 'raise_hands', payload: {message: 'raise_hands_disabled', issued_by: 'mod'}});
        emit(ws, {namespace: 'raise_hands', payload: {message: 'raise_hands_enabled', issued_by: 'mod'}});

        expect(onToggled.mock.calls).toEqual([[{enabled: false}], [{enabled: true}]]);
    });
});

describe('ConferenceRoom moderation', () => {
    it.each([
        ['mute', ['bob'], {action: 'mute', participants: ['bob']}],
        ['kick', 'bob', {action: 'kick', target: 'bob'}],
        ['ban', 'bob', {action: 'ban', target: 'bob'}],
        ['accept', 'bob', {action: 'accept', target: 'bob'}],
    ] as const)('%s() sends a moderation command', async (method, arg, payload) => {
        const {room, ws} = await makeConnectedRoom();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (room as any)[method](arg);
        expect(lastCommand(ws)).toEqual({namespace: 'moderation', payload});
    });

    it('changes roles with update_role, never a guest role', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.updateRole('bob', 'moderator');
        expect(lastCommand(ws)).toEqual({namespace: 'moderation', payload: {action: 'update_role', participant_id: 'bob', new_role: 'moderator'}});
        room.updateRole('bob', 'user');
        expect(lastCommand(ws)).toEqual({namespace: 'moderation', payload: {action: 'update_role', participant_id: 'bob', new_role: 'user'}});
    });

    it('admits everyone by switching the waiting room off', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.admitAll();
        expect(lastCommand(ws)).toEqual({namespace: 'moderation', payload: {action: 'change_waiting_room_state', new_state: 'disabled'}});
    });

    it('debriefs everyone including the issuer', async () => {
        const {room, ws} = await makeConnectedRoom();
        room.debrief();
        expect(lastCommand(ws)).toEqual({namespace: 'moderation', payload: {action: 'debrief', kick_scope: 'all'}});
    });

    it('sends nothing before the room is connected', async () => {
        const {room, ws} = await startRoom();
        emitCore(ws, joinedLobby());
        const sentBefore = ws.sent.length;
        room.kick('bob');
        room.raiseHand();
        expect(ws.sent).toHaveLength(sentBefore);
    });

    it('reports a moderator mute of our microphone', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onMuted = jest.fn();
        room.on('muted', onMuted);
        emitModeration(ws, {message: 'muted', moderator: 'mod-1'});
        expect(onMuted).toHaveBeenCalledWith({moderator: 'mod-1'});
    });

    it('reports role updates', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onRole = jest.fn();
        room.on('role_updated', onRole);
        emitModeration(ws, {message: 'role_updated', participant_id: 'bob', new_role: 'moderator', issued_by: 'self-id'});
        expect(onRole).toHaveBeenCalledWith({participantId: 'bob', newRole: 'moderator'});
    });

    it('ends the session on a 3.0 debrief (sent_to_lobby) and ignores the lobby that follows', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);
        const sentBefore = ws.sent.length;

        emitModeration(ws, {message: 'sent_to_lobby'});
        emitCore(ws, joinedLobby({can_enter: false, join_muted_and_camera_off: false}));

        expect(onClosed).toHaveBeenCalledTimes(1);
        expect(onClosed).toHaveBeenCalledWith({recoverable: false, reason: 'debriefed'});
        expect(ws.readyState).toBe(3);
        expect(ws.sent).toHaveLength(sentBefore);
    });

    it('goes back to waiting when sent to the waiting room and re-enters without a name once admitted', async () => {
        const {room, ws} = await makeConnectedRoom([peer('bob', {display_name: 'Bob'})]);
        const onWaiting = jest.fn();
        const onConnected = jest.fn();
        room.on('waiting', onWaiting);
        room.on('connected', onConnected);

        emitModeration(ws, {message: 'waiting_room_updated', new_state: 'for_guests'});
        emitModeration(ws, {message: 'sent_to_waiting_room'});
        expect(room.getState()).toBe('waiting');
        expect(onWaiting).toHaveBeenCalledTimes(1);
        expect(room.getParticipants().map((p) => p.id)).toEqual(['self-id']);

        emitModeration(ws, {message: 'accepted'});
        expect(lastSent(ws)).toEqual({namespace: 'core', payload: {action: 'enter_room'}});

        emitCore(ws, joinSuccess({participants: [peer('carol', {display_name: 'Carol'})]}));
        expect(room.getState()).toBe('connected');
        expect(onConnected.mock.calls[0][0].peers.map((p: {id: string}) => p.id)).toEqual(['carol']);
    });

    it('gives up a pending LiveKit request when sent to the waiting room', async () => {
        const {room, ws} = await makeConnectedRoom();
        const access = room.requestLivekitAccess();

        emitModeration(ws, {message: 'sent_to_waiting_room'});

        await expect(access).rejects.toThrow('sent to the waiting room');
    });

    it('drops the session as recoverable when re-entry after the waiting room stalls', async () => {
        jest.useFakeTimers();
        try {
            const {room, ws} = await makeConnectedRoom();
            const onClosed = jest.fn();
            room.on('closed', onClosed);
            emitModeration(ws, {message: 'sent_to_waiting_room'});
            emitModeration(ws, {message: 'accepted'});

            advanceWithEchoes(ws, 20 * 1000);

            expect(onClosed).toHaveBeenCalledTimes(1);
            expect(onClosed).toHaveBeenCalledWith({recoverable: true});
            expect(room.getState()).toBe('closed');
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('ConferenceRoom waiting room for moderators', () => {
    function waitingEntry(id: string, accepted = false): object {
        return {participant_id: id, connections: [`c-${id}`], accepted, joined_at: 't', display_name: id.toUpperCase(), avatar_url: null};
    }

    it('seeds the not yet accepted entries from join_success', async () => {
        const {room, ws, joined} = await startRoom();
        const onConnected = jest.fn();
        room.on('connected', onConnected);
        emitCore(ws, joinedLobby());
        emitCore(ws, joinSuccess({module_data: {moderation: {waiting_room: 'for_guests', guest_access: true, waiting_room_participants: [waitingEntry('g1'), waitingEntry('g2', true)]}}}));
        await joined;

        expect(onConnected.mock.calls[0][0].waitingRoom).toEqual([{id: 'g1', displayName: 'G1'}]);
    });

    it('tracks arrivals and departures per connection and drops admitted participants', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onChanged = jest.fn();
        room.on('waiting_room_changed', onChanged);

        emitCore(ws, {message: 'joined_waiting_room', participant_id: 'g1', connection_ids: ['c1', 'c2'], joined_at: 't', display_name: 'Guest One', avatar_url: null});
        emitCore(ws, {message: 'joined_waiting_room', participant_id: 'g2', connection_ids: ['c3'], joined_at: 't', display_name: 'Guest Two', avatar_url: null});
        emitCore(ws, {message: 'left_waiting_room', id: 'g1', connection_ids: ['c1']});
        expect(onChanged).toHaveBeenCalledTimes(2);

        emitCore(ws, {message: 'left_waiting_room', id: 'g1', connection_ids: ['c2']});
        emitModeration(ws, {message: 'participant_accepted', participant_id: 'g2'});

        expect(onChanged.mock.calls.map((c) => c[0].map((w: {id: string}) => w.id))).toEqual([['g1'], ['g1', 'g2'], ['g2'], []]);
    });

    it('takes the waiting list from a promotion and clears it on demotion', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onChanged = jest.fn();
        room.on('waiting_room_changed', onChanged);

        emitModeration(ws, {message: 'role_updated', participant_id: 'self-id', new_role: 'moderator', issued_by: 'owner', moderator_data: {waiting_room: 'for_guests', guest_access: true, waiting_room_participants: [waitingEntry('g1')]}});
        emitModeration(ws, {message: 'role_updated', participant_id: 'self-id', new_role: 'user', issued_by: 'owner'});

        expect(onChanged.mock.calls.map((c) => c[0].map((w: {id: string}) => w.id))).toEqual([['g1'], []]);
    });
});

describe('ConferenceRoom livekit access', () => {
    it('requests a token and resolves with the answer addressed to this connection', async () => {
        const {room, ws} = await makeConnectedRoom();
        const access = room.requestLivekitAccess();
        expect(lastCommand(ws)).toEqual({namespace: 'livekit', payload: {action: 'create_new_access_token'}});
        const tid = lastTransactionId(ws);

        // Our other tab sees the same reply; its token names its own connection.
        emit(ws, {namespace: 'livekit', transaction_id: tid, payload: {message: 'credentials', room: 'r:main', token: lkToken('self-id:c-other-tab'), public_url: 'https://lk.example'}});
        emit(ws, {namespace: 'livekit', transaction_id: tid + 1, payload: {message: 'credentials', room: 'r:main', token: lkToken('self-id:c-self'), public_url: 'https://unrelated.example'}});
        emit(ws, {namespace: 'livekit', transaction_id: tid, payload: {message: 'credentials', room: 'r:main', token: lkToken('self-id:c-self'), public_url: 'https://lk.example'}});

        await expect(access).resolves.toEqual({url: 'https://lk.example', token: lkToken('self-id:c-self')});
    });

    it('rejects when the livekit module answers with an error', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onCommandError = jest.fn();
        room.on('command_error', onCommandError);
        const access = room.requestLivekitAccess();
        emit(ws, {namespace: 'livekit', transaction_id: lastTransactionId(ws), payload: {message: 'error', error: 'livekit_unavailable'}});

        await expect(access).rejects.toThrow('livekit: livekit_unavailable');
        expect(onCommandError).not.toHaveBeenCalled();
    });

    it('rejects after ten seconds without an answer', async () => {
        jest.useFakeTimers();
        try {
            const {room, ws} = await makeConnectedRoom();
            const access = room.requestLivekitAccess();
            advanceWithEchoes(ws, 10 * 1000);
            await expect(access).rejects.toThrow('no livekit credentials from the signaling server');
        } finally {
            jest.useRealTimers();
        }
    });

    it('rejects pending and new requests once signaling is gone', async () => {
        const {room} = await makeConnectedRoom();
        const access = room.requestLivekitAccess();
        await room.leave();

        await expect(access).rejects.toThrow('signaling closed');
        await expect(room.requestLivekitAccess()).rejects.toThrow('signaling is not connected');
    });
});

describe('ConferenceRoom consent', () => {
    it('never sends consent frames to a 0.35 room', async () => {
        const {room, ws} = await makeConnectedRoom();
        const sentBefore = ws.sent.length;
        room.giveConsent([{feature: 'recording'}]);
        expect(ws.sent).toHaveLength(sentBefore);
    });

    it('sends exactly the given set to a 3.0 room', async () => {
        const {room, ws, joined} = await startRoom();
        emitCore(ws, joinedLobby());
        emitCore(ws, joinSuccess({enabled_modules: {consent: [], core: []}}));
        await joined;

        room.giveConsent([{feature: 'recording'}, {feature: 'automatic_meeting_protocol', pseudonymous: true}]);
        expect(lastCommand(ws)).toEqual({
            namespace: 'consent',
            payload: {action: 'consent', features: [{feature: 'recording'}, {feature: 'automatic_meeting_protocol', pseudonymous: true}]},
        });
    });

    it('reports required features and only our own consent', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onRequired = jest.fn();
        const onGiven = jest.fn();
        room.on('consent_required', onRequired);
        room.on('consent_given', onGiven);

        emit(ws, {namespace: 'consent', payload: {message: 'consent_required', features: [{feature: 'streaming'}], consents_reset: true}});
        emit(ws, {namespace: 'consent', payload: {message: 'consent_given', participant_id: 'bob'}});
        emit(ws, {namespace: 'consent', payload: {message: 'consent_given', participant_id: 'self-id'}});

        expect(onRequired).toHaveBeenCalledWith({features: [{feature: 'streaming'}], consentsReset: true});
        expect(onGiven).toHaveBeenCalledTimes(1);
    });
});

describe('ConferenceRoom command errors', () => {
    it('reports a module error answering one of our commands', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onCommandError = jest.fn();
        room.on('command_error', onCommandError);
        room.updateRole('bob', 'moderator');
        emitModeration(ws, {message: 'error', error: 'user_cannot_be_moderator'});
        emit(ws, {namespace: 'moderation', transaction_id: lastTransactionId(ws), payload: {message: 'error', error: 'user_cannot_be_moderator'}});

        expect(onCommandError.mock.calls).toEqual([[{error: 'user_cannot_be_moderator'}]]);
    });

    it("ignores errors answering another tab's command", async () => {
        const {room, ws} = await makeConnectedRoom();
        const onCommandError = jest.fn();
        room.on('command_error', onCommandError);
        room.raiseHand();
        emit(ws, {namespace: 'raise_hands', transaction_id: lastTransactionId(ws) + 1000, payload: {message: 'error', error: 'raise_hands_disabled'}});

        expect(onCommandError).not.toHaveBeenCalled();
    });
});

describe('ConferenceRoom socket errors', () => {
    it('maps a raw WS error event during join to a descriptive failure', async () => {
        const {ws, joined} = await startRoom();

        ws.onerror?.(new Event('error'));

        await expect(joined).rejects.toThrow(new SignalingError('could not connect to the signaling server'));
    });

    it('waits for the close after a raw WS error event mid-call', async () => {
        const {room, ws} = await makeConnectedRoom();
        const onClosed = jest.fn();
        room.on('closed', onClosed);

        ws.onerror?.(new Event('error'));
        expect(room.getState()).toBe('connected');
        expect(onClosed).not.toHaveBeenCalled();

        ws.onclose?.({code: 1006} as CloseEvent);
        expect(onClosed).toHaveBeenCalledWith({recoverable: true});
    });

    it('logs a frame that does not parse and stays connected', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const {room, ws} = await makeConnectedRoom();

            ws.onmessage?.({data: 'not-json'} as MessageEvent);

            expect(warn.mock.calls[0][1]).toBeInstanceOf(SyntaxError);
            expect(room.getState()).toBe('connected');
        } finally {
            warn.mockRestore();
        }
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
        const onClosed = jest.fn();
        room.on('closed', onClosed);
        const joined = room.connect('room-1', 'ch-1', 'Alice', 'dev-1');
        room.leave();
        rejectJoin(new Error('unauthorized'));

        await expect(joined).rejects.toBeInstanceOf(JoinCancelledError);
        await flush();
        expect(onClosed).not.toHaveBeenCalled();
    });
});
