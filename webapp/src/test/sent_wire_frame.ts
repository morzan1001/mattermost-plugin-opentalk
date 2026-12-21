import {buildFrame} from '../conference/signaling/frame';
import {SignalingSocket} from '../conference/signaling/socket';

class FakeWebSocket {
    public static last?: FakeWebSocket;
    public sent: string[] = [];

    constructor(public url: string) {
        FakeWebSocket.last = this;
    }

    send(d: string) {
        this.sent.push(d);
    }

    close() { /* never opened */ }
}

// Runs a command through the real send path (buildFrame plus SignalingSocket's
// snake-casing), so wire-format regressions fail here instead of at runtime.
export function sentWireFrame(namespace: string, action: string, payload: object, transactionId?: number): Record<string, unknown> {
    const original = global.WebSocket;
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    try {
        const socket = new SignalingSocket('wss://rs.example');
        socket.connect();
        socket.send(buildFrame(namespace, action, payload, transactionId));
        return JSON.parse(FakeWebSocket.last!.sent[0]);
    } finally {
        global.WebSocket = original;
    }
}
