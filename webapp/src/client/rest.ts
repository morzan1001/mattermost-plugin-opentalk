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
    websocket_url: string;
}

export type ConnectMethod = 'browser' | 'device' | 'both';

export interface MeResponse {
    connected: boolean;
    email?: string;
    ringtone_enabled?: boolean | null;
    connect_method?: ConnectMethod;
}

// Only a 200 says whether the user is connected; a 5xx (e.g. the plugin is not configured) says nothing about it.
export async function getConnectionStatus(): Promise<MeResponse> {
    const r = await fetch(pluginURL('/api/v1/me'), {
        method: 'GET',
        credentials: 'include',
    });
    if (!r.ok) {
        throw await restError(r);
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

// The plugin answers failures with a JSON {"error": "<code>"}; other bodies (plain-text 400s, proxy pages) leave code unset.
export class RestError extends Error {
    constructor(public readonly status: number, public readonly code?: string) {
        super(code ? `HTTP ${status}: ${code}` : `HTTP ${status}`);
        this.name = 'RestError';
    }
}

// createMeeting found a meeting already running in the channel.
export class MeetingActiveError extends RestError {
    constructor(code: string | undefined, public readonly roomID: string) {
        super(409, code);
        this.name = 'MeetingActiveError';
    }
}

async function readBody(r: Response): Promise<Record<string, unknown>> {
    try {
        const body: unknown = await r.json();
        return typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

function errorCode(body: Record<string, unknown>): string | undefined {
    return typeof body.error === 'string' ? body.error : undefined;
}

async function restError(r: Response): Promise<RestError> {
    return new RestError(r.status, errorCode(await readBody(r)));
}

function post(path: string, body: object): Promise<Response> {
    return fetch(pluginURL(path), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify(body),
    });
}

// A device-code sign-in (RFC 8628) the server polls for; the code is confirmed at verification_uri.
export interface DeviceCode {
    user_code: string;
    verification_uri: string;

    // verification_uri with the code filled in, when the IdP offers one.
    verification_uri_complete?: string;
    expires_at: string;
}

function deviceCodeOf(body: Partial<DeviceCode>): DeviceCode {
    if (!body.user_code || !body.verification_uri || !body.expires_at) {
        throw new Error('device connect: response carries no user_code, verification_uri or expires_at');
    }
    return {
        user_code: body.user_code,
        verification_uri: body.verification_uri,
        verification_uri_complete: body.verification_uri_complete,
        expires_at: body.expires_at,
    };
}

// Replaces any running code of the user; the outcome arrives as user_connected_state or device_connect_state.
export async function startDeviceConnect(): Promise<DeviceCode> {
    const r = await post('/api/v1/connect/device', {});
    if (!r.ok) {
        throw await restError(r);
    }
    return deviceCodeOf(await r.json());
}

// The code still running for the user (from another tab, a reload or /opentalk connect), or null.
export async function getDeviceConnect(): Promise<DeviceCode | null> {
    const r = await fetch(pluginURL('/api/v1/connect/device'), {method: 'GET', credentials: 'include'});
    if (r.status === 404) {
        return null;
    }
    if (!r.ok) {
        throw await restError(r);
    }
    return deviceCodeOf(await r.json());
}

export async function cancelDeviceConnect(): Promise<void> {
    const r = await fetch(pluginURL('/api/v1/connect/device'), {method: 'DELETE', headers: csrfHeaders(), credentials: 'include'});
    if (!r.ok) {
        throw await restError(r);
    }
}

export async function createMeeting(channelID: string, deviceSecret: string): Promise<CreateMeetingResponse> {
    const r = await post('/api/v1/meetings', {channel_id: channelID, device_secret: deviceSecret});
    if (r.status === 409) {
        const body = await readBody(r);
        throw typeof body.room_id === 'string' ? new MeetingActiveError(errorCode(body), body.room_id) : new RestError(409, errorCode(body));
    }
    if (!r.ok) {
        throw await restError(r);
    }
    const body = (await r.json()) as Partial<CreateMeetingResponse>;
    if (!body.room_id || !body.websocket_url) {
        throw new Error('createMeeting: response carries no room_id or websocket_url');
    }
    return {room_id: body.room_id, websocket_url: body.websocket_url};
}

export interface JoinMeetingResponse {
    websocket_url: string;
}

export interface ActiveMeeting {
    channel_id: string;
    room_id: string;
    host_user_id: string;
    host_name: string;
    post_id?: string;
}

// The channel's running meeting, or null; the websocket only delivers deltas, so callers seed from this.
export async function getActiveMeeting(channelID: string): Promise<ActiveMeeting | null> {
    const r = await fetch(pluginURL(`/api/v1/meetings/active?channel_id=${encodeURIComponent(channelID)}`), {
        method: 'GET',
        credentials: 'include',
    });
    if (!r.ok) {
        throw await restError(r);
    }
    const body = (await r.json()) as {meeting?: ActiveMeeting | null};
    return body.meeting ?? null;
}

export async function joinMeeting(roomID: string, channelID: string, deviceSecret: string): Promise<JoinMeetingResponse> {
    const r = await post(`/api/v1/meetings/${encodeURIComponent(roomID)}/join`, {channel_id: channelID, device_secret: deviceSecret});
    if (!r.ok) {
        throw await restError(r);
    }
    const body = (await r.json()) as Partial<JoinMeetingResponse>;
    if (!body.websocket_url) {
        throw new Error('joinMeeting: response carries no websocket_url');
    }
    return {websocket_url: body.websocket_url};
}

export async function heartbeat(channelID: string, roomID: string): Promise<void> {
    const r = await post('/api/v1/meetings/heartbeat', {channel_id: channelID, room_id: roomID});
    if (!r.ok) {
        throw await restError(r);
    }
}

// 'mattermost_only': the meeting ended in Mattermost, but OpenTalk was not told and keeps the room open.
export type EndOutcome = 'ended' | 'mattermost_only';

export async function endMeeting(channelID: string): Promise<EndOutcome> {
    const r = await post('/api/v1/meetings/end', {channel_id: channelID});
    if (r.ok) {
        return 'ended';
    }
    const err = await restError(r);
    if (err.status === 502 && (err.code === 'opentalk_unavailable' || err.code === 'opentalk_error')) {
        return 'mattermost_only';
    }
    throw err;
}

// 'timeout' is the ring running out on its own; the caller hears that as no answer rather than a decline.
export type DismissReason = 'declined' | 'timeout';

export async function dismissIncomingCall(channelID: string, roomID: string, reason: DismissReason): Promise<void> {
    const r = await post('/api/v1/meetings/dismiss', {channel_id: channelID, room_id: roomID, reason});
    if (!r.ok) {
        throw await restError(r);
    }
}

export async function setRingtonePref(enabled: boolean): Promise<void> {
    const r = await post('/api/v1/ringtone', {enabled});
    if (!r.ok) {
        throw await restError(r);
    }
}

// Guests are identified by this secret, so two Mattermost accounts in one browser must not share it.
export function getOrCreateDeviceSecret(mmUserID: string): string {
    const key = `opentalk:device-secret:v2:${mmUserID}`;
    let s = localStorage.getItem(key);
    if (!s) {
        s = Array.from(crypto.getRandomValues(new Uint8Array(32))).
            map((b) => b.toString(16).padStart(2, '0')).
            join('');
        localStorage.setItem(key, s);
    }
    return s;
}
