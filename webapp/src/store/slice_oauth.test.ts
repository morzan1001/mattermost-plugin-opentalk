import {connectMethodSet, oauthReducer, setConnected} from './slice_oauth';

describe('oauthReducer', () => {
    it('starts disconnected with the browser connect flow', () => {
        expect(oauthReducer(undefined, {type: '@@INIT'})).toEqual({connected: false, connectMethod: 'browser'});
    });

    it('reflects setConnected(true, email)', () => {
        const next = oauthReducer(undefined, setConnected(true, 'alice@example.com'));
        expect(next).toEqual({connected: true, email: 'alice@example.com', connectMethod: 'browser'});
    });

    it('reflects setConnected(false) and keeps the connect method', () => {
        const next = oauthReducer({connected: true, email: 'a', connectMethod: 'device'}, setConnected(false));
        expect(next).toEqual({connected: false, email: undefined, connectMethod: 'device'});
    });

    it('records the connect method', () => {
        expect(oauthReducer(undefined, connectMethodSet('both')).connectMethod).toBe('both');
    });
});
