/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

export const ModerationNamespace = 'moderation' as const;

export type ModerationCommand = 'kick' | 'ban' | 'mute' | 'updateRole' | 'accept' | 'changeWaitingRoomState' | 'debrief';

// update_role rejects `guest` on both versions.
export type ModeratorRole = 'user' | 'moderator';

// 3.0 debriefs via sent_to_lobby instead, so it never sends `debriefed`.
export type KickReason = 'kicked' | 'debriefed' | 'guest_access_disabled';

const KICK_REASONS: ReadonlySet<string> = new Set<KickReason>(['kicked', 'debriefed', 'guest_access_disabled']);

// A reason a later roomserver adds still ends the session as a kick.
export function kickReason(wire: string): KickReason {
    return KICK_REASONS.has(wire) ? wire as KickReason : 'kicked';
}

export interface ModerationKicked {
    reason: string;
}

export interface ModerationWaitingParticipant {
    participantId: string;
    connections: string[];
    accepted: boolean;
    joinedAt: string;
    displayName: string;
}

// Moderators only; the list is omitted when nobody waits.
export interface ModeratorData {
    waitingRoomParticipants?: ModerationWaitingParticipant[];
}

export interface ModerationRoleUpdated {
    participantId: string;
    newRole: ModeratorRole;

    // Sent only to the participant who was just promoted.
    moderatorData?: ModeratorData;
}

export interface ModerationParticipantAccepted {
    participantId: string;
}

export interface ModerationMuted {
    moderator: string;
}
