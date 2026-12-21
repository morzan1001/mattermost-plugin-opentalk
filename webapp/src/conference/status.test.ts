import type * as StatusModule from './status';

const STATUS_URL = '/api/v4/users/me/status/custom';

async function flushPromises(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('OpenTalk custom status', () => {
    const mockFetch = jest.fn();
    let status: typeof StatusModule;

    function mockCurrentStatus(customStatus?: {emoji: string; text: string; duration?: string; expires_at?: string}, restoreOK = true) {
        mockFetch.mockImplementation((url: string, init?: {method?: string; body?: string}) => {
            if (url === '/api/v4/users/me') {
                const props = customStatus ? {customStatus: JSON.stringify(customStatus)} : {};
                return Promise.resolve({ok: true, json: async () => ({props})});
            }
            const isRestore = init?.method === 'PUT' && !init.body?.includes('In an OpenTalk meeting');
            return Promise.resolve({ok: restoreOK || !isRestore});
        });
    }

    async function joinAndLeave() {
        status.setOpenTalkStatus();
        await flushPromises();
        mockFetch.mockClear();
        status.clearOpenTalkStatus();
        await flushPromises();
        return statusWrites().map(([, init]) => [init.method, init.body && JSON.parse(init.body)]);
    }

    function statusWrites() {
        return mockFetch.mock.calls.filter(([url]: [string]) => url === STATUS_URL);
    }

    beforeEach(() => {
        global.fetch = mockFetch;
        mockFetch.mockReset();
        window.localStorage.clear();
        jest.isolateModules(() => {
            status = jest.requireActual('./status');
        });
    });

    it('leaves the status alone when it was never set', () => {
        mockCurrentStatus();

        status.clearOpenTalkStatus();

        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('deletes the meeting status when the user had none before', async () => {
        mockCurrentStatus();
        status.setOpenTalkStatus();
        await flushPromises();
        mockFetch.mockClear();

        status.clearOpenTalkStatus();

        expect(statusWrites()).toEqual([[STATUS_URL, expect.objectContaining({method: 'DELETE'})]]);
    });

    it('sends the MMCSRF cookie as X-CSRF-Token on its writes', async () => {
        document.cookie = 'MMCSRF=csrf-token';
        try {
            mockCurrentStatus();
            status.setOpenTalkStatus();
            await flushPromises();
            status.clearOpenTalkStatus();

            const methods = statusWrites().map(([, init]) => [init.method, init.headers['X-CSRF-Token']]);
            expect(methods).toEqual([['PUT', 'csrf-token'], ['DELETE', 'csrf-token']]);
        } finally {
            document.cookie = 'MMCSRF=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
        }
    });

    it('restores the prior status once and does not delete it on a repeated clear', async () => {
        const vacation = {emoji: 'palm_tree', text: 'Vacation'};
        mockCurrentStatus(vacation);
        status.setOpenTalkStatus();
        await flushPromises();
        mockFetch.mockClear();

        status.clearOpenTalkStatus();
        status.clearOpenTalkStatus();

        expect(statusWrites()).toHaveLength(1);
        const [, init] = statusWrites()[0];
        expect(init.method).toBe('PUT');
        expect(JSON.parse(init.body)).toEqual(vacation);
    });

    it('clears instead of restoring a prior status that expired during the call', async () => {
        mockCurrentStatus({emoji: 'hamburger', text: 'Lunch', duration: 'one_hour', expires_at: new Date(Date.now() - 1000).toISOString()});

        expect(await joinAndLeave()).toEqual([['DELETE', undefined]]);
    });

    it('restores a prior status that has not expired yet', async () => {
        const meeting = {emoji: 'calendar', text: 'Workshop', duration: 'date_and_time', expires_at: new Date(Date.now() + (60 * 60 * 1000)).toISOString()};
        mockCurrentStatus(meeting);

        expect(await joinAndLeave()).toEqual([['PUT', meeting]]);
    });

    it("restores a status set to don't clear, whose expiry is Mattermost's zero time", async () => {
        const away = {emoji: 'palm_tree', text: 'Away', duration: '', expires_at: '0001-01-01T00:00:00Z'};
        mockCurrentStatus(away);

        expect(await joinAndLeave()).toEqual([['PUT', away]]);
    });

    it('clears the meeting status when Mattermost refuses the restore', async () => {
        const vacation = {emoji: 'palm_tree', text: 'Vacation'};
        mockCurrentStatus(vacation, false);

        expect(await joinAndLeave()).toEqual([['PUT', vacation], ['DELETE', undefined]]);
    });

    it('calls the Mattermost API under its subpath', async () => {
        window.basename = '/chat';
        try {
            mockFetch.mockResolvedValue({ok: true, json: async () => ({props: {}})});
            status.setOpenTalkStatus();
            await flushPromises();

            expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(['/chat/api/v4/users/me', '/chat/api/v4/users/me/status/custom']);
        } finally {
            delete window.basename;
        }
    });
});
