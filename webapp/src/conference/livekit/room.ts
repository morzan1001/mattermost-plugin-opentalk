import {
    Room,
    RoomEvent,
    Track,
    LocalVideoTrack,
    ConnectionState,
    DisconnectReason,
    type RemoteTrack,
    type RemoteTrackPublication,
    type Participant,
    type RemoteParticipant,
    type LocalAudioTrack,
} from 'livekit-client';

import {publishMic, publishCam, unpublishMic, unpublishCam, type MicOptions, type CamOptions} from './tracks';

export type LiveKitEvent =
    | 'connected'
    | 'disconnected'
    | 'track_subscribed'
    | 'track_unsubscribed'
    | 'active_speakers_changed'
    | 'local_screen_share_ended'
    | 'track_muted'
    | 'permissions_changed';

interface TrackSubscribedData {
    track: RemoteTrack;
    publication: RemoteTrackPublication;
    participant: RemoteParticipant;
}

export interface DisconnectedEvent {
    recoverable: boolean;
}

// Deliberate ends rather than network failures: our own disconnect, a removal
// by the roomserver (kick, ban, waiting room) or a closed room.
const FINAL_DISCONNECT_REASONS = new Set<DisconnectReason>([
    DisconnectReason.CLIENT_INITIATED,
    DisconnectReason.DUPLICATE_IDENTITY,
    DisconnectReason.PARTICIPANT_REMOVED,
    DisconnectReason.ROOM_DELETED,
    DisconnectReason.ROOM_CLOSED,
    DisconnectReason.USER_REJECTED,
    DisconnectReason.USER_UNAVAILABLE,
]);

// The roomserver builds LiveKit identities as "<participant_id>:<connection_id>";
// the bare id (a UUID, no colon) is what Redux and the tiles key on.
export function participantIdFromIdentity(identity: string): string {
    return identity.split(':')[0];
}

// TrackSource.SCREEN_SHARE of the LiveKit protocol, which livekit-client does not export.
const SCREEN_SHARE_SOURCE = 3;

type Listener<T = unknown> = (data: T) => void;

export class LiveKitRoom {
    private readonly room: Room;
    private readonly listeners: Record<LiveKitEvent, Listener[]> = {
        connected: [],
        disconnected: [],
        track_subscribed: [],
        track_unsubscribed: [],
        active_speakers_changed: [],
        local_screen_share_ended: [],
        track_muted: [],
        permissions_changed: [],
    };

    public micTrack?: LocalAudioTrack;
    public camTrack?: LocalVideoTrack;

    // In-flight publish guards: getUserMedia + publishTrack take several
    // event-loop turns, so a check-then-await on micTrack/camTrack alone lets
    // two concurrent enable calls each publish a track. The second one then
    // leaks -- it stays published (hot mic) while the state only tracks the
    // last assignment. Concurrent callers share the same pending publish.
    private micPublish?: Promise<void>;
    private camPublish?: Promise<void>;

    constructor() {
        this.room = new Room({adaptiveStream: true, dynacast: true});
        this.room.on(RoomEvent.Disconnected, (reason) => {
            const event: DisconnectedEvent = {recoverable: reason === undefined || !FINAL_DISCONNECT_REASONS.has(reason)};
            this.emit('disconnected', event);
        });
        this.room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
            if (this.isOwnOtherConnection(participant)) {
                return;
            }
            this.emit('track_subscribed', {track, publication, participant} as TrackSubscribedData);

            // Seed the initial mute state (e.g. a participant who joined muted
            // never fires a TrackMuted event).
            this.emit('track_muted', {participantId: participantIdFromIdentity(participant.identity), source: publication.source, muted: publication.isMuted});
        });
        this.room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
            if (this.isOwnOtherConnection(participant)) {
                return;
            }
            this.emit('track_unsubscribed', {track, publication, participant} as TrackSubscribedData);
        });
        this.room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
            this.emit('active_speakers_changed', speakers.filter((s) => !this.isOwnOtherConnection(s)).map((s) => participantIdFromIdentity(s.identity)));
        });
        this.room.on(RoomEvent.TrackMuted, (publication, participant) => {
            if (!this.isOwnOtherConnection(participant)) {
                this.emit('track_muted', {participantId: participantIdFromIdentity(participant.identity), source: publication.source, muted: true});
            }
        });
        this.room.on(RoomEvent.TrackUnmuted, (publication, participant) => {
            if (!this.isOwnOtherConnection(participant)) {
                this.emit('track_muted', {participantId: participantIdFromIdentity(participant.identity), source: publication.source, muted: false});
            }
        });
        this.room.on(RoomEvent.ParticipantPermissionsChanged, (_prev, participant) => {
            if (participant.isLocal) {
                this.emit('permissions_changed');
            }
        });
        this.room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
            // A full reconnect republishes local tracks, unpublishing each one
            // first. Only treat an unpublish as an OS-driven screen-share stop
            // while the room is actually connected, or a reconnect would
            // spuriously kill an ongoing share.
            if (publication.source === Track.Source.ScreenShare && this.room.state === ConnectionState.Connected) {
                this.emit('local_screen_share_ended');
            }
        });
    }

    public async connect(url: string, token: string): Promise<void> {
        await this.room.connect(url, token);
        this.emit('connected', {});
    }

    public async disconnect(): Promise<void> {
        await this.room.disconnect();
    }

    public async enableMic(opts?: MicOptions): Promise<void> {
        if (this.micTrack) {
            return;
        }
        if (!this.micPublish) {
            this.micPublish = (async () => {
                this.micTrack = await publishMic(this.room, opts);
            })().finally(() => {
                this.micPublish = undefined;
            });
        }
        await this.micPublish;
    }

    public async disableMic(): Promise<void> {
        if (!this.micTrack) {
            return;
        }
        await unpublishMic(this.room, this.micTrack);
        this.micTrack = undefined;
    }

    public isMicEnabled(): boolean {
        return Boolean(this.micTrack);
    }

    public async enableCam(opts?: CamOptions): Promise<void> {
        if (this.camTrack) {
            return;
        }
        if (!this.camPublish) {
            this.camPublish = (async () => {
                this.camTrack = await publishCam(this.room, opts);
            })().finally(() => {
                this.camPublish = undefined;
            });
        }
        await this.camPublish;
    }

    public async disableCam(): Promise<void> {
        if (!this.camTrack) {
            return;
        }
        await unpublishCam(this.room, this.camTrack);
        this.camTrack = undefined;
    }

    public isCamEnabled(): boolean {
        return Boolean(this.camTrack);
    }

    public async disableScreenShare(): Promise<void> {
        await this.room.localParticipant.setScreenShareEnabled(false);
    }

    // Publish a pre-captured MediaStream's video track as a screen share.
    // The Electron desktop-bridge flow takes this path because
    // setScreenShareEnabled(true) does not surface a native picker there.
    public async enableScreenShareFromStream(stream: MediaStream): Promise<void> {
        const videoTrack = stream.getVideoTracks()[0];
        if (!videoTrack) {
            throw new Error('Stream has no video track');
        }
        const localTrack = new LocalVideoTrack(videoTrack);
        try {
            await this.room.localParticipant.publishTrack(localTrack, {
                source: Track.Source.ScreenShare,
            });
        } catch (err) {
            // Publish failed: stop the capture so the OS screen-share picker
            // indicator doesn't stay on with no publication behind it.
            localTrack.stop();
            throw err;
        }

        // When user stops via OS share-controls, the track ends. Tear down our
        // publication so isScreenShareEnabled() flips back to false.
        videoTrack.addEventListener('ended', () => {
            this.disableScreenShare();
        });
    }

    // Plays every attached remote audio element; browsers allow it only inside a user gesture.
    public startAudio(): Promise<void> {
        return this.room.startAudio();
    }

    public isScreenShareEnabled(): boolean {
        return this.room.localParticipant.isScreenShareEnabled;
    }

    public getLocalIdentity(): string {
        return participantIdFromIdentity(this.room.localParticipant.identity);
    }

    // Unless the controller config opts out, only moderators may share by default.
    public canShareScreen(): boolean {
        const permissions = this.room.localParticipant.permissions;
        if (!permissions?.canPublish) {
            return false;
        }
        return permissions.canPublishSources.length === 0 || permissions.canPublishSources.includes(SCREEN_SHARE_SOURCE);
    }

    public getLocalScreenTrack(): LocalVideoTrack | undefined {
        const pubs = this.room.localParticipant.getTrackPublications();
        for (const pub of pubs) {
            if (pub.source === Track.Source.ScreenShare && pub.track) {
                return pub.track as LocalVideoTrack;
            }
        }
        return undefined;
    }

    public on(event: LiveKitEvent, cb: Listener): () => void {
        this.listeners[event].push(cb);
        return () => {
            const i = this.listeners[event].indexOf(cb);
            if (i >= 0) {
                this.listeners[event].splice(i, 1);
            }
        };
    }

    // Each tab of ours is a separate LiveKit participant with our participant id;
    // its audio would echo and its tracks would overwrite our own tile.
    private isOwnOtherConnection(participant: Participant): boolean {
        return !participant.isLocal && participantIdFromIdentity(participant.identity) === this.getLocalIdentity();
    }

    private emit(event: LiveKitEvent, data?: unknown): void {
        for (const l of this.listeners[event].slice()) {
            l(data);
        }
    }
}
