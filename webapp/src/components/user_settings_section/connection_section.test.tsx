import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest', () => ({
    ...jest.requireActual('../../client/rest'),
    getDeviceConnect: jest.fn(() => Promise.resolve(null)),
    startDeviceConnect: jest.fn(() => new Promise(() => {})),
    cancelDeviceConnect: jest.fn(() => Promise.resolve()),
}));

import {ConnectionSettingsSection} from './connection_section';

import {getDeviceConnect, type ConnectMethod} from '../../client/rest';
import reducer from '../../store/reducer';
import {connectMethodSet, setConnected} from '../../store/slice_oauth';
import {PLUGIN_STATE_KEY, selectDeviceConnectOpen} from '../../util/selectors';

function makeStore(method: ConnectMethod, connectedAs?: string) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore((state: any = {[PLUGIN_STATE_KEY]: reducer(undefined, {type: '@@INIT'})}, action: {type: string}) => ({
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale: 'en'}}}},
        [PLUGIN_STATE_KEY]: reducer(state[PLUGIN_STATE_KEY], action),
    }));
    store.dispatch(connectMethodSet(method));
    store.dispatch(setConnected(Boolean(connectedAs), connectedAs));
    return store;
}

function renderSection(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <ConnectionSettingsSection/>
        </Provider>,
    );
}

const mockOpen = jest.fn();

beforeEach(() => {
    global.open = mockOpen;
    mockOpen.mockReset();
    jest.mocked(getDeviceConnect).mockClear();
});

describe('ConnectionSettingsSection', () => {
    it('scopes connected and disconnected states in the plugin surface tokens', () => {
        const disconnected = renderSection(makeStore('browser'));
        expect(disconnected.container.firstChild).toHaveClass('ot-surface');
        disconnected.unmount();

        const connected = renderSection(makeStore('browser', 'alice@example.com'));
        expect(connected.container.firstChild).toHaveClass('ot-surface');
    });

    it('names the linked account and offers to replace it', () => {
        renderSection(makeStore('browser', 'alice@example.com'));

        expect(screen.getByTestId('opentalk-connection-status')).toHaveTextContent('Connected as alice@example.com');
        expect(screen.getByRole('button', {name: 'Reconnect'})).toBeInTheDocument();
    });

    it('opens the browser sign-in with browser sign-in only', () => {
        renderSection(makeStore('browser'));

        expect(screen.getByTestId('opentalk-connection-status')).toHaveTextContent('Not connected');
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));

        expect(mockOpen).toHaveBeenCalledWith('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start', '_blank', 'noopener');
        expect(getDeviceConnect).not.toHaveBeenCalled();
    });

    it('shows the code inline instead of a second dialog over the settings', () => {
        const store = makeStore('device');
        renderSection(store);

        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));

        expect(getDeviceConnect).toHaveBeenCalledTimes(1);
        expect(selectDeviceConnectOpen(store.getState())).toBe(false);
        expect(screen.queryByRole('button', {name: 'Connect'})).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.getByRole('button', {name: 'Connect'})).toBeInTheDocument();
    });

    it('offers both ways when both are allowed', () => {
        renderSection(makeStore('both'));

        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));

        expect(screen.getByRole('button', {name: 'Sign in with browser'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Sign in with code'})).toBeInTheDocument();
    });
});
