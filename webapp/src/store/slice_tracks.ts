const ACTION_TYPES = {
    SUBSCRIBED: 'opentalk/tracks/subscribed',
    UNSUBSCRIBED: 'opentalk/tracks/unsubscribed',
    SPEAKERS: 'opentalk/tracks/speakers',
    RESET: 'opentalk/tracks/reset',
} as const;

// screen_audio is the sound of a shared tab, published beside the microphone.
export type TrackKind = 'audio' | 'video' | 'screen' | 'screen_audio';

export interface ParticipantTracks {
    audioTrackId?: string;
    videoTrackId?: string;
    screenTrackId?: string;
    screenAudioTrackId?: string;
}

export interface TracksState {
    perParticipant: Record<string, ParticipantTracks>;
    activeSpeakers: string[];
}

const initial: TracksState = {perParticipant: {}, activeSpeakers: []};

export function trackSubscribed(payload: {participantId: string; kind: TrackKind; trackId: string}) {
    return {type: ACTION_TYPES.SUBSCRIBED, payload};
}
export function trackUnsubscribed(payload: {participantId: string; kind: TrackKind; trackId: string}) {
    return {type: ACTION_TYPES.UNSUBSCRIBED, payload};
}
export function activeSpeakersChanged(payload: {speakers: string[]}) {
    return {type: ACTION_TYPES.SPEAKERS, payload};
}
export function tracksReset() {
    return {type: ACTION_TYPES.RESET};
}

function fieldFor(kind: TrackKind): keyof ParticipantTracks {
    if (kind === 'audio') {
        return 'audioTrackId';
    }
    if (kind === 'video') {
        return 'videoTrackId';
    }
    if (kind === 'screen') {
        return 'screenTrackId';
    }
    return 'screenAudioTrackId';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = {type: string; payload?: any};

export function tracksReducer(state: TracksState = initial, action: AnyAction): TracksState {
    switch (action.type) {
    case ACTION_TYPES.SUBSCRIBED: {
        const {participantId, kind, trackId} = action.payload;
        const existing = state.perParticipant[participantId] ?? {};
        const field = fieldFor(kind);
        return {
            ...state,
            perParticipant: {
                ...state.perParticipant,
                [participantId]: {...existing, [field]: trackId},
            },
        };
    }
    case ACTION_TYPES.UNSUBSCRIBED: {
        const {participantId, kind, trackId} = action.payload;
        const existing = state.perParticipant[participantId];
        const field = fieldFor(kind);

        // A late unsubscribe of a replaced track must not remove its successor.
        if (!existing || existing[field] !== trackId) {
            return state;
        }
        const next: ParticipantTracks = {...existing};
        delete next[field];
        const isEmpty = Object.keys(next).length === 0;
        const perParticipant = {...state.perParticipant};
        if (isEmpty) {
            delete perParticipant[participantId];
        } else {
            perParticipant[participantId] = next;
        }
        return {...state, perParticipant};
    }
    case ACTION_TYPES.SPEAKERS: {
        // LiveKit repeats the same speaker list several times a second; an unchanged list must not re-render the tiles.
        const speakers: string[] = action.payload.speakers;
        const same = speakers.length === state.activeSpeakers.length && speakers.every((id, i) => id === state.activeSpeakers[i]);
        return same ? state : {...state, activeSpeakers: speakers};
    }
    case ACTION_TYPES.RESET:
        return initial;
    default:
        return state;
    }
}
