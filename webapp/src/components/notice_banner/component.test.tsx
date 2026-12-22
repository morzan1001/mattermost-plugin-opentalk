import {fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import NoticeBanner from './component';

import reducer from '../../store/reducer';
import {noticeSet} from '../../store/slice_notice';
import {connectMethodSet} from '../../store/slice_oauth';
import {PLUGIN_STATE_KEY, selectDeviceConnectOpen} from '../../util/selectors';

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

    it('offers no follow-up for a plain notice', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Failed'}));
        renderBanner(store);

        expect(screen.getByText('Failed')).toBeInTheDocument();
        expect(screen.queryByTestId('opentalk-notice-connect')).not.toBeInTheDocument();
        const dismiss = screen.getByLabelText('Dismiss');
        expect(dismiss.querySelector('i')).toHaveClass('icon', 'icon-close', 'icon-16', 'icon--no-spacing');
        expect(dismiss.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
    });

    it('opens the OpenTalk connect flow from the reconnect button', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Expired', action: 'connect'}));
        renderBanner(store);

        fireEvent.click(screen.getByTestId('opentalk-notice-connect'));

        expect(mockOpen).toHaveBeenCalledWith('/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start', '_blank', 'noopener');
        expect(screen.getByText('Connect your OpenTalk account in the new tab, then start again.')).toBeInTheDocument();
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

    it('announces an error at once and an info notice politely', () => {
        const store = makeStore();
        store.dispatch(noticeSet({kind: 'error', message: 'Failed'}));
        const {unmount} = renderBanner(store);
        expect(screen.getByRole('alert')).toHaveTextContent('Failed');
        unmount();

        store.dispatch(noticeSet({kind: 'info', message: 'Moved'}));
        renderBanner(store);
        expect(screen.getByRole('status')).toHaveTextContent('Moved');
    });
});
