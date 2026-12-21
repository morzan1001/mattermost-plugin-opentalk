const ACTION_TYPES = {
    RECEIVED: 'opentalk/incoming_calls/received',
    DISMISSED: 'opentalk/incoming_calls/dismissed',
    CLEARED: 'opentalk/incoming_calls/cleared',
    EXPIRED: 'opentalk/incoming_calls/expired',
    RESET: 'opentalk/incoming_calls/reset',
} as const;

// Rings older than this are expired by the prompts and when a call ends, never
// at WS-receive time, so client clock skew cannot kill fresh rings.
export const INCOMING_CALL_FRESHNESS_MS = 30000;

export interface IncomingCall {
    channelID: string;
    roomID: string;
    hostUserID: string;
    hostName: string;
    receivedAt: number;
    dismissed?: boolean;
}

export interface IncomingCallsState {
    byChannelID: Record<string, IncomingCall>;
}

const initial: IncomingCallsState = {byChannelID: {}};

export function incomingCallReceived(call: IncomingCall) {
    return {type: ACTION_TYPES.RECEIVED, payload: {call}};
}
export function incomingCallDismissed(payload: {channelID: string}) {
    return {type: ACTION_TYPES.DISMISSED, payload};
}

// Removes the ring only while it is still for roomID, so a late clear cannot drop a newer call in the channel.
export function incomingCallCleared(payload: {channelID: string; roomID: string}) {
    return {type: ACTION_TYPES.CLEARED, payload};
}
export function incomingCallsExpired(payload: {now: number}) {
    return {type: ACTION_TYPES.EXPIRED, payload};
}
export function incomingCallsReset() {
    return {type: ACTION_TYPES.RESET};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function incomingCallsReducer(state: IncomingCallsState = initial, action: AnyAction): IncomingCallsState {
    switch (action.type) {
    case ACTION_TYPES.RECEIVED: {
        const {call} = action.payload as {call: IncomingCall};
        return {
            ...state,
            byChannelID: {
                ...state.byChannelID,
                [call.channelID]: {...call, dismissed: false},
            },
        };
    }
    case ACTION_TYPES.DISMISSED: {
        const {channelID} = action.payload as {channelID: string};
        const existing = state.byChannelID[channelID];
        if (!existing) {
            return state;
        }
        return {
            ...state,
            byChannelID: {
                ...state.byChannelID,
                [channelID]: {...existing, dismissed: true},
            },
        };
    }
    case ACTION_TYPES.CLEARED: {
        const {channelID, roomID} = action.payload as {channelID: string; roomID: string};
        if (state.byChannelID[channelID]?.roomID !== roomID) {
            return state;
        }
        const byChannelID = {...state.byChannelID};
        delete byChannelID[channelID];
        return {...state, byChannelID};
    }
    case ACTION_TYPES.EXPIRED: {
        const {now} = action.payload as {now: number};
        const live = Object.values(state.byChannelID).filter((c) => c.receivedAt + INCOMING_CALL_FRESHNESS_MS > now);
        if (live.length === Object.keys(state.byChannelID).length) {
            return state;
        }
        return {...state, byChannelID: Object.fromEntries(live.map((c) => [c.channelID, c]))};
    }
    case ACTION_TYPES.RESET:
        return initial;
    default:
        return state;
    }
}
