/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

// Incoming shapes are as delivered by SignalingSocket: keys camelCased,
// values (enums included) left in their snake_case wire form.

export const CoreNamespace = 'core' as const;

// Own role on both versions; peers are user | moderator on 0.35 and gain guest on 3.0.
export type ParticipantRole = 'guest' | 'user' | 'moderator';

export type ParticipantKind = 'registered' | 'guest' | 'phone' | 'service';

// 0.35 says guest and registered_call_in where 3.0 says unregistered and call_in.
const PARTICIPANT_KINDS = new Map<string, ParticipantKind>([
    ['registered', 'registered'],
    ['guest', 'guest'],
    ['unregistered', 'guest'],
    ['call_in', 'phone'],
    ['registered_call_in', 'phone'],
    ['recorder', 'service'],
    ['transcription', 'service'],
]);

export function participantKind(participationKind: string | undefined): ParticipantKind | undefined {
    return PARTICIPANT_KINDS.get(participationKind ?? '');
}

export interface Participant {
    id: string;
    displayName: string;
    role?: ParticipantRole;
    kind?: ParticipantKind;
}

export interface Capabilities {
    consent: boolean;
    mediaEncryptionKey?: string;
    participationKind?: ParticipantKind;
}

// The roomserver rejects names over 255 UTF-8 bytes; 100 characters is its rename limit.
export function wireDisplayName(name: string): string {
    const encoder = new TextEncoder();
    let chars = Array.from(name.trim()).slice(0, 100);
    while (encoder.encode(chars.join('')).length > 255) {
        chars = chars.slice(0, -1);
    }
    return chars.join('');
}

// ---------- Outgoing ----------

export type CoreEnterAction = 'enterRoom' | 'enterWaitingRoom';

// ---------- Incoming ----------

export interface CoreJoinedLobby {
    action: 'joinedLobby';
    participantId: string;
    canEnter: boolean;

    // Set when the server already holds a name for us; sending another one is an error.
    displayName?: string;
}

export interface CorePeerState {
    displayName: string;
    role: ParticipantRole;
    participationKind: string;
}

export interface CoreJoinSuccess {
    action: 'joinSuccess';
    displayName: string;
    role: ParticipantRole;
    participationKind?: string;
    isRoomOwner: boolean;
    enabledModules: Record<string, string[]>;

    // Module ids are map keys, so they arrive camelCased (media_encryption -> mediaEncryption).
    moduleData: {
        livekit?: {publicUrl: string; token: string};
        consent?: object;
        mediaEncryption?: {key: string};
    };
    participants: Array<{
        id: string;
        connections: Array<{connectionId: string}>;
        moduleData: {core?: CorePeerState};
    }>;
}

export interface CoreParticipantConnected {
    action: 'participantConnected';
    participantId: string;
    connectionId: string;
    peerData?: {core?: CorePeerState};
}

export interface CoreParticipantDisconnected {
    action: 'participantDisconnected';
    participantId: string;
    connectionId: string;
}

export type RoomCloseReason =
    | 'graceful_shutdown'
    | 'immediate_shutdown'
    | 'fatal_error'
    | 'time_limit_reached'
    | 'idle_timeout_reached'
    | 'room_deleted';

export interface CoreClosing {
    action: 'closing';
    reason: RoomCloseReason;
}

export type CoreError =
    | 'unknown_participant'
    | 'unknown_connection'
    | 'not_accepted'
    | 'already_accepted'
    | 'already_in_room'
    | 'display_name_required'
    | 'display_name_already_provided';

export interface CoreErrorMessage {
    action: 'error';
    error: CoreError;
}

export function capabilitiesOf(join: CoreJoinSuccess): Capabilities {
    return {
        consent: 'consent' in join.enabledModules || join.moduleData.consent !== undefined,
        mediaEncryptionKey: join.moduleData.mediaEncryption?.key,
        participationKind: participantKind(join.participationKind),
    };
}
