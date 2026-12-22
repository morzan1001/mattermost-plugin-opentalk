const mockRoomOn = jest.fn();
const mockRoomConnect = jest.fn().mockResolvedValue(undefined);
const mockRoomDisconnect = jest.fn().mockResolvedValue(undefined);
const mockCreateLocalAudioTrack = jest.fn();
const mockCreateLocalVideoTrack = jest.fn();
const mockPublishTrack = jest.fn().mockResolvedValue(undefined);
const mockUnpublishTrack = jest.fn().mockResolvedValue(undefined);
const mockSetScreenShareEnabled = jest.fn().mockResolvedValue(undefined);
let mockIsScreenShareEnabled = false;
let mockPermissions: {canPublish: boolean; canPublishSources: number[]} | undefined;

jest.mock('livekit-client', () => {
    return {
        Room: jest.fn().mockImplementation(() => ({
            on: mockRoomOn,
            connect: mockRoomConnect,
            disconnect: mockRoomDisconnect,
            localParticipant: {
                publishTrack: mockPublishTrack,
                unpublishTrack: mockUnpublishTrack,
                setScreenShareEnabled: mockSetScreenShareEnabled,
                identity: 'local-self:conn-1',
                get isScreenShareEnabled() {
                    return mockIsScreenShareEnabled;
                },
                get permissions() {
                    return mockPermissions;
                },
            },
        })),
        DisconnectReason: {
            CLIENT_INITIATED: 1,
            DUPLICATE_IDENTITY: 2,
            SERVER_SHUTDOWN: 3,
            PARTICIPANT_REMOVED: 4,
            ROOM_DELETED: 5,
            SIGNAL_CLOSE: 9,
            ROOM_CLOSED: 10,
            USER_UNAVAILABLE: 11,
            USER_REJECTED: 12,
            CONNECTION_TIMEOUT: 14,
        },
        RoomEvent: {
            Disconnected: 'disconnected',
            TrackSubscribed: 'track_subscribed',
            TrackUnsubscribed: 'track_unsubscribed',
            ActiveSpeakersChanged: 'active_speakers_changed',
            TrackMuted: 'track_muted',
            TrackUnmuted: 'track_unmuted',
            ParticipantPermissionsChanged: 'participant_permissions_changed',
        },
        createLocalAudioTrack: (...args: unknown[]) => mockCreateLocalAudioTrack(...args),
        createLocalVideoTrack: (...args: unknown[]) => mockCreateLocalVideoTrack(...args),
    };
});

import {LiveKitRoom, participantIdFromIdentity} from './room';

beforeEach(() => {
    mockRoomOn.mockReset();
    mockRoomConnect.mockReset().mockResolvedValue(undefined);
    mockRoomDisconnect.mockReset().mockResolvedValue(undefined);
});

describe('LiveKitRoom', () => {
    it('registers event handlers on the underlying Room', () => {
        expect(() => new LiveKitRoom()).not.toThrow();
        const eventNames = mockRoomOn.mock.calls.map((c) => c[0]);
        expect(eventNames).toContain('disconnected');
        expect(eventNames).toContain('track_subscribed');
        expect(eventNames).toContain('track_unsubscribed');
        expect(eventNames).toContain('active_speakers_changed');
    });

    it('connect() invokes Room.connect with url+token and emits "connected"', async () => {
        const r = new LiveKitRoom();
        const onConnected = jest.fn();
        r.on('connected', onConnected);
        await r.connect('wss://lk.example', 'tok-xyz');
        expect(mockRoomConnect).toHaveBeenCalledWith('wss://lk.example', 'tok-xyz');
        expect(onConnected).toHaveBeenCalled();
    });

    it('disconnect() invokes Room.disconnect', async () => {
        const r = new LiveKitRoom();
        await r.disconnect();
        expect(mockRoomDisconnect).toHaveBeenCalled();
    });

    it.each([
        ['an unknown reason', undefined, true],
        ['SERVER_SHUTDOWN', 3, true],
        ['SIGNAL_CLOSE', 9, true],
        ['CONNECTION_TIMEOUT', 14, true],
        ['CLIENT_INITIATED', 1, false],
        ['DUPLICATE_IDENTITY', 2, false],
        ['PARTICIPANT_REMOVED', 4, false],
        ['ROOM_DELETED', 5, false],
        ['ROOM_CLOSED', 10, false],
        ['USER_UNAVAILABLE', 11, false],
        ['USER_REJECTED', 12, false],
    ])('forwards Disconnected with %s as recoverable=%s', (_name, reason, recoverable) => {
        const r = new LiveKitRoom();
        const cb = jest.fn();
        r.on('disconnected', cb);

        const disconnectedHandler = mockRoomOn.mock.calls.find((c) => c[0] === 'disconnected')?.[1];
        disconnectedHandler(reason);

        expect(cb).toHaveBeenCalledWith({recoverable});
    });

    it('on() returns an unsubscribe function', () => {
        const r = new LiveKitRoom();
        const cb = jest.fn();
        const unsub = r.on('connected', cb);
        unsub();

        // Trigger a fake connected emit by re-running connect:
        return r.connect('u', 't').then(() => {
            expect(cb).not.toHaveBeenCalled();
        });
    });
});

describe('LiveKitRoom mic API', () => {
    beforeEach(() => {
        mockCreateLocalAudioTrack.mockReset();
        mockPublishTrack.mockReset().mockResolvedValue(undefined);
        mockUnpublishTrack.mockReset().mockResolvedValue(undefined);
    });

    it('enableMic creates + publishes a track', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'audio'};
        mockCreateLocalAudioTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableMic();
        expect(r.isMicEnabled()).toBe(true);
        expect(mockPublishTrack).toHaveBeenCalledWith(fakeTrack);
    });

    it('enableMic is idempotent', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'audio'};
        mockCreateLocalAudioTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableMic();
        await r.enableMic();
        expect(mockPublishTrack).toHaveBeenCalledTimes(1);
    });

    it('disableMic unpublishes + stops + clears the track', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'audio'};
        mockCreateLocalAudioTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableMic();
        await r.disableMic();
        expect(mockUnpublishTrack).toHaveBeenCalledWith(fakeTrack);
        expect(fakeTrack.stop).toHaveBeenCalled();
        expect(r.isMicEnabled()).toBe(false);
    });

    it('disableMic is a noop when no mic enabled', async () => {
        const r = new LiveKitRoom();
        await r.disableMic();
        expect(mockUnpublishTrack).not.toHaveBeenCalled();
    });
});

describe('LiveKitRoom cam API', () => {
    beforeEach(() => {
        mockCreateLocalVideoTrack.mockReset();
        mockPublishTrack.mockReset().mockResolvedValue(undefined);
        mockUnpublishTrack.mockReset().mockResolvedValue(undefined);
    });

    it('enableCam creates + publishes a video track', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'video'};
        mockCreateLocalVideoTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableCam();
        expect(r.isCamEnabled()).toBe(true);
        expect(mockPublishTrack).toHaveBeenCalledWith(fakeTrack);
    });

    it('enableCam is idempotent', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'video'};
        mockCreateLocalVideoTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableCam();
        await r.enableCam();
        expect(mockPublishTrack).toHaveBeenCalledTimes(1);
    });

    it('disableCam unpublishes + stops + clears the track', async () => {
        const fakeTrack = {stop: jest.fn(), kind: 'video'};
        mockCreateLocalVideoTrack.mockResolvedValue(fakeTrack);
        const r = new LiveKitRoom();
        await r.enableCam();
        await r.disableCam();
        expect(mockUnpublishTrack).toHaveBeenCalledWith(fakeTrack);
        expect(fakeTrack.stop).toHaveBeenCalled();
        expect(r.isCamEnabled()).toBe(false);
    });

    it('disableCam is a noop when no cam enabled', async () => {
        const r = new LiveKitRoom();
        await r.disableCam();
        expect(mockUnpublishTrack).not.toHaveBeenCalled();
    });
});

describe('LiveKit identity normalization', () => {
    it('participantIdFromIdentity strips the connection-id suffix', () => {
        expect(participantIdFromIdentity('uuid-1:conn-a')).toBe('uuid-1');
        expect(participantIdFromIdentity('uuid-1')).toBe('uuid-1');
    });

    it('getLocalIdentity returns the bare participant id', () => {
        const r = new LiveKitRoom();
        expect(r.getLocalIdentity()).toBe('local-self');
    });

    it('active_speakers_changed maps identities to bare participant ids', () => {
        const r = new LiveKitRoom();
        const speakers: string[] = [];
        r.on('active_speakers_changed', (s) => speakers.push(...(s as string[])));
        const handler = mockRoomOn.mock.calls.find((cc) => cc[0] === 'active_speakers_changed')?.[1];
        handler([{identity: 'uuid-a:conn-x'}, {identity: 'uuid-b'}]);
        expect(speakers).toEqual(['uuid-a', 'uuid-b']);
    });

    it('track_muted emits the bare participant id', () => {
        const r = new LiveKitRoom();
        const events: Array<{participantId: string}> = [];
        r.on('track_muted', (d) => events.push(d as {participantId: string}));
        const handler = mockRoomOn.mock.calls.find((cc) => cc[0] === 'track_muted')?.[1];
        handler({source: 'microphone'}, {identity: 'uuid-c:conn-y'});
        expect(events[events.length - 1].participantId).toBe('uuid-c');
    });
});

describe('LiveKitRoom screenshare API', () => {
    beforeEach(() => {
        mockSetScreenShareEnabled.mockReset().mockResolvedValue(undefined);
        mockIsScreenShareEnabled = false;
    });

    it('disableScreenShare calls setScreenShareEnabled(false)', async () => {
        const r = new LiveKitRoom();
        await r.disableScreenShare();
        expect(mockSetScreenShareEnabled).toHaveBeenCalledWith(false);
    });

    it('isScreenShareEnabled reflects underlying state', () => {
        const r = new LiveKitRoom();
        expect(r.isScreenShareEnabled()).toBe(false);
        mockIsScreenShareEnabled = true;
        expect(r.isScreenShareEnabled()).toBe(true);
    });
});

describe('LiveKitRoom screen-share permission', () => {
    // Protocol TrackSource values: CAMERA 1, MICROPHONE 2, SCREEN_SHARE 3, SCREEN_SHARE_AUDIO 4.
    it.each([
        ['no permissions yet', undefined, false],
        ['publishing revoked', {canPublish: false, canPublishSources: []}, false],
        ['camera and microphone only', {canPublish: true, canPublishSources: [1, 2]}, false],
        ['screen share granted', {canPublish: true, canPublishSources: [1, 2, 3, 4]}, true],
        ['no source restriction', {canPublish: true, canPublishSources: []}, true],
    ])('canShareScreen with %s is %s', (_name, permissions, expected) => {
        mockPermissions = permissions;
        expect(new LiveKitRoom().canShareScreen()).toBe(expected);
    });

    it('reports permission changes of the local participant only', () => {
        const r = new LiveKitRoom();
        const cb = jest.fn();
        r.on('permissions_changed', cb);
        const handler = mockRoomOn.mock.calls.find((c) => c[0] === 'participant_permissions_changed')?.[1];

        handler(undefined, {isLocal: false, identity: 'other:conn'});
        expect(cb).not.toHaveBeenCalled();
        handler(undefined, {isLocal: true, identity: 'local-self:conn-1'});
        expect(cb).toHaveBeenCalledTimes(1);
    });
});

describe('LiveKitRoom with our own other tab in the room', () => {
    const ownOtherTab = {isLocal: false, identity: 'local-self:conn-2'};
    const peer = {isLocal: false, identity: 'peer:conn-9'};

    function handlerFor(event: string) {
        return mockRoomOn.mock.calls.find((c) => c[0] === event)?.[1];
    }

    it('drops its tracks so its audio does not echo', () => {
        const r = new LiveKitRoom();
        const subscribed = jest.fn();
        const unsubscribed = jest.fn();
        r.on('track_subscribed', subscribed);
        r.on('track_unsubscribed', unsubscribed);

        handlerFor('track_subscribed')({kind: 'audio'}, {source: 'microphone', isMuted: false}, ownOtherTab);
        handlerFor('track_unsubscribed')({kind: 'audio'}, {source: 'microphone'}, ownOtherTab);
        expect(subscribed).not.toHaveBeenCalled();
        expect(unsubscribed).not.toHaveBeenCalled();

        handlerFor('track_subscribed')({kind: 'audio'}, {source: 'microphone', isMuted: false}, peer);
        expect(subscribed).toHaveBeenCalledTimes(1);
    });

    it('ignores its mutes and speaking while keeping our own', () => {
        const r = new LiveKitRoom();
        const muted = jest.fn();
        const speakers = jest.fn();
        r.on('track_muted', muted);
        r.on('active_speakers_changed', speakers);

        handlerFor('track_muted')({source: 'microphone'}, ownOtherTab);
        handlerFor('track_unmuted')({source: 'microphone'}, ownOtherTab);
        expect(muted).not.toHaveBeenCalled();

        handlerFor('track_muted')({source: 'microphone'}, {isLocal: true, identity: 'local-self:conn-1'});
        expect(muted).toHaveBeenCalledWith({participantId: 'local-self', source: 'microphone', muted: true});

        handlerFor('active_speakers_changed')([ownOtherTab, peer, {isLocal: true, identity: 'local-self:conn-1'}]);
        expect(speakers).toHaveBeenCalledWith(['peer', 'local-self']);
    });
});
