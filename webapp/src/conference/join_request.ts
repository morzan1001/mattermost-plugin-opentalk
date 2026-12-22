import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {activeConferenceRoomID, startConferenceConnection, switchConference} from './controller';

import {isPopoutWindow} from '../util/popouts';
import {selectCurrentDisplayName} from '../util/selectors';

export interface CallJoinRequest {
    channel_id: string;
    room_id: string;
    action: 'start' | 'join';
}

export const JOIN_CLAIM_STORAGE_KEY = 'opentalk:join-claim:v1';
const CLAIM_SETTLE_MS = 80;
const CLAIM_STALE_MS = 5000;

interface JoinClaim {
    nonce: string;
    at: number;
}

function readClaim(storage: Storage): JoinClaim | null {
    try {
        const raw = storage.getItem(JOIN_CLAIM_STORAGE_KEY);
        if (!raw) {
            return null;
        }
        const value = JSON.parse(raw) as Partial<JoinClaim>;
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

// Every tab of the user receives the request; the last live claim after the settle delay wins.
export async function claimJoinRequest(storage: Storage = window.localStorage): Promise<boolean> {
    const now = Date.now();
    const existing = readClaim(storage);
    if (existing && now - existing.at < CLAIM_STALE_MS) {
        return false;
    }
    const mine: JoinClaim = {nonce: newNonce(), at: now};
    try {
        storage.setItem(JOIN_CLAIM_STORAGE_KEY, JSON.stringify(mine));
    } catch {
        return false;
    }
    await new Promise<void>((resolve) => {
        window.setTimeout(resolve, CLAIM_SETTLE_MS);
    });

    // Own nonce still present means no contender replaced it, even if a throttled timer overshot the stale window.
    const winner = readClaim(storage);
    if (!winner || winner.nonce !== mine.nonce) {
        return false;
    }
    try {
        // Clearing lets the next command claim; a tab handling the event after this window still joins on its own.
        storage.removeItem(JOIN_CLAIM_STORAGE_KEY);
    } catch {
        // The claim is spent either way.
    }
    return true;
}

// The tab that won a slash-command join request brings the call up through its own device secret.
export function joinRequestedConference(roomID: string, channelID: string, store: Store<GlobalState, Action>): Promise<void> {
    window.focus();
    const activeRoomID = activeConferenceRoomID();
    if (activeRoomID === roomID) {
        return Promise.resolve();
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
    if (!(await claimJoinRequest())) {
        return;
    }
    await joinRequestedConference(request.room_id, request.channel_id, store);
}
