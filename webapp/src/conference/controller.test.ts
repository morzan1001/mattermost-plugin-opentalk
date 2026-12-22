import {createStore} from 'redux';

// ── shared registry for mock instances ───────────────────────────────────
// A virtual "helpers" module is registered before the real imports so the
// mock factories can use it to hand instances back to tests.
jest.mock('./controller.test.helpers', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reg: {client: any; lk: any; lks: any[]; livekitConnectError: Error | null; livekitConnectFactory: (() => Promise<void>) | null; clientConnectFactory: (() => Promise<void>) | null; livekitAccessFactory: (() => Promise<unknown>) | null} = {client: null, lk: null, lks: [], livekitConnectError: null, livekitConnectFactory: null, clientConnectFactory: null, livekitAccessFactory: null};
    return {
        reg,
        setClient(c: unknown) {
            reg.client = c;
        },
        setLiveKit(l: unknown) {
            reg.lk = l;
            reg.lks.push(l);
        },
    };
}, {virtual: true});

// ── mock: ./client ────────────────────────────────────────────────────────
jest.mock('./client', () => {
    const helpers = require('./controller.test.helpers');

    // Minimal EventEmitter built entirely inside the factory.
    class MockClient {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        private listeners: Record<string, Array<(d: any) => void>> = {};

        constructor() {
            helpers.setClient(this);
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        on(ev: string, cb: (d: any) => void) {
            (this.listeners[ev] = this.listeners[ev] || []).push(cb);
            return () => { /* no-op */ };
        }

        // Called by tests via helpers.reg.client.trigger(ev, data)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        trigger(ev: string, d?: any) {
            (this.listeners[ev] || []).slice().forEach((cb: (x: unknown) => void) => cb(d));
        }

        connect = jest.fn().mockImplementation(() => {
            if (helpers.reg.clientConnectFactory) {
                return helpers.reg.clientConnectFactory();
            }
            return Promise.resolve();
        });
        leave = jest.fn().mockResolvedValue(undefined);
        raiseHand = jest.fn();
        lowerHand = jest.fn();
        enableRaiseHands = jest.fn();
        disableRaiseHands = jest.fn();
        resetRaisedHands = jest.fn();
        debrief = jest.fn();
        mute = jest.fn();
        kick = jest.fn();
        ban = jest.fn();
        updateRole = jest.fn();
        accept = jest.fn();
        admitAll = jest.fn();
        grantScreenShare = jest.fn();
        revokeScreenShare = jest.fn();
        giveConsent = jest.fn();
        requestLivekitAccess = jest.fn().mockImplementation(() => {
            if (helpers.reg.livekitAccessFactory) {
                return helpers.reg.livekitAccessFactory();
            }
            return Promise.resolve({url: 'wss://lk.example', token: 'fresh-tok'});
        });
        getParticipants = jest.fn().mockReturnValue([]);
    }

    return {OpenTalkConferenceClient: MockClient};
});

// ── mock: ./livekit/room ──────────────────────────────────────────────────
jest.mock('./livekit/room', () => {
    const helpers = require('./controller.test.helpers');

    class MockLiveKitRoom {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        private listeners: Record<string, Array<(d: any) => void>> = {};

        constructor() {
            helpers.setLiveKit(this);
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        on(ev: string, cb: (d: any) => void) {
            (this.listeners[ev] = this.listeners[ev] || []).push(cb);
            return () => { /* no-op */ };
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        trigger(ev: string, d?: any) {
            (this.listeners[ev] || []).slice().forEach((cb: (x: unknown) => void) => cb(d));
        }

        connect = jest.fn().mockImplementation(() => {
            if (helpers.reg.livekitConnectFactory) {
                return helpers.reg.livekitConnectFactory();
            }
            return helpers.reg.livekitConnectError ? Promise.reject(helpers.reg.livekitConnectError) : Promise.resolve();
        });
        disconnect = jest.fn().mockResolvedValue(undefined);
        enableMic = jest.fn().mockResolvedValue(undefined);
        disableMic = jest.fn().mockResolvedValue(undefined);
        enableCam = jest.fn().mockResolvedValue(undefined);
        disableCam = jest.fn().mockResolvedValue(undefined);
        enableScreenShareFromStream = jest.fn().mockResolvedValue(undefined);
        disableScreenShare = jest.fn().mockResolvedValue(undefined);
        isMicEnabled = jest.fn().mockReturnValue(false);
        isCamEnabled = jest.fn().mockReturnValue(false);
        isScreenShareEnabled = jest.fn().mockReturnValue(false);
        getLocalIdentity = jest.fn().mockReturnValue('local-id');
        getLocalScreenTrack = jest.fn().mockReturnValue(undefined);
        canShareScreen = jest.fn().mockReturnValue(false);
        startAudio = jest.fn().mockResolvedValue(undefined);
        camTrack: unknown = undefined;
    }

    return {
        LiveKitRoom: MockLiveKitRoom,
        participantIdFromIdentity: (identity: string) => identity.split(':')[0],
    };
});

// ── other mocks ───────────────────────────────────────────────────────────
jest.mock('../client/rest', () => ({
    ...jest.requireActual('../client/rest'),
    getOrCreateDeviceSecret: jest.fn().mockReturnValue('device-secret-xyz'),
    heartbeat: jest.fn().mockResolvedValue(undefined),
    endMeeting: jest.fn().mockResolvedValue('ended'),
    joinMeeting: jest.fn().mockResolvedValue({websocket_url: 'wss://ot.example/v1/signaling/switch-tok'}),
}));

jest.mock('./livekit/desktop_capturer', () => ({
    isElectron: jest.fn().mockReturnValue(false),
    getDesktopSources: jest.fn().mockResolvedValue([{id: 'src-1', name: 'Screen 1', thumbnailURL: ''}]),
    captureDesktopStream: jest.fn().mockResolvedValue({
        getVideoTracks: () => [{kind: 'video'}],
    }),
}));

jest.mock('./livekit/screen_picker', () => ({
    pickScreenSource: jest.fn().mockResolvedValue('src-1'),
}));

jest.mock('./livekit/devices', () => ({
    getMuteOnJoin: jest.fn().mockReturnValue(true), // mute-on-join keeps tests simple
}));

jest.mock('./livekit/track_registry', () => ({
    register: jest.fn(),
    unregister: jest.fn(),
    clear: jest.fn(),
    get: jest.fn(),
}));

// ── module under test ─────────────────────────────────────────────────────
import {
    activeConferenceChannelID,
    activeConferenceRoomID,
    resumeRemoteAudio,
    setActiveStore,
    startConferenceConnection,
    leaveActiveConference,
    leaveEndedMeeting,
    endActiveMeeting,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    raiseLocalHand,
    lowerLocalHand,
    mute,
    muteAll,
    kick,
    ban,
    grantModerator,
    revokeModerator,
    resetHand,
    lowerAllHands,
    setRaiseHandsAllowed,
    admitParticipant,
    admitAllWaiting,
    agreeToConsent,
    declineConsent,
    grantScreenShare,
    revokeScreenShare,
    switchConference,
    retryFailedConference,
    _reset,
} from './controller';
import {releaseJoinClaim} from './join_claim';
import {claimJoinRequest, joinClaimStorageKey, joinRequestedConference} from './join_request';
import {isElectron, getDesktopSources, captureDesktopStream} from './livekit/desktop_capturer';
import {getMuteOnJoin} from './livekit/devices';
import {pickScreenSource} from './livekit/screen_picker';
import * as trackRegistryMock from './livekit/track_registry';
import {JoinCancelledError, SessionEndedError, SignalingError, type ConnectedEvent} from './signaling/conference_room';

import {endMeeting, getOrCreateDeviceSecret, heartbeat, joinMeeting, RestError} from '../client/rest';
import pluginReducer from '../store/reducer';
import {activeMeetingStarted} from '../store/slice_active_meetings';
import {incomingCallReceived, INCOMING_CALL_FRESHNESS_MS} from '../store/slice_incoming_calls';
import {noticeSet} from '../store/slice_notice';
import {sessionReducer, setAudioBlocked, setCamEnabled, setExpanded, setPinnedParticipant, setScreenSharePermitted} from '../store/slice_session';
import {selectActiveMeetingsByChannelID, selectDirectCallOutcome, selectIncomingCallsByChannelID, selectIsOutgoingCallRinging, selectKickedFrom, selectNotice, selectReconnect, selectReconnectFailed, selectSession} from '../util/selectors';

const helpers = require('./controller.test.helpers');

// ── convenience accessors ─────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function c(): any {
    return helpers.reg.client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lkRoom(): any {
    return helpers.reg.lk;
}

// The client's 'connected' payload for a plain join as a non-owner.
function joinedEvent(overrides: Partial<ConnectedEvent> = {}): ConnectedEvent {
    return {
        self: {id: 'self', displayName: 'Alice'},
        peers: [],
        isRoomOwner: false,
        raiseHandsEnabled: true,
        joinMutedAndCameraOff: false,
        waitingRoom: [],
        ...overrides,
    };
}

// ── store helper ──────────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};
let dispatched: AnyAction[] = [];

const PLUGIN_KEY = 'plugins-com.github.morzan1001.mattermost-plugin-opentalk';

function makeTestStore(channelID?: string) {
    dispatched = [];
    const store = createStore(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (state: any = {[PLUGIN_KEY]: {session: {channelID}}}, action: AnyAction) => {
            dispatched.push(action);
            return state;
        },
    );
    return store;
}

// Applies real session actions so getState() reflects dispatched state
// changes — needed to pin ordering, e.g. media capture before teardown.
function makeTestStoreWithSession(session: Record<string, unknown>) {
    dispatched = [];
    const initial = sessionReducer(undefined as never, {type: '@@INIT'}) as unknown as Record<string, unknown>;
    const store = createStore(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (state: any = {[PLUGIN_KEY]: {session: {...initial, ...session}}}, action: AnyAction) => {
            dispatched.push(action);
            if (!action.type.startsWith('opentalk/session/')) {
                return state;
            }
            return {...state,
                [PLUGIN_KEY]: {
                    ...state[PLUGIN_KEY],
                    session: sessionReducer(state[PLUGIN_KEY].session, action),
                },
            };
        },
    );
    return store;
}

// Runs the real plugin reducer, for flows that read slices besides the session.
function makePluginStore() {
    dispatched = [];
    return createStore(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (state: any = {[PLUGIN_KEY]: pluginReducer(undefined, {type: '@@INIT'})}, action: AnyAction) => {
            dispatched.push(action);
            return {...state, [PLUGIN_KEY]: pluginReducer(state[PLUGIN_KEY], action)};
        },
    );
}

function reconnectAttemptsIn(actions: AnyAction[]): number[] {
    return actions.
        filter((a) => a.type === 'opentalk/session/set_reconnect_attempt').
        map((a) => a.payload.attempt);
}

// ── fetch mock ────────────────────────────────────────────────────────────
const mockFetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({})});

// ── setup / teardown ──────────────────────────────────────────────────────
beforeAll(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).fetch = mockFetch;
});

beforeEach(() => {
    _reset();
    helpers.reg.client = null;
    helpers.reg.lk = null;
    helpers.reg.lks = [];
    helpers.reg.livekitConnectError = null;
    helpers.reg.livekitConnectFactory = null;
    helpers.reg.clientConnectFactory = null;
    helpers.reg.livekitAccessFactory = null;
    dispatched = [];
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ok: true, json: async () => ({})});
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

// ── tests ─────────────────────────────────────────────────────────────────

describe('setActiveStore', () => {
    it('does not throw and stores the store reference', () => {
        const store = makeTestStore();
        expect(() => setActiveStore(store)).not.toThrow();
    });
});

describe('startConferenceConnection', () => {
    it('dispatches connectStarted with channelID and roomID', () => {
        const store = makeTestStore();
        startConferenceConnection('room-42', 'ch-99', 'Alice', store);
        const cs = dispatched.find((a) => a.type === 'opentalk/session/connect_started');
        expect(cs).toBeDefined();
        expect(cs?.payload).toMatchObject({channelID: 'ch-99', roomID: 'room-42'});
    });

    it('instantiates client and calls client.connect()', async () => {
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        expect(c().connect).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', 'device-secret-xyz', undefined);
    });

    it('opens a signaling URL the caller already holds', async () => {
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store, 'wss://ot.example/v1/signaling/host-tok');
        expect(c().connect).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', 'device-secret-xyz', 'wss://ot.example/v1/signaling/host-tok');
    });

    it("joins with the current Mattermost account's device secret", async () => {
        const store = createStore(() => ({entities: {users: {currentUserId: 'user-9'}}}));
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        expect(getOrCreateDeviceSecret).toHaveBeenCalledWith('user-9');
    });

    it('is a no-op when already connected (duplicate call)', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        const prevLen = dispatched.length;

        // Only the stale-banner reset may dispatch; no second connection starts.
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched.length).toBe(prevLen + 1);
        expect(dispatched[dispatched.length - 1].type).toBe('opentalk/session/set_reconnect_attempt');
    });
});

describe('media connection from the inline join credentials', () => {
    it('surfaces a notice when the media connection cannot be established', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        helpers.reg.livekitConnectError = new Error('could not establish pc connection');
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://livekit.example', token: 'tok'}}));
        await Promise.resolve();
        await Promise.resolve();

        const notice = dispatched.find((a) => a.type === 'opentalk/notice/set');
        expect(notice?.payload?.kind).toBe('error');
        expect(notice?.payload?.message).toContain('Audio');
        expect(dispatched.some((a) => a.type === 'opentalk/session/set_livekit_connected' && a.payload?.value === false)).toBe(true);
    });

    it('dispatches no notice when the media connection succeeds', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({livekit: {url: 'wss://livekit.example', token: 'tok'}}));
        await Promise.resolve();
        await Promise.resolve();

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
    });
});

describe('"connected" client event', () => {
    it('tells the user when Mattermost refuses the heartbeat that keeps the meeting alive', async () => {
        jest.mocked(heartbeat).mockRejectedValueOnce(new RestError(401, 'unauthorized'));
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        dispatched = [];

        c().trigger('connected', joinedEvent());
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.message).toBe(
            'Mattermost can no longer keep the call alive: Your Mattermost session is no longer valid. Reload the page and sign in again.',
        );
    });

    it('dispatches connected + participantsBulkSet and starts heartbeat', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({
            self: {id: 'p-self', displayName: 'Alice'},
            peers: [{id: 'p-other', displayName: 'Bob'}],
            isRoomOwner: true,
        }));

        const connectedAction = dispatched.find((a) => a.type === 'opentalk/session/connected');
        expect(connectedAction?.payload).toMatchObject({
            participantCount: 2,
            isHost: true,
            localParticipantId: 'p-self',
        });

        const bulkSet = dispatched.find((a) => a.type === 'opentalk/participants/bulk_set');
        expect(bulkSet?.payload?.participants).toHaveLength(2);

        // Heartbeat timer started
        expect(jest.getTimerCount()).toBeGreaterThan(0);
        expect(heartbeat).toHaveBeenCalledWith('ch-1', 'room-1');

        // setOpenTalkStatus first GETs /api/v4/users/me to snapshot the
        // user's prior status, then PUTs the OpenTalk one — flush both
        // microtasks before asserting.
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        expect(mockFetch).toHaveBeenCalledWith(
            '/api/v4/users/me/status/custom',
            expect.objectContaining({method: 'PUT'}),
        );
    });

    it('brings up LiveKit when livekit credentials are inline in connected event', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({
            self: {id: 'p-self', displayName: 'Alice'},
            livekit: {url: 'wss://lk.example', token: 'tok-123'},
        }));
        await Promise.resolve();

        expect(lkRoom().connect).toHaveBeenCalledWith('wss://lk.example', 'tok-123');
    });

    it('grants moderation rights to a non-owner who joins with the moderator role', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice', role: 'moderator'}}));

        const session = (store.getState() as Record<string, Record<string, Record<string, unknown>>>)[PLUGIN_KEY].session;
        expect(session.isHost).toBe(true);
        expect(session.isRoomOwner).toBe(false);
    });

    it('takes raise hands as the room reports it and never toggles it on join', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice', role: 'moderator'}, isRoomOwner: true, raiseHandsEnabled: false}));

        const session = (store.getState() as Record<string, Record<string, Record<string, unknown>>>)[PLUGIN_KEY].session;
        expect(session.raiseHandsEnabled).toBe(false);
        expect(c().enableRaiseHands).not.toHaveBeenCalled();
    });

    it('carries kind, ownership and raised hands of every participant into the store', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({
            self: {id: 'p-self', displayName: 'Alice', role: 'guest', kind: 'guest', isRoomOwner: false, handRaised: true},
            peers: [{id: 'owner', displayName: 'Olga', role: 'moderator', kind: 'registered', isRoomOwner: true, handRaised: false}],
            waitingRoom: [{id: 'g1', displayName: 'Guest'}],
        }));

        const bulkSet = dispatched.find((a) => a.type === 'opentalk/participants/bulk_set');
        expect(bulkSet?.payload?.participants).toEqual([
            {id: 'p-self', displayName: 'Alice', role: 'guest', kind: 'guest', isRoomOwner: false, handRaised: true},
            {id: 'owner', displayName: 'Olga', role: 'moderator', kind: 'registered', isRoomOwner: true, handRaised: false},
        ]);
        expect(dispatched.find((a) => a.type === 'opentalk/waiting_room/set')?.payload).toEqual({participants: [{id: 'g1', displayName: 'Guest'}]});
    });
});

describe('"closed" client event', () => {
    it('dispatches disconnected + participantsReset, stops heartbeat, clears status', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice'}}));

        dispatched = [];
        mockFetch.mockReset();
        mockFetch.mockResolvedValue({ok: true});

        c().trigger('closed', {recoverable: false, reason: 'room_deleted'});

        const types = dispatched.map((a) => a.type);
        expect(types).toContain('opentalk/session/disconnected');
        expect(types).toContain('opentalk/participants/reset');
        expect(jest.getTimerCount()).toBe(0);
        expect(mockFetch).toHaveBeenCalledWith(
            '/api/v4/users/me/status/custom',
            expect.objectContaining({method: 'DELETE'}),
        );
    });
});

describe('join failures', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    it('reports a join-phase socket failure once, through the connect rejection', async () => {
        const store = makeTestStore();
        let rejectConnect!: (e: Error) => void;

        helpers.reg.clientConnectFactory = (): Promise<void> => new Promise((_resolve, reject) => {
            rejectConnect = reject;
        });
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        rejectConnect(new SignalingError('could not connect to the signaling server'));
        await flush();

        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/disconnected');
        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload.message)).toEqual(['Could not join the call: The connection to OpenTalk failed']);
    });

    it('does not blame OpenTalk when the join request itself fails', async () => {
        const store = makeTestStore();
        helpers.reg.clientConnectFactory = () => Promise.reject(new TypeError('Failed to fetch'));
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload.message)).toEqual(['Could not join the call: The request failed. Check your connection and try again']);
    });
});

describe('classified drop notices', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    async function connectActive(withLiveKit = false) {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            ...(withLiveKit && {livekit: {url: 'wss://lk.example', token: 'tok'}}),
        }));
        await Promise.resolve();
    }

    function notices(): AnyAction[] {
        return dispatched.filter((a) => a.type === 'opentalk/notice/set');
    }

    it.each([
        ['kicked', 'error', 'A moderator removed you from the call'],
        ['banned', 'error', 'A moderator banned you from the call'],
        ['guest_access_disabled', 'error', 'Guest access to the call was turned off'],
        ['debriefed', 'info', 'A moderator ended the call'],
        ['room_deleted', 'info', 'The call has ended'],
        ['idle_timeout_reached', 'info', 'The call has ended'],
        ['time_limit_reached', 'info', 'The call reached its time limit'],
    ])('names the reason when the server ends the session with %s', async (reason, kind, message) => {
        await connectActive();
        dispatched = [];

        c().trigger('closed', {recoverable: false, reason});
        await flush();

        expect(notices()).toHaveLength(1);
        expect(notices()[0].payload).toEqual({kind, message});
        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/disconnected');
    });

    it('explains that an end-to-end encrypted room cannot be joined from Mattermost', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new SessionEndedError('encrypted'));
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(notices()).toHaveLength(1);
        expect(notices()[0].payload.message).toContain('end-to-end encrypted');
        expect(lkRoom()).toBeNull();
    });

    it('reports a join the server refuses as full without the join-failure prefix', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new SessionEndedError('room_full'));
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(notices()).toHaveLength(1);
        expect(notices()[0].payload).toEqual({kind: 'error', message: 'The call is full. Try again later'});
    });

    it('defers a close during the join to the connect rejection path', async () => {
        let rejectConnect!: (e: Error) => void;

        helpers.reg.clientConnectFactory = (): Promise<void> => new Promise((_resolve, reject) => {
            rejectConnect = reject;
        });
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('closed', {recoverable: true});
        await flush();

        // The rejection path owns join-phase reporting; reporting here too
        // would double up with the join-failure toast.
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();

        rejectConnect(new Error('socket closed before joinSuccess'));
        await flush();

        expect(notices()).toHaveLength(1);
        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/disconnected');
    });
});

describe('auto rejoin', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    const advanceAndFlush = async (ms: number) => {
        jest.advanceTimersByTime(ms);
        await flush();
    };

    async function connectActive(withLiveKit = false) {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            ...(withLiveKit && {livekit: {url: 'wss://lk.example', token: 'tok'}}),
        }));
        await Promise.resolve();
        return store;
    }

    function reconnectAttempts(): number[] {
        return reconnectAttemptsIn(dispatched);
    }

    function notices(): AnyAction[] {
        return dispatched.filter((a) => a.type === 'opentalk/notice/set');
    }

    it('immediately rejoins through a fresh connection after a recoverable close', async () => {
        await connectActive();
        const firstClient = c();
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();

        expect(reconnectAttempts()).toEqual([1]);
        expect(c()).not.toBe(firstClient);

        c().trigger('connected', joinedEvent());
        await flush();

        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/connected');
        expect(jest.getTimerCount()).toBeGreaterThan(0);
        expect(notices()).toHaveLength(0);
    });

    it('restores the layout, pin and call timer after rejoining', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({peers: [{id: 'p1', displayName: 'Bob'}, {id: 'p2', displayName: 'Cleo'}]}));
        await Promise.resolve();
        const joinedAt = selectSession(store.getState()).joinedAt;
        store.dispatch(setExpanded(true));
        store.dispatch(setPinnedParticipant('p1'));

        c().trigger('closed', {recoverable: true});
        await flush();
        expect(selectSession(store.getState())).toMatchObject({status: 'reconnecting', channelID: 'ch-1', roomID: 'room-1', joinedAt, expanded: false});

        jest.spyOn(Date, 'now').mockReturnValue((joinedAt ?? 0) + 60000);
        try {
            c().trigger('connected', joinedEvent({peers: [{id: 'p1', displayName: 'Bob'}]}));
        } finally {
            jest.mocked(Date.now).mockRestore();
        }

        expect(selectSession(store.getState())).toMatchObject({status: 'connected', expanded: true, pinnedParticipantId: 'p1', joinedAt});
    });

    it('drops a pin on someone who left while the call was rejoining', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({peers: [{id: 'p1', displayName: 'Bob'}]}));
        await Promise.resolve();
        store.dispatch(setPinnedParticipant('p1'));

        c().trigger('closed', {recoverable: true});
        await flush();
        c().trigger('connected', joinedEvent());

        expect(selectSession(store.getState()).pinnedParticipantId).toBeUndefined();
    });

    it('starts a fresh join with a fresh view and timer', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        store.dispatch(setExpanded(true));
        c().trigger('closed', {recoverable: true});
        await flush();
        await leaveActiveConference();

        startConferenceConnection('room-2', 'ch-2', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        expect(selectSession(store.getState()).expanded).toBe(false);
    });

    it('retries every 5s and reports once after five failed attempts', async () => {
        await connectActive();
        let failures = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new SignalingError('server down'));
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        for (let i = 2; i <= 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await advanceAndFlush(5000);
            expect(reconnectAttempts()).toContain(i);
        }

        expect(failures).toBe(5);
        expect(notices()).toHaveLength(1);
        expect(notices()[0].payload?.message).toBe('Could not restore the call connection: The connection to OpenTalk failed');

        await advanceAndFlush(30 * 1000);
        expect(failures).toBe(5);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('stops at once and names the reason when the server refuses the rejoin', async () => {
        await connectActive();
        let attempts = 0;
        helpers.reg.clientConnectFactory = (): Promise<void> => {
            attempts += 1;
            return Promise.reject(new RestError(404, 'not_found'));
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        await advanceAndFlush(30 * 1000);

        expect(attempts).toBe(1);
        expect(reconnectAttempts()).toEqual([1]);
        expect(notices().map((n) => n.payload?.message)).toEqual(['Could not restore the call connection: This call is no longer running']);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('keeps the call, timer and attempt count while it waits to retry', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        const joinedAt = selectSession(store.getState()).joinedAt;
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new SignalingError('server down'));

        c().trigger('closed', {recoverable: true});
        await flush();

        const waiting = selectSession(store.getState());
        expect(waiting).toMatchObject({
            status: 'reconnecting',
            channelID: 'ch-1',
            roomID: 'room-1',
            joinedAt,
            reconnectAttempt: 1,
            reconnectRetryAt: Date.now() + 5000,
        });
        expect(selectReconnect(store.getState())).toEqual({
            active: true,
            attempt: 1,
            maxAttempts: 5,
            retryAt: Date.now() + 5000,
        });

        let finishAttempt!: () => void;
        helpers.reg.clientConnectFactory = (): Promise<void> => new Promise((resolve) => {
            finishAttempt = resolve;
        });
        await advanceAndFlush(5000);

        const retrying = selectSession(store.getState());
        expect(retrying).toMatchObject({status: 'reconnecting', reconnectAttempt: 2, joinedAt});
        expect(retrying.reconnectRetryAt).toBeUndefined();
        finishAttempt();
        await flush();
    });

    it('offers a direct retry once the rejoin loop runs out of attempts', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new SignalingError('server down'));
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        for (let i = 0; i < 4; i++) {
            // eslint-disable-next-line no-await-in-loop
            await advanceAndFlush(5000);
        }

        expect(selectSession(store.getState())).toMatchObject({
            status: 'idle',
            reconnectAttempt: 0,
            reconnectFailed: {channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'},
        });
        expect(selectReconnectFailed(store.getState())).toEqual({channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'});
        expect(notices()[0]?.payload?.action).toBe('rejoin');

        helpers.reg.clientConnectFactory = null;
        retryFailedConference();
        await flush();

        expect(selectReconnectFailed(store.getState())).toBeNull();
        expect(c().connect).toHaveBeenLastCalledWith('room-1', 'ch-1', expect.any(String), 'device-secret-xyz', undefined);
    });

    it('clears the retry offer when the meeting ends', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new SignalingError('server down'));

        c().trigger('closed', {recoverable: true});
        await flush();
        for (let i = 0; i < 4; i++) {
            // eslint-disable-next-line no-await-in-loop
            await advanceAndFlush(5000);
        }
        expect(selectReconnectFailed(store.getState())?.roomID).toBe('room-1');
        dispatched = [];

        leaveEndedMeeting('room-1');

        expect(selectReconnectFailed(store.getState())).toBeNull();
        expect(dispatched).toContainEqual({type: 'opentalk/session/reconnect_failed_cleared'});
        expect(dispatched).toContainEqual({type: 'opentalk/notice/cleared'});
    });

    it('clears a give-up retry offer and its notice when the user joins another call manually', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new SignalingError('server down'));

        c().trigger('closed', {recoverable: true});
        await flush();
        for (let i = 0; i < 4; i++) {
            // eslint-disable-next-line no-await-in-loop
            await advanceAndFlush(5000);
        }
        expect(selectReconnectFailed(store.getState())?.roomID).toBe('room-1');
        expect(selectNotice(store.getState()).action).toBe('rejoin');

        helpers.reg.clientConnectFactory = null;
        startConferenceConnection('room-2', 'ch-2', 'Alice', store);
        await flush();

        expect(selectReconnectFailed(store.getState())).toBeNull();
        expect(selectNotice(store.getState()).message).toBeNull();
        expect(c().connect).toHaveBeenLastCalledWith('room-2', 'ch-2', 'Alice', 'device-secret-xyz', undefined);
    });

    it('drops a stale rejoin notice when retry is clicked after the offer is gone', () => {
        const store = makePluginStore();
        setActiveStore(store);
        store.dispatch(noticeSet({kind: 'error', message: 'Could not restore the call connection', action: 'rejoin'}));
        dispatched = [];

        retryFailedConference();

        expect(selectNotice(store.getState()).message).toBeNull();
        expect(dispatched).toContainEqual({type: 'opentalk/notice/cleared'});
    });

    it('offers to reconnect the account when the host rejoin finds the OpenTalk connection dead', async () => {
        await connectActive();
        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(401, 'reauth_required'));
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();

        expect(dispatched).toContainEqual({type: 'opentalk/oauth/set_connected', connected: false});
        expect(notices()[0]?.payload?.action).toBe('connect');
    });

    it('keeps retrying while OpenTalk is temporarily unavailable', async () => {
        await connectActive();
        let attempts = 0;
        helpers.reg.clientConnectFactory = (): Promise<void> => {
            attempts += 1;
            return attempts < 3 ? Promise.reject(new RestError(503, 'opentalk_unavailable')) : Promise.resolve();
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        await advanceAndFlush(5000);
        await advanceAndFlush(5000);

        expect(attempts).toBe(3);
        expect(notices()).toHaveLength(0);
    });

    async function dropAndRejoin() {
        c().trigger('closed', {recoverable: true});
        await flush();
        c().trigger('connected', joinedEvent());
        await flush();
    }

    it('gives up on a call that keeps dropping right after every rejoin', async () => {
        await connectActive();
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await dropAndRejoin();
        }
        expect(notices()).toHaveLength(0);
        const last = c();
        dispatched = [];

        last.trigger('closed', {recoverable: true});
        await flush();

        expect(c()).toBe(last);
        expect(reconnectAttempts()).toHaveLength(0);
        expect(notices().map((n) => n.payload?.message)).toEqual(['The call connection keeps dropping. Join the call again once the connection is stable.']);
        expect(notices()[0]?.payload?.action).toBe('rejoin');
        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/disconnected');
        expect(dispatched).toContainEqual({
            type: 'opentalk/session/reconnect_failed',
            payload: {reason: {channelID: 'ch-1', roomID: 'room-1', reason: 'too_many_drops'}},
        });
    });

    it('allows drops that are spread out over time', async () => {
        await connectActive();
        for (let i = 0; i < 8; i++) {
            // eslint-disable-next-line no-await-in-loop
            await dropAndRejoin();
            jest.setSystemTime(Date.now() + (2 * 60 * 1000));
        }
        expect(notices()).toHaveLength(0);
    });

    it('a fresh join by the user starts with a fresh drop budget', async () => {
        await connectActive();
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await dropAndRejoin();
        }
        await leaveActiveConference();
        await connectActive();
        dispatched = [];

        await dropAndRejoin();

        expect(notices()).toHaveLength(0);
        expect(reconnectAttempts()).toEqual([1]);
    });

    it('an explicit leave cancels a pending rejoin', async () => {
        await connectActive();
        let failures = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new Error('server down'));
        };
        c().trigger('closed', {recoverable: true});
        await flush();
        expect(failures).toBe(1);

        await leaveActiveConference();

        // The leave itself clears the banner state and the scheduled retry.
        expect(jest.getTimerCount()).toBe(0);
        expect(reconnectAttemptsIn(dispatched)).toEqual([0, 1, 0]);
        dispatched = [];

        await advanceAndFlush(60 * 1000);

        expect(failures).toBe(1);
        expect(notices()).toHaveLength(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('the end of the meeting being restored cancels a pending rejoin', async () => {
        await connectActive();
        let failures = 0;
        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new Error('server down'));
        };
        c().trigger('closed', {recoverable: true});
        await flush();

        leaveEndedMeeting('room-1');
        await advanceAndFlush(60 * 1000);

        expect(failures).toBe(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a manual join cancels a pending rejoin', async () => {
        await connectActive();
        let failures = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new Error('server down'));
        };
        c().trigger('closed', {recoverable: true});
        await flush();
        expect(failures).toBe(1);

        helpers.reg.clientConnectFactory = null;
        const store2 = makeTestStore();
        startConferenceConnection('room-9', 'ch-9', 'Bob', store2);
        await Promise.resolve();
        dispatched = [];

        await advanceAndFlush(60 * 1000);

        expect(failures).toBe(1);
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await flush();
        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/connected');
        expect(reconnectAttempts()).toHaveLength(0);
    });

    it('a terminal close does not schedule a rejoin', async () => {
        await connectActive();
        let failures = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new Error('server down'));
        };
        dispatched = [];

        c().trigger('closed', {recoverable: false, reason: 'kicked'});
        await flush();
        await advanceAndFlush(30 * 1000);

        expect(failures).toBe(0);
        expect(reconnectAttempts()).toHaveLength(0);
        expect(notices()[0]?.payload?.message).toBe('A moderator removed you from the call');
    });

    async function connectWithLiveCamera() {
        const store = makeTestStoreWithSession({channelID: 'ch-1', micEnabled: true, camEnabled: true});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();
        lkRoom().trigger('connected');

        // The camera went live during the call, as the slice would reflect.
        store.dispatch(setCamEnabled(true));
        return store;
    }

    function expectCameraRestored(restoredLk: {enableCam: jest.Mock}) {
        expect(restoredLk.enableCam).toHaveBeenCalled();
        expect(trackRegistryMock.register).toHaveBeenCalled();
        expect(dispatched.some((a) => a.type === 'opentalk/tracks/subscribed' && a.payload?.kind === 'video' && a.payload?.participantId === 'local-id')).toBe(true);
        expect(dispatched.some((a) => a.type === 'opentalk/session/set_cam_enabled' && a.payload?.value === true)).toBe(true);

        // Mute-on-join stays authoritative for the mic even when it was live before the drop.
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled' && a.payload?.value === true)).toBeUndefined();
    }

    it('a LiveKit-only drop reconnects media with fresh credentials and keeps the signaling session', async () => {
        await connectWithLiveCamera();
        const droppedLk = lkRoom();
        const signaling = c();

        dispatched = [];
        droppedLk.trigger('disconnected', {recoverable: true});
        await flush();

        expect(signaling.requestLivekitAccess).toHaveBeenCalledTimes(1);
        expect(signaling.leave).not.toHaveBeenCalled();
        expect(c()).toBe(signaling);
        expect(reconnectAttempts()).toEqual([]);
        expect(dispatched.some((a) => a.type === 'opentalk/session/set_livekit_connected' && a.payload?.value === false)).toBe(true);

        const restoredLk = lkRoom();
        expect(restoredLk).not.toBe(droppedLk);
        expect(restoredLk.connect).toHaveBeenCalledWith('wss://lk.example', 'fresh-tok');

        restoredLk.camTrack = {kind: 'video'};
        jest.mocked(trackRegistryMock.register).mockClear();
        restoredLk.trigger('connected');
        await flush();

        expectCameraRestored(restoredLk);
    });

    it('stops recovering media that keeps dropping and leaves the call', async () => {
        await connectWithLiveCamera();
        const signaling = c();
        for (let i = 0; i < 5; i++) {
            lkRoom().trigger('disconnected', {recoverable: true});
            // eslint-disable-next-line no-await-in-loop
            await flush();
            lkRoom().trigger('connected');
        }
        expect(signaling.requestLivekitAccess).toHaveBeenCalledTimes(5);
        dispatched = [];

        lkRoom().trigger('disconnected', {recoverable: true});
        await flush();

        expect(signaling.requestLivekitAccess).toHaveBeenCalledTimes(5);
        expect(signaling.leave).toHaveBeenCalled();
        expect(notices().map((n) => n.payload?.message)).toEqual(['The call connection keeps dropping. Join the call again once the connection is stable.']);
    });

    it('leaves a new call untouched when the old drop-teardown finishes disconnecting media afterwards', async () => {
        const store = await connectWithLiveCamera();
        for (let i = 0; i < 5; i++) {
            lkRoom().trigger('disconnected', {recoverable: true});
            // eslint-disable-next-line no-await-in-loop
            await flush();
            lkRoom().trigger('connected');
            // eslint-disable-next-line no-await-in-loop
            await flush();
        }
        const oldLk = lkRoom();
        let finishDisconnect!: () => void;
        oldLk.disconnect.mockReturnValueOnce(new Promise<void>((resolve) => {
            finishDisconnect = resolve;
        }));
        dispatched = [];

        oldLk.trigger('disconnected', {recoverable: true});
        await flush();
        expect(selectSession(store.getState()).reconnectFailed).toEqual({channelID: 'ch-1', roomID: 'room-1', reason: 'too_many_drops'});

        helpers.reg.clientConnectFactory = null;
        helpers.reg.livekitConnectFactory = null;
        const starting = startConferenceConnection('room-2', 'ch-2', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}, livekit: {url: 'wss://lk.example', token: 'tok-new'}}));
        await flush();
        await starting;
        const newClient = c();
        dispatched = [];

        finishDisconnect();
        await flush();

        expect(dispatched.find((a) => a.type === 'opentalk/session/reconnect_failed')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(selectSession(store.getState())).toMatchObject({status: 'connected', channelID: 'ch-2', roomID: 'room-2'});
        expect(newClient.leave).not.toHaveBeenCalled();
    });

    it('falls back to a full rejoin when no fresh media credentials arrive', async () => {
        await connectWithLiveCamera();
        const droppedLk = lkRoom();
        const signalingBeforeDrop = c();
        helpers.reg.livekitAccessFactory = () => Promise.reject(new Error('no livekit credentials from the signaling server'));

        dispatched = [];
        droppedLk.trigger('disconnected', {recoverable: true});
        await flush();

        expect(signalingBeforeDrop.leave).toHaveBeenCalled();
        expect(reconnectAttempts()).toEqual([1]);

        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await flush();
        const restoredLk = lkRoom();
        restoredLk.camTrack = {kind: 'video'};
        jest.mocked(trackRegistryMock.register).mockClear();
        restoredLk.trigger('connected');
        await flush();

        expectCameraRestored(restoredLk);
    });

    it('does not rejoin when a moderator moved the user to the waiting room during a media recovery', async () => {
        const store = await connectWithLiveCamera();
        const signaling = c();
        let rejectAccess!: (e: Error) => void;
        helpers.reg.livekitAccessFactory = () => new Promise((_resolve, reject) => {
            rejectAccess = reject;
        });
        dispatched = [];
        lkRoom().trigger('disconnected', {recoverable: true});
        await flush();

        signaling.trigger('waiting');
        rejectAccess(new Error('sent to the waiting room'));
        await flush();

        expect(signaling.leave).not.toHaveBeenCalled();
        expect(reconnectAttempts()).toEqual([]);
        expect(selectSession(store.getState()).status).toBe('waiting');
    });

    it('falls back to a full rejoin when media cannot reconnect with the fresh credentials', async () => {
        await connectWithLiveCamera();
        const signalingBeforeDrop = c();
        dispatched = [];

        helpers.reg.livekitConnectError = new Error('lk down');
        lkRoom().trigger('disconnected', {recoverable: true});
        await flush();

        expect(signalingBeforeDrop.requestLivekitAccess).toHaveBeenCalled();
        expect(signalingBeforeDrop.leave).toHaveBeenCalled();
        expect(reconnectAttempts()).toEqual([1]);
    });

    it('starts exactly one rejoin when signaling and media both drop', async () => {
        await connectActive(true);
        const droppedLk = lkRoom();
        let joins = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            joins += 1;
            return Promise.resolve();
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        droppedLk.trigger('disconnected', {recoverable: true});
        await flush();

        expect(joins).toBe(1);
        expect(reconnectAttempts()).toEqual([1]);
    });

    it('an explicit leave during an in-flight attempt stops the loop quietly', async () => {
        await connectActive();
        let failures = 0;
        const attemptSink: {reject?: (err: Error) => void} = {};

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            if (failures === 1) {
                return Promise.reject(new Error('server down'));
            }
            return new Promise((_resolve, reject) => {
                attemptSink.reject = reject;
            });
        };

        c().trigger('closed', {recoverable: true});
        await flush();
        expect(failures).toBe(1);

        await advanceAndFlush(5 * 1000);
        expect(failures).toBe(2);

        await leaveActiveConference();
        attemptSink.reject?.(new JoinCancelledError());
        await flush();

        expect(failures).toBe(2);
        expect(notices()).toHaveLength(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a leave during the drop-teardown gap cancels the queued rejoin', async () => {
        await connectActive(true);
        const droppedLk = lkRoom();
        dispatched = [];
        let failures = 0;

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            return Promise.reject(new Error('server down'));
        };

        // Hold the LiveKit disconnect open so the leave lands inside the gap
        // between drop and first rejoin attempt.
        const sink: {resolve?: () => void} = {};
        droppedLk.disconnect = jest.fn().mockReturnValue(new Promise<void>((resolve) => {
            sink.resolve = resolve;
        }));

        droppedLk.trigger('disconnected', {recoverable: true});
        await leaveActiveConference();
        sink.resolve?.();
        await flush();
        await advanceAndFlush(60 * 1000);

        expect(failures).toBe(0);
        expect(reconnectAttempts()).toEqual([0]);
        expect(notices()).toHaveLength(0);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a terminal close during an attempt stops the loop with one terminal notice', async () => {
        await connectActive();
        let failures = 0;
        const attemptSink: {reject?: (err: Error) => void} = {};

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            if (failures === 1) {
                return Promise.reject(new Error('server down'));
            }
            return new Promise((_resolve, reject) => {
                attemptSink.reject = reject;
            });
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        expect(failures).toBe(1);

        await advanceAndFlush(5 * 1000);
        expect(failures).toBe(2);

        // The room was deleted while the retry was still joining.
        c().trigger('closed', {recoverable: false, reason: 'room_deleted'});
        attemptSink.reject?.(new SessionEndedError('room_deleted'));
        await flush();

        expect(failures).toBe(2);
        expect(notices()).toHaveLength(1);
        expect(notices()[0].payload?.message).toBe('The call has ended');

        await advanceAndFlush(60 * 1000);
        expect(failures).toBe(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('a manual join during an in-flight attempt takes over the connection', async () => {
        const store = makeTestStoreWithSession({channelID: 'ch-1'});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();

        let failures = 0;
        const attemptSink: {reject?: (err: Error) => void} = {};

        helpers.reg.clientConnectFactory = (): Promise<void> => {
            failures += 1;
            if (failures === 1) {
                return Promise.reject(new Error('server down'));
            }
            return new Promise((_resolve, reject) => {
                attemptSink.reject = reject;
            });
        };
        dispatched = [];

        c().trigger('closed', {recoverable: true});
        await flush();
        expect(failures).toBe(1);

        await advanceAndFlush(5 * 1000);
        expect(failures).toBe(2);

        // The user joins another meeting while attempt 2 is still connecting.
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.resolve();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store);
        await flush();

        expect(c().connect).toHaveBeenLastCalledWith('room-2', 'ch-2', 'Bob', 'device-secret-xyz', undefined);

        // The superseded attempt's rejection must stay fully inert.
        attemptSink.reject?.(new Error('server down'));
        await flush();

        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await flush();

        expect(dispatched.some((a) => a.type === 'opentalk/session/connected' && a.payload?.localParticipantId === 'self')).toBe(true);
        expect(reconnectAttempts()).toEqual([1, 2, 0]);
        expect(notices()).toHaveLength(0);
    });

    it('restores the pre-drop camera when the first media connect after a rejoin fails after emitting disconnected', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await flush();
        lkRoom().trigger('connected');
        await flush();
        store.dispatch(setCamEnabled(true));

        c().trigger('closed', {recoverable: true});
        await flush();
        const rejoinClient = c();
        let rejectFirst!: (err: Error) => void;
        let connects = 0;
        helpers.reg.livekitConnectFactory = () => {
            connects += 1;
            if (connects === 1) {
                return new Promise<void>((_resolve, reject) => {
                    rejectFirst = reject;
                });
            }
            return Promise.resolve();
        };
        rejoinClient.trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-2'}}));
        const failedLk = lkRoom();
        failedLk.trigger('disconnected', {recoverable: true});
        await flush();

        rejectFirst(new Error('lk down'));
        await flush();
        const recoveredLk = lkRoom();
        expect(recoveredLk).not.toBe(failedLk);
        recoveredLk.trigger('connected');
        await flush();

        expect(recoveredLk.enableCam).toHaveBeenCalled();
        expect(dispatched.some((a) => a.type === 'opentalk/session/set_cam_enabled' && a.payload?.value === true)).toBe(true);
    });

    it('restores the camera when signaling closes while fresh media credentials are still pending', async () => {
        await connectWithLiveCamera();
        const droppedLk = lkRoom();
        const signaling = c();
        let resolveAccess!: (value: {url: string; token: string}) => void;
        helpers.reg.livekitAccessFactory = () => new Promise((resolve) => {
            resolveAccess = resolve;
        });

        droppedLk.trigger('disconnected', {recoverable: true});
        await flush();
        expect(signaling.requestLivekitAccess).toHaveBeenCalledTimes(1);

        signaling.trigger('closed', {recoverable: true});
        await flush();
        const rejoinClient = c();
        expect(rejoinClient).not.toBe(signaling);

        rejoinClient.trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-2'}}));
        await flush();
        const restoredLk = lkRoom();
        resolveAccess({url: 'wss://lk.example', token: 'stale-token'});
        await flush();

        expect(lkRoom()).toBe(restoredLk);
        expect(restoredLk.connect).toHaveBeenCalledWith('wss://lk.example', 'tok-2');
        restoredLk.camTrack = {kind: 'video'};
        jest.mocked(trackRegistryMock.register).mockClear();
        dispatched = [];
        restoredLk.trigger('connected');
        await flush();
        expectCameraRestored(restoredLk);
    });

    it('keeps the pre-drop camera when signaling closes while the rejoined media room is still connecting', async () => {
        await connectWithLiveCamera();
        const firstLk = lkRoom();
        firstLk.trigger('disconnected', {recoverable: true});
        await flush();
        const recoveredLk = lkRoom();
        expect(recoveredLk).not.toBe(firstLk);

        c().trigger('closed', {recoverable: true});
        await flush();
        const rejoinClient = c();
        rejoinClient.trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-2'}}));
        await flush();
        const rejoinedLk = lkRoom();
        expect(rejoinedLk).not.toBe(recoveredLk);

        rejoinClient.trigger('closed', {recoverable: true});
        await flush();
        const secondRejoinClient = c();
        expect(secondRejoinClient).not.toBe(rejoinClient);

        secondRejoinClient.trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-3'}}));
        await flush();
        const restoredLk = lkRoom();
        expect(restoredLk).not.toBe(rejoinedLk);
        restoredLk.camTrack = {kind: 'video'};
        jest.mocked(trackRegistryMock.register).mockClear();
        dispatched = [];
        restoredLk.trigger('connected');
        await flush();
        expectCameraRestored(restoredLk);
    });

    it('keeps the default auto-mic when signaling closes before first media connects', async () => {
        jest.mocked(getMuteOnJoin).mockReturnValue(false);
        try {
            const store = makePluginStore();
            startConferenceConnection('room-1', 'ch-1', 'Alice', store);
            await flush();
            c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
            const firstLk = lkRoom();

            c().trigger('closed', {recoverable: true});
            await flush();
            const rejoinClient = c();
            rejoinClient.trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-2'}}));
            await flush();
            const restoredLk = lkRoom();
            expect(restoredLk).not.toBe(firstLk);
            restoredLk.trigger('connected');
            await flush();

            expect(restoredLk.enableMic).toHaveBeenCalled();
            expect(dispatched.some((a) => a.type === 'opentalk/session/set_mic_enabled' && a.payload?.value === true)).toBe(true);
        } finally {
            jest.mocked(getMuteOnJoin).mockReturnValue(true);
        }
    });

    it('restores the camera when a rejoin room drops while its camera publish is pending', async () => {
        await connectWithLiveCamera();
        lkRoom().trigger('disconnected', {recoverable: true});
        await flush();
        const connectingLk = lkRoom();
        let resolveCam!: () => void;
        connectingLk.enableCam.mockReturnValueOnce(new Promise<void>((resolve) => {
            resolveCam = resolve;
        }));

        connectingLk.trigger('connected');
        connectingLk.trigger('disconnected', {recoverable: true});
        await flush();
        const restoredLk = lkRoom();
        expect(restoredLk).not.toBe(connectingLk);

        restoredLk.camTrack = {kind: 'video'};
        jest.mocked(trackRegistryMock.register).mockClear();
        dispatched = [];
        resolveCam();
        restoredLk.trigger('connected');
        await flush();

        expectCameraRestored(restoredLk);
    });

    it('keeps the default auto-mic when an initial join drops while the mic publish is pending', async () => {
        jest.mocked(getMuteOnJoin).mockReturnValue(false);
        try {
            const store = makePluginStore();
            startConferenceConnection('room-1', 'ch-1', 'Alice', store);
            await flush();
            c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
            const firstLk = lkRoom();
            let resolveMic!: () => void;
            firstLk.enableMic.mockReturnValueOnce(new Promise<void>((resolve) => {
                resolveMic = resolve;
            }));
            firstLk.trigger('connected');
            firstLk.trigger('disconnected', {recoverable: true});
            await flush();

            const restoredLk = lkRoom();
            expect(restoredLk).not.toBe(firstLk);
            restoredLk.trigger('connected');
            await flush();

            resolveMic();
            expect(restoredLk.enableMic).toHaveBeenCalled();
            expect(dispatched.some((a) => a.type === 'opentalk/session/set_mic_enabled' && a.payload?.value === true)).toBe(true);
        } finally {
            jest.mocked(getMuteOnJoin).mockReturnValue(true);
        }
    });

    it('stays quiet when media cannot connect during a rejoin attempt', async () => {
        await connectActive(true);
        helpers.reg.livekitConnectError = new Error('lk down');
        dispatched = [];

        lkRoom().trigger('disconnected', {recoverable: true});
        await flush();

        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await flush();

        expect(lkRoom().connect).toHaveBeenCalled();
        expect(notices()).toHaveLength(0);
    });
});

describe('stale session events after teardown', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    it('closes signaling before waiting on the media disconnect', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        const client = c();
        const lk = lkRoom();
        lk.disconnect.mockReturnValue(new Promise(() => { /* never settles */ }));

        leaveActiveConference();
        await flush();

        expect(client.leave).toHaveBeenCalled();
        expect(client.leave.mock.invocationCallOrder[0]).toBeLessThan(lk.disconnect.mock.invocationCallOrder[0]);
    });

    it('a join that fails while an earlier call is still disconnecting does not block later joins', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        lkRoom().disconnect.mockReturnValue(new Promise(() => { /* never settles */ }));
        leaveActiveConference();

        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(404, 'not_found'));
        await startConferenceConnection('room-2', 'ch-2', 'Alice', store);
        const failed = c();

        helpers.reg.clientConnectFactory = null;
        dispatched = [];
        startConferenceConnection('room-3', 'ch-3', 'Alice', store);
        await Promise.resolve();

        expect(c()).not.toBe(failed);
        expect(c().connect).toHaveBeenCalledWith('room-3', 'ch-3', 'Alice', 'device-secret-xyz', undefined);
        expect(dispatched.find((a) => a.type === 'opentalk/session/connect_started')?.payload).toEqual({channelID: 'ch-3', roomID: 'room-3'});
    });

    it("a stale client's late close cannot tear down a newer call", async () => {
        const store1 = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store1);
        await Promise.resolve();
        const stale = c();
        stale.trigger('connected', joinedEvent());
        await leaveActiveConference();

        const store2 = makeTestStore();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store2);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();

        dispatched = [];
        stale.trigger('closed', {recoverable: false, reason: 'room_deleted'});
        await flush();

        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/participants/reset')).toBeUndefined();

        // The newer call's heartbeat keeps running.
        expect(jest.getTimerCount()).toBeGreaterThan(0);
    });

    it("a stale LiveKit room's late disconnect cannot tear down a newer call", async () => {
        const store1 = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store1);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();
        const staleLk = lkRoom();
        await leaveActiveConference();

        const store2 = makeTestStore();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store2);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            self: {id: 'self', displayName: 'Bob'},
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        dispatched = [];
        staleLk.trigger('disconnected', {recoverable: true});
        await flush();

        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();

        // The newer call's heartbeat keeps running.
        expect(jest.getTimerCount()).toBeGreaterThan(0);
    });

    it('a late LiveKit connect rejection leaves the active room intact', async () => {
        let rejectConnect!: (err: Error) => void;
        helpers.reg.livekitConnectFactory = () => new Promise((_resolve, reject) => {
            rejectConnect = reject;
        });

        const store1 = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store1);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        await leaveActiveConference();

        helpers.reg.livekitConnectFactory = null;
        const store2 = makeTestStore();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store2);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}, livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();

        dispatched = [];
        rejectConnect(new Error('late pc failure'));
        await flush();

        expect(dispatched.find((a) => a.type === 'opentalk/session/set_livekit_connected' && a.payload?.value === false)).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();

        // Positive: the surviving room still drives media controls.
        setActiveStore(store2);
        dispatched = [];
        await toggleMic();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')).toBeDefined();
    });

    it('reports no failure when leave cancels an in-flight join', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new JoinCancelledError());
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
    });

    it('still reports a genuine join failure through the connect rejection path', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new Error('boom'));
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeDefined();
    });

    it('names the server reason of a refused join instead of its raw status', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(404, 'not_found'));
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.message).toBe('Could not join the call: This call is no longer running');
    });

    it('turns a dead OpenTalk connection of the host into a reconnect offer', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(401, 'reauth_required'));
        const store = makeTestStore();
        await startConferenceConnection('room-1', 'ch-1', 'Alice', store);

        expect(dispatched).toContainEqual({type: 'opentalk/oauth/set_connected', connected: false});
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.action).toBe('connect');
    });
});

describe('activeConferenceChannelID', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    async function connectActive() {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        return store;
    }

    it('reports the channel and room of the connected conference', async () => {
        await connectActive();

        expect(activeConferenceChannelID()).toBe('ch-1');
        expect(activeConferenceRoomID()).toBe('room-1');
    });

    it('keeps reporting the channel while a rejoin waits for its next attempt', async () => {
        const store = await connectActive();
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new Error('server down'));

        c().trigger('closed', {recoverable: true});
        await flush();

        const session = selectSession(store.getState());
        expect(session).toMatchObject({status: 'reconnecting', reconnectAttempt: 1, channelID: 'ch-1', roomID: 'room-1'});
        expect(activeConferenceChannelID()).toBe('ch-1');
        expect(activeConferenceRoomID()).toBe('room-1');
    });

    it('reports no channel once the conference is left', async () => {
        await connectActive();
        helpers.reg.clientConnectFactory = (): Promise<void> => Promise.reject(new Error('server down'));
        c().trigger('closed', {recoverable: true});
        await flush();

        await leaveActiveConference();

        expect(activeConferenceChannelID()).toBeUndefined();
        expect(activeConferenceRoomID()).toBeUndefined();
    });
});

describe('"participant_joined" / "participant_left" client events', () => {
    it('dispatches participantsChanged + participantAdded on participant_joined', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        dispatched = [];
        c().getParticipants.mockReturnValue([{id: 'self'}, {id: 'other'}]);
        c().trigger('participant_joined', {id: 'other', displayName: 'Bob'});

        const types = dispatched.map((a) => a.type);
        expect(types).toContain('opentalk/session/participants_changed');
        expect(types).toContain('opentalk/participants/added');
    });

    it('dispatches participantsChanged + participantRemoved on participant_left', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({peers: [{id: 'other', displayName: 'Bob'}]}));

        dispatched = [];
        c().getParticipants.mockReturnValue([{id: 'self'}]);
        c().trigger('participant_left', {id: 'other'});

        const types = dispatched.map((a) => a.type);
        expect(types).toContain('opentalk/session/participants_changed');
        expect(types).toContain('opentalk/participants/removed');
    });
});

describe('leaveActiveConference', () => {
    it('calls client.leave() and stops heartbeat', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        const clientRef = c();
        await leaveActiveConference();

        expect(clientRef.leave).toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('joinRequestedConference', () => {
    let focus: jest.SpyInstance;

    beforeEach(() => {
        focus = jest.spyOn(window, 'focus').mockImplementation(() => {});
    });

    afterEach(() => {
        focus.mockRestore();
    });

    function requestStore() {
        dispatched = [];
        const initial = sessionReducer(undefined as never, {type: '@@INIT'}) as unknown as Record<string, unknown>;
        const state = {
            entities: {users: {currentUserId: 'u1', profiles: {u1: {username: 'Alice'}}}},
            [PLUGIN_KEY]: {session: initial},
        };
        return createStore(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (current: any = state, action: AnyAction) => {
                dispatched.push(action);
                if (!action.type.startsWith('opentalk/session/')) {
                    return current;
                }
                return {...current, [PLUGIN_KEY]: {...current[PLUGIN_KEY], session: sessionReducer(current[PLUGIN_KEY].session, action)}};
            },
        );
    }

    async function inCall() {
        const store = requestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        return store;
    }

    it('joins and focuses the window when idle', async () => {
        const store = requestStore();

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(c().connect).toHaveBeenCalledWith('room-1', 'ch-1', 'Alice', 'device-secret-xyz', undefined);
    });

    it('only focuses the window when already in the requested room', async () => {
        const store = await inCall();
        const current = c();

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(c()).toBe(current);
        expect(current.connect).toHaveBeenCalledTimes(1);
        expect(joinMeeting).not.toHaveBeenCalled();
    });

    it('switches when the user is in another call', async () => {
        const store = await inCall();
        const current = c();

        await joinRequestedConference('room-2', 'ch-2', store);

        expect(focus).toHaveBeenCalled();
        expect(joinMeeting).toHaveBeenCalledWith('room-2', 'ch-2', 'device-secret-xyz');
        expect(c()).not.toBe(current);
        expect(c().connect).toHaveBeenCalledWith('room-2', 'ch-2', 'Alice', 'device-secret-xyz', 'wss://ot.example/v1/signaling/switch-tok');
    });

    it('surfaces a join failure through the existing notice', async () => {
        const store = requestStore();
        helpers.reg.clientConnectFactory = () => Promise.reject(new SignalingError('could not connect to the signaling server'));

        await joinRequestedConference('room-1', 'ch-1', store);

        expect(focus).toHaveBeenCalled();
        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload.message)).toEqual(['Could not join the call: The connection to OpenTalk failed']);
    });
});

describe('join claim release on leave', () => {
    it('releases the request claim of the call being left', async () => {
        const key = 'ch-1:room-1';
        releaseJoinClaim(key);
        window.localStorage.clear();
        try {
            const store = makeTestStoreWithSession({});
            startConferenceConnection('room-1', 'ch-1', 'Alice', store);
            await Promise.resolve();
            c().trigger('connected', joinedEvent());
            await Promise.resolve();
            const claim = claimJoinRequest(key);
            await jest.advanceTimersByTimeAsync(100);
            expect(await claim).toBe(true);

            await leaveActiveConference();

            expect(window.localStorage.getItem(joinClaimStorageKey(key))).toBeNull();
            const next = claimJoinRequest(key);
            await jest.advanceTimersByTimeAsync(100);
            expect(await next).toBe(true);
        } finally {
            releaseJoinClaim(key);
            window.localStorage.clear();
        }
    });
});

describe('switchConference', () => {
    async function inCall() {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        await Promise.resolve();
        return store;
    }

    it('keeps the current call when the new meeting refuses the join', async () => {
        const store = await inCall();
        const current = c();
        jest.mocked(joinMeeting).mockRejectedValueOnce(new RestError(404, 'not_found'));
        dispatched = [];

        await switchConference('room-2', 'ch-2', 'Alice', store);

        expect(current.leave).not.toHaveBeenCalled();
        expect(c()).toBe(current);
        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.message).toBe('Could not switch, you stay in the current call: This call is no longer running');
    });

    it('leaves the current call only after the new join is authorised, then opens it', async () => {
        const store = await inCall();
        const current = c();

        await switchConference('room-2', 'ch-2', 'Alice', store);

        expect(jest.mocked(joinMeeting).mock.invocationCallOrder[0]).toBeLessThan(current.leave.mock.invocationCallOrder[0]);
        expect(c()).not.toBe(current);
        expect(c().connect).toHaveBeenCalledWith('room-2', 'ch-2', 'Alice', 'device-secret-xyz', 'wss://ot.example/v1/signaling/switch-tok');
    });

    it('goes from the old call straight to connecting the new one, never through idle', async () => {
        const store = await inCall();
        const statuses: string[] = [];
        const unsubscribe = store.subscribe(() => statuses.push(selectSession(store.getState()).status));

        await switchConference('room-2', 'ch-2', 'Alice', store);
        unsubscribe();

        expect(statuses).not.toContain('idle');
        expect(selectSession(store.getState())).toMatchObject({status: 'connecting', channelID: 'ch-2', roomID: 'room-2'});
    });

    it('opens the new call without waiting for the old media to disconnect', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        lkRoom().trigger('connected');
        const oldMedia = lkRoom();
        oldMedia.disconnect.mockReturnValueOnce(new Promise<void>(() => undefined));

        await switchConference('room-2', 'ch-2', 'Alice', store);

        expect(oldMedia.disconnect).toHaveBeenCalled();
        expect(c().connect).toHaveBeenCalledWith('room-2', 'ch-2', 'Alice', 'device-secret-xyz', 'wss://ot.example/v1/signaling/switch-tok');
    });

    it('drops an authorised switch when the user moved to another call while the join request was pending', async () => {
        const store = await inCall();
        let answerJoin!: (value: {websocket_url: string}) => void;
        jest.mocked(joinMeeting).mockReturnValueOnce(new Promise((resolve) => {
            answerJoin = resolve;
        }));
        const switching = switchConference('room-2', 'ch-2', 'Alice', store);
        await Promise.resolve();

        await leaveActiveConference();
        startConferenceConnection('room-3', 'ch-3', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();
        const newClient = c();
        dispatched = [];

        answerJoin({websocket_url: 'wss://ot.example/v1/signaling/late-tok'});
        await switching;

        expect(newClient.leave).not.toHaveBeenCalled();
        expect(newClient.connect).toHaveBeenCalledTimes(1);
        expect(c()).toBe(newClient);
        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();
        expect(selectSession(store.getState())).toMatchObject({status: 'connected', channelID: 'ch-3', roomID: 'room-3'});
    });

    it('drops a refused switch silently when the user moved to another call while the join request was pending', async () => {
        const store = await inCall();
        let rejectJoin!: (err: Error) => void;
        jest.mocked(joinMeeting).mockReturnValueOnce(new Promise((_resolve, reject) => {
            rejectJoin = reject;
        }));
        const switching = switchConference('room-2', 'ch-2', 'Alice', store);
        await Promise.resolve();

        await leaveActiveConference();
        startConferenceConnection('room-3', 'ch-3', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();
        const newClient = c();
        dispatched = [];

        rejectJoin(new RestError(404, 'not_found'));
        await switching;

        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(newClient.leave).not.toHaveBeenCalled();
        expect(selectSession(store.getState())).toMatchObject({status: 'connected', channelID: 'ch-3', roomID: 'room-3'});
    });
});

describe('leaveEndedMeeting', () => {
    it('leaves only the meeting that ended', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-2', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        leaveEndedMeeting('room-1');
        expect(c().leave).not.toHaveBeenCalled();

        leaveEndedMeeting('room-2');
        expect(c().leave).toHaveBeenCalledTimes(1);
    });
});

describe('endActiveMeeting', () => {
    it('ends the meeting through the server while still connected, then leaves, without a debrief', async () => {
        const store = makeTestStore('ch-end');
        setActiveStore(store);

        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        const clientRef = c();

        await endActiveMeeting();

        expect(endMeeting).toHaveBeenCalledTimes(1);
        expect(endMeeting).toHaveBeenCalledWith('ch-end');
        expect(jest.mocked(endMeeting).mock.invocationCallOrder[0]).toBeLessThan(clientRef.leave.mock.invocationCallOrder[0]);
        expect(clientRef.debrief).not.toHaveBeenCalled();
    });

    it('debriefs everyone in-band before leaving when the server cannot end the meeting', async () => {
        const store = makeTestStore('ch-end');
        setActiveStore(store);
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        const clientRef = c();
        jest.mocked(endMeeting).mockRejectedValueOnce(new RestError(500, 'internal_error'));

        await endActiveMeeting();

        expect(clientRef.debrief).toHaveBeenCalledTimes(1);
        expect(clientRef.debrief.mock.invocationCallOrder[0]).toBeLessThan(clientRef.leave.mock.invocationCallOrder[0]);
    });

    it('debriefs without a notice when the meeting ended in Mattermost but OpenTalk was not told', async () => {
        const store = makeTestStoreWithSession({channelID: 'ch-end', roomID: 'room-1'});
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        const clientRef = c();
        let answer!: (outcome: 'mattermost_only') => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((resolve) => {
            answer = resolve;
        }));
        dispatched = [];

        const ending = endActiveMeeting();

        // The server publishes meeting_ended before its answer arrives.
        leaveEndedMeeting('room-1');
        expect(clientRef.leave).not.toHaveBeenCalled();

        answer('mattermost_only');
        await ending;

        expect(clientRef.debrief).toHaveBeenCalledTimes(1);
        expect(clientRef.debrief.mock.invocationCallOrder[0]).toBeLessThan(clientRef.leave.mock.invocationCallOrder[0]);
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
    });

    it('says who stays in the OpenTalk room when OpenTalk was not told and no session is left to debrief', async () => {
        const store = makeTestStoreWithSession({channelID: 'ch-end', roomID: 'room-1'});
        setActiveStore(store);
        jest.mocked(endMeeting).mockResolvedValueOnce('mattermost_only');

        await endActiveMeeting();

        expect(endMeeting).toHaveBeenCalledWith('ch-end');
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload).toEqual({
            kind: 'error',
            message: 'The call has ended in Mattermost, but ending it in OpenTalk failed: anyone still in the OpenTalk room stays connected.',
        });
    });

    it('surfaces a notice and still leaves when the end REST call fails', async () => {
        const store = makeTestStore('ch-end');
        setActiveStore(store);

        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));

        const clientRef = c();
        jest.mocked(endMeeting).mockRejectedValueOnce(new RestError(403, 'forbidden'));
        dispatched = [];

        await endActiveMeeting();

        // Local leave still completed.
        expect(clientRef.leave).toHaveBeenCalled();
        expect(dispatched.map((a) => a.type)).toContain('opentalk/session/disconnected');

        const notice = dispatched.find((a) => a.type === 'opentalk/notice/set');
        expect(notice).toBeDefined();
        expect(notice?.payload?.kind).toBe('error');
        expect(notice?.payload?.message).toBe('Failed to end the call: You cannot do that in this channel. Please contact a channel administrator.');
    });

    it('marks the account disconnected and offers to reconnect when the host token is gone', async () => {
        const store = makeTestStore('ch-end');
        setActiveStore(store);
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        jest.mocked(endMeeting).mockRejectedValueOnce(new RestError(401, 'reauth_required'));
        dispatched = [];

        await endActiveMeeting();

        expect(dispatched).toContainEqual({type: 'opentalk/oauth/set_connected', connected: false});
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload).toEqual({
            kind: 'error',
            message: 'Failed to end the call: Your OpenTalk account is not connected, or its connection has expired',
            action: 'connect',
        });
    });

    it('does not debrief a new call when the end request resolves mattermost_only after it started', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        const oldClient = c();
        let answer!: (outcome: 'mattermost_only') => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((resolve) => {
            answer = resolve;
        }));
        const ending = endActiveMeeting();
        await Promise.resolve();

        await leaveActiveConference();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();
        const newClient = c();
        expect(newClient).not.toBe(oldClient);
        dispatched = [];

        answer('mattermost_only');
        await ending;

        expect(newClient.debrief).not.toHaveBeenCalled();
        expect(newClient.leave).not.toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(selectSession(store.getState())).toMatchObject({status: 'connected', channelID: 'ch-2', roomID: 'room-2'});
    });

    it('does not debrief, notify or leave a new call when the end request rejects after it started', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        let rejectEnd!: (err: Error) => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((_resolve, reject) => {
            rejectEnd = reject;
        }));
        const ending = endActiveMeeting();
        await Promise.resolve();

        await leaveActiveConference();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();
        const newClient = c();
        dispatched = [];

        rejectEnd(new RestError(500, 'internal_error'));
        await ending;

        expect(newClient.debrief).not.toHaveBeenCalled();
        expect(newClient.leave).not.toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
        expect(selectSession(store.getState())).toMatchObject({status: 'connected', channelID: 'ch-2', roomID: 'room-2'});
    });

    it('keeps the ending room of a newer end when an older end finishes later', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        let finishFirst!: (outcome: 'ended') => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((resolve) => {
            finishFirst = resolve;
        }));
        const first = endActiveMeeting();
        await Promise.resolve();

        await leaveActiveConference();
        startConferenceConnection('room-2', 'ch-2', 'Bob', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'self', displayName: 'Bob'}}));
        await Promise.resolve();
        let finishSecond!: (outcome: 'ended') => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((resolve) => {
            finishSecond = resolve;
        }));
        const second = endActiveMeeting();
        await Promise.resolve();

        finishFirst('ended');
        await first;
        dispatched = [];
        leaveEndedMeeting('room-2');
        expect(dispatched.find((a) => a.type === 'opentalk/session/disconnected')).toBeUndefined();

        finishSecond('ended');
        await second;
    });
});

describe('toggleMic', () => {
    it('is a no-op when activeLiveKit is null', async () => {
        const store = makeTestStore();
        setActiveStore(store);
        dispatched = [];
        await toggleMic();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')).toBeUndefined();
    });

    it('enables mic and dispatches setMicEnabled(true) when mic is off', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        setActiveStore(store);
        lkRoom().isMicEnabled.mockReturnValue(false);
        dispatched = [];

        await toggleMic();

        expect(lkRoom().enableMic).toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')?.payload?.value).toBe(true);
    });

    it('disables mic and dispatches setMicEnabled(false) when mic is on', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        setActiveStore(store);
        lkRoom().isMicEnabled.mockReturnValue(true);
        dispatched = [];

        await toggleMic();

        expect(lkRoom().disableMic).toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')?.payload?.value).toBe(false);
    });
});

describe('toggleCam', () => {
    it('is a no-op when activeLiveKit is null', async () => {
        const store = makeTestStore();
        setActiveStore(store);
        dispatched = [];
        await toggleCam();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_cam_enabled')).toBeUndefined();
    });

    it('enables cam and dispatches setCamEnabled(true) when cam is off', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        setActiveStore(store);
        lkRoom().isCamEnabled.mockReturnValue(false);
        lkRoom().camTrack = undefined;
        dispatched = [];

        await toggleCam();

        expect(lkRoom().enableCam).toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_cam_enabled')?.payload?.value).toBe(true);
    });
});

describe('device failures', () => {
    async function connectWithMedia() {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        dispatched = [];
        return store;
    }

    const notices = () => dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload?.message);

    it('tells a busy microphone apart from a denied one and leaves the button off', async () => {
        await connectWithMedia();
        lkRoom().enableMic.mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'));

        await expect(toggleMic()).resolves.toBeUndefined();

        expect(notices()).toEqual(['The microphone is in use by another application. Close it and try again.']);
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')).toBeUndefined();
    });

    it('explains a denied camera', async () => {
        await connectWithMedia();
        lkRoom().enableCam.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));

        await expect(toggleCam()).resolves.toBeUndefined();

        expect(notices()).toEqual(['The browser denies access to the camera. Allow it in the site settings.']);
    });

    it('reports a missing microphone when the join tries to open it', async () => {
        jest.mocked(getMuteOnJoin).mockReturnValueOnce(false);
        await connectWithMedia();
        lkRoom().enableMic.mockRejectedValueOnce(new DOMException('Requested device not found', 'NotFoundError'));

        lkRoom().trigger('connected');
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }

        expect(notices()).toEqual(['No microphone found. Connect one and try again.']);
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_livekit_connected')?.payload?.value).toBe(true);
    });
});

describe('toggleScreenShare', () => {
    it('is a no-op when activeLiveKit is null', async () => {
        const store = makeTestStore();
        setActiveStore(store);
        dispatched = [];
        await toggleScreenShare();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_screen_share_enabled')).toBeUndefined();
    });

    it('asks for no source without a screen-share grant, as from the keyboard shortcut', async () => {
        const getDisplayMedia = jest.fn();
        Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia}, configurable: true});
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        lkRoom().isScreenShareEnabled.mockReturnValue(false);

        await toggleScreenShare();

        expect(getDisplayMedia).not.toHaveBeenCalled();
        expect(lkRoom().enableScreenShareFromStream).not.toHaveBeenCalled();
    });

    it('uses getDisplayMedia on the non-Electron path', async () => {
        (isElectron as jest.Mock).mockReturnValue(false);
        const fakeStream = {getVideoTracks: () => [{kind: 'video'}]};
        Object.defineProperty(navigator, 'mediaDevices', {
            value: {getDisplayMedia: jest.fn().mockResolvedValue(fakeStream)},
            configurable: true,
        });

        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        setActiveStore(store);
        store.dispatch(setScreenSharePermitted(true));
        lkRoom().isScreenShareEnabled.mockReturnValue(false);
        lkRoom().getLocalScreenTrack.mockReturnValue(undefined);
        dispatched = [];

        await toggleScreenShare();

        expect(lkRoom().enableScreenShareFromStream).toHaveBeenCalledWith(fakeStream);
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_screen_share_enabled')?.payload?.value).toBe(true);
    });

    it('falls back to Electron desktopAPI bridge when getDisplayMedia rejects in Electron', async () => {
        (isElectron as jest.Mock).mockReturnValue(true);
        Object.defineProperty(navigator, 'mediaDevices', {
            value: {getDisplayMedia: jest.fn().mockRejectedValue(new Error('not supported'))},
            configurable: true,
        });
        const fakeStream = {getVideoTracks: () => [{kind: 'video'}]};
        (captureDesktopStream as jest.Mock).mockResolvedValue(fakeStream);
        (pickScreenSource as jest.Mock).mockResolvedValue('src-1');
        (getDesktopSources as jest.Mock).mockResolvedValue([{id: 'src-1', name: 'Screen 1', thumbnailURL: ''}]);

        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        setActiveStore(store);
        store.dispatch(setScreenSharePermitted(true));
        lkRoom().isScreenShareEnabled.mockReturnValue(false);
        dispatched = [];

        await toggleScreenShare();

        expect(getDesktopSources).toHaveBeenCalled();
        expect(pickScreenSource).toHaveBeenCalled();
        expect(captureDesktopStream).toHaveBeenCalledWith('src-1');
        expect(lkRoom().enableScreenShareFromStream).toHaveBeenCalledWith(fakeStream);
    });
});

describe('raiseLocalHand / lowerLocalHand', () => {
    it('proxies raiseLocalHand() to client.raiseHand()', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({raiseHandsEnabled: true}));

        raiseLocalHand();
        expect(c().raiseHand).toHaveBeenCalled();
    });

    it('raiseLocalHand sends nothing while the room has raising hands turned off', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({raiseHandsEnabled: false}));

        raiseLocalHand();
        expect(c().raiseHand).not.toHaveBeenCalled();
    });

    it('proxies lowerLocalHand() to client.lowerHand()', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        lowerLocalHand();
        expect(c().lowerHand).toHaveBeenCalled();
    });

    it('raiseLocalHand is a no-op when activeClient is null', () => {
        // _reset() was called in beforeEach → activeClient === null
        expect(() => raiseLocalHand()).not.toThrow();
    });
});

describe('LiveKit "disconnected" event', () => {
    it('dispatches setLivekitConnected(false) + tracksReset and nulls activeLiveKit', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();

        dispatched = [];
        lkRoom().trigger('disconnected', {recoverable: true});

        const types = dispatched.map((a) => a.type);
        expect(types).toContain('opentalk/session/set_livekit_connected');
        expect(types).toContain('opentalk/tracks/reset');

        // activeLiveKit is now null — toggleMic should be a no-op
        setActiveStore(store);
        dispatched = [];
        await toggleMic();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')).toBeUndefined();
    });

    it('cleans up media and reports it when LiveKit disconnects terminally, leaving the signaling close to end the call', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        await Promise.resolve();
        const signaling = c();

        dispatched = [];
        lkRoom().trigger('disconnected', {recoverable: false});
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
        jest.advanceTimersByTime(30 * 1000);

        expect(dispatched).toContainEqual({type: 'opentalk/tracks/reset'});
        expect(dispatched).toContainEqual({type: 'opentalk/session/set_mic_enabled', payload: {value: false}});
        expect(dispatched).toContainEqual({type: 'opentalk/session/set_cam_enabled', payload: {value: false}});
        expect(dispatched).toContainEqual({type: 'opentalk/session/set_screen_share_enabled', payload: {value: false}});
        expect(dispatched).toContainEqual({type: 'opentalk/session/set_screen_share_permitted', payload: {value: false}});
        expect(dispatched).toContainEqual({type: 'opentalk/session/set_livekit_connected', payload: {value: false}});
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload).toEqual({
            kind: 'error',
            message: 'The media connection to the call ended. Audio and video no longer work. Leave the call and join again.',
        });
        expect(signaling.leave).not.toHaveBeenCalled();
        expect(c()).toBe(signaling);

        // The kick that removed us from LiveKit then ends the session with its reason.
        dispatched = [];
        signaling.trigger('closed', {recoverable: false, reason: 'kicked'});
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.message).toBe('A moderator removed you from the call');
        expect(dispatched.filter((a) => a.type === 'opentalk/session/set_reconnect_attempt')).toHaveLength(0);
    });
});

describe('hand_raised / hand_lowered / raise_hands_toggled events', () => {
    it('dispatches handRaised on hand_raised', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        dispatched = [];
        c().trigger('hand_raised', {participantId: 'p42'});

        const action = dispatched.find((a) => a.type === 'opentalk/participants/hand_raised');
        expect(action?.payload?.participantID).toBe('p42');
    });

    it('dispatches handLowered on hand_lowered', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        dispatched = [];
        c().trigger('hand_lowered', {participantId: 'p42'});

        const action = dispatched.find((a) => a.type === 'opentalk/participants/hand_lowered');
        expect(action?.payload?.participantID).toBe('p42');
    });

    it('dispatches setRaiseHandsEnabled on raise_hands_toggled', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());

        dispatched = [];
        c().trigger('raise_hands_toggled', {enabled: false});

        const action = dispatched.find((a) => a.type === 'opentalk/session/set_raise_hands_enabled');
        expect(action?.payload?.value).toBe(false);
    });
});

describe('host moderation actions', () => {
    async function connectHost() {
        const store = makeTestStoreWithSession({localParticipantId: 'p-self'});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice'}, isRoomOwner: true}));
        return store;
    }

    it('forwards each moderation action to the client', async () => {
        await connectHost();
        mute('p2');
        kick('p2');
        ban('p2');
        grantModerator('p2');
        revokeModerator('p2');
        resetHand('p2');
        lowerAllHands();
        grantScreenShare('p2');
        revokeScreenShare('p2');
        admitParticipant('g1');
        admitAllWaiting();

        expect(c().mute).toHaveBeenCalledWith(['p2']);
        expect(c().kick).toHaveBeenCalledWith('p2');
        expect(c().ban).toHaveBeenCalledWith('p2');
        expect(c().updateRole.mock.calls).toEqual([['p2', 'moderator'], ['p2', 'user']]);
        expect(c().resetRaisedHands.mock.calls).toEqual([['p2'], []]);
        expect(c().grantScreenShare).toHaveBeenCalledWith(['p2']);
        expect(c().revokeScreenShare).toHaveBeenCalledWith(['p2']);
        expect(c().accept).toHaveBeenCalledWith('g1');
        expect(c().admitAll).toHaveBeenCalledTimes(1);
    });

    it('turns raising hands on and off for the room', async () => {
        await connectHost();
        setRaiseHandsAllowed(false);
        setRaiseHandsAllowed(true);

        expect(c().disableRaiseHands).toHaveBeenCalledTimes(1);
        expect(c().enableRaiseHands).toHaveBeenCalledTimes(1);
    });

    it('muteAll sends one mute with all non-self ids', async () => {
        await connectHost();
        c().getParticipants.mockReturnValue([{id: 'p-self'}, {id: 'p2'}, {id: 'p3'}]);

        muteAll();

        expect(c().mute).toHaveBeenCalledTimes(1);
        expect(c().mute).toHaveBeenCalledWith(['p2', 'p3']);
    });

    it('surfaces a rejected command as a translated notice', async () => {
        await connectHost();
        dispatched = [];

        c().trigger('command_error', {error: 'user_cannot_be_moderator'});
        c().trigger('command_error', {error: 'some_future_error'});

        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload)).toEqual([
            {kind: 'error', message: 'Only signed-in, invited participants can become moderators'},
            {kind: 'error', message: 'The action did not work. Try again'},
        ]);
    });

    it('is a no-op when there is no active client', () => {
        // _reset() in beforeEach cleared activeClient.
        expect(() => kick('p2')).not.toThrow();
        expect(() => muteAll()).not.toThrow();
    });
});

describe('muted / role_updated client events', () => {
    it('muted releases the local mic, syncs the button and tells the user', async () => {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();
        lkRoom().isMicEnabled.mockReturnValue(true);

        dispatched = [];
        c().trigger('muted', {moderator: 'mod-1'});
        await Promise.resolve();
        await Promise.resolve();

        expect(lkRoom().disableMic).toHaveBeenCalled();
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')?.payload?.value).toBe(false);
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload).toEqual({kind: 'info', message: 'A moderator muted your microphone'});
    });

    it('role_updated for self dispatches participantRoleChanged and setIsHost', async () => {
        const store = makeTestStoreWithSession({localParticipantId: 'p-self'});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice'}}));

        dispatched = [];
        c().trigger('role_updated', {participantId: 'p-self', newRole: 'moderator'});

        expect(dispatched.find((a) => a.type === 'opentalk/participants/role_changed')?.payload).toEqual({id: 'p-self', role: 'moderator'});
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_is_host')?.payload?.value).toBe(true);
    });

    it('role_updated for another id dispatches role change but leaves isHost untouched', async () => {
        const store = makeTestStoreWithSession({localParticipantId: 'p-self'});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({self: {id: 'p-self', displayName: 'Alice'}, isRoomOwner: true}));

        dispatched = [];
        c().trigger('role_updated', {participantId: 'p-other', newRole: 'moderator'});

        expect(dispatched.find((a) => a.type === 'opentalk/participants/role_changed')?.payload).toEqual({id: 'p-other', role: 'moderator'});
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_is_host')).toBeUndefined();
    });
});

describe('LiveKit track events', () => {
    async function connectWithLiveKit() {
        const store = makeTestStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({
            livekit: {url: 'wss://lk.example', token: 'tok'},
        }));
        await Promise.resolve();
        return store;
    }

    it('normalizes the LiveKit identity to the bare participant id on track_subscribed', async () => {
        await connectWithLiveKit();
        dispatched = [];
        lkRoom().trigger('track_subscribed', {
            participant: {identity: 'uuid-remote:conn-9'},
            publication: {trackSid: 't1', source: 'camera'},
            track: {kind: 'video', sid: 't1'},
        });
        const sub = dispatched.find((a) => a.type === 'opentalk/tracks/subscribed');
        expect(sub?.payload?.participantId).toBe('uuid-remote');
    });

    it('normalizes the LiveKit identity to the bare participant id on track_unsubscribed', async () => {
        await connectWithLiveKit();
        dispatched = [];
        lkRoom().trigger('track_unsubscribed', {
            participant: {identity: 'uuid-remote:conn-9'},
            publication: {trackSid: 't1', source: 'camera'},
            track: {kind: 'video', sid: 't1'},
        });
        const unsub = dispatched.find((a) => a.type === 'opentalk/tracks/unsubscribed');
        expect(unsub?.payload?.participantId).toBe('uuid-remote');
    });

    it("files a shared tab's audio apart from the participant's microphone", async () => {
        await connectWithLiveKit();
        dispatched = [];
        lkRoom().trigger('track_subscribed', {
            participant: {identity: 'uuid-remote:conn-9'},
            publication: {trackSid: 't-tab', source: 'screen_share_audio'},
            track: {kind: 'audio', sid: 't-tab'},
        });
        lkRoom().trigger('track_unsubscribed', {
            participant: {identity: 'uuid-remote:conn-9'},
            publication: {trackSid: 't-tab', source: 'screen_share_audio'},
            track: {kind: 'audio', sid: 't-tab'},
        });

        expect(dispatched.find((a) => a.type === 'opentalk/tracks/subscribed')?.payload).toEqual({participantId: 'uuid-remote', kind: 'screen_audio', trackId: 't-tab'});
        expect(dispatched.find((a) => a.type === 'opentalk/tracks/unsubscribed')?.payload).toEqual({participantId: 'uuid-remote', kind: 'screen_audio', trackId: 't-tab'});
    });

    it('disables the mic button when the local mic track is muted server-side', async () => {
        await connectWithLiveKit();
        lkRoom().getLocalIdentity.mockReturnValue('local-id');
        dispatched = [];
        lkRoom().trigger('track_muted', {participantId: 'local-id', source: 'microphone', muted: true});
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')?.payload?.value).toBe(false);
    });

    it('leaves the mic button untouched when a remote mic track is muted', async () => {
        await connectWithLiveKit();
        lkRoom().getLocalIdentity.mockReturnValue('local-id');
        dispatched = [];
        lkRoom().trigger('track_muted', {participantId: 'remote-id', source: 'microphone', muted: true});
        expect(dispatched.find((a) => a.type === 'opentalk/session/set_mic_enabled')).toBeUndefined();
    });
});

describe('waiting room for the joiner', () => {
    const flush = async () => {
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    it('shows the waiting state while the join waits for admission', async () => {
        // connect() settles only with join_success, after admission.
        helpers.reg.clientConnectFactory = () => new Promise<void>(() => { /* admission pending */ });
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('waiting');

        expect(selectSession(store.getState()).status).toBe('waiting');
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')).toBeUndefined();
    });

    it('releases media when a moderator moves the joined user back, and rejoins media once readmitted', async () => {
        jest.mocked(getMuteOnJoin).mockReturnValue(false);
        try {
            let resolveJoin!: () => void;
            helpers.reg.clientConnectFactory = () => new Promise<void>((resolve) => {
                resolveJoin = resolve;
            });
            const store = makePluginStore();
            startConferenceConnection('room-1', 'ch-1', 'Alice', store);
            await Promise.resolve();
            c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}, peers: [{id: 'bob', displayName: 'Bob'}]}));
            resolveJoin();
            await flush();
            const firstLk = lkRoom();
            firstLk.trigger('connected');
            await flush();
            expect(selectSession(store.getState()).micEnabled).toBe(true);

            dispatched = [];
            c().trigger('waiting');

            const session = selectSession(store.getState());
            expect(session).toMatchObject({status: 'waiting', micEnabled: false, livekitConnected: false});
            expect(firstLk.disconnect).toHaveBeenCalled();
            expect(c().leave).not.toHaveBeenCalled();
            expect(store.getState()[PLUGIN_KEY].participants.order).toEqual([]);
            expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload).toEqual({kind: 'info', message: 'A moderator moved you to the waiting room'});

            c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok-2'}}));
            expect(selectSession(store.getState()).status).toBe('connected');
            expect(lkRoom()).not.toBe(firstLk);
            expect(lkRoom().connect).toHaveBeenCalledWith('wss://lk.example', 'tok-2');
        } finally {
            jest.mocked(getMuteOnJoin).mockReturnValue(true);
        }
    });
});

describe('media at join', () => {
    beforeEach(() => {
        jest.mocked(getMuteOnJoin).mockReturnValue(false);
    });

    afterEach(() => {
        jest.mocked(getMuteOnJoin).mockReturnValue(true);
    });

    async function joinWith(overrides: Partial<ConnectedEvent>) {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}, ...overrides}));
        lkRoom().trigger('connected');
        await Promise.resolve();
        await Promise.resolve();
        return store;
    }

    it('publishes the mic when neither mute-on-join nor the room asks otherwise', async () => {
        await joinWith({});
        expect(lkRoom().enableMic).toHaveBeenCalled();
    });

    it('keeps the join default unmuted mic when the first media connect fails after emitting disconnected', async () => {
        const flush = async () => {
            for (let i = 0; i < 6; i++) {
                // eslint-disable-next-line no-await-in-loop
                await Promise.resolve();
            }
        };
        let rejectFirst!: (err: Error) => void;
        let connects = 0;
        helpers.reg.livekitConnectFactory = () => {
            connects += 1;
            if (connects === 1) {
                return new Promise<void>((_resolve, reject) => {
                    rejectFirst = reject;
                });
            }
            return Promise.resolve();
        };
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        const failedLk = lkRoom();
        failedLk.trigger('disconnected', {recoverable: true});
        await flush();

        rejectFirst(new Error('lk down'));
        await flush();
        lkRoom().trigger('connected');
        await flush();

        expect(lkRoom()).not.toBe(failedLk);
        expect(lkRoom().enableMic).toHaveBeenCalled();
        expect(dispatched.some((a) => a.type === 'opentalk/session/set_mic_enabled' && a.payload?.value === true)).toBe(true);
    });

    it('drops a mic publish that completes after the call ended', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        const lk = lkRoom();
        let grantMic!: () => void;
        lk.enableMic.mockReturnValue(new Promise<void>((resolve) => {
            grantMic = resolve;
        }));
        lk.trigger('connected');
        await leaveActiveConference();
        dispatched = [];

        grantMic();
        for (let i = 0; i < 5; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }

        expect(dispatched).toEqual([]);
        expect(selectSession(store.getState()).livekitConnected).toBe(false);
    });

    it('ignores a media room that connects after the call ended', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        const lk = lkRoom();
        await leaveActiveConference();
        dispatched = [];

        lk.trigger('connected');
        lk.trigger('permissions_changed');

        expect(lk.enableMic).not.toHaveBeenCalled();
        expect(dispatched).toEqual([]);
    });

    it('honours join_muted_and_camera_off of the room', async () => {
        const store = await joinWith({joinMutedAndCameraOff: true});
        expect(lkRoom().enableMic).not.toHaveBeenCalled();
        expect(selectSession(store.getState()).livekitConnected).toBe(true);
    });

    it('reports whether LiveKit lets this participant share the screen, and follows grants', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        lkRoom().trigger('connected');
        expect(selectSession(store.getState()).screenSharePermitted).toBe(false);

        lkRoom().canShareScreen.mockReturnValue(true);
        lkRoom().trigger('permissions_changed');
        expect(selectSession(store.getState()).screenSharePermitted).toBe(true);
    });
});

describe('room-wide raise hands and the moderator waiting list', () => {
    it('lowers every hand when a moderator turns raising hands off', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({peers: [{id: 'bob', displayName: 'Bob', handRaised: true}]}));

        c().trigger('raise_hands_toggled', {enabled: false});

        expect(selectSession(store.getState()).raiseHandsEnabled).toBe(false);
        expect(store.getState()[PLUGIN_KEY].participants.byId.bob.handRaised).toBe(false);
    });

    it('mirrors the waiting list into the store', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));

        c().trigger('waiting_room_changed', [{id: 'g1', displayName: 'Guest'}]);

        expect(store.getState()[PLUGIN_KEY].waitingRoom.participants).toEqual([{id: 'g1', displayName: 'Guest'}]);
    });
});

describe('consent (controller 3.0)', () => {
    const flush = async () => {
        for (let i = 0; i < 6; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
        }
    };

    beforeEach(() => {
        jest.mocked(getMuteOnJoin).mockReturnValue(false);
    });

    afterEach(() => {
        jest.mocked(getMuteOnJoin).mockReturnValue(true);
    });

    async function joinWithConsent(consent: ConnectedEvent['consent']) {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}, consent}));
        lkRoom().trigger('connected');
        await flush();
        return store;
    }

    function mediaFlags(store: ReturnType<typeof makePluginStore>) {
        const session = selectSession(store.getState());
        return {mic: session.micEnabled, cam: session.camEnabled, screen: session.screenShareEnabled};
    }

    it('holds the mic back at join until consent is given, then publishes it', async () => {
        const store = await joinWithConsent({features: [{feature: 'live_subtitles'}], given: false});
        expect(lkRoom().enableMic).not.toHaveBeenCalled();
        expect(store.getState()[PLUGIN_KEY].consent.promptOpen).toBe(true);

        c().trigger('consent_given');
        await flush();

        expect(lkRoom().enableMic).toHaveBeenCalledTimes(1);
        expect(mediaFlags(store).mic).toBe(true);
        expect(store.getState()[PLUGIN_KEY].consent.promptOpen).toBe(false);
    });

    it('switches mic, camera and screen share off when a recording starts and restores mic and camera after consent', async () => {
        const store = await joinWithConsent({features: [], given: false});
        const lk = lkRoom();
        lk.isMicEnabled.mockReturnValue(true);
        lk.isCamEnabled.mockReturnValue(true);
        lk.isScreenShareEnabled.mockReturnValue(true);
        lk.enableMic.mockClear();

        c().trigger('consent_required', {features: [{feature: 'recording'}], consentsReset: true});
        await flush();

        expect(lk.disableMic).toHaveBeenCalled();
        expect(lk.disableCam).toHaveBeenCalled();
        expect(lk.disableScreenShare).toHaveBeenCalled();
        expect(mediaFlags(store)).toEqual({mic: false, cam: false, screen: false});

        c().trigger('consent_given');
        await flush();

        expect(lk.enableMic).toHaveBeenCalledTimes(1);
        expect(lk.enableCam).toHaveBeenCalledTimes(1);
        expect(mediaFlags(store)).toEqual({mic: true, cam: true, screen: false});
    });

    it('holds a mic whose join publish was still in flight when consent became required', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}, consent: {features: [], given: false}}));
        const lk = lkRoom();
        let publish!: () => void;
        lk.enableMic.mockReturnValueOnce(new Promise<void>((resolve) => {
            publish = resolve;
        }));
        lk.trigger('connected');
        await flush();

        c().trigger('consent_required', {features: [{feature: 'recording'}], consentsReset: true});
        await flush();
        expect(lk.disableMic).not.toHaveBeenCalled();

        lk.isMicEnabled.mockReturnValue(true);
        publish();
        await flush();

        expect(lk.disableMic).toHaveBeenCalledTimes(1);
        expect(mediaFlags(store).mic).toBe(false);

        c().trigger('consent_given');
        await flush();
        expect(lk.enableMic).toHaveBeenCalledTimes(2);
    });

    it('holds a mic the user unmuted while consent became required', async () => {
        const store = await joinWithConsent({features: [], given: false});
        const lk = lkRoom();
        lk.isMicEnabled.mockReturnValue(false);
        let publish!: () => void;
        lk.enableMic.mockReturnValueOnce(new Promise<void>((resolve) => {
            publish = resolve;
        }));

        const toggled = toggleMic();
        c().trigger('consent_required', {features: [{feature: 'recording'}], consentsReset: true});
        await flush();
        lk.isMicEnabled.mockReturnValue(true);
        publish();
        await toggled;
        await flush();

        expect(lk.disableMic).toHaveBeenCalledTimes(1);
        expect(mediaFlags(store).mic).toBe(false);
    });

    it('keeps the camera for audio-only features', async () => {
        await joinWithConsent({features: [], given: false});
        const lk = lkRoom();
        lk.isMicEnabled.mockReturnValue(true);
        lk.isCamEnabled.mockReturnValue(true);

        c().trigger('consent_required', {features: [{feature: 'automatic_meeting_protocol', pseudonymous: true}], consentsReset: true});
        await flush();

        expect(lk.disableMic).toHaveBeenCalled();
        expect(lk.disableCam).not.toHaveBeenCalled();
    });

    it('reopens the prompt instead of unmuting while consent is pending', async () => {
        const store = await joinWithConsent({features: [{feature: 'recording'}], given: false});
        declineConsent();
        expect(store.getState()[PLUGIN_KEY].consent.promptOpen).toBe(false);
        expect(c().giveConsent).not.toHaveBeenCalled();

        await toggleMic();
        await toggleCam();

        expect(lkRoom().enableMic).not.toHaveBeenCalled();
        expect(lkRoom().enableCam).not.toHaveBeenCalled();
        expect(store.getState()[PLUGIN_KEY].consent.promptOpen).toBe(true);
    });

    it('agrees to exactly the set the prompt shows', async () => {
        const store = await joinWithConsent({features: [{feature: 'recording'}], given: false});

        agreeToConsent();

        expect(c().giveConsent).toHaveBeenCalledWith([{feature: 'recording'}]);
        expect(store.getState()[PLUGIN_KEY].consent).toMatchObject({promptOpen: false, agreed: [{feature: 'recording'}]});
    });

    it('carries consent-held media through a full rejoin', async () => {
        const store = await joinWithConsent({features: [{feature: 'live_subtitles'}], given: false});

        c().trigger('closed', {recoverable: true});
        await flush();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk.example', token: 'tok'}}));
        lkRoom().trigger('connected');
        await flush();

        expect(lkRoom().enableMic).toHaveBeenCalled();
        expect(store.getState()[PLUGIN_KEY].consent.features).toEqual([]);
    });
});

describe('rings around a call', () => {
    const ring = (channelID: string, receivedAt: number) => incomingCallReceived({channelID, roomID: `room-${channelID}`, hostUserID: 'host', hostName: 'Bob', rungAt: receivedAt, receivedAt});

    it('answers a ring for the call once it is joined another way', async () => {
        const store = makePluginStore();
        store.dispatch(ring('ch-1', Date.now()));
        startConferenceConnection('room-ch-1', 'ch-1', 'Alice', store);
        await Promise.resolve();

        c().trigger('connected', joinedEvent());

        expect(selectIncomingCallsByChannelID(store.getState())).toEqual({});
    });

    it('drops rings that aged out during the call when it ends, keeping fresh ones', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        store.dispatch(ring('ch-old', Date.now() - INCOMING_CALL_FRESHNESS_MS));
        store.dispatch(ring('ch-new', Date.now()));

        await leaveActiveConference();

        expect(Object.keys(selectIncomingCallsByChannelID(store.getState()))).toEqual(['ch-new']);
    });
});

describe('resumeRemoteAudio', () => {
    it('starts the blocked remote audio and drops the prompt once it plays', async () => {
        const store = makeTestStoreWithSession({});
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({livekit: {url: 'wss://lk', token: 'tok'}}));
        await Promise.resolve();
        store.dispatch(setAudioBlocked(true));

        resumeRemoteAudio();
        await Promise.resolve();
        await Promise.resolve();

        expect(lkRoom().startAudio).toHaveBeenCalledTimes(1);
        expect(selectSession(store.getState()).audioBlocked).toBe(false);
    });
});

describe('initiator end and kick state', () => {
    it('shows no second notice when the initiator ends the call and OpenTalk closes it in-band', async () => {
        const store = makeTestStoreWithSession({channelID: 'ch-end', roomID: 'room-1'});
        setActiveStore(store);
        startConferenceConnection('room-1', 'ch-end', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        let answer!: (outcome: 'ended') => void;
        jest.mocked(endMeeting).mockReturnValueOnce(new Promise((resolve) => {
            answer = resolve;
        }));
        dispatched = [];

        const ending = endActiveMeeting();
        c().trigger('closed', {recoverable: false, reason: 'room_deleted'});
        await Promise.resolve();
        answer('ended');
        await ending;

        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set')).toEqual([]);
        expect(selectSession(store.getState()).status).toBe('idle');
    });

    it('records a kick next to the kicked notice when a moderator removes the user', async () => {
        const store = makePluginStore();
        startConferenceConnection('room-1', 'ch-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent());
        dispatched = [];

        c().trigger('closed', {recoverable: false, reason: 'kicked'});
        await Promise.resolve();
        await Promise.resolve();

        expect(selectKickedFrom(store.getState())).toMatchObject({channelID: 'ch-1', roomID: 'room-1'});
        expect(dispatched.find((a) => a.type === 'opentalk/notice/set')?.payload?.kind).toBe('error');
        expect(selectSession(store.getState()).status).toBe('idle');
    });
});

describe('DM outgoing ring and outcome', () => {
    function makeEntityStore(channel: {id: string; type: string; name?: string; display_name?: string}) {
        dispatched = [];
        const entities = {
            users: {currentUserId: 'u1', profiles: {u1: {username: 'alice'}, u2: {username: 'bob', first_name: 'Bob', last_name: 'B'}}},
            channels: {currentChannelId: channel.id, channels: {[channel.id]: channel}},
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return createStore((state: any, action: AnyAction) => {
            dispatched.push(action);
            const current = state ?? {entities, [PLUGIN_KEY]: pluginReducer(undefined, {type: '@@INIT'})};
            return {...current, [PLUGIN_KEY]: pluginReducer(current[PLUGIN_KEY], action)};
        });
    }

    it('rings while a host is connected alone in a DM and stops when someone joins', async () => {
        const store = makeEntityStore({id: 'dm-1', type: 'D', name: 'u1__u2'});
        startConferenceConnection('room-1', 'dm-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));
        expect(selectIsOutgoingCallRinging(store.getState())).toBe(true);

        c().getParticipants.mockReturnValue([{id: 'self'}, {id: 'other'}]);
        c().trigger('participant_joined', {id: 'other', displayName: 'Bob'});

        expect(selectIsOutgoingCallRinging(store.getState())).toBe(false);
    });

    it('names a declined outcome from meeting_ended and stores it', async () => {
        const store = makeEntityStore({id: 'dm-1', type: 'D', name: 'u1__u2'});
        startConferenceConnection('room-1', 'dm-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));

        leaveEndedMeeting('room-1', {outcome: 'declined', declinedUserIDs: ['u2']});

        expect(selectDirectCallOutcome(store.getState())).toMatchObject({
            channelID: 'dm-1',
            roomID: 'room-1',
            outcome: 'declined',
            declinedUserIDs: ['u2'],
        });
        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').pop()?.payload).toEqual({
            kind: 'info',
            message: 'Bob B declined the call',
        });
    });

    it('keeps a declined outcome notice when the in-band close tore the call down first', async () => {
        const store = makeEntityStore({id: 'dm-1', type: 'D', name: 'u1__u2'});
        startConferenceConnection('room-1', 'dm-1', 'Alice', store);
        await Promise.resolve();
        c().trigger('connected', joinedEvent({isRoomOwner: true}));

        // The socket teardown outlives the in-band close, so meeting_ended arrives while it is still pending.
        let finishLeave!: () => void;
        c().leave = jest.fn(() => new Promise<void>((resolve) => {
            finishLeave = resolve;
        }));
        dispatched = [];

        c().trigger('closed', {recoverable: false, reason: 'room_deleted'});
        leaveEndedMeeting('room-1', {outcome: 'declined', declinedUserIDs: ['u2']});
        finishLeave();
        await Promise.resolve();
        await Promise.resolve();

        expect(dispatched.filter((a) => a.type === 'opentalk/notice/set').map((a) => a.payload?.message)).toEqual([
            'The call has ended',
            'Bob B declined the call',
        ]);
        expect(selectDirectCallOutcome(store.getState())).toMatchObject({outcome: 'declined', declinedUserIDs: ['u2']});
        expect(selectSession(store.getState()).status).toBe('idle');
    });
});

describe('a meeting the server no longer runs', () => {
    const toast = (channelID: string) => activeMeetingStarted({channelID, roomID: `room-${channelID}`, hostUserID: 'host', hostName: 'Bob', receivedAt: Date.now()});

    it('drops its toast when joining it finds nothing', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(404, 'not_found'));
        const store = makePluginStore();
        store.dispatch(toast('ch-1'));

        await startConferenceConnection('room-ch-1', 'ch-1', 'Alice', store);

        expect(selectActiveMeetingsByChannelID(store.getState())).toEqual({});
    });

    it('keeps the toast when the join failed for another reason', async () => {
        helpers.reg.clientConnectFactory = () => Promise.reject(new RestError(502, 'opentalk_unavailable'));
        const store = makePluginStore();
        store.dispatch(toast('ch-1'));

        await startConferenceConnection('room-ch-1', 'ch-1', 'Alice', store);

        expect(Object.keys(selectActiveMeetingsByChannelID(store.getState()))).toEqual(['ch-1']);
    });

    it('drops its toast when a switch to it finds nothing', async () => {
        jest.mocked(joinMeeting).mockRejectedValueOnce(new RestError(404, 'not_found'));
        const store = makePluginStore();
        store.dispatch(toast('ch-2'));

        await switchConference('room-ch-2', 'ch-2', 'Alice', store);

        expect(selectActiveMeetingsByChannelID(store.getState())).toEqual({});
    });
});
