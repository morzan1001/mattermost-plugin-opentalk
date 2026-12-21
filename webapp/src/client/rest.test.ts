import {apiURL, createMeeting, dismissIncomingCall, endMeeting, heartbeat, joinMeeting, pluginURL, setRingtonePref} from './rest';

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

        await heartbeat('ch-1');

        expect(mockFetch.mock.calls[0][0]).toBe('/chat/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/heartbeat');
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

    it('throws on non-ok response with status + body in message', async () => {
        mockFetch.mockResolvedValue({
            ok: false,
            status: 502,
            text: async () => 'bad gateway',
        });
        await expect(joinMeeting('room-1', 'ch-1', 'dev')).rejects.toThrow(/502.*bad gateway/);
    });

    it('throws on 404 (no active meeting)', async () => {
        mockFetch.mockResolvedValue({
            ok: false,
            status: 404,
            text: async () => 'no active meeting in this channel',
        });
        await expect(joinMeeting('room-1', 'ch-1', 'dev')).rejects.toThrow(/404/);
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
        mockFetch.mockResolvedValue({ok: false, status: 500, text: async () => 'save failed'});
        await expect(setRingtonePref(false)).rejects.toThrow(/500/);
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
        mockFetch.mockResolvedValue({ok: false, status: 403});
        await expect(endMeeting('ch-1')).rejects.toThrow('endMeeting failed: 403');
    });
});

describe('state-changing requests', () => {
    const mockFetch = jest.fn();
    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
        mockFetch.mockResolvedValue({ok: true, status: 200, json: async () => ({websocket_url: 'wss://x'})});
    });

    afterEach(() => {
        document.cookie = 'MMUSERID=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    });

    it.each([
        ['createMeeting', () => createMeeting('ch-1', 'dev')],
        ['joinMeeting', () => joinMeeting('room-1', 'ch-1', 'dev')],
        ['heartbeat', () => heartbeat('ch-1')],
        ['dismissIncomingCall', () => dismissIncomingCall('ch-1', 'room-1')],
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

    it('omits X-CSRF-Token without an MMCSRF cookie', async () => {
        await heartbeat('ch-1');

        const [, init] = mockFetch.mock.calls[0];
        expect(init.headers).not.toHaveProperty('X-CSRF-Token');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
    });
});
