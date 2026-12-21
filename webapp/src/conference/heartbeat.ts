import {heartbeat, RestError} from '../client/rest';

const HEARTBEAT_INTERVAL_MS = 30 * 1000;

let heartbeatIntervalId: number | null = null;

// Without heartbeats the reaper ends the meeting; a lost session (401) or channel membership (403) does not heal on retry.
export function startHeartbeat(channelID: string, roomID: string, onRejected: (err: RestError) => void): void {
    stopHeartbeat();
    const ticker = window.setInterval(beat, HEARTBEAT_INTERVAL_MS);
    heartbeatIntervalId = ticker;

    function beat(): void {
        heartbeat(channelID, roomID).catch((e: unknown) => {
            if (heartbeatIntervalId !== ticker) {
                return;
            }
            if (e instanceof RestError && (e.status === 401 || e.status === 403)) {
                stopHeartbeat();
                onRejected(e);
                return;
            }
            // eslint-disable-next-line no-console
            console.warn('[opentalk] heartbeat failed:', e);
        });
    }

    // Fire one immediately so the reaper sees freshness right away.
    beat();
}

export function stopHeartbeat(): void {
    if (heartbeatIntervalId !== null) {
        window.clearInterval(heartbeatIntervalId);
        heartbeatIntervalId = null;
    }
}
