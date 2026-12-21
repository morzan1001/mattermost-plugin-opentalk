import type {ConnectMethod} from '../client/rest';

const SET_CONNECTED = 'opentalk/oauth/set_connected';
const CONNECT_METHOD_SET = 'opentalk/oauth/connect_method_set';

export interface OAuthState {
    connected: boolean;
    email?: string;

    // How the admin lets users link their OpenTalk account; known once /api/v1/me answered.
    connectMethod: ConnectMethod;
}

const initialState: OAuthState = {connected: false, connectMethod: 'browser'};

export type SetConnectedAction = {
    type: typeof SET_CONNECTED;
    connected: boolean;
    email?: string;
};

export type ConnectMethodSetAction = {
    type: typeof CONNECT_METHOD_SET;
    connectMethod: ConnectMethod;
};

export function setConnected(connected: boolean, email?: string): SetConnectedAction {
    return {type: SET_CONNECTED, connected, email};
}

export function connectMethodSet(connectMethod: ConnectMethod): ConnectMethodSetAction {
    return {type: CONNECT_METHOD_SET, connectMethod};
}

export function oauthReducer(state: OAuthState = initialState, action: SetConnectedAction | ConnectMethodSetAction | {type: string}): OAuthState {
    switch (action.type) {
    case SET_CONNECTED:
        return {
            ...state,
            connected: (action as SetConnectedAction).connected,
            email: (action as SetConnectedAction).email,
        };
    case CONNECT_METHOD_SET:
        return {...state, connectMethod: (action as ConnectMethodSetAction).connectMethod};
    default:
        return state;
    }
}
