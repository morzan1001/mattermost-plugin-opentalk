const ACTION_TYPES = {
    ENTRY_STARTED: 'opentalk/call_button/entry_started',
    ENTRY_FINISHED: 'opentalk/call_button/entry_finished',
} as const;

export interface PendingCallEntry {
    channelID: string;
    joining: boolean;
}

export interface CallButtonState {

    // The header button's start/join while its REST call is in flight, before the session slice sees it.
    pending?: PendingCallEntry;
}

const initial: CallButtonState = {};

export function callEntryStarted(payload: PendingCallEntry) {
    return {type: ACTION_TYPES.ENTRY_STARTED, payload};
}

export function callEntryFinished() {
    return {type: ACTION_TYPES.ENTRY_FINISHED};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function callButtonReducer(state: CallButtonState = initial, action: AnyAction): CallButtonState {
    switch (action.type) {
    case ACTION_TYPES.ENTRY_STARTED:
        return {pending: action.payload as PendingCallEntry};
    case ACTION_TYPES.ENTRY_FINISHED:
        return state.pending ? initial : state;
    default:
        return state;
    }
}
