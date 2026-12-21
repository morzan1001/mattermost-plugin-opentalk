import {heartbeat} from '../client/rest';

let heartbeatIntervalId: number | null = null;

export function startHeartbeat(channelID: string): void {
    stopHeartbeat();

    // Fire one immediately so the reaper sees freshness right away.
    heartbeat(channelID).catch(() => {/* swallow */});
    heartbeatIntervalId = window.setInterval(() => {
        heartbeat(channelID).catch((e: Error) => {
            // eslint-disable-next-line no-console
            console.warn('[opentalk] heartbeat failed:', e.message);
        });
    }, 30000);
}

export function stopHeartbeat(): void {
    if (heartbeatIntervalId !== null) {
        window.clearInterval(heartbeatIntervalId);
        heartbeatIntervalId = null;
    }
}
