import {EventListener} from './event_listener';
import {SignalingSocket} from './socket';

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

beforeEach(() => {
    FakeWebSocket.instances = [];
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
});

function emitRaw(ws: FakeWebSocket, raw: object) {
    ws.onmessage?.({data: JSON.stringify(raw)} as MessageEvent);
}

describe('EventListener', () => {
    it('routes a normalized frame to a (namespace, action) handler', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);

        const handler = jest.fn();
        el.on('control', 'joinSuccess', handler);

        // Wire format: payload.message="join_success", snake_case keys throughout.
        emitRaw(FakeWebSocket.instances[0], {
            namespace: 'control',
            payload: {message: 'join_success', participants: []},
        });

        expect(handler).toHaveBeenCalledTimes(1);
        const got = handler.mock.calls[0][0];
        expect(got).toMatchObject({action: 'joinSuccess', participants: []});
    });

    it('handles outgoing-style frames where payload.action is already set', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('moderation', 'kicked', handler);

        emitRaw(FakeWebSocket.instances[0], {
            namespace: 'moderation',
            payload: {action: 'kicked', target: 'u1'},
        });

        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler.mock.calls[0][0]).toMatchObject({action: 'kicked', target: 'u1'});
    });

    it('does not route a different namespace to the wrong handler', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('control', 'joinSuccess', handler);

        emitRaw(FakeWebSocket.instances[0], {
            namespace: 'livekit',
            payload: {message: 'join_success'},
        });

        expect(handler).not.toHaveBeenCalled();
    });

    it('does not route a different action to the wrong handler', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('control', 'joinSuccess', handler);

        emitRaw(FakeWebSocket.instances[0], {
            namespace: 'control',
            payload: {message: 'participant_connected'},
        });

        expect(handler).not.toHaveBeenCalled();
    });

    it('onAny receives every normalized frame', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const all = jest.fn();
        el.onAny(all);

        emitRaw(FakeWebSocket.instances[0], {namespace: 'control', payload: {message: 'join_success'}});
        emitRaw(FakeWebSocket.instances[0], {namespace: 'livekit', payload: {message: 'credentials'}});

        expect(all).toHaveBeenCalledTimes(2);
    });

    it('on() returns an unsubscribe function', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);

        const handler = jest.fn();
        const unsub = el.on('control', 'joinSuccess', handler);

        emitRaw(FakeWebSocket.instances[0], {namespace: 'control', payload: {message: 'join_success'}});
        expect(handler).toHaveBeenCalledTimes(1);

        unsub();
        emitRaw(FakeWebSocket.instances[0], {namespace: 'control', payload: {message: 'join_success'}});
        expect(handler).toHaveBeenCalledTimes(1); // still 1, no second call
    });

    it('dispose() unsubscribes from the socket', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('control', 'joinSuccess', handler);

        el.dispose();
        emitRaw(FakeWebSocket.instances[0], {namespace: 'control', payload: {message: 'join_success'}});
        expect(handler).not.toHaveBeenCalled();
    });

    it('keys error-namespace frames by their error code and keeps the free-text message', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const unknownNamespace = jest.fn();
        const invalidJson = jest.fn();
        el.on('error', 'unknownNamespace', unknownNamespace);
        el.on('error', 'invalidJson', invalidJson);

        emitRaw(FakeWebSocket.instances[0], {namespace: 'error', payload: {error: 'unknown_namespace', invalid_namespace: 'control'}});
        emitRaw(FakeWebSocket.instances[0], {namespace: 'error', transaction_id: 3, payload: {error: 'invalid_json', message: 'Failed to deserialize message'}});

        expect(unknownNamespace).toHaveBeenCalledWith({action: 'unknownNamespace', error: 'unknown_namespace', invalidNamespace: 'control'}, undefined);
        expect(invalidJson).toHaveBeenCalledWith(expect.objectContaining({action: 'invalidJson', message: 'Failed to deserialize message'}), 3);
    });

    it('hands the echoed transaction id to the handler next to the payload', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('livekit', 'credentials', handler);

        emitRaw(FakeWebSocket.instances[0], {namespace: 'livekit', transaction_id: 42, payload: {message: 'credentials', token: 't', public_url: 'u'}});
        emitRaw(FakeWebSocket.instances[0], {namespace: 'livekit', payload: {message: 'credentials', token: 't', public_url: 'u'}});

        expect(handler.mock.calls).toEqual([
            [{action: 'credentials', token: 't', publicUrl: 'u'}, 42],
            [{action: 'credentials', token: 't', publicUrl: 'u'}, undefined],
        ]);
    });

    it('drops an error-namespace frame without an error code', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const all = jest.fn();
        el.onAny(all);

        emitRaw(FakeWebSocket.instances[0], {namespace: 'error', payload: {message: 'pong'}});

        expect(all).not.toHaveBeenCalled();
    });

    it('camelCases multi-segment action values (snake_case_with_three_words)', () => {
        const sock = new SignalingSocket('wss://rs');
        sock.connect();
        const el = new EventListener(sock);
        const handler = jest.fn();
        el.on('moderation', 'displayNameChangeRestrictionsEnabled', handler);

        emitRaw(FakeWebSocket.instances[0], {
            namespace: 'moderation',
            payload: {message: 'display_name_change_restrictions_enabled'},
        });
        expect(handler).toHaveBeenCalled();
    });
});
