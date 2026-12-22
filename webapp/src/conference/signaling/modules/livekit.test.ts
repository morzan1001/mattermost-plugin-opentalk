import {LivekitNamespace, tokenSubject} from './livekit';

import {sentWireFrame} from '../../../test/sent_wire_frame';

function jwt(claims: object): string {
    const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/[=]+$/, '');
    return `${b64url({alg: 'HS256'})}.${b64url(claims)}.sig`;
}

describe('livekit module', () => {
    it('requests a new access token with an envelope transaction id', () => {
        expect(sentWireFrame(LivekitNamespace, 'createNewAccessToken', {}, 12)).toEqual({
            namespace: 'livekit',
            transaction_id: 12,
            payload: {action: 'create_new_access_token'},
        });
    });

    it.each([
        ['grantScreenSharePermission', 'grant_screen_share_permission'],
        ['revokeScreenSharePermission', 'revoke_screen_share_permission'],
    ])('serializes %s with the participant list', (action, wireAction) => {
        expect(sentWireFrame(LivekitNamespace, action, {participants: ['p1']})).toEqual({
            namespace: 'livekit',
            payload: {action: wireAction, participants: ['p1']},
        });
    });

    it('reads the LiveKit identity from the token subject', () => {
        expect(tokenSubject(jwt({sub: 'ac38:2da7', name: 'ac38:2da7'}))).toBe('ac38:2da7');
    });

    it.each([
        ['not-a-jwt'],
        [`a.${btoa('{')}.c`],
        [jwt({name: 'no-sub'})],
    ])('yields no subject for a malformed token %s', (token) => {
        expect(tokenSubject(token)).toBeUndefined();
    });
});
