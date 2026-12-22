import type {Action, Store} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

jest.mock('./controller', () => ({
    activeConferenceRoomID: jest.fn(),
    startConferenceConnection: jest.fn(() => Promise.resolve()),
    switchConference: jest.fn(() => Promise.resolve()),
}));

import {activeConferenceRoomID, startConferenceConnection, switchConference} from './controller';
import {claimJoinRequest, handleCallJoinRequest, JOIN_CLAIM_STORAGE_KEY, joinRequestedConference, type CallJoinRequest} from './join_request';

function makeStore(): Store<GlobalState, Action> {
    const fake = {
        dispatch: jest.fn(),
        getState: jest.fn(() => ({entities: {users: {currentUserId: 'u1', profiles: {u1: {username: 'Alice'}}}}})),
        subscribe: jest.fn(),
    };
    return fake as unknown as Store<GlobalState, Action>;
}

const request: CallJoinRequest = {channel_id: 'ch-1', room_id: 'room-1', action: 'join'};

function storedClaim(overrides: Record<string, unknown> = {}) {
    window.localStorage.setItem(JOIN_CLAIM_STORAGE_KEY, JSON.stringify({nonce: 'other', at: Date.now(), ...overrides}));
}

describe('join claim', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        window.localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
        window.localStorage.clear();
    });

    it('lets exactly one of two tabs win', async () => {
        const first = claimJoinRequest();
        const second = claimJoinRequest();

        await jest.advanceTimersByTimeAsync(100);

        expect(await first).toBe(true);
        expect(await second).toBe(false);
        expect(window.localStorage.getItem(JOIN_CLAIM_STORAGE_KEY)).toBeNull();
    });

    it('ignores a stale claim from an earlier tab', async () => {
        storedClaim({at: Date.now() - 60_000});

        const pending = claimJoinRequest();
        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
        expect(window.localStorage.getItem(JOIN_CLAIM_STORAGE_KEY)).toBeNull();
    });

    it('wins and clears its own claim when the settle timer fires after the stale threshold', async () => {
        const pending = claimJoinRequest();
        jest.setSystemTime(Date.now() + 60_000);

        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
        expect(window.localStorage.getItem(JOIN_CLAIM_STORAGE_KEY)).toBeNull();
    });

    it('loses when another tab overwrites the claim during the settle delay', async () => {
        const pending = claimJoinRequest();
        storedClaim();

        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(false);
    });

    it('ignores a malformed stored claim', async () => {
        window.localStorage.setItem(JOIN_CLAIM_STORAGE_KEY, '{');

        const pending = claimJoinRequest();
        await jest.advanceTimersByTimeAsync(100);

        expect(await pending).toBe(true);
    });
});

describe('handleCallJoinRequest', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        window.localStorage.clear();
        delete window.WebappUtils;
    });

    afterEach(() => {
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
        expect(window.localStorage.getItem(JOIN_CLAIM_STORAGE_KEY)).toBeNull();
    });

    it('joins from the winning tab', async () => {
        const firstStore = makeStore();
        const secondStore = makeStore();

        const first = handleCallJoinRequest(request, firstStore);
        const second = handleCallJoinRequest(request, secondStore);
        await jest.advanceTimersByTimeAsync(100);
        await Promise.all([first, second]);

        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', firstStore);
        expect(switchConference).not.toHaveBeenCalled();
    });
});

describe('joinRequestedConference', () => {
    let focus: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(activeConferenceRoomID).mockReturnValue(undefined);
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
