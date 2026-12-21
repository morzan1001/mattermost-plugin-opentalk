import {PARTICIPANT_REMOVED} from './slice_participants';

const ACTION_TYPES = {
    CONNECT_STARTED: 'opentalk/session/connect_started',
    CONNECTED: 'opentalk/session/connected',
    PARTICIPANTS_CHANGED: 'opentalk/session/participants_changed',
    DISCONNECTED: 'opentalk/session/disconnected',
    CONNECT_ERROR: 'opentalk/session/connect_error',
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
    SET_AUDIO_BLOCKED: 'opentalk/session/set_audio_blocked',
} as const;

export type SessionStatus = 'idle' | 'connecting' | 'waiting' | 'connected' | 'leaving';

export interface SessionState {
    status: SessionStatus;
    channelID?: string;
    roomID?: string;
    participantCount: number;
    error?: string;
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

    // Auto-rejoin: 0 when idle, otherwise the attempt number currently running
    // or scheduled. Drives the reconnecting banner.
    reconnectAttempt: number;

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
export function connectError(payload: {error: string}) {
    return {type: ACTION_TYPES.CONNECT_ERROR, payload};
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

            // A rejoin attempt must keep its banner visible while connecting.
            reconnectAttempt: state.reconnectAttempt,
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
            error: undefined,
            joinedAt: action.payload.joinedAt,
            ...action.payload.view,
            reconnectAttempt: 0,
        };
    case ACTION_TYPES.WAITING_FOR_ADMISSION:
        // The expanded view only renders a joined call; the mini bar carries the waiting state.
        return {...state, status: 'waiting', expanded: false};
    case ACTION_TYPES.PARTICIPANTS_CHANGED:
        return {...state, participantCount: action.payload.participantCount};
    case ACTION_TYPES.DISCONNECTED:
        // Per-attempt teardowns must not kill the rejoin banner mid-loop.
        return {...initial, reconnectAttempt: state.reconnectAttempt};
    case ACTION_TYPES.CONNECT_ERROR:
        return {...initial, error: action.payload.error, reconnectAttempt: state.reconnectAttempt};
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
        return {...state, reconnectAttempt: action.payload.attempt};
    case ACTION_TYPES.SET_AUDIO_BLOCKED:
        return {...state, audioBlocked: action.payload.value};
    case PARTICIPANT_REMOVED:
        return state.pinnedParticipantId === action.payload.id ? {...state, pinnedParticipantId: undefined} : state;
    default:
        return state;
    }
}
