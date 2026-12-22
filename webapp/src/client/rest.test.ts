import {apiURL, cancelDeviceConnect, createMeeting, dismissIncomingCall, endMeeting, getActiveMeeting, getConnectionStatus, getDeviceConnect, getOrCreateDeviceSecret, heartbeat, joinMeeting, MeetingActiveError, pluginURL, RestError, setRingtonePref, startDeviceConnect} from './rest';

describe('URLs under a Mattermost subpath', () => {
    afterEach(() => {
        delete window.basename;
    });

    it('stay root-absolute when Mattermost runs at the root', () => {
        window.basename = '';
        expect(pluginURL('/api/v1/me')).toBe('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/me');
        expect(apiURL('/users/me')).toBe('/api/v4/users/me');
    });

    it('carry the subpath', () => {
        window.basename = '/chat';
        expect(pluginURL('/oauth/start')).toBe('/chat/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start');
        expect(apiURL('/users/me/status/custom')).toBe('/chat/api/v4/users/me/status/custom');
    });

    it('reach the plugin API under the subpath', async () => {
        window.basename = '/chat';
        const mockFetch = jest.fn().mockResolvedValue({ok: true});
        global.fetch = mockFetch;

        await heartbeat('ch-1', 'room-1');

        expect(mockFetch.mock.calls[0][0]).toBe('/chat/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/heartbeat');
        expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({channel_id: 'ch-1', room_id: 'room-1'});
    });
});

describe('getConnectionStatus', () => {
    it('returns the snapshot of a 200', async () => {
        global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({connected: false, connect_method: 'device'})});
        await expect(getConnectionStatus()).resolves.toEqual({connected: false, connect_method: 'device'});
    });

    it('fails instead of reporting a disconnect when the plugin cannot answer', async () => {
        global.fetch = jest.fn().mockResolvedValue({ok: false, status: 503, json: async () => Promise.reject(new SyntaxError('plain text'))});
        await expect(getConnectionStatus()).rejects.toEqual(new RestError(503));
    });
});

describe('getActiveMeeting', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('asks for the channel and returns the running meeting', async () => {
        const meeting = {channel_id: 'ch-1', room_id: 'room-1', host_user_id: 'host-1', host_name: 'Alice', post_id: 'post-1'};
        mockFetch.mockResolvedValue({ok: true, json: async () => ({meeting})});

        await expect(getActiveMeeting('ch/1')).resolves.toEqual(meeting);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toContain('/api/v1/meetings/active?channel_id=ch%2F1');
        expect(init.method).toBe('GET');
    });

    it('returns null when the channel has no meeting', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({meeting: null})});
        await expect(getActiveMeeting('ch-1')).resolves.toBeNull();
    });

    it('fails with the REST code when the plugin rejects the lookup', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 403, json: async () => ({error: 'forbidden'})});
        await expect(getActiveMeeting('ch-1')).rejects.toEqual(new RestError(403, 'forbidden'));
    });
});

describe('joinMeeting', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('POSTs with anti-CSRF header and channel + device_secret', async () => {
        mockFetch.mockResolvedValue({
            ok: true,
            json: async () => ({websocket_url: 'wss://ot.example/v1/signaling/tok'}),
        });
        const out = await joinMeeting('room-1', 'ch-1', 'dev-secret');
        expect(out).toEqual({websocket_url: 'wss://ot.example/v1/signaling/tok'});
        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toContain('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/room-1/join');
        expect(init.method).toBe('POST');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body)).toEqual({channel_id: 'ch-1', device_secret: 'dev-secret'});
    });

    it.each([
        ['missing', {}],
        ['empty', {websocket_url: ''}],
    ])('rejects a response with a %s websocket_url', async (_name, body) => {
        mockFetch.mockResolvedValue({ok: true, json: async () => body});
        await expect(joinMeeting('room-1', 'ch-1', 'dev')).rejects.toThrow('joinMeeting: response carries no websocket_url');
    });

    it('encodes the room_id path segment', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({websocket_url: 'wss://x'})});
        await joinMeeting('room/with#special chars', 'ch-1', 'dev');
        const [url] = mockFetch.mock.calls[0];
        expect(url).toContain('/api/v1/meetings/room%2Fwith%23special%20chars/join');
    });

    it('rejects with the status and the error code of the JSON body', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'reauth_required'})});
        const err = await joinMeeting('room-1', 'ch-1', 'dev').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(RestError);
        expect(err).toMatchObject({status: 401, code: 'reauth_required'});
    });

    it('rejects without a code when the body is not plugin JSON', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 400, json: async () => Promise.reject(new SyntaxError('Unexpected token'))});
        const err = await joinMeeting('room-1', 'ch-1', 'dev').catch((e: unknown) => e);
        expect(err).toMatchObject({status: 400, code: undefined});
    });
});

describe('createMeeting', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('returns the room and the host signaling URL', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({room_id: 'room-1', post_id: 'p', websocket_url: 'wss://ot.example/v1/signaling/t'})});
        await expect(createMeeting('ch-1', 'dev')).resolves.toEqual({room_id: 'room-1', websocket_url: 'wss://ot.example/v1/signaling/t'});
    });

    it('rejects a success response without a signaling URL', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({room_id: 'room-1', post_id: 'p'})});
        await expect(createMeeting('ch-1', 'dev')).rejects.toThrow('createMeeting: response carries no room_id or websocket_url');
    });

    it('reports a meeting already running in the channel with its room', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 409, json: async () => ({error: 'meeting_active', room_id: 'room-7', post_id: 'p', host_user_id: 'u'})});
        const err = await createMeeting('ch-1', 'dev').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(MeetingActiveError);
        expect(err).toMatchObject({status: 409, roomID: 'room-7'});
    });

    it('treats a 409 without a room as a plain failure', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 409, json: async () => ({error: 'conflict'})});
        const err = await createMeeting('ch-1', 'dev').catch((e: unknown) => e);
        expect(err).not.toBeInstanceOf(MeetingActiveError);
        expect(err).toMatchObject({status: 409, code: 'conflict'});
    });

    it.each([
        [401, 'unauthorized'],
        [401, 'reauth_required'],
        [502, 'opentalk_token_rejected'],
        [503, 'opentalk_unavailable'],
    ])('carries status %i with code %s', async (status, code) => {
        mockFetch.mockResolvedValue({ok: false, status, json: async () => ({error: code})});
        await expect(createMeeting('ch-1', 'dev')).rejects.toMatchObject({status, code});
    });
});

describe('setRingtonePref', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('POSTs the enabled flag to /api/v1/ringtone with anti-CSRF headers', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({enabled: true})});

        await setRingtonePref(true);

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toContain('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/ringtone');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body)).toEqual({enabled: true});
    });

    it('throws on non-ok responses', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 500, json: async () => ({error: 'save failed'})});
        await expect(setRingtonePref(false)).rejects.toMatchObject({status: 500});
    });
});

describe('endMeeting', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('POSTs the channel to /api/v1/meetings/end', async () => {
        mockFetch.mockResolvedValue({ok: true});

        await endMeeting('ch-1');

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toBe('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/end');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('include');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body)).toEqual({channel_id: 'ch-1'});
    });

    it('throws on non-ok responses', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 403, json: async () => ({error: 'forbidden'})});
        await expect(endMeeting('ch-1')).rejects.toMatchObject({status: 403, code: 'forbidden'});
    });

    it.each(['opentalk_unavailable', 'opentalk_error'])('reports an end OpenTalk did not confirm (%s)', async (code) => {
        mockFetch.mockResolvedValue({ok: false, status: 502, json: async () => ({error: code})});
        await expect(endMeeting('ch-1')).resolves.toBe('mattermost_only');
    });

    it('throws on a 502 without a plugin code, such as a proxy page', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 502, json: async () => Promise.reject(new SyntaxError('html'))});
        await expect(endMeeting('ch-1')).rejects.toMatchObject({status: 502});
    });
});

describe('state-changing requests', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
        mockFetch.mockResolvedValue({ok: true, status: 200, json: async () => ({room_id: 'room-1', websocket_url: 'wss://x'})});
    });

    afterEach(() => {
        document.cookie = 'MMUSERID=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    });

    it.each([
        ['createMeeting', () => createMeeting('ch-1', 'dev')],
        ['joinMeeting', () => joinMeeting('room-1', 'ch-1', 'dev')],
        ['heartbeat', () => heartbeat('ch-1', 'room-1')],
        ['dismissIncomingCall', () => dismissIncomingCall('ch-1', 'room-1', 'timeout')],
        ['endMeeting', () => endMeeting('ch-1')],
        ['setRingtonePref', () => setRingtonePref(true)],
    ])('%s sends the MMCSRF cookie as X-CSRF-Token', async (_name, call) => {
        document.cookie = 'MMUSERID=user-1';
        document.cookie = 'MMCSRF=csrf-token';

        await call();

        const [, init] = mockFetch.mock.calls[0];
        expect(init.headers['X-CSRF-Token']).toBe('csrf-token');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    it.each([
        ['heartbeat', () => heartbeat('ch-1', 'room-1')],
        ['dismissIncomingCall', () => dismissIncomingCall('ch-1', 'room-1', 'timeout')],
        ['endMeeting', () => endMeeting('ch-1')],
        ['setRingtonePref', () => setRingtonePref(true)],
    ])('%s rejects with the status and the error code', async (_name, call) => {
        mockFetch.mockResolvedValue({ok: false, status: 401, json: async () => ({error: 'unauthorized'})});

        await expect(call()).rejects.toMatchObject({status: 401, code: 'unauthorized'});
    });

    it('omits X-CSRF-Token without an MMCSRF cookie', async () => {
        await heartbeat('ch-1', 'room-1');

        const [, init] = mockFetch.mock.calls[0];
        expect(init.headers).not.toHaveProperty('X-CSRF-Token');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });
});

describe('getOrCreateDeviceSecret', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('keeps one 32-byte hex secret per Mattermost account', () => {
        const alice = getOrCreateDeviceSecret('alice');

        expect(alice).toMatch(/^[0-9a-f]{64}$/);
        expect(getOrCreateDeviceSecret('alice')).toBe(alice);
        expect(window.localStorage.getItem('opentalk:device-secret:v2:alice')).toBe(alice);
    });

    it('gives another account in the same browser its own secret', () => {
        expect(getOrCreateDeviceSecret('bob')).not.toBe(getOrCreateDeviceSecret('alice'));
    });
});

describe('device connect', () => {
    const code = {
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://kc.example/device',
        verification_uri_complete: 'https://kc.example/device?user_code=WDJB-MJHT',
        expires_at: '2026-12-21T13:10:00Z',
    };
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
    });

    it('starts with a POST carrying the anti-CSRF header', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({...code, interval: 5})});

        await expect(startDeviceConnect()).resolves.toEqual(code);

        const [url, init] = mockFetch.mock.calls[0];
        expect(url).toBe('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/connect/device');
        expect(init.method).toBe('POST');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });

    it('fails on a start answer without a code', async () => {
        mockFetch.mockResolvedValue({ok: true, json: async () => ({verification_uri: 'https://kc.example/device'})});
        await expect(startDeviceConnect()).rejects.toThrow('no user_code');
    });

    it('names the refusal of a start', async () => {
        mockFetch.mockResolvedValue({ok: false, status: 429, json: async () => ({error: 'too_many_requests'})});
        await expect(startDeviceConnect()).rejects.toEqual(new RestError(429, 'too_many_requests'));
    });

    it('returns the running code, or null when there is none', async () => {
        mockFetch.mockResolvedValueOnce({ok: true, json: async () => code});
        await expect(getDeviceConnect()).resolves.toEqual(code);

        mockFetch.mockResolvedValueOnce({ok: false, status: 404, json: async () => ({error: 'not_found'})});
        await expect(getDeviceConnect()).resolves.toBeNull();
        expect(mockFetch.mock.calls[1][1].method).toBe('GET');
    });

    it('cancels with a DELETE', async () => {
        mockFetch.mockResolvedValue({ok: true, status: 204});

        await cancelDeviceConnect();

        expect(mockFetch.mock.calls[0][1].method).toBe('DELETE');
        expect(mockFetch.mock.calls[0][1].headers['X-Requested-With']).toBe('XMLHttpRequest');
    });
});
