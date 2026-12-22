import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {activeConferenceRoomID, startConferenceConnection, switchConference} from './controller';
import {claimJoinRequest, joinRequestKey, releaseJoinClaim} from './join_claim';

import {isPopoutWindow} from '../util/popouts';
import {selectCurrentDisplayName} from '../util/selectors';

export interface CallJoinRequest {
    channel_id: string;
    room_id: string;
    action: 'start' | 'join';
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
