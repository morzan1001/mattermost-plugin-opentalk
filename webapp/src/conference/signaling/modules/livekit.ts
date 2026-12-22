/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

export const LivekitNamespace = 'livekit' as const;

export type LivekitCommand = 'createNewAccessToken' | 'grantScreenSharePermission' | 'revokeScreenSharePermission';

// Shape of join_success.module_data.livekit and of the credentials event.
export interface LivekitCredentials {
    room: string;
    token: string;
    publicUrl: string;
}

// The JWT subject is the LiveKit identity "<participant_id>:<connection_id>".
export function tokenSubject(token: string): string | undefined {
    try {
        const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const claims: unknown = JSON.parse(atob(payload));
        const sub = (claims as {sub?: unknown}).sub;
        return typeof sub === 'string' ? sub : undefined;
    } catch {
        return undefined;
    }
}
