const OPENED = 'opentalk/device_connect/opened';
const CLOSED = 'opentalk/device_connect/closed';
const ENDED = 'opentalk/device_connect/ended';

// How the server reports a device-code sign-in that did not connect (device_connect_state).
export type DeviceConnectEnd = 'denied' | 'expired' | 'failed' | 'identity_mismatch' | 'cancelled';

const ENDS: Record<DeviceConnectEnd, true> = {denied: true, expired: true, failed: true, identity_mismatch: true, cancelled: true};

// The status comes off the websocket; one this build does not know is not shown.
export function isDeviceConnectEnd(status: unknown): status is DeviceConnectEnd {
    return typeof status === 'string' && Object.hasOwn(ENDS, status);
}

export interface DeviceConnectState {

    // The connect dialog is shown.
    open: boolean;

    // The latest device_connect_state; seq tells a repeated status from the one already shown.
    ended: {status: DeviceConnectEnd; seq: number} | null;
}

const initialState: DeviceConnectState = {open: false, ended: null};

export function deviceConnectOpened() {
    return {type: OPENED};
}

export function deviceConnectClosed() {
    return {type: CLOSED};
}

export function deviceConnectEnded(status: DeviceConnectEnd) {
    return {type: ENDED, status};
}

type DeviceConnectAction = {type: string; status?: DeviceConnectEnd};

export function deviceConnectReducer(state: DeviceConnectState = initialState, action: DeviceConnectAction): DeviceConnectState {
    switch (action.type) {
    case OPENED:
        return {...state, open: true};
    case CLOSED:
        return {...state, open: false};
    case ENDED:
        return {...state, ended: {status: action.status!, seq: (state.ended?.seq ?? 0) + 1}};
    default:
        return state;
    }
}
