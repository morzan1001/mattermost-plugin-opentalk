import type {Store, Action} from 'redux';

import {joinRequestKey, releaseJoinClaim} from './join_claim';
import {endedNotice, reportFailure} from './notices';
import {SessionEndedError} from './signaling/conference_room';

import {RestError} from '../client/rest';
import {noticeCleared, noticeSet} from '../store/slice_notice';
import {
    REJOIN_MAX_ATTEMPTS,
    REJOIN_RETRY_DELAY_MS,
    connectStarted,
    disconnected,
    reconnectFailed,
    reconnectFailureCleared,
    reconnectScheduled,
    reconnecting,
    rejoinStopped,
    setReconnectAttempt,
} from '../store/slice_session';
import {t} from '../util/i18n';
import {selectNotice, selectReconnectFailed} from '../util/selectors';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

export interface RejoinTarget {
    roomID: string;
    channelID: string;
    displayName: string;
    store: AnyStore;
}

// Resolves true once joined, false when superseded; rejects with what made the attempt fail.
type JoinAttempt = (target: RejoinTarget) => Promise<boolean>;

// A successful rejoin restarts the attempt count, so a call that keeps dropping right after joining needs its own bound.
const MAX_DROPS = 5;
const DROP_WINDOW_MS = 5 * 60 * 1000;

const TERMINAL_STATUSES = new Set([400, 401, 403, 404]);
const TERMINAL_CODES = new Set(['opentalk_token_rejected', 'guests_not_allowed', 'banned']);
const RESTORE_FAILED = {de: 'Verbindung zum Anruf konnte nicht wiederhergestellt werden', en: 'Could not restore the call connection'};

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
    releaseJoinClaim(joinRequestKey(rejoin.channelID, rejoin.roomID));
    rejoin.store.dispatch(rejoinStopped());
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
        if (isTerminal(err)) {
            stop(rejoin);
            reportFailure(rejoin.store.dispatch, RESTORE_FAILED, err);
            return;
        }
        if (rejoin.attempt >= REJOIN_MAX_ATTEMPTS) {
            pending = null;
            releaseJoinClaim(joinRequestKey(rejoin.channelID, rejoin.roomID));
            rejoin.store.dispatch(reconnectFailed({channelID: rejoin.channelID, roomID: rejoin.roomID, reason: 'attempts_exhausted'}));
            reportFailure(rejoin.store.dispatch, RESTORE_FAILED, err, {action: 'rejoin'});
            return;
        }
        rejoin.store.dispatch(reconnectScheduled({attempt: rejoin.attempt, retryAt: Date.now() + REJOIN_RETRY_DELAY_MS}));
        rejoin.timer = setTimeout(() => {
            rejoin.timer = undefined;
            runAttempt(rejoin, join);
        }, REJOIN_RETRY_DELAY_MS);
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

// The call being restored, while its session is held in reconnecting.
export function rejoinTarget(): RejoinTarget | null {
    return pending;
}

// The session state after a conference teardown: another call, the rejoin loop, or idle.
export function teardownSessionAction(opts: {next?: {channelID: string; roomID: string}; keepSession?: boolean}) {
    if (opts.keepSession) {
        return reconnecting();
    }
    return opts.next ? connectStarted(opts.next) : disconnected();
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

// The call dropped too often right after rejoining; leave a direct retry offer instead of reconnecting forever.
export function reportDropsExhausted(store: AnyStore, channelID: string, roomID: string): void {
    store.dispatch(reconnectFailed({channelID, roomID, reason: 'too_many_drops'}));
    store.dispatch(noticeSet({
        kind: 'error',
        message: t({de: 'Die Verbindung zum Anruf bricht immer wieder ab. Tritt dem Anruf erneut bei, sobald die Verbindung stabil ist.', en: 'The call connection keeps dropping. Join the call again once the connection is stable.'}),
        action: 'rejoin',
    }));
}

// A give-up retry offer and its rejoin notice are stale once the call ended or the user joined another.
export function clearFailedOffer(store: AnyStore): void {
    if (selectReconnectFailed(store.getState())) {
        store.dispatch(reconnectFailureCleared());
    }
    if (selectNotice(store.getState()).action === 'rejoin') {
        store.dispatch(noticeCleared());
    }
}

// The meeting of a call whose rejoin gave up ended elsewhere; its retry offer is stale.
export function clearFailedOfferForRoom(store: AnyStore, roomID: string): void {
    if (selectReconnectFailed(store.getState())?.roomID !== roomID) {
        return;
    }
    clearFailedOffer(store);
}

// Starts the call whose rejoin gave up again, when one is offered.
export function retryFailedCall(store: AnyStore, start: (roomID: string, channelID: string) => void): void {
    const failed = selectReconnectFailed(store.getState());
    clearFailedOffer(store);
    if (!failed) {
        return;
    }
    start(failed.roomID, failed.channelID);
}
