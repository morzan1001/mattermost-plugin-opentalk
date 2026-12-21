import type {Store, Action} from 'redux';

import {endedNotice, reportFailure} from './notices';
import {SessionEndedError} from './signaling/conference_room';

import {RestError} from '../client/rest';
import {noticeSet} from '../store/slice_notice';
import {setReconnectAttempt} from '../store/slice_session';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

export interface RejoinTarget {
    roomID: string;
    channelID: string;
    displayName: string;
    store: AnyStore;
}

// Resolves true once joined, false when superseded; rejects with what made the attempt fail.
export type JoinAttempt = (target: RejoinTarget) => Promise<boolean>;

// Each attempt is a fresh REST join and signaling session.
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 5000;

// A successful rejoin restarts the attempt count, so a call that keeps dropping right after joining needs its own bound.
const MAX_DROPS = 5;
const DROP_WINDOW_MS = 5 * 60 * 1000;

const TERMINAL_STATUSES = new Set([401, 403, 404]);
const TERMINAL_CODES = new Set(['opentalk_token_rejected', 'guests_not_allowed', 'banned', 'room_full']);

interface Pending extends RejoinTarget {
    attempt: number;
    timer?: ReturnType<typeof setTimeout>;
}

let pending: Pending | null = null;
let drops: number[] = [];

// The server refused this user or this meeting; another attempt would get the same answer.
function isTerminal(err: unknown): boolean {
    return err instanceof RestError && (TERMINAL_STATUSES.has(err.status) || (err.code !== undefined && TERMINAL_CODES.has(err.code)));
}

function stop(rejoin: Pending): void {
    pending = null;
    rejoin.store.dispatch(setReconnectAttempt(0));
}

function runAttempt(rejoin: Pending, join: JoinAttempt): void {
    if (pending !== rejoin) {
        return;
    }
    rejoin.attempt += 1;
    rejoin.store.dispatch(setReconnectAttempt(rejoin.attempt));
    join(rejoin).then(() => {
        if (pending === rejoin) {
            pending = null;
        }
    }, (err: unknown) => {
        if (pending !== rejoin) {
            return;
        }
        if (err instanceof SessionEndedError) {
            stop(rejoin);
            rejoin.store.dispatch(noticeSet(endedNotice(err.reason)));
            return;
        }
        if (isTerminal(err) || rejoin.attempt >= MAX_ATTEMPTS) {
            stop(rejoin);
            reportFailure(rejoin.store.dispatch, {de: 'Verbindung konnte nicht wiederhergestellt werden', en: 'Could not restore the meeting connection'}, err);
            return;
        }
        rejoin.timer = setTimeout(() => {
            rejoin.timer = undefined;
            runAttempt(rejoin, join);
        }, RETRY_DELAY_MS);
    });
}

// The first attempt waits for `after` (the teardown of the dropped call), so a leave in that gap still cancels it.
export function startRejoin(target: RejoinTarget, join: JoinAttempt, after: Promise<void>): void {
    cancelRejoin();
    const rejoin: Pending = {...target, attempt: 0};
    pending = rejoin;
    after.then(() => runAttempt(rejoin, join));
}

export function cancelRejoin(): void {
    if (pending?.timer !== undefined) {
        clearTimeout(pending.timer);
    }
    pending = null;
}

// Between attempts the session slice is idle and has dropped the channel.
export function rejoinChannelID(): string | undefined {
    return pending?.channelID;
}

// False once the call dropped too often within the window to keep reconnecting.
export function noteDrop(): boolean {
    const now = Date.now();
    drops = [...drops.filter((at) => now - at < DROP_WINDOW_MS), now];
    return drops.length <= MAX_DROPS;
}

// A join the user starts gets a fresh drop budget.
export function resetDrops(): void {
    drops = [];
}
