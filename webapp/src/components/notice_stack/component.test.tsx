import {act, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import NoticeStack from './component';

import {PLUGIN_STATE_KEY} from '../../util/selectors';

function renderStack() {
    const store = createStore(() => ({
        entities: {users: {currentUserId: 'u1'}, channels: {currentChannelId: 'ch-1', channels: {'ch-1': {type: 'O'}}}},
        [PLUGIN_STATE_KEY]: {
            session: {status: 'connected', audioBlocked: true},
            notice: {message: 'Could not join the meeting', kind: 'error', seq: 1},
            activeMeetings: {byChannelID: {'ch-1': {channelID: 'ch-1', roomID: 'r', hostUserID: 'h', hostName: 'Bob', receivedAt: 1}}},
        },
    }));
    return render(
        <Provider store={store}>
            <NoticeStack/>
        </Provider>,
    );
}

describe('NoticeStack', () => {
    afterEach(() => {
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
    });

    it('stacks the notice, the audio prompt and the channel toast in one column', () => {
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).toHaveClass('ot-z-widget');
        expect(stack).toContainElement(screen.getByTestId('opentalk-notice-banner'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-enable-audio'));
        expect(stack).toContainElement(screen.getByTestId('channel-call-toast'));
    });

    it('moves into the fullscreen call view, which hides everything else', () => {
        const fullscreenView = document.createElement('div');
        document.body.appendChild(fullscreenView);
        renderStack();

        act(() => {
            Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fullscreenView});
            document.dispatchEvent(new Event('fullscreenchange'));
        });

        expect(fullscreenView).toContainElement(screen.getByTestId('opentalk-notice-stack'));
        fullscreenView.remove();
    });
});
