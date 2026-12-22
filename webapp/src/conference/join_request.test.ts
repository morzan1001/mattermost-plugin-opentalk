import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

jest.mock('./controller', () => ({
    activeConferenceRoomID: jest.fn(),
    startConferenceConnection: jest.fn(() => Promise.resolve(true)),
    switchConference: jest.fn(() => Promise.resolve(true)),
}));

import {activeConferenceRoomID, startConferenceConnection, switchConference} from './controller';
import {releaseJoinClaim} from './join_claim';
import {claimJoinRequest, joinClaimStorageKey, handleCallJoinRequest, joinRequestedConference, type CallJoinRequest} from './join_request';

function makeStore(): Store<GlobalState, Action> {
    const fake = {
        dispatch: jest.fn(),
        getState: jest.fn(() => ({entities: {users: {currentUserId: 'u1', profiles: {u1: {username: 'Alice'}}}}})),
        subscribe: jest.fn(),
    };
    return fake as unknown as Store<GlobalState, Action>;
}

const KEY = 'ch-1:room-1';
const KEY2 = 'ch-2:room-2';
const request: CallJoinRequest = {channel_id: 'ch-1', room_id: 'room-1', action: 'join'};

const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');

function setWebLocks(value: unknown): void {
    Object.defineProperty(navigator, 'locks', {value, configurable: true});
}

function restoreWebLocks(): void {
    if (originalLocks) {
        Object.defineProperty(navigator, 'locks', originalLocks);
        return;
    }
    delete (navigator as unknown as {locks?: unknown}).locks;
}

function storageKey(key = KEY): string {
    return joinClaimStorageKey(key);
}

function storedClaim(overrides: Record<string, unknown> = {}, key = KEY): void {
    window.localStorage.setItem(storageKey(key), JSON.stringify({nonce: 'other', at: Date.now(), ...overrides}));
}

function installWebLocks(): void {
    const held = new Set<string>();
    const requestLock = jest.fn((name: string, _options: {ifAvailable?: boolean}, callback: (lock: {name: string} | null) => unknown) => {
        if (held.has(name)) {
            return Promise.resolve(callback(null));
        }
        held.add(name);
        const result = callback({name});
        return Promise.resolve(result).finally(() => {
            held.delete(name);
        });
    });
    setWebLocks({request: requestLock});
}

function resetClaims(): void {
    releaseJoinClaim(KEY);
    releaseJoinClaim(KEY2);
}

describe('join claim without Web Locks', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        resetClaims();
        setWebLocks(undefined);
        window.localStorage.clear();
    });

    afterEach(() => {
        resetClaims();
        restoreWebLocks();
        jest.useRealTimers();
        window.localStorage.clear();
    });

    it('lets exactly one of two tabs win and keeps the lease for a late tab', async () => {
        const first = claimJoinRequest(KEY);
        const second = claimJoinRequest(KEY);

        await jest.advanceTimersByTimeAsync(100);

        expect(await first).toBe(true);
        expect(await second).toBe(false);
        expect(window.localStorage.getItem(storageKey())).not.toBeNull();

        jest.advanceTimersByTime(5000);
        expect(await claimJoinRequest(KEY)).toBe(false);
    });

    it('ignores a stale claim from an earlier tab and replaces it', async () => {
        storedClaim({at: Date.now() - 60_000});

        const pending = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
        expect(window.localStorage.getItem(storageKey())).not.toContain('"other"');
    });

    it('wins and keeps its lease when the settle timer fires after the lease threshold', async () => {
        const pending = claimJoinRequest(KEY);
        jest.setSystemTime(Date.now() + 60_000);

        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
        expect(window.localStorage.getItem(storageKey())).not.toBeNull();
    });

    it('loses when another tab overwrites the claim during the settle delay', async () => {
        const pending = claimJoinRequest(KEY);
        storedClaim();

        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(false);
    });

    it('ignores a malformed stored claim', async () => {
        window.localStorage.setItem(storageKey(), '{');

        const pending = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
    });

    it('lets a request for another room claim while an earlier lease is held', async () => {
        const first = claimJoinRequest(KEY);
        const second = claimJoinRequest(KEY2);
        await jest.advanceTimersByTimeAsync(100);

        expect(await first).toBe(true);
        expect(await second).toBe(true);
        expect(window.localStorage.getItem(joinClaimStorageKey(KEY2))).not.toBeNull();
    });

    it('accepts a new claim once the lease expires', async () => {
        const first = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);
        expect(await first).toBe(true);

        jest.setSystemTime(Date.now() + 31_000);
        const next = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);

        expect(await next).toBe(true);
    });

    it('keeps the lease refreshed while the claim is held', async () => {
        const first = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);
        expect(await first).toBe(true);

        await jest.advanceTimersByTimeAsync(31_000);

        expect(await claimJoinRequest(KEY)).toBe(false);
    });

    it('releases the lease so the next command can claim', async () => {
        const first = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);
        expect(await first).toBe(true);

        releaseJoinClaim(KEY);
        expect(window.localStorage.getItem(storageKey())).toBeNull();

        const next = claimJoinRequest(KEY);
        await jest.advanceTimersByTimeAsync(100);
        expect(await next).toBe(true);
    });
});

describe('join claim with Web Locks', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        resetClaims();
        window.localStorage.clear();
        installWebLocks();
    });

    afterEach(() => {
        resetClaims();
        restoreWebLocks();
        jest.useRealTimers();
        window.localStorage.clear();
    });

    it('lets one tab hold the lock, lets another room claim and releases on demand', async () => {
        expect(await claimJoinRequest(KEY)).toBe(true);
        expect(await claimJoinRequest(KEY)).toBe(false);
        expect(await claimJoinRequest(KEY2)).toBe(true);
        expect(window.localStorage.getItem(storageKey())).toBeNull();

        releaseJoinClaim(KEY);
        await Promise.resolve();
        await Promise.resolve();

        expect(await claimJoinRequest(KEY)).toBe(true);
    });

    it('holds the lock until released, past the old lease window', async () => {
        expect(await claimJoinRequest(KEY)).toBe(true);

        await jest.advanceTimersByTimeAsync(31_000);
        expect(await claimJoinRequest(KEY)).toBe(false);

        releaseJoinClaim(KEY);
        await Promise.resolve();
        await Promise.resolve();

        expect(await claimJoinRequest(KEY)).toBe(true);
    });
});

describe('handleCallJoinRequest', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        resetClaims();
        jest.clearAllMocks();
        setWebLocks(undefined);
        jest.mocked(activeConferenceRoomID).mockReturnValue(undefined);
        jest.mocked(startConferenceConnection).mockResolvedValue(true);
        jest.mocked(switchConference).mockResolvedValue(true);
        window.localStorage.clear();
        delete window.WebappUtils;
    });

    afterEach(() => {
        resetClaims();
        restoreWebLocks();
        jest.useRealTimers();
        window.localStorage.clear();
        delete window.WebappUtils;
    });

    it('never claims in a popout window', async () => {
        window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
        const store = makeStore();

        const pending = handleCallJoinRequest(request, store);
        await jest.advanceTimersByTimeAsync(100);
        await pending;

        expect(startConferenceConnection).not.toHaveBeenCalled();
        expect(switchConference).not.toHaveBeenCalled();
        expect(window.localStorage.getItem(storageKey())).toBeNull();
    });

    it('joins from the winning tab and ignores a late tab for the same request', async () => {
        const firstStore = makeStore();
        const secondStore = makeStore();

        const first = handleCallJoinRequest(request, firstStore);
        const second = handleCallJoinRequest(request, secondStore);
        await jest.advanceTimersByTimeAsync(100);
        await Promise.all([first, second]);

        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', firstStore);
        expect(switchConference).not.toHaveBeenCalled();

        await handleCallJoinRequest(request, makeStore());

        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
    });

    it('focuses the window and holds the claim when this tab is already in the requested room', async () => {
        const focus = jest.spyOn(window, 'focus').mockImplementation(() => {});
        try {
            jest.mocked(activeConferenceRoomID).mockReturnValue('room-1');

            const pending = handleCallJoinRequest(request, makeStore());
            await jest.advanceTimersByTimeAsync(100);
            await pending;

            expect(focus).toHaveBeenCalled();
            expect(startConferenceConnection).not.toHaveBeenCalled();
            expect(switchConference).not.toHaveBeenCalled();
            expect(window.localStorage.getItem(storageKey())).not.toBeNull();
            expect(await claimJoinRequest(KEY)).toBe(false);
        } finally {
            focus.mockRestore();
        }
    });

    it('keeps the claim when a switch is superseded by this tab already being in the requested room', async () => {
        let activeRoom: string | undefined = 'room-0';
        jest.mocked(activeConferenceRoomID).mockImplementation(() => activeRoom);
        jest.mocked(switchConference).mockImplementation(() => {
            activeRoom = 'room-1';
            return Promise.resolve(false);
        });

        const pending = handleCallJoinRequest(request, makeStore());
        await jest.advanceTimersByTimeAsync(100);
        await pending;

        expect(switchConference).toHaveBeenCalledTimes(1);
        expect(window.localStorage.getItem(storageKey())).not.toBeNull();
        expect(await claimJoinRequest(KEY)).toBe(false);
    });

    it('refuses a late claim for the same request while the joined call is active', async () => {
        const first = handleCallJoinRequest(request, makeStore());
        await jest.advanceTimersByTimeAsync(100);
        await first;

        await jest.advanceTimersByTimeAsync(31_000);

        expect(await claimJoinRequest(KEY)).toBe(false);
    });

    it('lets a second command for another room claim while the first lease is held', async () => {
        const firstStore = makeStore();
        const secondStore = makeStore();

        const first = handleCallJoinRequest(request, firstStore);
        await jest.advanceTimersByTimeAsync(100);
        await first;

        const secondRequest: CallJoinRequest = {channel_id: 'ch-2', room_id: 'room-2', action: 'join'};
        const second = handleCallJoinRequest(secondRequest, secondStore);
        await jest.advanceTimersByTimeAsync(100);
        await second;

        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', firstStore);
        expect(startConferenceConnection).toHaveBeenCalledWith('room-2', 'ch-2', 'Alice', secondStore);
    });

    it('releases the claim when the join fails so the next tab can try', async () => {
        jest.mocked(startConferenceConnection).mockResolvedValueOnce(false);

        const first = handleCallJoinRequest(request, makeStore());
        await jest.advanceTimersByTimeAsync(100);
        await first;
        expect(window.localStorage.getItem(storageKey())).toBeNull();

        const second = handleCallJoinRequest(request, makeStore());
        await jest.advanceTimersByTimeAsync(100);
        await second;

        expect(startConferenceConnection).toHaveBeenCalledTimes(2);
    });
});

describe('joinRequestedConference', () => {
    let focus: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(activeConferenceRoomID).mockReturnValue(undefined);
        jest.mocked(startConferenceConnection).mockResolvedValue(true);
        jest.mocked(switchConference).mockResolvedValue(true);
        focus = jest.spyOn(window, 'focus').mockImplementation(() => {});
    });

    afterEach(() => {
        focus.mockRestore();
    });

    it('joins and focuses the window when idle', async () => {
        const store = makeStore();

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', store);
    });

    it('only focuses the window when already in the requested room', async () => {
        jest.mocked(activeConferenceRoomID).mockReturnValue('room-1');
        const store = makeStore();

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(startConferenceConnection).not.toHaveBeenCalled();
        expect(switchConference).not.toHaveBeenCalled();
    });

    it('switches when the user is in another call', async () => {
        jest.mocked(activeConferenceRoomID).mockReturnValue('room-2');
        const store = makeStore();

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', store);
        expect(startConferenceConnection).not.toHaveBeenCalled();
    });
});
