import {PARTICIPANT_REMOVED} from './slice_participants';

const ACTION_TYPES = {
    CONNECT_STARTED: 'opentalk/session/connect_started',
    CONNECTED: 'opentalk/session/connected',
    PARTICIPANTS_CHANGED: 'opentalk/session/participants_changed',
    DISCONNECTED: 'opentalk/session/disconnected',
    SET_MIC_ENABLED: 'opentalk/session/set_mic_enabled',
    SET_CAM_ENABLED: 'opentalk/session/set_cam_enabled',
    SET_SCREEN_SHARE_ENABLED: 'opentalk/session/set_screen_share_enabled',
    SET_LIVEKIT_CONNECTED: 'opentalk/session/set_livekit_connected',
    SET_SCREEN_SHARE_PERMITTED: 'opentalk/session/set_screen_share_permitted',
    WAITING_FOR_ADMISSION: 'opentalk/session/waiting_for_admission',
    SET_EXPANDED: 'opentalk/session/set_expanded',
    SET_MINIMIZED: 'opentalk/session/set_minimized',
    SET_RAISE_HANDS_ENABLED: 'opentalk/session/set_raise_hands_enabled',
    SET_IS_HOST: 'opentalk/session/set_is_host',
    SET_PINNED_PARTICIPANT: 'opentalk/session/set_pinned_participant',
    SET_RECONNECT_ATTEMPT: 'opentalk/session/set_reconnect_attempt',
    RECONNECTING: 'opentalk/session/reconnecting',
    RECONNECT_SCHEDULED: 'opentalk/session/reconnect_scheduled',
    REJOIN_STOPPED: 'opentalk/session/rejoin_stopped',
    RECONNECT_FAILED: 'opentalk/session/reconnect_failed',
    RECONNECT_FAILED_CLEARED: 'opentalk/session/reconnect_failed_cleared',
    KICKED_FROM_ROOM: 'opentalk/session/kicked_from_room',
    OUTGOING_RING_STARTED: 'opentalk/session/outgoing_ring_started',
    OUTGOING_RING_ENDED: 'opentalk/session/outgoing_ring_ended',
    DIRECT_CALL_OUTCOME: 'opentalk/session/direct_call_outcome',
    SET_AUDIO_BLOCKED: 'opentalk/session/set_audio_blocked',
} as const;

export type SessionStatus = 'idle' | 'connecting' | 'waiting' | 'connected' | 'reconnecting';

export const REJOIN_MAX_ATTEMPTS = 5;
export const REJOIN_RETRY_DELAY_MS = 5000;

export type ReconnectFailureReason = 'attempts_exhausted' | 'too_many_drops';

// The call whose automatic rejoin gave up; the UI offers a direct join again from here.
export interface ReconnectFailure {
    channelID: string;
    roomID: string;
    reason: ReconnectFailureReason;
}

// A moderator kicked the user; a quick rejoin lands in the waiting room.
export interface KickedFrom {
    channelID: string;
    roomID: string;
    at: number;
}

export const KICKED_TOAST_SUPPRESS_MS = 30000;

// How long a DM/GM call shows as calling before it counts as unanswered.
export const OUTGOING_CALL_RING_MS = 30000;

export type DirectCallOutcome = 'declined' | 'no_answer';

export interface DirectCallOutcomeState {
    channelID: string;
    roomID: string;
    outcome: DirectCallOutcome;
    declinedUserIDs?: string[];
}

// What the server's meeting_ended event may say about a DM/GM call that ended without anyone joining.
export interface MeetingEndedOutcome {
    outcome?: DirectCallOutcome;
    declinedUserIDs?: string[];
}

export interface SessionState {
    status: SessionStatus;
    channelID?: string;
    roomID?: string;
    participantCount: number;
    micEnabled: boolean;
    camEnabled: boolean;
    screenShareEnabled: boolean;
    livekitConnected: boolean;

    // LiveKit grants screen share per participant; without a grant a publish fails with 403.
    screenSharePermitted: boolean;
    isHost: boolean;

    // Room ownership is fixed at connect (OpenTalk is_room_owner = the MM meeting
    // creator). Unlike isHost, a mid-call moderator promotion does not set it, so
    // only the owner may end the meeting for everyone.
    isRoomOwner: boolean;
    expanded: boolean;
    minimized: boolean;
    joinedAt?: number;
    raiseHandsEnabled: boolean;

    // OpenTalk-Roomserver participant id of the local user. Set on CONNECTED,
    // cleared on DISCONNECTED.
    localParticipantId?: string;

    // Local-only spotlight: OpenTalk has no pin frame, so this never leaves the client.
    pinnedParticipantId?: string;

    // Auto-rejoin: 0 when not reconnecting, otherwise the attempt number running or last failed.
    reconnectAttempt: number;

    // When the next rejoin attempt is scheduled; absent while an attempt is in flight.
    reconnectRetryAt?: number;

    // Set when the rejoin loop gave up, so the user can join the call again directly.
    reconnectFailed?: ReconnectFailure;

    // The last kick of the local user, so the channel toast can account for the waiting room.
    kickedFrom?: KickedFrom;

    // Start of the host-side ring window of a DM/GM call; absent once someone joined or the ring timed out.
    outgoingRingStartedAt?: number;

    // Outcome of a DM/GM call the local user started that ended without anyone joining.
    directCallOutcome?: DirectCallOutcomeState;

    // The browser refused to autoplay remote audio until the user interacts with the page.
    audioBlocked: boolean;
}

const initial: SessionState = {
    status: 'idle',
    participantCount: 0,
    micEnabled: false,
    camEnabled: false,
    screenShareEnabled: false,
    livekitConnected: false,
    screenSharePermitted: false,
    isHost: false,
    isRoomOwner: false,
    expanded: false,
    minimized: false,
    joinedAt: undefined,
    localParticipantId: undefined,
    pinnedParticipantId: undefined,
    raiseHandsEnabled: false,
    reconnectAttempt: 0,
    audioBlocked: false,
};

export function connectStarted(payload: {channelID: string; roomID: string}) {
    return {type: ACTION_TYPES.CONNECT_STARTED, payload};
}

// What the user arranged around a call; an auto-rejoin hands it to the new session.
export type SessionView = Pick<SessionState, 'expanded' | 'minimized' | 'pinnedParticipantId'>;

export function connected(payload: {participantCount: number; joinedAt: number; isHost?: boolean; isRoomOwner?: boolean; localParticipantId?: string; raiseHandsEnabled?: boolean; view?: SessionView}) {
    return {type: ACTION_TYPES.CONNECTED, payload};
}
export function waitingForAdmission() {
    return {type: ACTION_TYPES.WAITING_FOR_ADMISSION};
}
export function participantsChanged(payload: {participantCount: number}) {
    return {type: ACTION_TYPES.PARTICIPANTS_CHANGED, payload};
}
export function disconnected() {
    return {type: ACTION_TYPES.DISCONNECTED};
}
export function setMicEnabled(value: boolean) {
    return {type: ACTION_TYPES.SET_MIC_ENABLED, payload: {value}};
}
export function setCamEnabled(value: boolean) {
    return {type: ACTION_TYPES.SET_CAM_ENABLED, payload: {value}};
}
export function setScreenShareEnabled(value: boolean) {
    return {type: ACTION_TYPES.SET_SCREEN_SHARE_ENABLED, payload: {value}};
}
export function setLivekitConnected(value: boolean) {
    return {type: ACTION_TYPES.SET_LIVEKIT_CONNECTED, payload: {value}};
}
export function setScreenSharePermitted(value: boolean) {
    return {type: ACTION_TYPES.SET_SCREEN_SHARE_PERMITTED, payload: {value}};
}
export function setExpanded(value: boolean) {
    return {type: ACTION_TYPES.SET_EXPANDED, payload: {value}};
}
export function setMinimized(value: boolean) {
    return {type: ACTION_TYPES.SET_MINIMIZED, payload: {value}};
}
export function setRaiseHandsEnabled(value: boolean) {
    return {type: ACTION_TYPES.SET_RAISE_HANDS_ENABLED, payload: {value}};
}
export function setIsHost(value: boolean) {
    return {type: ACTION_TYPES.SET_IS_HOST, payload: {value}};
}
export function setPinnedParticipant(id: string | null) {
    return {type: ACTION_TYPES.SET_PINNED_PARTICIPANT, payload: {id}};
}
export function setReconnectAttempt(attempt: number) {
    return {type: ACTION_TYPES.SET_RECONNECT_ATTEMPT, payload: {attempt}};
}

// A recoverable drop: keep the call, timer and view, drop only the live media state.
export function reconnecting() {
    return {type: ACTION_TYPES.RECONNECTING};
}

export function reconnectScheduled(payload: {attempt: number; retryAt: number}) {
    return {type: ACTION_TYPES.RECONNECT_SCHEDULED, payload};
}

// The rejoin loop ended; the call is no longer running.
export function rejoinStopped() {
    return {type: ACTION_TYPES.REJOIN_STOPPED};
}

export function reconnectFailed(reason: ReconnectFailure) {
    return {type: ACTION_TYPES.RECONNECT_FAILED, payload: {reason}};
}

export function reconnectFailureCleared() {
    return {type: ACTION_TYPES.RECONNECT_FAILED_CLEARED};
}

export function kickedFromRoom(payload: KickedFrom) {
    return {type: ACTION_TYPES.KICKED_FROM_ROOM, payload};
}

export function outgoingRingStarted(payload: {startedAt: number}) {
    return {type: ACTION_TYPES.OUTGOING_RING_STARTED, payload};
}

export function outgoingRingEnded() {
    return {type: ACTION_TYPES.OUTGOING_RING_ENDED};
}

export function directCallOutcomeSet(payload: DirectCallOutcomeState) {
    return {type: ACTION_TYPES.DIRECT_CALL_OUTCOME, payload};
}

export function setAudioBlocked(value: boolean) {
    return {type: ACTION_TYPES.SET_AUDIO_BLOCKED, payload: {value}};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function sessionReducer(state: SessionState = initial, action: AnyAction): SessionState {
    switch (action.type) {
    case ACTION_TYPES.CONNECT_STARTED:
        return {
            ...initial,
            status: 'connecting',
            channelID: action.payload.channelID,
            roomID: action.payload.roomID,
        };
    case ACTION_TYPES.CONNECTED:
        return {
            ...state,
            status: 'connected',
            participantCount: action.payload.participantCount,
            isHost: action.payload.isHost === true,
            isRoomOwner: action.payload.isRoomOwner === true,
            localParticipantId: action.payload.localParticipantId,
            raiseHandsEnabled: action.payload.raiseHandsEnabled === true,
            joinedAt: action.payload.joinedAt,
            ...action.payload.view,
            reconnectAttempt: 0,
            reconnectRetryAt: undefined,
            reconnectFailed: undefined,
            kickedFrom: undefined,
            directCallOutcome: undefined,
        };
    case ACTION_TYPES.WAITING_FOR_ADMISSION:
        // The expanded view only renders a joined call; the mini bar carries the waiting state.
        return {...state, status: 'waiting', expanded: false};
    case ACTION_TYPES.PARTICIPANTS_CHANGED:
        return {...state, participantCount: action.payload.participantCount};
    case ACTION_TYPES.DISCONNECTED:
        return initial;
    case ACTION_TYPES.RECONNECTING:
        // The mini bar carries the reconnecting state; the expanded view comes back once joined.
        return {
            ...state,
            status: 'reconnecting',
            expanded: false,
            micEnabled: false,
            camEnabled: false,
            screenShareEnabled: false,
            screenSharePermitted: false,
            livekitConnected: false,
            localParticipantId: undefined,
            audioBlocked: false,
            reconnectRetryAt: undefined,
            reconnectFailed: undefined,
        };
    case ACTION_TYPES.RECONNECT_SCHEDULED:
        return {
            ...state,
            status: 'reconnecting',
            reconnectAttempt: action.payload.attempt,
            reconnectRetryAt: action.payload.retryAt,
        };
    case ACTION_TYPES.REJOIN_STOPPED:
        return initial;
    case ACTION_TYPES.RECONNECT_FAILED:
        return {...initial, reconnectFailed: action.payload.reason};
    case ACTION_TYPES.RECONNECT_FAILED_CLEARED:
        return state.reconnectFailed ? {...state, reconnectFailed: undefined} : state;
    case ACTION_TYPES.KICKED_FROM_ROOM:
        return {...state, kickedFrom: action.payload};
    case ACTION_TYPES.OUTGOING_RING_STARTED:
        return {...state, outgoingRingStartedAt: action.payload.startedAt};
    case ACTION_TYPES.OUTGOING_RING_ENDED:
        return state.outgoingRingStartedAt === undefined ? state : {...state, outgoingRingStartedAt: undefined};
    case ACTION_TYPES.DIRECT_CALL_OUTCOME:
        return {...state, directCallOutcome: action.payload};
    case ACTION_TYPES.SET_MIC_ENABLED:
        return {...state, micEnabled: action.payload.value};
    case ACTION_TYPES.SET_CAM_ENABLED:
        return {...state, camEnabled: action.payload.value};
    case ACTION_TYPES.SET_SCREEN_SHARE_ENABLED:
        return {...state, screenShareEnabled: action.payload.value};
    case ACTION_TYPES.SET_LIVEKIT_CONNECTED:
        return {...state, livekitConnected: action.payload.value};
    case ACTION_TYPES.SET_SCREEN_SHARE_PERMITTED:
        return {...state, screenSharePermitted: action.payload.value};
    case ACTION_TYPES.SET_EXPANDED:
        return {...state, expanded: action.payload.value};
    case ACTION_TYPES.SET_MINIMIZED:
        return {...state, minimized: action.payload.value};
    case ACTION_TYPES.SET_RAISE_HANDS_ENABLED:
        return {...state, raiseHandsEnabled: action.payload.value};
    case ACTION_TYPES.SET_IS_HOST:
        return {...state, isHost: action.payload.value};
    case ACTION_TYPES.SET_PINNED_PARTICIPANT:
        return {...state, pinnedParticipantId: action.payload.id ?? undefined};
    case ACTION_TYPES.SET_RECONNECT_ATTEMPT:
        return {...state, reconnectAttempt: action.payload.attempt, reconnectRetryAt: undefined};
    case ACTION_TYPES.SET_AUDIO_BLOCKED:
        return {...state, audioBlocked: action.payload.value};
    case PARTICIPANT_REMOVED:
        return state.pinnedParticipantId === action.payload.id ? {...state, pinnedParticipantId: undefined} : state;
    default:
        return state;
    }
}
