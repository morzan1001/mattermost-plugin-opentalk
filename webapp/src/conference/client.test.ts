import {OpenTalkConferenceClient} from './client';

class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    public readyState = 0;
    public onopen?: (e: Event) => void;
    public onmessage?: (e: MessageEvent) => void;
    public onclose?: (e: CloseEvent) => void;
    public onerror?: (e: Event) => void;
    public sent: string[] = [];
    constructor(public url: string) {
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

const mockFetch = jest.fn();

beforeEach(() => {
    FakeWebSocket.instances = [];
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    global.fetch = mockFetch;
    mockFetch.mockReset();
});

function emit(ws: FakeWebSocket, raw: object) {
    ws.onmessage?.({data: JSON.stringify(raw)} as MessageEvent);
}

function join(ws: FakeWebSocket, participants: object[] = []) {
    ws.onopen?.({} as Event);
    emit(ws, {namespace: 'core', payload: {message: 'joined_lobby', participant_id: 'self-id', connection_id: 'c-self', device_id: 'd', can_enter: true}});
    emit(ws, {
        namespace: 'core',
        payload: {message: 'join_success', display_name: 'self-name', role: 'moderator', is_room_owner: true, enabled_modules: {core: []}, module_data: {}, participants},
    });
}

// Flush enough microtasks for the async chain
//   client.connect -> room.connect -> restAuth.getSignalingURL (async)
//     -> await joinMeeting (async, awaits fetch + r.json) -> .then -> new WS
// to settle and the underlying WebSocket to be constructed.
async function flushUntilWS() {
    for (let i = 0; i < 20; i++) {
        if (FakeWebSocket.instances.length > 0) {
            return;
        }
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
}

describe('OpenTalkConferenceClient', () => {
    it('connect() drives joinMeeting REST call + signaling handshake', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({websocket_url: 'wss://ot.example/v1/signaling/tok-1'}),
        });

        const client = new OpenTalkConferenceClient();
        const onConnected = jest.fn();
        client.on('connected', onConnected);

        const connectPromise = client.connect('room-1', 'ch-1', 'alice', 'dev-1');

        // Wait for AuthProvider promise to resolve and WS to be created.
        // The chain is: client.connect -> room.connect -> restAuth.getSignalingURL
        //   (async) -> await joinMeeting (async, awaits fetch + r.json())
        //   -> .then() -> new WebSocket. Each await adds a microtask hop, so
        // we poll until the WS is actually constructed instead of guessing
        // a fixed flush count.
        await flushUntilWS();

        // REST was called.
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toContain('/api/v1/meetings/room-1/join');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({channel_id: 'ch-1', device_secret: 'dev-1'});

        const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
        expect(ws.url).toBe('wss://ot.example/v1/signaling/tok-1');

        join(ws, [{id: 'u', connections: [{connection_id: 'c-u', device_id: 'd-u'}], module_data: {core: {display_name: 'alice', role: 'user', participation_kind: 'guest'}}}]);

        await connectPromise;
        expect(onConnected).toHaveBeenCalled();
        expect(client.getState()).toBe('connected');
        expect(client.getParticipants()).toEqual([
            {id: 'self-id', displayName: 'self-name', role: 'moderator', kind: undefined, isRoomOwner: true, handRaised: false},
            {id: 'u', displayName: 'alice', role: 'user', kind: 'guest', isRoomOwner: false, handRaised: false},
        ]);
    });

    it('leave() closes the WS without sending a leave frame', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({websocket_url: 'wss://ot.example/v1/signaling/tok-1'}),
        });
        const client = new OpenTalkConferenceClient();
        const connect = client.connect('room-1', 'ch-1', 'alice', 'dev-1');
        await flushUntilWS();
        const ws = FakeWebSocket.instances[0];
        join(ws);
        await connect;

        const sentBefore = ws.sent.length;
        await client.leave();
        expect(ws.sent.length).toBe(sentBefore);
        expect(ws.readyState).toBe(3);
        expect(client.getState()).toBe('closed');
    });

    it('connect() rejects when REST returns a non-ok response', async () => {
        mockFetch.mockResolvedValue({
            ok: false,
            status: 502,
            text: async () => 'bad gateway',
        });
        const client = new OpenTalkConferenceClient();
        await expect(client.connect('room-1', 'ch-1', 'alice', 'dev-1')).rejects.toThrow(/502/);
        expect(client.getState()).toBe('closed');
    });

    it('forwards participant_joined / participant_left from underlying ConferenceRoom', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({websocket_url: 'wss://ot.example/v1/signaling/tok-1'}),
        });
        const client = new OpenTalkConferenceClient();
        const onJoined = jest.fn();
        const onLeft = jest.fn();
        client.on('participant_joined', onJoined);
        client.on('participant_left', onLeft);

        const connect = client.connect('room-1', 'ch-1', 'alice', 'dev-1');
        await flushUntilWS();
        const ws = FakeWebSocket.instances[0];
        join(ws);
        await connect;

        emit(ws, {namespace: 'core', payload: {message: 'participant_connected', participant_id: 'u2', connection_id: 'c-2', peer_data: {core: {display_name: 'bob', role: 'user', participation_kind: 'guest'}}}});
        emit(ws, {namespace: 'core', payload: {message: 'participant_disconnected', participant_id: 'u2', connection_id: 'c-2', reason: 'leave'}});

        expect(onJoined).toHaveBeenCalledWith({id: 'u2', displayName: 'bob', role: 'user', kind: 'guest', isRoomOwner: false, handRaised: false});
        expect(onLeft).toHaveBeenCalledWith({id: 'u2'});
    });
});
