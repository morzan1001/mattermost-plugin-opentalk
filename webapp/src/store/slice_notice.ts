const ACTION_TYPES = {
    SET: 'opentalk/notice/set',
    CLEARED: 'opentalk/notice/cleared',
} as const;

export type NoticeKind = 'error' | 'info';

// A follow-up the banner offers as a button; a click is the user gesture window.open needs.
export type NoticeAction = 'connect' | 'rejoin';

export interface NoticeState {
    message: string | null;
    kind: NoticeKind;
    action?: NoticeAction;

    // Bumped on every set so a banner's auto-hide timer restarts for a fresh notice.
    seq: number;
}

const initial: NoticeState = {message: null, kind: 'error', seq: 0};

export function noticeSet(payload: {message: string; kind?: NoticeKind; action?: NoticeAction}) {
    return {type: ACTION_TYPES.SET, payload};
}
export function noticeCleared() {
    return {type: ACTION_TYPES.CLEARED};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function noticeReducer(state: NoticeState = initial, action: AnyAction): NoticeState {
    switch (action.type) {
    case ACTION_TYPES.SET:
        return {message: action.payload.message, kind: action.payload.kind ?? 'error', action: action.payload.action, seq: state.seq + 1};
    case ACTION_TYPES.CLEARED:
        return {...state, message: null, action: undefined};
    default:
        return state;
    }
}
