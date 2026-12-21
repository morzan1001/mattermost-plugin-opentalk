import {
    ConferenceRoom,
    type AuthProvider,
    type ClosedEvent,
    type CommandErrorEvent,
    type ConnectedEvent,
    type LivekitAccess,
    type RoomState,
    type WaitingParticipant,
} from './signaling/conference_room';
import type {ConsentFeature} from './signaling/modules/consent';
import type {Participant} from './signaling/modules/core';
import type {ModeratorRole} from './signaling/modules/moderation';

import {joinMeeting} from '../client/rest';

type ConferenceEvent =
    | 'connected'
    | 'waiting'
    | 'participant_joined'
    | 'participant_left'
    | 'waiting_room_changed'
    | 'hand_raised'
    | 'hand_lowered'
    | 'raise_hands_toggled'
    | 'muted'
    | 'role_updated'
    | 'consent_required'
    | 'consent_given'
    | 'command_error'
    | 'closed'
    | 'error';

const restAuth: AuthProvider = {
    async getSignalingURL(roomID, channelID, deviceSecret) {
        return (await joinMeeting(roomID, channelID, deviceSecret)).websocket_url;
    },
};

export class OpenTalkConferenceClient {
    private readonly room = new ConferenceRoom(restAuth);

    public connect(roomID: string, channelID: string, displayName: string, deviceSecret: string, signalingURL?: string): Promise<void> {
        return this.room.connect(roomID, channelID, displayName, deviceSecret, signalingURL);
    }

    public leave(): Promise<void> {
        return this.room.leave();
    }

    public on(event: 'connected', cb: (data: ConnectedEvent) => void): () => void;
    public on(event: 'waiting', cb: () => void): () => void;
    public on(event: 'participant_joined', cb: (p: Participant) => void): () => void;
    public on(event: 'participant_left', cb: (data: {id: string}) => void): () => void;
    public on(event: 'waiting_room_changed', cb: (participants: WaitingParticipant[]) => void): () => void;
    public on(event: 'hand_raised', cb: (data: {participantId: string}) => void): () => void;
    public on(event: 'hand_lowered', cb: (data: {participantId: string}) => void): () => void;
    public on(event: 'raise_hands_toggled', cb: (data: {enabled: boolean}) => void): () => void;
    public on(event: 'muted', cb: (data: {moderator: string}) => void): () => void;
    public on(event: 'role_updated', cb: (data: {participantId: string; newRole: ModeratorRole}) => void): () => void;
    public on(event: 'consent_required', cb: (data: {features: ConsentFeature[]; consentsReset: boolean}) => void): () => void;
    public on(event: 'consent_given', cb: () => void): () => void;
    public on(event: 'command_error', cb: (data: CommandErrorEvent) => void): () => void;
    public on(event: 'closed', cb: (data: ClosedEvent) => void): () => void;
    public on(event: 'error', cb: (err: Error) => void): () => void;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public on(event: ConferenceEvent, cb: (data: any) => void): () => void {
        return this.room.on(event, cb);
    }

    public raiseHand(): void {
        this.room.raiseHand();
    }

    public lowerHand(): void {
        this.room.lowerHand();
    }

    public enableRaiseHands(): void {
        this.room.enableRaiseHands();
    }

    public disableRaiseHands(): void {
        this.room.disableRaiseHands();
    }

    public resetRaisedHands(target?: string): void {
        this.room.resetRaisedHands(target);
    }

    public mute(participants: string[]): void {
        this.room.mute(participants);
    }

    public kick(target: string): void {
        this.room.kick(target);
    }

    public ban(target: string): void {
        this.room.ban(target);
    }

    public updateRole(participantId: string, newRole: ModeratorRole): void {
        this.room.updateRole(participantId, newRole);
    }

    public accept(target: string): void {
        this.room.accept(target);
    }

    public admitAll(): void {
        this.room.admitAll();
    }

    public debrief(): void {
        this.room.debrief();
    }

    public grantScreenShare(participants: string[]): void {
        this.room.grantScreenShare(participants);
    }

    public revokeScreenShare(participants: string[]): void {
        this.room.revokeScreenShare(participants);
    }

    public requestLivekitAccess(): Promise<LivekitAccess> {
        return this.room.requestLivekitAccess();
    }

    public giveConsent(features: ConsentFeature[]): void {
        this.room.giveConsent(features);
    }

    public getState(): RoomState {
        return this.room.getState();
    }

    public getParticipants(): Participant[] {
        return this.room.getParticipants();
    }
}

export type {RoomState, Participant};
