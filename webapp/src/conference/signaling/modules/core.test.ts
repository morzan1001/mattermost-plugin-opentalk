import {CoreNamespace, participantKind, wireDisplayName} from './core';

import {sentWireFrame} from '../../../test/sent_wire_frame';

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
