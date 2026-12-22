const ACTION_TYPES = {
    STARTED: 'opentalk/active_meetings/started',
    ENDED: 'opentalk/active_meetings/ended',
    DISMISSED: 'opentalk/active_meetings/dismissed',
    SNAPSHOT: 'opentalk/active_meetings/snapshot',
} as const;

export interface ActiveMeeting {
    channelID: string;
    roomID: string;
    hostUserID: string;
    hostName: string;
    postID?: string;
    receivedAt: number;
    dismissed?: boolean;
}

export type ActiveMeetingSeed = Omit<ActiveMeeting, 'dismissed'>;

export interface ActiveMeetingsState {
    byChannelID: Record<string, ActiveMeeting>;

    // Bumped per channel on every websocket event, so a slower snapshot cannot overwrite a newer event.
    changes: Record<string, number>;
}

const initial: ActiveMeetingsState = {byChannelID: {}, changes: {}};

export function activeMeetingStarted(am: ActiveMeeting) {
    return {type: ACTION_TYPES.STARTED, payload: {am}};
}

// Removes the entry only while it is still for roomID, so a late end cannot drop a newer meeting in the channel.
export function activeMeetingEnded(payload: {channelID: string; roomID: string}) {
    return {type: ACTION_TYPES.ENDED, payload};
}
export function activeMeetingDismissed(payload: {channelID: string}) {
    return {type: ACTION_TYPES.DISMISSED, payload};
}

// A read of the channel's running meeting; since is the change count when the request left.
export function activeMeetingSnapshot(payload: {channelID: string; since: number; meeting: ActiveMeetingSeed | null}) {
    return {type: ACTION_TYPES.SNAPSHOT, payload};
}

function bumped(state: ActiveMeetingsState, channelID: string): Record<string, number> {
    return {...state.changes, [channelID]: (state.changes[channelID] ?? 0) + 1};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function activeMeetingsReducer(state: ActiveMeetingsState = initial, action: AnyAction): ActiveMeetingsState {
    switch (action.type) {
    case ACTION_TYPES.STARTED: {
        const {am} = action.payload as {am: ActiveMeeting};
        return {
            byChannelID: {
                ...state.byChannelID,
                [am.channelID]: {...am, dismissed: false},
            },
            changes: bumped(state, am.channelID),
        };
    }
    case ACTION_TYPES.ENDED: {
        const {channelID, roomID} = action.payload as {channelID: string; roomID: string};
        if (state.byChannelID[channelID]?.roomID !== roomID) {
            return state;
        }
        const byChannelID = {...state.byChannelID};
        delete byChannelID[channelID];
        return {byChannelID, changes: bumped(state, channelID)};
    }
    case ACTION_TYPES.DISMISSED: {
        const {channelID} = action.payload as {channelID: string};
        const existing = state.byChannelID[channelID];
        if (!existing || existing.dismissed) {
            return state;
        }
        return {
            byChannelID: {
                ...state.byChannelID,
                [channelID]: {...existing, dismissed: true},
            },
            changes: bumped(state, channelID),
        };
    }
    case ACTION_TYPES.SNAPSHOT: {
        const {channelID, since, meeting} = action.payload as {channelID: string; since: number; meeting: ActiveMeetingSeed | null};
        if ((state.changes[channelID] ?? 0) !== since) {
            return state;
        }
        const existing = state.byChannelID[channelID];
        if (!meeting) {
            if (!existing) {
                return state;
            }
            const byChannelID = {...state.byChannelID};
            delete byChannelID[channelID];
            return {...state, byChannelID};
        }

        // A dismissal belongs to the room, not the snapshot that confirms it.
        const dismissed = existing?.roomID === meeting.roomID && existing.dismissed === true;
        return {
            ...state,
            byChannelID: {...state.byChannelID, [channelID]: {...meeting, channelID, dismissed}},
        };
    }
    default:
        return state;
    }
}
