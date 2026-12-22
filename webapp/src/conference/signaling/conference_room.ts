/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

import {EventListener} from './event_listener';
import {buildFrame} from './frame';
import {ConsentNamespace, type ConsentFeature, type ConsentGiven, type ConsentRequired} from './modules/consent';
import {
    CoreNamespace,
    participantKind,
    wireDisplayName,
    type CoreClosing,
    type CoreEnterAction,
    type CoreErrorMessage,
    type CoreJoinedLobby,
    type CoreJoinedWaitingRoom,
    type CoreJoinSuccess,
    type CoreLeftWaitingRoom,
    type CoreLobbyRoomParametersChanged,
    type CoreParticipantConnected,
    type CoreParticipantDisconnected,
    type CorePeerData,
    type Participant,
    type RoomCloseReason,
} from './modules/core';
import {LivekitNamespace, tokenSubject, type LivekitCommand, type LivekitCredentials} from './modules/livekit';
import {
    ModerationNamespace,
    kickReason,
    type KickReason,
    type ModerationCommand,
    type ModerationKicked,
    type ModerationMuted,
    type ModerationParticipantAccepted,
    type ModerationRoleUpdated,
    type ModerationWaitingParticipant,
    type ModeratorRole,
} from './modules/moderation';
import {RaiseHandsNamespace, type RaiseHandsCommand, type RaiseHandsHandEvent, type RaiseHandsReset} from './modules/raise_hands';
import {SignalingSocket} from './socket';

// Bounds the signaling handshake; waiting for admission does not count.
const JOIN_DEADLINE_MS = 20 * 1000;

// LiveKit tokens live 32 s, so a slower answer is useless anyway.
const LIVEKIT_ACCESS_TIMEOUT_MS = 10 * 1000;

export interface AuthProvider {

    // Every call starts a fresh signaling session: the token in the URL is single-use.
    getSignalingURL(roomID: string, channelID: string, deviceSecret: string): Promise<string>;
}

export type RoomState = 'idle' | 'authenticating' | 'connecting' | 'lobby' | 'waiting' | 'connected' | 'closed';

// Shutdowns and fatal room errors are followed by a close we reconnect from.
type FinalCloseReason = Extract<RoomCloseReason, 'room_deleted' | 'time_limit_reached' | 'idle_timeout_reached'>;

function isFinalClose(reason: RoomCloseReason): reason is FinalCloseReason {
    return reason === 'room_deleted' || reason === 'time_limit_reached' || reason === 'idle_timeout_reached';
}

// `encrypted`: the room uses end-to-end media encryption, which this client cannot do.
export type EndReason = KickReason | 'banned' | FinalCloseReason | 'room_full' | 'encrypted';

// The server announces every deliberate end in-band before closing; a close
// without one is a drop (congestion, restart, network) and worth a reconnect.
export type ClosedEvent = {recoverable: true} | {recoverable: false; reason: EndReason};

export interface LivekitAccess {
    url: string;
    token: string;
}

export interface WaitingParticipant {
    id: string;
    displayName: string;
}

export interface ConsentStatus {
    features: ConsentFeature[];
    given: boolean;
}

export interface ConnectedEvent {
    self: Participant;
    peers: Participant[];
    isRoomOwner: boolean;
    livekit?: LivekitAccess;
    raiseHandsEnabled: boolean;
    joinMutedAndCameraOff: boolean;

    // Filled for moderators only.
    waitingRoom: WaitingParticipant[];

    // Set only when the room runs the consent module (controller 3.0).
    consent?: ConsentStatus;
}

export interface CommandErrorEvent {
    error: string;
}

// The signaling connection failed, as opposed to the REST join before it.
export class SignalingError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SignalingError';
    }
}

// Marks a connect() aborted by our own leave(); must not surface as a failed join.
export class JoinCancelledError extends Error {
    constructor() {
        super('join cancelled');
        this.name = 'JoinCancelledError';
    }
}

// Rejects connect() when the server ends the session before join_success.
export class SessionEndedError extends Error {
    public readonly reason: EndReason;

    constructor(reason: EndReason) {
        super(`session ended: ${reason}`);
        this.name = 'SessionEndedError';
        this.reason = reason;
    }
}

type EventName =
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
    | 'closed';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (data?: any) => void;

interface Peer {
    participant: Participant;

    // A participant stays until its last connection (one per tab or device) leaves.
    connections: Set<string>;
}

interface Waiting {
    participant: WaitingParticipant;
    connections: Set<string>;
}

interface PendingAccess {
    resolve: (access: LivekitAccess) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

function peerParticipant(id: string, data: CorePeerData | undefined): Participant {
    const core = data?.core;
    return {
        id,
        displayName: core?.displayName ?? id,
        role: core?.role,
        kind: participantKind(core?.participationKind),
        isRoomOwner: core?.isRoomOwner === true,
        handRaised: data?.raiseHands !== undefined,
    };
}

function waitingEntries(list: ModerationWaitingParticipant[] | undefined): Map<string, Waiting> {
    const entries = new Map<string, Waiting>();
    for (const w of list ?? []) {
        if (!w.accepted) {
            entries.set(w.participantId, {participant: {id: w.participantId, displayName: w.displayName}, connections: new Set(w.connections)});
        }
    }
    return entries;
}

// Generic errors (invalid_json, unknown_namespace, slow_down, ...) answer a
// command of ours but never end the session; they only aid debugging.
function logGenericError(frame: {namespace: string; payload: object}): void {
    if (frame.namespace === 'error') {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] signaling error:', frame.payload);
    }
}

export class ConferenceRoom {
    private readonly auth: AuthProvider;
    private state: RoomState = 'idle';
    private socket?: SignalingSocket;
    private listener?: EventListener;
    private displayName = '';

    // Cleared once the server holds a name for us; offering another one is rejected.
    private sendName = true;
    private lastEnter: CoreEnterAction = 'enterRoom';
    private localId = '';
    private connectionId = '';
    private joinMuted = false;
    private consentEnabled = false;
    private self?: Participant;
    private peers = new Map<string, Peer>();
    private waiting = new Map<string, Waiting>();
    private joinDeadline?: ReturnType<typeof setTimeout>;
    private settleJoin?: (err?: Error) => void;

    // Replies reach every connection of ours, so other tabs see them too; a
    // random start keeps their transaction ids from overlapping ours.
    private readonly firstTransactionId = 1 + Math.floor(Math.random() * (2 ** 31));
    private nextTransactionId = this.firstTransactionId;
    private livekitRequests = new Map<number, PendingAccess>();
    private listeners: Record<EventName, Listener[]> = {
        connected: [],
        waiting: [],
        participant_joined: [],
        participant_left: [],
        waiting_room_changed: [],
        hand_raised: [],
        hand_lowered: [],
        raise_hands_toggled: [],
        muted: [],
        role_updated: [],
        consent_required: [],
        consent_given: [],
        command_error: [],
        closed: [],
    };

    constructor(auth: AuthProvider) {
        this.auth = auth;
    }

    public getState(): RoomState {
        return this.state;
    }

    public getParticipants(): Participant[] {
        const peers = [...this.peers.values()].map((peer) => peer.participant);
        return this.self ? [this.self, ...peers] : peers;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public on(event: EventName, cb: (data: any) => void): () => void {
        this.listeners[event].push(cb);
        return () => {
            const i = this.listeners[event].indexOf(cb);
            if (i >= 0) {
                this.listeners[event].splice(i, 1);
            }
        };
    }

    // A signalingURL skips the REST join; its token is single-use and expires 30 s after issue.
    public connect(roomID: string, channelID: string, displayName: string, deviceSecret: string, signalingURL?: string): Promise<void> {
        if (this.state !== 'idle') {
            return Promise.reject(new Error(`ConferenceRoom: connect() called from non-idle state (${this.state})`));
        }
        this.state = 'authenticating';
        this.displayName = wireDisplayName(displayName);
        const joined = new Promise<void>((resolve, reject) => {
            this.settleJoin = (err) => {
                this.settleJoin = undefined;
                this.clearJoinDeadline();
                if (err) {
                    reject(err);
                } else {
                    resolve();
                }
            };
        });

        (signalingURL === undefined ? this.auth.getSignalingURL(roomID, channelID, deviceSecret) : Promise.resolve(signalingURL)).
            then((url) => {
                // leave() while the REST join was in flight must not open a socket.
                if (this.state === 'authenticating') {
                    this.open(url);
                }
            }).
            catch((err: Error) => {
                if (this.state !== 'closed') {
                    this.failJoin(err);
                }
            });
        return joined;
    }

    public raiseHand(): void {
        this.raiseHands('raiseHand', {});
    }

    public lowerHand(): void {
        this.raiseHands('lowerHand', {});
    }

    public enableRaiseHands(): void {
        this.raiseHands('enableRaiseHands', {});
    }

    public disableRaiseHands(): void {
        this.raiseHands('disableRaiseHands', {});
    }

    // Without a target every raised hand is lowered.
    public resetRaisedHands(target?: string): void {
        this.raiseHands('resetRaisedHands', target === undefined ? {} : {target});
    }

    public mute(participants: string[]): void {
        this.moderate('mute', {participants});
    }

    public kick(target: string): void {
        this.moderate('kick', {target});
    }

    public ban(target: string): void {
        this.moderate('ban', {target});
    }

    public updateRole(participantId: string, newRole: ModeratorRole): void {
        this.moderate('updateRole', {participantId, newRole});
    }

    public accept(target: string): void {
        this.moderate('accept', {target});
    }

    // Also lets every later joiner in without waiting.
    public admitAll(): void {
        this.moderate('changeWaitingRoomState', {newState: 'disabled'});
    }

    // Dismisses everyone including us; the room itself survives.
    public debrief(): void {
        this.moderate('debrief', {kickScope: 'all'});
    }

    public grantScreenShare(participants: string[]): void {
        this.livekit('grantScreenSharePermission', {participants});
    }

    public revokeScreenShare(participants: string[]): void {
        this.livekit('revokeScreenSharePermission', {participants});
    }

    public requestLivekitAccess(): Promise<LivekitAccess> {
        return new Promise((resolve, reject) => {
            const transactionId = this.livekit('createNewAccessToken', {});
            if (transactionId === undefined) {
                reject(new Error('signaling is not connected'));
                return;
            }
            const timer = setTimeout(() => {
                this.livekitRequests.delete(transactionId);
                reject(new Error('no livekit credentials from the signaling server'));
            }, LIVEKIT_ACCESS_TIMEOUT_MS);
            this.livekitRequests.set(transactionId, {resolve, reject, timer});
        });
    }

    // Send exactly the set the user saw, so a feature started meanwhile is not consented to unseen.
    public giveConsent(features: ConsentFeature[]): void {
        if (this.consentEnabled) {
            this.command(ConsentNamespace, 'consent', {features});
        }
    }

    // Leaving is a plain WebSocket close; the protocol has no leave command.
    public async leave(): Promise<void> {
        this.shutdown();
        this.settleJoin?.(new JoinCancelledError());
    }

    private raiseHands(action: RaiseHandsCommand, payload: object): void {
        this.command(RaiseHandsNamespace, action, payload);
    }

    private moderate(action: ModerationCommand, payload: object): void {
        this.command(ModerationNamespace, action, payload);
    }

    private livekit(action: LivekitCommand, payload: object): number | undefined {
        return this.command(LivekitNamespace, action, payload);
    }

    private command(namespace: string, action: string, payload: object): number | undefined {
        if (this.state !== 'connected' || !this.socket) {
            return undefined;
        }
        const transactionId = this.nextTransactionId++;
        this.socket.send(buildFrame(namespace, action, payload, transactionId));
        return transactionId;
    }

    private isOwnTransaction(transactionId: number | undefined): boolean {
        return transactionId !== undefined && transactionId >= this.firstTransactionId && transactionId < this.nextTransactionId;
    }

    private open(url: string): void {
        this.state = 'connecting';
        const socket = new SignalingSocket(url);
        const listener = new EventListener(socket);
        this.socket = socket;
        this.listener = listener;
        this.bindSession(listener);
        this.bindWaitingRoom(listener);
        this.bindModules(listener);
        listener.onAny(logGenericError);
        socket.on('close', () => this.onSocketClose());
        socket.on('error', (e: unknown) => this.onSocketError(e));
        this.armJoinDeadline();
        socket.connect();
    }

    private bindSession(listener: EventListener): void {
        listener.on(CoreNamespace, 'joinedLobby', (p: CoreJoinedLobby) => {
            // A 3.0 debrief moves a joined connection back to the lobby on the same socket.
            if (this.state !== 'connecting') {
                return;
            }
            this.state = 'lobby';
            this.localId = p.participantId;
            this.connectionId = p.connectionId;
            this.joinMuted = p.joinMutedAndCameraOff === true;
            this.sendName = p.displayName === undefined;
            this.enter(p.canEnter ? 'enterRoom' : 'enterWaitingRoom');
        });
        listener.on(CoreNamespace, 'lobbyRoomParametersChanged', (p: CoreLobbyRoomParametersChanged) => {
            if (p.change.joinMutedAndCameraOff !== undefined) {
                this.joinMuted = p.change.joinMutedAndCameraOff;
            }
        });
        listener.on(CoreNamespace, 'inWaitingRoom', () => {
            if (this.state !== 'lobby') {
                return;
            }
            this.state = 'waiting';
            this.sendName = false;

            // Admission by a moderator can take any amount of time.
            this.clearJoinDeadline();
            this.emit('waiting');
        });
        listener.on(ModerationNamespace, 'sentToWaitingRoom', () => {
            // The socket stays open; LiveKit access is revoked until a moderator readmits us.
            if (this.state !== 'connected') {
                return;
            }
            this.state = 'waiting';
            this.sendName = false;
            this.peers = new Map();
            this.waiting = new Map();
            this.rejectLivekitRequests('sent to the waiting room');
            this.emit('waiting');
        });
        listener.on(ModerationNamespace, 'accepted', () => {
            if (this.state !== 'waiting') {
                return;
            }
            this.state = 'lobby';
            this.armJoinDeadline();
            this.enter('enterRoom');
        });
        listener.on(CoreNamespace, 'error', (p: CoreErrorMessage) => this.onEnterError(p));
        listener.on(CoreNamespace, 'joinSuccess', (p: CoreJoinSuccess) => this.onJoinSuccess(p));
        listener.on(CoreNamespace, 'participantConnected', (p: CoreParticipantConnected) => this.onParticipantConnected(p));
        listener.on(CoreNamespace, 'participantDisconnected', (p: CoreParticipantDisconnected) => this.onParticipantDisconnected(p));

        listener.on(CoreNamespace, 'closing', (p: CoreClosing) => {
            if (isFinalClose(p.reason)) {
                this.end(p.reason);
            }
        });
        listener.on(CoreNamespace, 'joinBlocked', () => this.end('room_full'));
        listener.on(ModerationNamespace, 'kicked', (p: ModerationKicked) => this.end(kickReason(p.reason)));
        listener.on(ModerationNamespace, 'banned', () => this.end('banned'));

        // A 3.0 debrief: the socket would stay open in the lobby, but for us the meeting is over.
        listener.on(ModerationNamespace, 'sentToLobby', () => this.end('debriefed'));
    }

    // Only moderators receive these frames.
    private bindWaitingRoom(listener: EventListener): void {
        listener.on(CoreNamespace, 'joinedWaitingRoom', (p: CoreJoinedWaitingRoom) => {
            this.waiting.set(p.participantId, {
                participant: {id: p.participantId, displayName: p.displayName},
                connections: new Set(p.connectionIds),
            });
            this.emitWaiting();
        });
        listener.on(CoreNamespace, 'leftWaitingRoom', (p: CoreLeftWaitingRoom) => {
            const entry = this.waiting.get(p.id);
            if (!entry) {
                return;
            }
            p.connectionIds.forEach((c) => entry.connections.delete(c));
            if (entry.connections.size === 0) {
                this.waiting.delete(p.id);
                this.emitWaiting();
            }
        });
        listener.on(ModerationNamespace, 'participantAccepted', (p: ModerationParticipantAccepted) => {
            if (this.waiting.delete(p.participantId)) {
                this.emitWaiting();
            }
        });
    }

    private bindModules(listener: EventListener): void {
        listener.on(RaiseHandsNamespace, 'handRaised', (p: RaiseHandsHandEvent) => {
            this.emit('hand_raised', {participantId: p.participant});
        });
        listener.on(RaiseHandsNamespace, 'handLowered', (p: RaiseHandsHandEvent) => {
            this.emit('hand_lowered', {participantId: p.participant});
        });
        listener.on(RaiseHandsNamespace, 'raisedHandResetByModerator', (p: RaiseHandsReset) => {
            p.participants.forEach((participantId) => this.emit('hand_lowered', {participantId}));
        });
        listener.on(RaiseHandsNamespace, 'raiseHandsEnabled', () => {
            this.emit('raise_hands_toggled', {enabled: true});
        });

        // Clears every hand without per-participant events.
        listener.on(RaiseHandsNamespace, 'raiseHandsDisabled', () => {
            this.emit('raise_hands_toggled', {enabled: false});
        });

        listener.on(ModerationNamespace, 'muted', (p: ModerationMuted) => {
            this.emit('muted', {moderator: p.moderator});
        });
        listener.on(ModerationNamespace, 'roleUpdated', (p: ModerationRoleUpdated) => this.onRoleUpdated(p));

        listener.on(LivekitNamespace, 'credentials', (p: LivekitCredentials, transactionId?: number) => {
            const request = transactionId === undefined ? undefined : this.livekitRequests.get(transactionId);

            // Every connection of ours gets the answer; the token names the one that asked.
            if (!request || tokenSubject(p.token) !== `${this.localId}:${this.connectionId}`) {
                return;
            }
            this.livekitRequests.delete(transactionId!);
            clearTimeout(request.timer);
            request.resolve({url: p.publicUrl, token: p.token});
        });

        listener.on(ConsentNamespace, 'consentRequired', (p: ConsentRequired) => {
            this.emit('consent_required', {features: p.features, consentsReset: p.consentsReset});
        });
        listener.on(ConsentNamespace, 'consentGiven', (p: ConsentGiven) => {
            if (p.participantId === this.localId) {
                this.emit('consent_given');
            }
        });

        for (const namespace of [RaiseHandsNamespace, ModerationNamespace, LivekitNamespace, ConsentNamespace]) {
            listener.on(namespace, 'error', (p: {error: string}, transactionId?: number) => this.onCommandError(p.error, transactionId));
        }
    }

    private onCommandError(error: string, transactionId: number | undefined): void {
        const request = transactionId === undefined ? undefined : this.livekitRequests.get(transactionId);
        if (request) {
            this.livekitRequests.delete(transactionId!);
            clearTimeout(request.timer);
            request.reject(new Error(`livekit: ${error}`));
            return;
        }

        // Errors reach all our connections; only the tab that sent the command reports it.
        if (this.isOwnTransaction(transactionId)) {
            const event: CommandErrorEvent = {error};
            this.emit('command_error', event);
        }
    }

    private onRoleUpdated(p: ModerationRoleUpdated): void {
        if (p.participantId === this.localId) {
            this.waiting = waitingEntries(p.newRole === 'moderator' ? p.moderatorData?.waitingRoomParticipants : undefined);
            this.emitWaiting();
        }
        this.emit('role_updated', {participantId: p.participantId, newRole: p.newRole});
    }

    private emitWaiting(): void {
        this.emit('waiting_room_changed', this.waitingList());
    }

    private waitingList(): WaitingParticipant[] {
        return [...this.waiting.values()].map((w) => w.participant);
    }

    private enter(action: CoreEnterAction): void {
        this.lastEnter = action;
        this.socket?.send(buildFrame(CoreNamespace, action, this.sendName ? {displayName: this.displayName} : {}));
    }

    private onEnterError(p: CoreErrorMessage): void {
        if (this.state !== 'lobby') {
            return;
        }

        // Admission can change between joined_lobby and our enter command.
        switch (p.error) {
        case 'display_name_already_provided':
            this.sendName = false;
            this.enter(this.lastEnter);
            break;
        case 'not_accepted':
            this.enter('enterWaitingRoom');
            break;
        case 'already_accepted':
            this.enter('enterRoom');
            break;
        default:
            this.failJoin(new SignalingError(`join rejected: ${p.error}`));
        }
    }

    private onJoinSuccess(p: CoreJoinSuccess): void {
        if (this.state !== 'lobby') {
            return;
        }
        const md = p.moduleData;
        if (md.mediaEncryption !== undefined || p.eventInfo?.e2eEncryption === true) {
            this.end('encrypted');
            return;
        }
        this.state = 'connected';
        this.clearJoinDeadline();
        this.consentEnabled = 'consent' in p.enabledModules || md.consent !== undefined;
        this.self = {
            id: this.localId,
            displayName: p.displayName,
            role: p.role,
            kind: participantKind(p.participationKind),
            isRoomOwner: p.isRoomOwner,
            handRaised: md.raiseHands?.state !== undefined,
        };
        this.peers = new Map();
        for (const entry of p.participants) {
            const participant = peerParticipant(entry.id, entry.moduleData);

            // The list also holds peers that left or wait in the lobby (no connections).
            if (entry.connections.length > 0 && participant.kind !== 'service') {
                this.peers.set(entry.id, {participant, connections: new Set(entry.connections.map((c) => c.connectionId))});
            }
        }
        this.waiting = waitingEntries(md.moderation?.waitingRoomParticipants);
        const event: ConnectedEvent = {
            self: this.self,
            peers: [...this.peers.values()].map((peer) => peer.participant),
            isRoomOwner: p.isRoomOwner,
            livekit: md.livekit && {url: md.livekit.publicUrl, token: md.livekit.token},
            raiseHandsEnabled: md.raiseHands?.raiseHandsEnabled === true,
            joinMutedAndCameraOff: this.joinMuted,
            waitingRoom: this.waitingList(),
            consent: this.consentEnabled ? {features: md.consent?.features ?? [], given: md.consent?.consentGiven === true} : undefined,
        };
        this.settleJoin?.();
        this.emit('connected', event);
    }

    private onParticipantConnected(p: CoreParticipantConnected): void {
        // Our own id here is another tab of ours, or our stale pre-reconnect connection.
        if (this.state !== 'connected' || p.participantId === this.localId) {
            return;
        }
        const known = this.peers.get(p.participantId);
        if (known) {
            // Deliberately no upsert from peer_data: name and ownership do not change per connection,
            // and a role change arrives as role_updated.
            known.connections.add(p.connectionId);
            return;
        }
        const participant = peerParticipant(p.participantId, p.peerData);
        if (participant.kind === 'service') {
            return;
        }
        this.peers.set(p.participantId, {participant, connections: new Set([p.connectionId])});
        this.emit('participant_joined', participant);
    }

    private onParticipantDisconnected(p: CoreParticipantDisconnected): void {
        const peer = this.peers.get(p.participantId);
        if (this.state !== 'connected' || !peer) {
            return;
        }
        peer.connections.delete(p.connectionId);
        if (peer.connections.size > 0) {
            return;
        }
        this.peers.delete(p.participantId);
        this.emit('participant_left', {id: p.participantId});
    }

    private armJoinDeadline(): void {
        this.clearJoinDeadline();
        this.joinDeadline = setTimeout(() => this.failJoin(new SignalingError('no join response from the signaling server')), JOIN_DEADLINE_MS);
    }

    private clearJoinDeadline(): void {
        clearTimeout(this.joinDeadline);
        this.joinDeadline = undefined;
    }

    private shutdown(): void {
        this.state = 'closed';
        this.clearJoinDeadline();
        this.rejectLivekitRequests('signaling closed');
        this.listener?.dispose();
        this.socket?.disconnect();
    }

    private rejectLivekitRequests(reason: string): void {
        for (const request of this.livekitRequests.values()) {
            clearTimeout(request.timer);
            request.reject(new Error(reason));
        }
        this.livekitRequests.clear();
    }

    private failJoin(err: Error): void {
        // A failed re-entry after the waiting room ends a session that was already joined.
        if (!this.settleJoin) {
            this.shutdown();
            const event: ClosedEvent = {recoverable: true};
            this.emit('closed', event);
            return;
        }
        this.shutdown();
        this.settleJoin(err);
    }

    private end(reason: EndReason): void {
        this.shutdown();
        this.settleJoin?.(new SessionEndedError(reason));
        const event: ClosedEvent = {recoverable: false, reason};
        this.emit('closed', event);
    }

    private onSocketClose(): void {
        // Our own shutdown already settled the outcome.
        if (this.state === 'closed') {
            return;
        }
        this.shutdown();
        this.settleJoin?.(new SignalingError('signaling closed before join_success'));
        const event: ClosedEvent = {recoverable: true};
        this.emit('closed', event);
    }

    private onSocketError(e: unknown): void {
        if (this.state === 'closed') {
            return;
        }
        if (this.state === 'connected') {
            // A frame that does not parse or breaks a handler; a broken socket closes next, which decides about a reconnect.
            if (e instanceof Error) {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] handling a signaling message failed:', e);
            }
            return;
        }

        // WebSocket ErrorEvents carry no message, and a rejected upgrade looks like an unreachable server.
        this.failJoin(new SignalingError(e instanceof Error ? e.message : 'could not connect to the signaling server'));
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private emit(event: EventName, data?: any) {
        // Snapshot to allow handlers to unsubscribe themselves during invocation.
        const snapshot = [...this.listeners[event]];
        for (const cb of snapshot) {
            cb(data);
        }
    }
}
