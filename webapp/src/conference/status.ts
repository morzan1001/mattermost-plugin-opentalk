import {apiURL, csrfHeaders} from '../client/rest';
import {t} from '../util/i18n';

const PRIOR_STATUS_KEY = 'opentalk:prior-status:v1';

type CustomStatus = {emoji?: string; text?: string; duration?: string; expires_at?: string};

function readPriorStatus(): CustomStatus | null {
    try {
        const raw = window.localStorage.getItem(PRIOR_STATUS_KEY);
        return raw ? JSON.parse(raw) as CustomStatus : null;
    } catch {
        return null;
    }
}

function writePriorStatus(status: CustomStatus | null): void {
    try {
        if (status === null) {
            window.localStorage.removeItem(PRIOR_STATUS_KEY);
        } else {
            window.localStorage.setItem(PRIOR_STATUS_KEY, JSON.stringify(status));
        }
    } catch {
        // quota / private mode
    }
}

async function fetchCurrentStatus(): Promise<CustomStatus | null> {
    try {
        const r = await fetch(apiURL('/users/me'), {
            method: 'GET',
            headers: {'X-Requested-With': 'XMLHttpRequest'},
            credentials: 'include',
        });
        if (!r.ok) {
            return null;
        }
        const me = await r.json() as {props?: {customStatus?: string}};
        const s = me.props?.customStatus;
        if (typeof s !== 'string' || s === '') {
            return null;
        }
        return JSON.parse(s) as CustomStatus;
    } catch {
        return null;
    }
}

const OPENTALK_STATUS_EMOJI = 'phone';

// Bumped by both set and clear. setOpenTalkStatusAsync captures the value at
// call time and bails before its PUT if it changed, so a late set cannot
// overwrite a clear that ran while its GET was in flight (status stuck 4h).
let statusEpoch = 0;

// Teardown also follows failed joins and retries; a clear without our own set would wipe the user's status.
let statusSet = false;

async function setOpenTalkStatusAsync(epoch: number): Promise<void> {
    const prior = await fetchCurrentStatus();
    if (epoch !== statusEpoch) {
        return;
    }
    if (prior && prior.emoji !== OPENTALK_STATUS_EMOJI) {
        writePriorStatus(prior);
    }

    // MM 6+ rejects custom-status PUTs with a duration but no expires_at
    // (400 Bad Request). Send both.
    const expiresAt = new Date(Date.now() + (4 * 60 * 60 * 1000)).toISOString();
    await fetch(apiURL('/users/me/status/custom'), {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            ...csrfHeaders(),
        },
        credentials: 'include',
        body: JSON.stringify({
            emoji: OPENTALK_STATUS_EMOJI,
            text: t({de: 'In einem OpenTalk-Anruf', en: 'In an OpenTalk call'}),
            duration: 'four_hours',
            expires_at: expiresAt,
        }),
    }).catch(() => { /* swallow */ });
}

export function setOpenTalkStatus(): void {
    const epoch = ++statusEpoch;
    statusSet = true;
    setOpenTalkStatusAsync(epoch).catch(() => { /* swallow */ });
}

// Mattermost rejects a status whose expiry has passed; the zero time it sends for "don't clear" is not an expiry.
function hasExpired(status: CustomStatus): boolean {
    const expiresAt = status.expires_at ? Date.parse(status.expires_at) : NaN;
    return expiresAt > 0 && expiresAt <= Date.now();
}

async function restoreStatus(prior: CustomStatus | null): Promise<void> {
    if (prior?.emoji && !hasExpired(prior)) {
        const r = await fetch(apiURL('/users/me/status/custom'), {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                ...csrfHeaders(),
            },
            credentials: 'include',
            body: JSON.stringify(prior),
        });
        if (r.ok) {
            return;
        }
    }

    // Whatever cannot be restored, the four-hour meeting status must not outlive the call.
    await fetch(apiURL('/users/me/status/custom'), {
        method: 'DELETE',
        headers: csrfHeaders(),
        credentials: 'include',
    });
}

export function clearOpenTalkStatus(): void {
    if (!statusSet) {
        return;
    }
    statusSet = false;
    statusEpoch++;
    const prior = readPriorStatus();
    writePriorStatus(null);
    restoreStatus(prior).catch(() => { /* swallow */ });
}
