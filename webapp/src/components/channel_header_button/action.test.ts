import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {startMeetingAction} from './action';

import {activeConferenceChannelID, startConferenceConnection} from '../../conference/controller';

jest.mock('../../conference/controller', () => ({
    activeConferenceChannelID: jest.fn(),
    startConferenceConnection: jest.fn().mockResolvedValue(undefined),
}));

const mockFetch = jest.fn();
const mockOpen = jest.fn();

beforeEach(() => {
    global.fetch = mockFetch;
    global.open = mockOpen;
    mockFetch.mockReset();
    mockOpen.mockReset();
    jest.mocked(activeConferenceChannelID).mockReturnValue(undefined);
    jest.mocked(startConferenceConnection).mockClear();
    window.localStorage.clear();
});

function makeStore(connected: boolean | 'unknown', connectMethod = 'browser') {
    let connection = 'unknown';
    if (connected !== 'unknown') {
        connection = connected ? 'connected' : 'disconnected';
    }
    const store = {
        getState: () => ({
            'plugins-com.github.morzan1001.mattermost-plugin-opentalk': {oauth: {connection, connectMethod}},
            entities: {users: {currentUserId: 'user-1', profiles: {'user-1': {username: 'alice'}}}},
        }),
        dispatch: jest.fn(),
        subscribe: jest.fn(),
    };
    return store as typeof store & Store<GlobalState, Action>;
}

describe('startMeetingAction', () => {
    it('asks for a channel and skips fetch when the App Bar calls it without one', async () => {
        const store = makeStore(true);
        const action = startMeetingAction(store);
        await action(undefined);
        expect(mockFetch).not.toHaveBeenCalled();
        expect(mockOpen).not.toHaveBeenCalled();
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(store.dispatch.mock.calls[0][0]).toEqual({
            type: 'opentalk/notice/set',
            payload: {kind: 'info', message: 'Open a channel first to start an OpenTalk meeting.'},
        });
    });

    it('opens the connect flow when not connected and skips fetch', async () => {
        const store = makeStore(false);
        const action = startMeetingAction(store);
        await action({id: 'ch-1'});
        expect(mockOpen).toHaveBeenCalled();
        expect(mockOpen.mock.calls[0][0]).toContain('/oauth/start');
        expect(store.dispatch).toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('asks the server instead of opening the connect flow while the connection is still unknown', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({room_id: 'r', post_id: 'p', websocket_url: 'wss://x'}),
        });
        const store = makeStore('unknown');
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockOpen).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalled();
    });

    it('POSTs to /api/v1/meetings when connected', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({room_id: 'r', post_id: 'p', websocket_url: 'wss://x'}),
        });
        const action = startMeetingAction(makeStore(true));
        await action({id: 'ch-1'});
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toContain('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings');
        expect(init.method).toBe('POST');
        const body = JSON.parse(init.body);
        expect(body.channel_id).toBe('ch-1');
        expect(body.device_secret).toBe(window.localStorage.getItem('opentalk:device-secret:v2:user-1'));
    });

    it('joins the host straight away with the signaling URL from creating the meeting', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({room_id: 'room-1', post_id: 'p', websocket_url: 'wss://ot.example/v1/signaling/host-tok'})});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'alice', store, 'wss://ot.example/v1/signaling/host-tok');
    });

    it('joins a meeting already running in the channel through a fresh join', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 409, json: async () => ({error: 'meeting_active', room_id: 'room-7'})});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(startConferenceConnection).toHaveBeenCalledWith('room-7', 'ch-1', 'alice', store);
    });

    it.each([
        ['this channel', 'ch-1', 'You are already in this meeting.'],
        ['another channel', 'ch-2', 'You are already in a meeting. Leave it to start a new one.'],
    ])('creates nothing while the user is in a meeting in %s', async (_name, current, message) => {
        jest.mocked(activeConferenceChannelID).mockReturnValue(current);
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(store.dispatch.mock.calls[0][0].payload).toEqual({kind: 'info', message});
    });

    it('ignores clicks while a meeting is being created', async () => {
        let respond!: (r: object) => void;
        mockFetch.mockReturnValue(new Promise((resolve) => {
            respond = resolve;
        }));
        const store = makeStore(true);
        const action = startMeetingAction(store);
        const first = action({id: 'ch-1'});
        await action({id: 'ch-1'});
        expect(mockFetch).toHaveBeenCalledTimes(1);

        respond({ok: true, json: async () => ({room_id: 'room-1', websocket_url: 'wss://x'})});
        await first;
        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
    });

    it.each(['device', 'both'])('opens the connect dialog instead of a browser tab when the connect method is %s', async (method) => {
        const store = makeStore(false, method);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockOpen).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
        expect(store.dispatch.mock.calls).toEqual([[{type: 'opentalk/notice/cleared'}], [{type: 'opentalk/device_connect/opened'}]]);
    });

    function noticeOf(store: ReturnType<typeof makeStore>) {
        return store.dispatch.mock.calls.map((call) => call[0]).find((a) => a?.type === 'opentalk/notice/set')?.payload;
    }

    it('names an unexpected server status', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 500, json: async () => Promise.reject(new SyntaxError('no JSON'))});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(noticeOf(store)?.message).toBe('Failed to create the meeting: Unexpected response from the server (HTTP 500)');
    });

    it('flips to disconnected and offers to reconnect when the OpenTalk connection is dead', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'reauth_required'})});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(store.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/set_connected', connected: false});
        expect(noticeOf(store)).toEqual({
            kind: 'error',
            message: 'Failed to create the meeting: Your OpenTalk account is not connected, or its connection has expired',
            action: 'connect',
        });
        expect(mockOpen).not.toHaveBeenCalled();
    });

    it('tells a user whose Mattermost session is gone to reload, and stays connected', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'unauthorized'})});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(store.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/oauth/set_connected'}));
        expect(noticeOf(store)?.message).toBe('Failed to create the meeting: Your Mattermost session is no longer valid. Reload the page and sign in again.');
        expect(noticeOf(store)?.action).toBeUndefined();
    });

    it('points an admin at the Keycloak setup when OpenTalk rejects the plugin token', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 502, json: async () => ({error: 'opentalk_token_rejected'})});
        const store = makeStore(true);
        await startMeetingAction(store)({id: 'ch-1'});
        expect(noticeOf(store)?.message).toContain('audience mapper');
    });
});
