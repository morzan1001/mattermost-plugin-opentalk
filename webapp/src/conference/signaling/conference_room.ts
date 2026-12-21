/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

import {EventListener} from './event_listener';
import {buildFrame} from './frame';
import {
    CoreNamespace,
    capabilitiesOf,
    participantKind,
    wireDisplayName,
    type Capabilities,
    type CoreClosing,
    type CoreEnterAction,
    type CoreErrorMessage,
    type CoreJoinedLobby,
    type CoreJoinSuccess,
    type CoreParticipantConnected,
    type CoreParticipantDisconnected,
    type CorePeerState,
    type Participant,
    type RoomCloseReason,
} from './modules/core';
import {LivekitNamespace} from './modules/livekit';
import {ModerationNamespace, type KickReason, type KickScope, type ModerationKicked} from './modules/moderation';
import {SignalingSocket} from './socket';

// Bounds the signaling handshake; waiting for admission does not count.
const JOIN_DEADLINE_MS = 20 * 1000;

// WebSocket ErrorEvents carry no message, and a rejected upgrade looks like
// an unreachable server; describe from the room state.
function signalingErrorMessage(state: RoomState): string {
    return state === 'connected' ? 'signaling connection lost' : 'could not connect to the signaling server';
}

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

export type EndReason = KickReason | 'banned' | FinalCloseReason | 'room_full';

// The server announces every deliberate end in-band before closing; a close
// without one is a drop (congestion, restart, network) and worth a reconnect.
export type ClosedEvent = {recoverable: true} | {recoverable: false; reason: EndReason};

export interface ConnectedEvent {
    self: Participant;
    peers: Participant[];
    isRoomOwner: boolean;
    livekit?: {url: string; token: string};
    capabilities: Capabilities;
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
    | 'participant_joined'
    | 'participant_left'
    | 'livekit_credentials'
    | 'hand_raised'
    | 'hand_lowered'
    | 'raise_hands_toggled'
    | 'force_muted'
    | 'role_updated'
    | 'closed'
    | 'error';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (data?: any) => void;

interface Peer {
    participant: Participant;

    // A participant stays until its last connection (one per tab or device) leaves.
    connections: Set<string>;
}

function peerParticipant(id: string, core: CorePeerState | undefined): Participant {
    return {id, displayName: core?.displayName ?? id, role: core?.role, kind: participantKind(core?.participationKind)};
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
    private self?: Participant;
    private peers = new Map<string, Peer>();
    private joinDeadline?: ReturnType<typeof setTimeout>;
    private settleJoin?: (err?: Error) => void;
    private listeners: Record<EventName, Listener[]> = {
        connected: [],
        participant_joined: [],
        participant_left: [],
        livekit_credentials: [],
        hand_raised: [],
        hand_lowered: [],
        raise_hands_toggled: [],
        force_muted: [],
        role_updated: [],
        closed: [],
        error: [],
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

    public connect(roomID: string, channelID: string, displayName: string, deviceSecret: string): Promise<void> {
        if (this.state !== 'idle') {
            return Promise.reject(new Error(`ConferenceRoom: connect() called from non-idle state (${this.state})`));
        }
        this.state = 'authenticating';
        this.displayName = wireDisplayName(displayName);
        const joined = new Promise<void>((resolve, reject) => {
            this.settleJoin = (err) => {
                this.settleJoin = undefined;
                clearTimeout(this.joinDeadline);
                if (err) {
                    reject(err);
                } else {
                    resolve();
                }
            };
        });

        this.auth.getSignalingURL(roomID, channelID, deviceSecret).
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
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(CoreNamespace, 'raiseHand', {}));
    }

    public lowerHand(): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(CoreNamespace, 'lowerHand', {}));
    }

    /** Host-only: turn the raise-hands feature on for the room. OpenTalk
     * disables it by default, so participants' raiseHand calls no-op until
     * a moderator enables it. */
    public enableRaiseHands(): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(ModerationNamespace, 'enableRaiseHands', {}));
    }

    public forceMute(participants: string[]): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(LivekitNamespace, 'forceMute', {participants}));
    }

    public kick(target: string): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(ModerationNamespace, 'kick', {target}));
    }

    public ban(target: string): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(ModerationNamespace, 'ban', {target}));
    }

    public grantModerator(target: string): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(CoreNamespace, 'grantModeratorRole', {target}));
    }

    public revokeModerator(target: string): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(CoreNamespace, 'revokeModeratorRole', {target}));
    }

    public resetRaisedHands(target?: string | string[]): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(ModerationNamespace, 'resetRaisedHands', target === undefined ? {} : {target}));
    }

    public grantScreenShare(participants: string[]): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(LivekitNamespace, 'grantScreenSharePermission', {participants}));
    }

    public revokeScreenShare(participants: string[]): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(LivekitNamespace, 'revokeScreenSharePermission', {participants}));
    }

    /** Host-only: kick all participants out of the room. Used when ending the
     * meeting for everyone so connected peers are disconnected on the OpenTalk
     * side before the host leaves. */
    public sendDebrief(kickScope: KickScope): void {
        if (this.state !== 'connected' || !this.socket) {
            return;
        }
        this.socket.send(buildFrame(ModerationNamespace, 'debrief', {kickScope}));
    }

    // Leaving is a plain WebSocket close; the protocol has no leave command.
    public async leave(): Promise<void> {
        this.shutdown();
        this.settleJoin?.(new JoinCancelledError());
    }

    private open(url: string): void {
        this.state = 'connecting';
        const socket = new SignalingSocket(url);
        const listener = new EventListener(socket);
        this.socket = socket;
        this.listener = listener;
        this.bindSession(listener);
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
            this.sendName = p.displayName === undefined;
            this.enter(p.canEnter ? 'enterRoom' : 'enterWaitingRoom');
        });
        listener.on(CoreNamespace, 'inWaitingRoom', () => {
            if (this.state !== 'lobby') {
                return;
            }
            this.state = 'waiting';
            this.sendName = false;

            // Admission by a moderator can take any amount of time.
            clearTimeout(this.joinDeadline);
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
        listener.on(ModerationNamespace, 'kicked', (p: ModerationKicked) => this.end(p.reason));
        listener.on(ModerationNamespace, 'banned', () => this.end('banned'));
    }

    private bindModules(listener: EventListener): void {
        // Answers livekit:create_new_access_token; the join's own credentials come inline.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        listener.on(LivekitNamespace, 'credentials', (payload: any) => {
            const url = payload.publicUrl ?? payload.public_url ?? payload.url;
            const token = payload.token;
            if (!url || !token) {
                return;
            }
            this.emit('livekit_credentials', {url, token});
        });

        // Force-mute confirmation for the local user: LiveKit does not
        // auto-mute the publisher, so the client stops its own mic.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        listener.on(LivekitNamespace, 'forceMuted', (payload: any) => {
            this.emit('force_muted', {moderator: payload.moderator});
        });

        // Sent to the participant whose hand a moderator reset; carries
        // no id, so it is implicitly the local user.
        listener.on(ModerationNamespace, 'raisedHandResetByModerator', () => {
            this.emit('hand_lowered', {participantId: this.localId});
        });
        listener.on(ModerationNamespace, 'raiseHandsEnabled', () => {
            this.emit('raise_hands_toggled', {enabled: true});
        });
        listener.on(ModerationNamespace, 'raiseHandsDisabled', () => {
            this.emit('raise_hands_toggled', {enabled: false});
        });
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
            this.failJoin(new Error(`join rejected: ${p.error}`));
        }
    }

    private onJoinSuccess(p: CoreJoinSuccess): void {
        if (this.state !== 'lobby') {
            return;
        }
        this.state = 'connected';
        this.self = {id: this.localId, displayName: p.displayName, role: p.role};
        this.peers = new Map();
        for (const entry of p.participants) {
            const participant = peerParticipant(entry.id, entry.moduleData.core);

            // The list also holds peers that left or wait in the lobby (no connections).
            if (entry.connections.length > 0 && participant.kind !== 'service') {
                this.peers.set(entry.id, {participant, connections: new Set(entry.connections.map((c) => c.connectionId))});
            }
        }
        const livekit = p.moduleData.livekit;
        const event: ConnectedEvent = {
            self: this.self,
            peers: [...this.peers.values()].map((peer) => peer.participant),
            isRoomOwner: p.isRoomOwner,
            livekit: livekit && {url: livekit.publicUrl, token: livekit.token},
            capabilities: capabilitiesOf(p),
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
            known.connections.add(p.connectionId);
            return;
        }
        const participant = peerParticipant(p.participantId, p.peerData?.core);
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
        clearTimeout(this.joinDeadline);
        this.joinDeadline = setTimeout(() => this.failJoin(new Error('no join response from the signaling server')), JOIN_DEADLINE_MS);
    }

    private shutdown(): void {
        this.state = 'closed';
        clearTimeout(this.joinDeadline);
        this.listener?.dispose();
        this.socket?.disconnect();
    }

    private failJoin(err: Error): void {
        this.shutdown();
        this.settleJoin?.(err);
        this.emit('error', err);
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
        this.settleJoin?.(new Error('signaling closed before join_success'));
        const event: ClosedEvent = {recoverable: true};
        this.emit('closed', event);
    }

    private onSocketError(e: unknown): void {
        if (this.state === 'closed') {
            return;
        }
        const err = e instanceof Error ? e : new Error(signalingErrorMessage(this.state));
        if (this.state === 'connected') {
            // The close that follows decides whether to reconnect.
            this.emit('error', err);
            return;
        }
        this.failJoin(err);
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
