import type {ConnectMethod} from '../client/rest';

const SET_CONNECTED = 'opentalk/oauth/set_connected';
const CONNECTION_SEEDED = 'opentalk/oauth/connection_seeded';
const CONNECT_METHOD_SET = 'opentalk/oauth/connect_method_set';

// 'unknown' until /api/v1/me answered; a failed lookup is not proof of a missing connection.
export type OAuthConnection = 'unknown' | 'connected' | 'disconnected';

export interface OAuthState {
    connection: OAuthConnection;

    // The linked OpenTalk account, when the server named it.
    email?: string;

    // Counts connection changes, pushed or found by a later snapshot, so a slower snapshot cannot overwrite a newer one.
    changes: number;

    // How the admin lets users link their OpenTalk account; known once /api/v1/me answered.
    connectMethod: ConnectMethod;
}

const initialState: OAuthState = {connection: 'unknown', changes: 0, connectMethod: 'browser'};

export type SetConnectedAction = {
    type: typeof SET_CONNECTED;
    connected: boolean;
    email?: string;
};

export type ConnectionSeededAction = {
    type: typeof CONNECTION_SEEDED;
    connected: boolean;
    email?: string;

    // The change count when the snapshot was requested.
    since: number;
};

export type ConnectMethodSetAction = {
    type: typeof CONNECT_METHOD_SET;
    connectMethod: ConnectMethod;
};

type OAuthAction = SetConnectedAction | ConnectionSeededAction | ConnectMethodSetAction;

export function setConnected(connected: boolean, email?: string): SetConnectedAction {
    return {type: SET_CONNECTED, connected, email};
}

export function connectionSeeded(connected: boolean, since: number, email?: string): ConnectionSeededAction {
    return {type: CONNECTION_SEEDED, connected, since, email};
}

export function connectMethodSet(connectMethod: ConnectMethod): ConnectMethodSetAction {
    return {type: CONNECT_METHOD_SET, connectMethod};
}

const connectionOf = (connected: boolean): OAuthConnection => (connected ? 'connected' : 'disconnected');

export function oauthReducer(state: OAuthState = initialState, action: OAuthAction | {type: string}): OAuthState {
    switch (action.type) {
    case SET_CONNECTED: {
        const {connected, email} = action as SetConnectedAction;
        return {...state, connection: connectionOf(connected), email: connected ? email : undefined, changes: state.changes + 1};
    }
    case CONNECTION_SEEDED: {
        const {connected, since, email} = action as ConnectionSeededAction;
        if (since !== state.changes) {
            return state;
        }
        const connection = connectionOf(connected);

        // A snapshot that contradicts a known state found a change the websocket missed, e.g. while it was down.
        const missed = state.connection !== 'unknown' && connection !== state.connection;
        return {...state, connection, email: connected ? email : undefined, changes: state.changes + (missed ? 1 : 0)};
    }
    case CONNECT_METHOD_SET:
        return {...state, connectMethod: (action as ConnectMethodSetAction).connectMethod};
    default:
        return state;
    }
}
