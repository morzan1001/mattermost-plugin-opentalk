import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {startMeetingAction} from './action';

import {activeConferenceChannelID, startConferenceConnection} from '../../conference/controller';
import {callButtonReducer} from '../../store/slice_call_button';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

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
    delete window.WebappUtils;
    jest.mocked(activeConferenceChannelID).mockReturnValue(undefined);
    jest.mocked(startConferenceConnection).mockClear();
    window.localStorage.clear();
});

interface StoreOptions {
    connection?: boolean | 'unknown';
    connectMethod?: string;
    channels?: {currentChannelId?: string; channels?: Record<string, object>};
    profiles?: Record<string, object>;
    session?: object;
    activeMeetings?: Record<string, object>;
}

// Applies the call-button slice on dispatch like the real store, so the pending guard sees itself.
function makeStore(opts: StoreOptions = {}) {
    let connection = 'unknown';
    if (opts.connection !== undefined && opts.connection !== 'unknown') {
        connection = opts.connection ? 'connected' : 'disconnected';
    }
    let state: Record<string, unknown> = {
        [PLUGIN_STATE_KEY]: {
            oauth: {connection, connectMethod: opts.connectMethod ?? 'browser'},
            session: {status: 'idle', ...opts.session},
            activeMeetings: {byChannelID: opts.activeMeetings ?? {}, changes: {}},
            callButton: {},
        },
        entities: {
            users: {currentUserId: 'user-1', profiles: opts.profiles ?? {'user-1': {username: 'alice'}}},
            channels: {currentChannelId: opts.channels?.currentChannelId, channels: opts.channels?.channels ?? {}},
        },
    };
    const store = {
        getState: () => state,
        dispatch: jest.fn((action: {type: string; payload?: unknown}) => {
            if (action.type.startsWith('opentalk/call_button/')) {
                const slice = state[PLUGIN_STATE_KEY] as {callButton?: object};
                state = {
                    ...state,
                    [PLUGIN_STATE_KEY]: {
                        ...slice,
                        callButton: callButtonReducer(slice.callButton, action),
                    },
                };
            }
            return action;
        }),
        subscribe: jest.fn(),
    };
    return store as typeof store & Store<GlobalState, Action>;
}

function noticeOf(store: ReturnType<typeof makeStore>) {
    return store.dispatch.mock.calls.map((call) => call[0]).find((a) => a?.type === 'opentalk/notice/set')?.payload as {message?: string; kind?: string; action?: string} | undefined;
}

describe('startMeetingAction', () => {
    it('asks for a channel and skips fetch when called without one', async () => {
        const store = makeStore({connection: true});
        const action = startMeetingAction(store);
        await action(undefined);
        expect(mockFetch).not.toHaveBeenCalled();
        expect(mockOpen).not.toHaveBeenCalled();
        expect(store.dispatch).toHaveBeenCalledTimes(1);
        expect(store.dispatch.mock.calls[0][0]).toEqual({
            type: 'opentalk/notice/set',
            payload: {kind: 'info', message: 'Open a channel first to start an OpenTalk call.'},
        });
    });

    it('opens the connect flow when not connected and skips fetch', async () => {
        const store = makeStore({connection: false});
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
        const store = makeStore({connection: 'unknown'});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockOpen).not.toHaveBeenCalled();
        expect(mockFetch).toHaveBeenCalled();
    });

    it('POSTs to /api/v1/meetings when connected', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({room_id: 'r', post_id: 'p', websocket_url: 'wss://x'}),
        });
        const action = startMeetingAction(makeStore({connection: true}));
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
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'alice', store, 'wss://ot.example/v1/signaling/host-tok');
        const types = store.dispatch.mock.calls.map(([a]: [{type: string}]) => a.type);
        expect(types).toContain('opentalk/call_button/entry_started');
        expect(types).toContain('opentalk/call_button/entry_finished');
        expect((store.getState() as Record<string, {callButton: {pending?: object}}>)[PLUGIN_STATE_KEY].callButton.pending).toBeUndefined();
    });

    it('joins a meeting already running in the channel through a fresh join and marks it as joining', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 409, json: async () => ({error: 'meeting_active', room_id: 'room-7'})});
        const store = makeStore({connection: true, activeMeetings: {'ch-1': {channelID: 'ch-1', roomID: 'room-7'}}});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(startConferenceConnection).toHaveBeenCalledWith('room-7', 'ch-1', 'alice', store);
        expect(store.dispatch).toHaveBeenCalledWith({type: 'opentalk/call_button/entry_started', payload: {channelID: 'ch-1', joining: true}});
    });

    it('ignores clicks while a meeting is being created and clears the pending entry afterwards', async () => {
        let respond!: (r: object) => void;
        mockFetch.mockReturnValue(new Promise((resolve) => {
            respond = resolve;
        }));
        const store = makeStore({connection: true});
        const action = startMeetingAction(store);
        const first = action({id: 'ch-1'});
        expect((store.getState() as Record<string, {callButton: {pending?: object}}>)[PLUGIN_STATE_KEY].callButton.pending).toEqual({channelID: 'ch-1', joining: false});
        await action({id: 'ch-1'});
        expect(mockFetch).toHaveBeenCalledTimes(1);

        respond({ok: true, json: async () => ({room_id: 'room-1', websocket_url: 'wss://x'})});
        await first;
        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
        expect((store.getState() as Record<string, {callButton: {pending?: object}}>)[PLUGIN_STATE_KEY].callButton.pending).toBeUndefined();
    });

    it.each([
        ['this channel', 'ch-1', 'You are already in this call.'],
        ['another channel', 'ch-2', 'You are already in a call. Leave it to start a new one.'],
    ])('creates nothing while the user is in a call in %s', async (_name, current, message) => {
        jest.mocked(activeConferenceChannelID).mockReturnValue(current);
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(noticeOf(store)).toEqual({kind: 'info', message});
    });

    it('blocks with a reason when the user is already connected to this channel\'s call', async () => {
        const store = makeStore({connection: true, session: {status: 'connected', channelID: 'ch-1'}});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(noticeOf(store)).toEqual({kind: 'info', message: 'You are already in this call.'});
    });

    it('blocks with a reason in an archived channel', async () => {
        const store = makeStore({connection: true, channels: {currentChannelId: 'ch-1', channels: {'ch-1': {id: 'ch-1', type: 'O', delete_at: 10}}}});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(noticeOf(store)).toEqual({kind: 'info', message: 'OpenTalk calls are not available in archived channels.'});
    });

    it('blocks with a reason in a DM with a deactivated user', async () => {
        const store = makeStore({
            connection: true,
            channels: {currentChannelId: 'dm-1', channels: {'dm-1': {id: 'dm-1', type: 'D', name: 'user-1__user-2'}}},
            profiles: {'user-1': {username: 'alice'}, 'user-2': {username: 'bob', delete_at: 5}},
        });
        await startMeetingAction(store)({id: 'dm-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(noticeOf(store)).toEqual({kind: 'info', message: 'OpenTalk calls are not available in direct messages with a deactivated user.'});
    });

    it('blocks with a reason in a popout window', async () => {
        window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockFetch).not.toHaveBeenCalled();
        expect(noticeOf(store)).toEqual({kind: 'info', message: 'OpenTalk calls are only available in the main window.'});
    });

    it.each(['device', 'both'])('opens the connect dialog instead of a browser tab when the connect method is %s', async (method) => {
        const store = makeStore({connection: false, connectMethod: method});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(mockOpen).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
        expect(store.dispatch.mock.calls).toEqual([[{type: 'opentalk/notice/cleared'}], [{type: 'opentalk/device_connect/opened'}]]);
    });

    it('names an unexpected server status', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 500, json: async () => Promise.reject(new SyntaxError('no JSON'))});
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(noticeOf(store)?.message).toBe('Failed to start the call: The server answered with an error (HTTP 500). Try again; if it persists, contact your system administrator.');
        expect((store.getState() as Record<string, {callButton: {pending?: object}}>)[PLUGIN_STATE_KEY].callButton.pending).toBeUndefined();
    });

    it('flips to disconnected and offers to reconnect when the OpenTalk connection is dead', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'reauth_required'})});
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(store.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/set_connected', connected: false});
        expect(noticeOf(store)).toEqual({
            kind: 'error',
            message: 'Failed to start the call: Your OpenTalk account is not connected, or its connection has expired',
            action: 'connect',
        });
        expect(mockOpen).not.toHaveBeenCalled();
    });

    it('tells a user whose Mattermost session is gone to reload, and stays connected', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'unauthorized'})});
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(store.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/oauth/set_connected'}));
        expect(noticeOf(store)?.message).toBe('Failed to start the call: Your Mattermost session is no longer valid. Reload the page and sign in again.');
        expect(noticeOf(store)?.action).toBeUndefined();
    });

    it('points an admin at the Keycloak setup when OpenTalk rejects the plugin token', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 502, json: async () => ({error: 'opentalk_token_rejected'})});
        const store = makeStore({connection: true});
        await startMeetingAction(store)({id: 'ch-1'});
        expect(noticeOf(store)?.message).toContain('audience mapper');
    });
});
