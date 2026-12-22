import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
    retryFailedConference: jest.fn(),
}));
jest.mock('../ui/live_region', () => ({
    announce: jest.fn(),
}));

import ReconnectingBanner from './component';

import {leaveActiveConference, retryFailedConference} from '../../conference/controller';
import reducer from '../../store/reducer';
import {noticeSet} from '../../store/slice_notice';
import {reconnectFailed, reconnectScheduled, setReconnectAttempt} from '../../store/slice_session';
import {PLUGIN_STATE_KEY, selectNotice, selectReconnectFailed} from '../../util/selectors';
import {announce} from '../ui/live_region';

const mockAnnounce = announce as jest.Mock;

function makeStore() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return createStore((state: any = {[PLUGIN_STATE_KEY]: reducer(undefined, {type: '@@INIT'})}, action: {type: string}) => ({
        [PLUGIN_STATE_KEY]: reducer(state[PLUGIN_STATE_KEY], action),
    }));
}

function renderBanner(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <ReconnectingBanner/>
        </Provider>,
    );
}

describe('ReconnectingBanner', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('returns null while no rejoin is running', () => {
        const {container} = renderBanner(makeStore());
        expect(screen.queryByTestId('reconnecting-banner')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
        expect(mockAnnounce).not.toHaveBeenCalled();
    });

    it('renders the restoring notice during a rejoin attempt and announces it once', () => {
        const store = makeStore();
        renderBanner(store);
        act(() => {
            store.dispatch(setReconnectAttempt(2));
        });

        const banner = screen.getByTestId('reconnecting-banner');
        expect(banner).toHaveClass('ot-reconnecting-banner', 'ot-z-widget');
        expect(screen.getByText('Restoring connection…')).toBeInTheDocument();
        expect(screen.getByText('Attempt 2 of 5')).toBeInTheDocument();
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(mockAnnounce).toHaveBeenCalledWith('Restoring connection… Attempt 2 of 5', {assertive: false});
    });

    it('shows the next attempt number and the wait until it is due without re-announcing the countdown', () => {
        jest.useFakeTimers();
        jest.setSystemTime(10_000);
        const store = makeStore();
        renderBanner(store);
        act(() => {
            store.dispatch(reconnectScheduled({attempt: 2, retryAt: 15_000}));
        });

        expect(screen.getByText('Attempt 3 of 5')).toBeInTheDocument();
        expect(screen.getByText('Next attempt in 5 s')).toBeInTheDocument();
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(mockAnnounce).toHaveBeenCalledWith('Restoring connection… Attempt 3 of 5', {assertive: false});

        act(() => {
            jest.advanceTimersByTime(2000);
        });
        expect(screen.getByText('Next attempt in 3 s')).toBeInTheDocument();
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
    });

    it('keeps the ticking wait out of any live region', () => {
        jest.useFakeTimers();
        jest.setSystemTime(10_000);
        const store = makeStore();
        renderBanner(store);
        act(() => {
            store.dispatch(reconnectScheduled({attempt: 2, retryAt: 15_000}));
        });

        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('lets the user stop reconnecting through a tooltip-labelled control', () => {
        const store = makeStore();
        const {container} = renderBanner(store);
        act(() => {
            store.dispatch(setReconnectAttempt(3));
        });

        const cancel = screen.getByTestId('reconnecting-banner-cancel');
        expect(cancel).toHaveClass('btn', 'btn-tertiary', 'btn-sm');
        expect(container.querySelectorAll('[title]')).toHaveLength(0);
        fireEvent.focus(cancel);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Stop reconnecting and leave the call');

        fireEvent.click(cancel);
        expect(leaveActiveConference).toHaveBeenCalledTimes(1);
    });

    it('offers to join again when the automatic rejoin gave up', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'}));
        renderBanner(store);

        const banner = screen.getByTestId('reconnecting-banner');
        expect(banner).toHaveTextContent('Could not restore the call connection');
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(mockAnnounce).toHaveBeenCalledWith('Could not restore the call connection', {assertive: true});

        const retry = screen.getByTestId('reconnecting-banner-retry');
        expect(retry).toHaveTextContent('Join again');
        expect(retry).toHaveClass('btn', 'btn-primary', 'btn-sm');
        fireEvent.click(retry);
        expect(retryFailedConference).toHaveBeenCalledTimes(1);
    });

    it('shows the reason carried by the rejoin notice instead of the generic failure text', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'ch-1', roomID: 'room-1', reason: 'attempts_exhausted'}));
        store.dispatch(noticeSet({kind: 'error', message: 'Could not restore the call connection: The connection to OpenTalk failed', action: 'rejoin'}));
        renderBanner(store);

        expect(screen.getByTestId('reconnecting-banner')).toHaveTextContent('Could not restore the call connection: The connection to OpenTalk failed');
        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(mockAnnounce).toHaveBeenCalledWith('Could not restore the call connection: The connection to OpenTalk failed', {assertive: true});
    });

    it('dismisses the give-up offer and its rejoin notice', () => {
        const store = makeStore();
        store.dispatch(reconnectFailed({channelID: 'ch-1', roomID: 'room-1', reason: 'too_many_drops'}));
        store.dispatch(noticeSet({kind: 'error', message: 'The call connection keeps dropping.', action: 'rejoin'}));
        renderBanner(store);

        const dismiss = screen.getByTestId('reconnecting-banner-dismiss');
        expect(dismiss).toHaveClass('btn', 'btn-icon', 'btn-sm');
        expect(dismiss).toHaveAccessibleName('Dismiss');
        fireEvent.click(dismiss);

        expect(selectReconnectFailed(store.getState())).toBeNull();
        expect(selectNotice(store.getState()).message).toBeNull();
        expect(screen.queryByTestId('reconnecting-banner')).not.toBeInTheDocument();
    });
});
