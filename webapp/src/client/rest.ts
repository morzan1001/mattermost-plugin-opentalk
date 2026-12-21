import manifest from '../manifest';

declare global {
    interface Window {

        // The Mattermost subpath ('' at the root), set before any plugin loads.
        basename?: string;
    }
}

const pluginId: string = manifest.id;

export function pluginURL(path: string): string {
    return `${window.basename ?? ''}/plugins/${pluginId}${path}`;
}

export function apiURL(path: string): string {
    return `${window.basename ?? ''}/api/v4${path}`;
}

export interface CreateMeetingResponse {
    room_id: string;
    post_id: string;
    websocket_url: string;
}

export interface MeResponse {
    connected: boolean;
    email?: string;
    sub?: string;
    ringtone_enabled?: boolean | null;
}

export async function getConnectionStatus(): Promise<MeResponse> {
    const r = await fetch(pluginURL('/api/v1/me'), {
        method: 'GET',
        credentials: 'include',
    });
    if (!r.ok) {
        return {connected: false};
    }
    return r.json();
}

// Mirrors Client4: with strict CSRF enforcement Mattermost rejects cookie-authenticated writes lacking X-CSRF-Token.
export function csrfHeaders(): Record<string, string> {
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest'};
    const token = document.cookie.
        split(';').
        map((c) => c.trim()).
        find((c) => c.startsWith('MMCSRF='))?.
        slice('MMCSRF='.length);
    if (token) {
        headers['X-CSRF-Token'] = token;
    }
    return headers;
}

export async function createMeeting(channelID: string, deviceSecret: string): Promise<CreateMeetingResponse> {
    const r = await fetch(pluginURL('/api/v1/meetings'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({channel_id: channelID, device_secret: deviceSecret}),
    });
    if (r.status === 409) {
        const body = (await r.json()) as {error?: string; room_id: string; post_id?: string; host_user_id?: string};
        const err: Error & {status?: number; existing?: typeof body} = new Error(body.error ?? 'meeting already active');
        err.status = 409;
        err.existing = body;
        throw err;
    }
    if (!r.ok) {
        throw new Error(`createMeeting failed: ${r.status}`);
    }
    return (await r.json()) as CreateMeetingResponse;
}

export interface JoinMeetingResponse {
    websocket_url: string;
}

export async function joinMeeting(roomID: string, channelID: string, deviceSecret: string): Promise<JoinMeetingResponse> {
    const r = await fetch(pluginURL(`/api/v1/meetings/${encodeURIComponent(roomID)}/join`), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({channel_id: channelID, device_secret: deviceSecret}),
    });
    if (!r.ok) {
        const text = await r.text();
        throw new Error(`joinMeeting ${r.status}: ${text}`);
    }
    const body = (await r.json()) as Partial<JoinMeetingResponse>;
    if (!body.websocket_url) {
        throw new Error('joinMeeting: response carries no websocket_url');
    }
    return {websocket_url: body.websocket_url};
}

export async function heartbeat(channelID: string): Promise<void> {
    const r = await fetch(pluginURL('/api/v1/meetings/heartbeat'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({channel_id: channelID}),
    });

    // fetch only rejects on network errors; a 5xx would otherwise be swallowed,
    // defeating the caller's failure logging.
    if (!r.ok) {
        throw new Error(`heartbeat failed: ${r.status}`);
    }
}

export async function endMeeting(channelID: string): Promise<void> {
    const r = await fetch(pluginURL('/api/v1/meetings/end'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({channel_id: channelID}),
    });
    if (!r.ok) {
        throw new Error(`endMeeting failed: ${r.status}`);
    }
}

export async function dismissIncomingCall(channelID: string, roomID: string): Promise<void> {
    const r = await fetch(pluginURL('/api/v1/meetings/dismiss'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({channel_id: channelID, room_id: roomID}),
    });
    if (!r.ok && r.status !== 204) {
        throw new Error(`dismiss failed: ${r.status}`);
    }
}

export async function setRingtonePref(enabled: boolean): Promise<void> {
    const r = await fetch(pluginURL('/api/v1/ringtone'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({enabled}),
    });
    if (!r.ok) {
        throw new Error(`setRingtonePref failed: ${r.status}`);
    }
}

export function getOrCreateDeviceSecret(): string {
    const KEY = 'opentalk:device-secret:v1';
    let s = localStorage.getItem(KEY);
    if (!s) {
        s = Array.from(crypto.getRandomValues(new Uint8Array(32))).
            map((b) => b.toString(16).padStart(2, '0')).
            join('');
        localStorage.setItem(KEY, s);
    }
    return s;
}
