import {deviceConnectClosed, deviceConnectEnded, deviceConnectOpened, deviceConnectReducer, deviceConnectResync, isDeviceConnectEnd} from './slice_device_connect';

describe('deviceConnectReducer', () => {
    it('opens and closes the dialog', () => {
        let state = deviceConnectReducer(undefined, {type: '@@INIT'});
        expect(state).toEqual({open: false, ended: null, resyncs: 0});

        state = deviceConnectReducer(state, deviceConnectOpened());
        expect(state.open).toBe(true);

        state = deviceConnectReducer(state, deviceConnectClosed());
        expect(state.open).toBe(false);
    });

    it('numbers each reported end, so a repeated status is new', () => {
        let state = deviceConnectReducer(undefined, deviceConnectEnded('expired'));
        expect(state.ended).toEqual({status: 'expired', seq: 1});

        state = deviceConnectReducer(state, deviceConnectEnded('expired'));
        expect(state.ended).toEqual({status: 'expired', seq: 2});
    });

    it('counts the requests to check the pending code again', () => {
        let state = deviceConnectReducer(undefined, deviceConnectResync());
        state = deviceConnectReducer(state, deviceConnectResync());
        expect(state.resyncs).toBe(2);
    });
});

describe('isDeviceConnectEnd', () => {
    it.each(['denied', 'expired', 'failed', 'identity_mismatch', 'cancelled'])('accepts %s', (status) => {
        expect(isDeviceConnectEnd(status)).toBe(true);
    });

    it.each(['connected', 'replaced', 'toString', 42, undefined])('rejects %s', (status) => {
        expect(isDeviceConnectEnd(status)).toBe(false);
    });
});
