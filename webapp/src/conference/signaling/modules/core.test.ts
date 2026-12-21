import {CoreNamespace, capabilitiesOf, participantKind, wireDisplayName, type CoreJoinSuccess} from './core';

import {buildFrame} from '../frame';
import {SignalingSocket} from '../socket';

class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    public sent: string[] = [];
    constructor(public url: string, public protocols?: string | string[]) {
        FakeWebSocket.instances.push(this);
    }
    send(d: string) {
        this.sent.push(d);
    }
    close() {}
}

// Exercises the real send path (buildFrame + SignalingSocket's snake-casing)
// so wire-format regressions show up here instead of only at runtime.
function sentWireFrame(namespace: string, action: string, payload: object): Record<string, unknown> {
    (global as unknown as {WebSocket: typeof FakeWebSocket}).WebSocket = FakeWebSocket;
    const socket = new SignalingSocket('wss://rs.example');
    socket.connect();
    socket.send(buildFrame(namespace, action, payload));
    return JSON.parse(FakeWebSocket.instances[FakeWebSocket.instances.length - 1].sent[0]);
}

function joinSuccess(overrides: Partial<CoreJoinSuccess> = {}): CoreJoinSuccess {
    return {
        action: 'joinSuccess',
        displayName: 'Alice',
        role: 'moderator',
        isRoomOwner: true,
        enabledModules: {core: [], livekit: [], raiseHands: []},
        moduleData: {livekit: {publicUrl: 'https://lk.example', token: 'jwt'}},
        participants: [],
        ...overrides,
    };
}

describe('core module', () => {
    it('uses the roomserver core namespace', () => {
        expect(CoreNamespace).toBe('core');
    });

    it.each([
        ['enterRoom', 'enter_room'],
        ['enterWaitingRoom', 'enter_waiting_room'],
    ])('serializes %s with a snake_case display_name', (action, wireAction) => {
        expect(sentWireFrame(CoreNamespace, action, {displayName: 'Alice'})).toEqual({
            namespace: 'core',
            payload: {action: wireAction, display_name: 'Alice'},
        });
    });

    it.each([
        ['registered', 'registered'],
        ['guest', 'guest'],
        ['unregistered', 'guest'],
        ['call_in', 'phone'],
        ['registered_call_in', 'phone'],
        ['recorder', 'service'],
        ['transcription', 'service'],
    ])('maps participation kind %s to %s across 0.35 and 3.0', (wire, kind) => {
        expect(participantKind(wire)).toBe(kind);
    });

    it('leaves unknown or missing participation kinds undefined', () => {
        expect(participantKind('constructor')).toBeUndefined();
        expect(participantKind(undefined)).toBeUndefined();
    });
});

describe('wireDisplayName', () => {
    it('trims and caps the name at 100 characters', () => {
        expect(wireDisplayName('  Alice  ')).toBe('Alice');
        expect(wireDisplayName('a'.repeat(150))).toBe('a'.repeat(100));
    });

    it('keeps multi-byte names within 255 UTF-8 bytes without splitting a character', () => {
        const name = wireDisplayName('\u00e4'.repeat(40) + '\u6f22'.repeat(60));
        expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
        expect(name).toBe('\u00e4'.repeat(40) + '\u6f22'.repeat(58));
    });
});

describe('capabilitiesOf', () => {
    it('reports 0.35 defaults: no consent, no media encryption, no own participation kind', () => {
        expect(capabilitiesOf(joinSuccess())).toEqual({consent: false, mediaEncryptionKey: undefined, participationKind: undefined});
    });

    it('detects the 3.0 consent module and own participation kind', () => {
        const caps = capabilitiesOf(joinSuccess({
            participationKind: 'unregistered',
            enabledModules: {consent: [], core: []},
            moduleData: {consent: {consentGiven: false, features: []}},
        }));
        expect(caps).toEqual({consent: true, mediaEncryptionKey: undefined, participationKind: 'guest'});
    });

    it('reads the media encryption key under its camelCased module id', () => {
        const caps = capabilitiesOf(joinSuccess({moduleData: {mediaEncryption: {key: 'a2V5'}}}));
        expect(caps.mediaEncryptionKey).toBe('a2V5');
    });
});
