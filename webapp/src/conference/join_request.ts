import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {activeConferenceRoomID, startConferenceConnection, switchConference} from './controller';
import {holdJoinClaim, joinRequestKey, releaseJoinClaim, type JoinClaimHandle} from './join_claim';

import {isPopoutWindow} from '../util/popouts';
import {selectCurrentDisplayName} from '../util/selectors';

export interface CallJoinRequest {
    channel_id: string;
    room_id: string;
    action: 'start' | 'join';
}

export const JOIN_CLAIM_STORAGE_KEY = 'opentalk:join-claim:v2';

const CLAIM_SETTLE_MS = 80;

// Covers a throttled tab processing the same broadcast after the winner already joined.
const CLAIM_LEASE_MS = 30 * 1000;

interface StoredLease {
    nonce: string;
    at: number;
}

export function joinClaimStorageKey(key: string): string {
    return `${JOIN_CLAIM_STORAGE_KEY}:${key}`;
}

function readLease(storage: Storage, storageKey: string): StoredLease | null {
    try {
        const raw = storage.getItem(storageKey);
        if (!raw) {
            return null;
        }
        const value = JSON.parse(raw) as Partial<StoredLease>;
        if (typeof value?.nonce !== 'string' || typeof value?.at !== 'number') {
            return null;
        }
        return {nonce: value.nonce, at: value.at};
    } catch {
        return null;
    }
}

function newNonce(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(16))).
        map((b) => b.toString(16).padStart(2, '0')).
        join('');
}

function acquireWebLock(key: string, locks: LockManager): Promise<JoinClaimHandle | null> {
    return new Promise((resolve) => {
        let settled = false;
        const settle = (handle: JoinClaimHandle | null) => {
            if (!settled) {
                settled = true;
                resolve(handle);
            }
        };
        locks.request(joinClaimStorageKey(key), {ifAvailable: true}, (lock) => {
            if (!lock) {
                settle(null);
                return Promise.resolve();
            }
            let releaseLock!: () => void;
            const held = new Promise<void>((done) => {
                releaseLock = done;
            });
            let released = false;
            const release = () => {
                if (released) {
                    return;
                }
                released = true;
                clearTimeout(timer);
                releaseLock();
            };
            const timer = setTimeout(release, CLAIM_LEASE_MS);
            settle({release});
            return held;
        }).catch(() => settle(null));
    });
}

// Without Web Locks the claim is a localStorage lease kept for the same window.
async function acquireLease(key: string, storage: Storage): Promise<JoinClaimHandle | null> {
    const storageKey = joinClaimStorageKey(key);
    const now = Date.now();
    const existing = readLease(storage, storageKey);
    if (existing && now - existing.at < CLAIM_LEASE_MS) {
        return null;
    }
    const mine: StoredLease = {nonce: newNonce(), at: now};
    try {
        storage.setItem(storageKey, JSON.stringify(mine));
    } catch {
        return null;
    }
    await new Promise<void>((resolve) => {
        window.setTimeout(resolve, CLAIM_SETTLE_MS);
    });

    // Own nonce still present means no contender replaced it, even if a throttled timer overshot the stale window.
    const winner = readLease(storage, storageKey);
    if (!winner || winner.nonce !== mine.nonce) {
        return null;
    }
    return {
        release: () => {
            try {
                const current = readLease(storage, storageKey);
                if (current?.nonce === mine.nonce) {
                    storage.removeItem(storageKey);
                }
            } catch {
                // The lease expires on its own.
            }
        },
    };
}

// Every tab receives the request, so the claim is keyed by the requested room/channel and
// held for a lease that covers late delivery; a newer command uses its own key.
export async function claimJoinRequest(key: string = '', storage: Storage = window.localStorage): Promise<boolean> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    const handle = locks ? await acquireWebLock(key, locks) : await acquireLease(key, storage);
    if (!handle) {
        return false;
    }
    holdJoinClaim(key, handle);
    return true;
}

// The tab that won a slash-command join request brings the call up through its own device secret.
export function joinRequestedConference(roomID: string, channelID: string, store: Store<GlobalState, Action>): Promise<boolean> {
    window.focus();
    const activeRoomID = activeConferenceRoomID();
    if (activeRoomID === roomID) {
        return Promise.resolve(true);
    }
    const displayName = selectCurrentDisplayName(store.getState());
    if (activeRoomID !== undefined) {
        return switchConference(roomID, channelID, displayName, store);
    }
    return startConferenceConnection(roomID, channelID, displayName, store);
}

export async function handleCallJoinRequest(request: CallJoinRequest, store: Store<GlobalState, Action>): Promise<void> {
    if (isPopoutWindow()) {
        return;
    }
    if (activeConferenceRoomID() === request.room_id) {
        window.focus();
        return;
    }
    const key = joinRequestKey(request.channel_id, request.room_id);
    if (!(await claimJoinRequest(key))) {
        return;
    }
    let joined: boolean;
    try {
        joined = await joinRequestedConference(request.room_id, request.channel_id, store);
    } catch (e: unknown) {
        releaseJoinClaim(key);
        throw e;
    }
    if (!joined) {
        releaseJoinClaim(key);
    }
}
