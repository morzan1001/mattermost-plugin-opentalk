import {connectionSeeded, connectMethodSet, oauthReducer, setConnected} from './slice_oauth';

describe('oauthReducer', () => {
    it('starts with an unknown connection and the browser connect flow', () => {
        expect(oauthReducer(undefined, {type: '@@INIT'})).toEqual({connection: 'unknown', changes: 0, connectMethod: 'browser'});
    });

    it('applies pushed connection changes and counts them', () => {
        let state = oauthReducer(undefined, setConnected(true));
        expect(state).toMatchObject({connection: 'connected', changes: 1});

        state = oauthReducer({...state, connectMethod: 'device'}, setConnected(false));
        expect(state).toEqual({connection: 'disconnected', changes: 2, connectMethod: 'device'});
    });

    it('applies a snapshot requested after the last pushed change', () => {
        const state = oauthReducer(undefined, connectionSeeded(false, 0));
        expect(state.connection).toBe('disconnected');
    });

    it('counts a change that only a later snapshot found', () => {
        const disconnected = oauthReducer(undefined, setConnected(false));

        expect(oauthReducer(disconnected, connectionSeeded(true, 1, 'alice@example.com'))).toMatchObject({connection: 'connected', changes: 2});
        expect(oauthReducer(disconnected, connectionSeeded(false, 1)).changes).toBe(1);
    });

    it('does not count the first snapshot as a change', () => {
        expect(oauthReducer(undefined, connectionSeeded(true, 0)).changes).toBe(0);
    });

    it('ignores a snapshot that a pushed change overtook', () => {
        const pushed = oauthReducer(undefined, setConnected(true));
        expect(oauthReducer(pushed, connectionSeeded(false, 0))).toBe(pushed);
    });

    it('keeps the linked account while connected', () => {
        let state = oauthReducer(undefined, setConnected(true, 'alice@example.com'));
        expect(state.email).toBe('alice@example.com');

        state = oauthReducer(state, setConnected(false, 'alice@example.com'));
        expect(state.email).toBeUndefined();

        expect(oauthReducer(undefined, connectionSeeded(true, 0, 'bob@example.com')).email).toBe('bob@example.com');
    });

    it('records the connect method', () => {
        expect(oauthReducer(undefined, connectMethodSet('both')).connectMethod).toBe('both');
    });
});
