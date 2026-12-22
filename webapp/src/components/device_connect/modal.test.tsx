import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest', () => ({
    ...jest.requireActual('../../client/rest'),
    getDeviceConnect: jest.fn(),
    startDeviceConnect: jest.fn(),
    cancelDeviceConnect: jest.fn(() => Promise.resolve()),
}));

import DeviceConnectModal from './modal';

import {cancelDeviceConnect, getDeviceConnect, startDeviceConnect, type DeviceCode} from '../../client/rest';
import reducer from '../../store/reducer';
import {deviceConnectEnded, deviceConnectOpened} from '../../store/slice_device_connect';
import {connectMethodSet} from '../../store/slice_oauth';
import {PLUGIN_STATE_KEY, selectDeviceConnectOpen} from '../../util/selectors';

function makeStore() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return createStore((state: any = {[PLUGIN_STATE_KEY]: reducer(undefined, {type: '@@INIT'})}, action: {type: string}) => ({
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'en'}}}},
        [PLUGIN_STATE_KEY]: reducer(state[PLUGIN_STATE_KEY], action),
    }));
}

function renderModal(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <DeviceConnectModal/>
        </Provider>,
    );
}

beforeEach(() => {
    jest.mocked(getDeviceConnect).mockReset().mockResolvedValue(null);
    jest.mocked(startDeviceConnect).mockReset().mockResolvedValue({
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://kc.example/device',
        expires_at: new Date(Date.now() + 600000).toISOString(),
    });
    jest.mocked(cancelDeviceConnect).mockClear();
});

async function openWithCode(store: ReturnType<typeof makeStore>) {
    store.dispatch(connectMethodSet('device'));
    renderModal(store);
    act(() => {
        store.dispatch(deviceConnectOpened());
    });
    await screen.findByTestId('opentalk-device-code');
}

describe('DeviceConnectModal', () => {
    it('renders and requests nothing while closed', () => {
        renderModal(makeStore());

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(getDeviceConnect).not.toHaveBeenCalled();
        expect(startDeviceConnect).not.toHaveBeenCalled();
    });

    it('shows the code in a labelled dialog that takes the focus', async () => {
        let deliver: (code: DeviceCode | null) => void = () => {};
        jest.mocked(getDeviceConnect).mockReturnValueOnce(new Promise((resolve) => {
            deliver = resolve;
        }));
        const store = makeStore();
        store.dispatch(connectMethodSet('device'));
        renderModal(store);
        act(() => {
            store.dispatch(deviceConnectOpened());
        });

        const dialog = screen.getByRole('dialog', {name: 'Connect your OpenTalk account'});
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(document.activeElement).toBe(dialog);

        await act(async () => {
            deliver({
                user_code: 'WDJB-MJHT',
                verification_uri: 'https://kc.example/device',
                expires_at: new Date(Date.now() + 600000).toISOString(),
            });
        });

        expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('WDJB-MJHT');
        expect(document.activeElement).toHaveClass('ot-device-connect');
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });

    it('leaves focus on the dialog close button when the code ends', async () => {
        const store = makeStore();
        await openWithCode(store);
        const close = screen.getByRole('button', {name: 'Close'});
        close.focus();

        act(() => {
            store.dispatch(deviceConnectEnded('expired'));
        });

        expect(screen.getByRole('alert')).toHaveTextContent('The code has expired.');
        expect(document.activeElement).toBe(close);
    });

    it('closes on Escape and cancels the code', async () => {
        const store = makeStore();
        await openWithCode(store);

        fireEvent.keyDown(window, {key: 'Escape'});

        expect(selectDeviceConnectOpen(store.getState())).toBe(false);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(cancelDeviceConnect).toHaveBeenCalledTimes(1);
    });

    it('closes on a click on the backdrop, but not after a drag out of the dialog', async () => {
        const store = makeStore();
        await openWithCode(store);
        const backdrop = screen.getByTestId('opentalk-device-connect-backdrop');
        expect(backdrop).toHaveClass('ot-dialog-backdrop');

        fireEvent.mouseDown(screen.getByTestId('opentalk-device-code'));
        fireEvent.click(backdrop);
        expect(selectDeviceConnectOpen(store.getState())).toBe(true);

        fireEvent.mouseDown(backdrop);
        fireEvent.click(backdrop);
        expect(selectDeviceConnectOpen(store.getState())).toBe(false);
    });

    it('offers the browser sign-in first when both are allowed', () => {
        const store = makeStore();
        store.dispatch(connectMethodSet('both'));
        store.dispatch(deviceConnectOpened());
        renderModal(store);

        expect(screen.getByRole('button', {name: 'Sign in with browser'})).toBeInTheDocument();
        expect(startDeviceConnect).not.toHaveBeenCalled();
    });
});
