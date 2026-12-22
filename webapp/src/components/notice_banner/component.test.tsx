import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import NoticeBanner from './component';

import reducer from '../../store/reducer';
import {noticeSet} from '../../store/slice_notice';
import {connectMethodSet, setConnected} from '../../store/slice_oauth';
import {reconnectFailed} from '../../store/slice_session';
import {PLUGIN_STATE_KEY, selectDeviceConnectOpen, selectNotice} from '../../util/selectors';

function makeStore() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return createStore((state: any = {[PLUGIN_STATE_KEY]: reducer(undefined, {type: '@@INIT'})}, action: {type: string}) => ({
        [PLUGIN_STATE_KEY]: reducer(state[PLUGIN_STATE_KEY], action),
    }));
}

function renderBanner(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <NoticeBanner/>
        </Provider>,
    );
}

describe('NoticeBanner', () => {
    const mockOpen = jest.fn();

    beforeEach(() => {
        global.open = mockOpen;
        mockOpen.mockReset();
    });

    it('renders an error notice as a danger-tinted banner with a labelled dismiss button', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Failed'}));
        const {container} = renderBanner(store);

        const banner = screen.getByRole('alert');
        expect(banner).toHaveClass('ot-notice-banner', 'ot-notice-banner--error');
        expect(screen.getByText('Failed')).toHaveClass('ot-notice-banner__message');
        expect(screen.queryByTestId('opentalk-notice-connect')).not.toBeInTheDocument();

        const dismiss = screen.getByLabelText('Dismiss');
        expect(dismiss).toHaveClass('btn', 'btn-icon', 'btn-sm');
        expect(dismiss.querySelector('i')).toHaveClass('icon', 'icon-close', 'icon-16', 'icon--no-spacing');
        expect(dismiss.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelectorAll('[title]')).toHaveLength(0);

        fireEvent.focus(dismiss);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Dismiss');
    });

    it('opens the OpenTalk connect flow from the reconnect button', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Expired', action: 'connect'}));
        renderBanner(store);

        const reconnect = screen.getByTestId('opentalk-notice-connect');
        expect(reconnect).toHaveClass('btn', 'btn-primary', 'btn-sm');
        fireEvent.click(reconnect);

        expect(mockOpen).toHaveBeenCalledWith('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start', '_blank', 'noopener');
        expect(screen.getByText('Connect your OpenTalk account in the new tab, then try again.')).toBeInTheDocument();
    });

    it('opens the connect dialog when the device code is allowed', () => {
        const store = makeStore();
        store.dispatch(connectMethodSet('device'));
        store.dispatch(noticeSet({kind: 'error', message: 'Expired', action: 'connect'}));
        renderBanner(store);

        fireEvent.click(screen.getByTestId('opentalk-notice-connect'));

        expect(mockOpen).not.toHaveBeenCalled();
        expect(selectDeviceConnectOpen(store.getState())).toBe(true);
        expect(screen.queryByTestId('opentalk-notice-banner')).not.toBeInTheDocument();
    });

    it('hides the reconnect action once the account is connected', () => {
        const store = makeStore();
        store.dispatch(setConnected(true, 'alice@example.org'));
        store.dispatch(noticeSet({kind: 'error', message: 'Expired', action: 'connect'}));
        renderBanner(store);

        expect(screen.getByText('Expired')).toBeInTheDocument();
        expect(screen.queryByTestId('opentalk-notice-connect')).not.toBeInTheDocument();
    });

    it('leaves the failed-rejoin offer and its notice to the reconnect banner', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'}));
        store.dispatch(noticeSet({kind: 'error', message: 'Could not restore the call connection: The connection to OpenTalk failed', action: 'rejoin'}));
        const {container} = renderBanner(store);

        expect(container.firstChild).toBeNull();
        expect(screen.queryByTestId('opentalk-notice-banner')).not.toBeInTheDocument();
        expect(screen.queryByTestId('opentalk-notice-rejoin')).not.toBeInTheDocument();
    });

    it('shows a rejoin notice without a retry button once no reconnect offer is pending', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Could not restore the call connection', action: 'rejoin'}));
        renderBanner(store);

        expect(screen.getByRole('alert')).toHaveTextContent('Could not restore the call connection');
        expect(screen.queryByTestId('opentalk-notice-rejoin')).not.toBeInTheDocument();
    });

    it('announces an error at once and an info notice politely', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Failed'}));
        const {unmount} = renderBanner(store);
        expect(screen.getByRole('alert')).toHaveTextContent('Failed');
        expect(screen.getByRole('alert')).toHaveClass('ot-notice-banner--error');
        unmount();

        store.dispatch(noticeSet({kind: 'info', message: 'Moved'}));
        renderBanner(store);
        expect(screen.getByRole('status')).toHaveTextContent('Moved');
        expect(screen.getByRole('status')).toHaveClass('ot-notice-banner', 'ot-notice-banner--info');
    });

    it('dismisses the notice on the dismiss button', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Failed'}));
        renderBanner(store);

        fireEvent.click(screen.getByLabelText('Dismiss'));

        expect(selectNotice(store.getState()).message).toBeNull();
    });
});
