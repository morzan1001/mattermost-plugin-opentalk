import type {WaitingParticipant} from '../conference/signaling/conference_room';

const ACTION_TYPES = {
    SET: 'opentalk/waiting_room/set',
} as const;

// Participants waiting for a moderator to admit them; empty for non-moderators.
export interface WaitingRoomState {
    participants: WaitingParticipant[];
}

const initial: WaitingRoomState = {participants: []};

export function waitingRoomSet(participants: WaitingParticipant[]) {
    return {type: ACTION_TYPES.SET, payload: {participants}};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function waitingRoomReducer(state: WaitingRoomState = initial, action: AnyAction): WaitingRoomState {
    switch (action.type) {
    case ACTION_TYPES.SET:
        return {participants: action.payload.participants};
    default:
        return state;
    }
}
