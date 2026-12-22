import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest', () => ({
    ...jest.requireActual('../../client/rest'),
    getDeviceConnect: jest.fn(),
    startDeviceConnect: jest.fn(),
    cancelDeviceConnect: jest.fn(() => Promise.resolve()),
}));

import {DeviceConnectPanel} from './panel';

import {cancelDeviceConnect, getDeviceConnect, RestError, startDeviceConnect, type DeviceCode} from '../../client/rest';
import reducer from '../../store/reducer';
import {deviceConnectEnded, deviceConnectResync} from '../../store/slice_device_connect';
import {connectionSeeded, setConnected} from '../../store/slice_oauth';
import {PLUGIN_STATE_KEY, selectNotice, selectOAuthChanges} from '../../util/selectors';

function makeStore() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return createStore((state: any = {[PLUGIN_STATE_KEY]: reducer(undefined, {type: '@@INIT'})}, action: {type: string}) => ({
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'en'}}}},
        [PLUGIN_STATE_KEY]: reducer(state[PLUGIN_STATE_KEY], action),
    }));
}

function codeValidFor(ms: number, userCode = 'WDJB-MJHT'): DeviceCode {
    return {
        user_code: userCode,
        verification_uri: 'https://kc.example/realms/opentalk/device',
        verification_uri_complete: `https://kc.example/realms/opentalk/device?user_code=${userCode}`,
        expires_at: new Date(Date.now() + ms).toISOString(),
    };
}

function renderPanel(store: ReturnType<typeof makeStore>, offerBrowser = false) {
    const onClose = jest.fn();
    const view = render(
        <Provider store={store}>
            <DeviceConnectPanel
                offerBrowser={offerBrowser}
                onClose={onClose}
            />
        </Provider>,
    );
    return {...view, onClose};
}

const mockOpen = jest.fn();

beforeEach(() => {
    global.open = mockOpen;
    mockOpen.mockReset();
    jest.mocked(getDeviceConnect).mockReset().mockResolvedValue(null);
    jest.mocked(startDeviceConnect).mockReset().mockResolvedValue(codeValidFor(10 * 60 * 1000));
    jest.mocked(cancelDeviceConnect).mockClear();
});

describe('DeviceConnectPanel', () => {
    it('keeps every phase inside the plugin surface tokens', async () => {
        const choice = renderPanel(makeStore(), true);
        expect(choice.container.firstChild).toHaveClass('ot-device-connect', 'ot-surface');
        choice.unmount();

        const store = makeStore();
        const panel = renderPanel(store);
        expect(panel.container.firstChild).toHaveClass('ot-device-connect', 'ot-surface');

        await screen.findByTestId('opentalk-device-code');
        expect(panel.container.firstChild).toHaveClass('ot-device-connect', 'ot-surface');

        act(() => {
            store.dispatch(deviceConnectEnded('expired'));
        });
        expect(panel.container.firstChild).toHaveClass('ot-device-connect', 'ot-surface');
    });

    it('requests a code and shows it with the sign-in page and the countdown', async () => {
        renderPanel(makeStore());
        expect(screen.getByRole('status')).toHaveTextContent('Requesting a code');

        expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('WDJB-MJHT');
        expect(screen.getByText('kc.example/realms/opentalk/device')).toBeInTheDocument();
        expect(screen.getByText(/The code expires in (10:00|9:59)\./)).toBeInTheDocument();
        expect(getDeviceConnect).toHaveBeenCalledTimes(1);
        expect(startDeviceConnect).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', {name: 'Open sign-in page'}));
        expect(mockOpen).toHaveBeenCalledWith('https://kc.example/realms/opentalk/device?user_code=WDJB-MJHT', '_blank', 'noopener,noreferrer');
    });

    it('shows a code that is already running instead of replacing it', async () => {
        jest.mocked(getDeviceConnect).mockResolvedValue(codeValidFor(60 * 1000, 'KDTR-XWQP'));
        renderPanel(makeStore());

        expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('KDTR-XWQP');
        expect(startDeviceConnect).not.toHaveBeenCalled();
    });

    it('copies the code', async () => {
        const writeText = jest.fn(() => Promise.resolve());
        Object.assign(navigator, {clipboard: {writeText}});
        renderPanel(makeStore());
        await screen.findByTestId('opentalk-device-code');

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Copy code'}));
        });

        expect(writeText).toHaveBeenCalledWith('WDJB-MJHT');
        expect(screen.getByRole('button', {name: 'Copied'})).toBeInTheDocument();
    });

    it('moves focus with the phase instead of dropping it to the body', async () => {
        const store = makeStore();
        renderPanel(store, true);

        const useCode = screen.getByTestId('opentalk-device-connect-use-code');
        useCode.focus();
        fireEvent.click(useCode);
        expect(document.activeElement).toHaveClass('ot-device-connect');

        await screen.findByTestId('opentalk-device-code');
        expect(document.activeElement).toHaveClass('ot-device-connect');

        screen.getByRole('button', {name: 'Copy code'}).focus();
        act(() => {
            store.dispatch(deviceConnectEnded('identity_mismatch'));
        });

        expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Get a new code'}));
    });

    it('reports how the server ended the code and asks for a new one on request', async () => {
        const store = makeStore();
        renderPanel(store);
        await screen.findByTestId('opentalk-device-code');

        act(() => {
            store.dispatch(deviceConnectEnded('identity_mismatch'));
        });

        expect(screen.getByRole('alert')).toHaveTextContent('different email address');
        jest.mocked(startDeviceConnect).mockResolvedValue(codeValidFor(60 * 1000, 'KDTR-XWQP'));
        fireEvent.click(screen.getByRole('button', {name: 'Get a new code'}));
        expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('KDTR-XWQP');
        expect(getDeviceConnect).toHaveBeenCalledTimes(1);
        expect(startDeviceConnect).toHaveBeenCalledTimes(2);
    });

    it('ignores an end the server reported before this code was requested', async () => {
        const store = makeStore();
        store.dispatch(deviceConnectEnded('expired'));
        renderPanel(store);

        expect(await screen.findByTestId('opentalk-device-code')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows the code that replaced its own elsewhere', async () => {
        const store = makeStore();
        renderPanel(store);
        expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('WDJB-MJHT');
        jest.mocked(getDeviceConnect).mockResolvedValue(codeValidFor(60 * 1000, 'KDTR-XWQP'));

        act(() => {
            store.dispatch(deviceConnectResync());
        });

        await waitFor(() => expect(screen.getByTestId('opentalk-device-code')).toHaveTextContent('KDTR-XWQP'));
        expect(screen.getByText(/The code expires in (1:00|0:59)\./)).toBeInTheDocument();
    });

    it.each([
        ['is still pending', codeValidFor(10 * 60 * 1000)],
        ['is no longer pending', null],
    ])('keeps its code when a check finds that it %s', async (_case, pending) => {
        const store = makeStore();
        renderPanel(store);
        await screen.findByTestId('opentalk-device-code');
        jest.mocked(getDeviceConnect).mockResolvedValue(pending);

        await act(async () => {
            store.dispatch(deviceConnectResync());
        });

        expect(getDeviceConnect).toHaveBeenCalledTimes(2);
        expect(screen.getByTestId('opentalk-device-code')).toHaveTextContent('WDJB-MJHT');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('closes with a notice once the account is connected', async () => {
        const store = makeStore();
        const {onClose} = renderPanel(store);
        await screen.findByTestId('opentalk-device-code');

        act(() => {
            store.dispatch(setConnected(true, 'alice@example.com'));
        });

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(selectNotice(store.getState()).message).toBe('Connected to OpenTalk as alice@example.com');
    });

    it('closes once a snapshot after a websocket gap finds the account connected', async () => {
        const store = makeStore();
        store.dispatch(setConnected(false));
        const {onClose} = renderPanel(store);
        await screen.findByTestId('opentalk-device-code');

        act(() => {
            store.dispatch(connectionSeeded(true, selectOAuthChanges(store.getState()), 'alice@example.com'));
        });

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(selectNotice(store.getState()).message).toBe('Connected to OpenTalk as alice@example.com');
    });

    it('stays when the account is reported disconnected meanwhile', async () => {
        const store = makeStore();
        const {onClose} = renderPanel(store);
        await screen.findByTestId('opentalk-device-code');

        act(() => {
            store.dispatch(setConnected(false));
        });

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByTestId('opentalk-device-code')).toBeInTheDocument();
    });

    it('counts down from when the code arrived, not from when it was requested', async () => {
        jest.useFakeTimers();
        try {
            jest.mocked(startDeviceConnect).mockImplementation(() => new Promise((resolve) => {
                setTimeout(() => resolve(codeValidFor(10 * 60 * 1000)), 3000);
            }));
            renderPanel(makeStore());
            await act(async () => {
                await Promise.resolve();
            });

            await act(async () => {
                jest.advanceTimersByTime(3000);
            });

            expect(screen.getByText('The code expires in 10:00.', {exact: false})).toBeInTheDocument();
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows the expiry once the countdown runs out', async () => {
        jest.useFakeTimers();
        try {
            jest.mocked(startDeviceConnect).mockResolvedValue(codeValidFor(1500));
            renderPanel(makeStore());
            await act(async () => {
                await Promise.resolve();
            });
            expect(screen.getByTestId('opentalk-device-code')).toBeInTheDocument();

            act(() => {
                jest.advanceTimersByTime(2000);
            });

            expect(screen.getByRole('alert')).toHaveTextContent('The code has expired.');
        } finally {
            jest.useRealTimers();
        }
    });

    it('names why no code could be requested', async () => {
        jest.mocked(startDeviceConnect).mockRejectedValue(new RestError(429, 'too_many_requests'));
        renderPanel(makeStore());

        expect(await screen.findByRole('alert')).toHaveTextContent('You requested a code moments ago.');
    });

    it('cancels its code when it goes away', async () => {
        const {unmount} = renderPanel(makeStore());
        await screen.findByTestId('opentalk-device-code');

        unmount();

        expect(cancelDeviceConnect).toHaveBeenCalledTimes(1);
    });

    it('cancels a code that arrives after it went away', async () => {
        let deliver: (code: DeviceCode) => void = () => {};
        jest.mocked(startDeviceConnect).mockReturnValue(new Promise((resolve) => {
            deliver = resolve;
        }));
        const {unmount} = renderPanel(makeStore());
        await act(async () => {
            await Promise.resolve();
        });

        unmount();
        expect(cancelDeviceConnect).not.toHaveBeenCalled();
        await act(async () => {
            deliver(codeValidFor(60 * 1000));
        });

        expect(cancelDeviceConnect).toHaveBeenCalledTimes(1);
    });

    it('cancels nothing when no code was handed out', async () => {
        jest.mocked(startDeviceConnect).mockRejectedValue(new RestError(503, 'device_connect_unavailable'));
        const {unmount} = renderPanel(makeStore());
        await screen.findByRole('alert');

        unmount();

        expect(cancelDeviceConnect).not.toHaveBeenCalled();
    });

    describe('with the browser sign-in offered as well', () => {
        it('waits for the choice before requesting a code', () => {
            renderPanel(makeStore(), true);

            expect(getDeviceConnect).not.toHaveBeenCalled();
            expect(startDeviceConnect).not.toHaveBeenCalled();
        });

        it('opens the browser sign-in and closes', () => {
            const store = makeStore();
            const {onClose} = renderPanel(store, true);

            fireEvent.click(screen.getByRole('button', {name: 'Sign in with browser'}));

            expect(mockOpen).toHaveBeenCalledWith('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start', '_blank', 'noopener');
            expect(onClose).toHaveBeenCalledTimes(1);
            expect(startDeviceConnect).not.toHaveBeenCalled();
        });

        it('requests a code on choice and still offers the browser', async () => {
            renderPanel(makeStore(), true);

            fireEvent.click(screen.getByTestId('opentalk-device-connect-use-code'));

            expect(await screen.findByTestId('opentalk-device-code')).toHaveTextContent('WDJB-MJHT');
            expect(screen.getByRole('button', {name: 'Use browser sign-in'})).toBeInTheDocument();
        });
    });
});
