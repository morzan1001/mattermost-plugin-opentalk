import {readFileSync} from 'fs';
import {resolve} from 'path';

import {act, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import NoticeStack from './component';

import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {setChannelToastHosted} from '../channel_call_toast/slot';

function renderStack(session: Record<string, unknown> = {status: 'connected', audioBlocked: true}) {
    const store = createStore(() => ({
        entities: {users: {currentUserId: 'u1'}, channels: {currentChannelId: 'ch-1', channels: {'ch-1': {type: 'O'}}}},
        [PLUGIN_STATE_KEY]: {
            session,
            notice: {message: 'Could not join the call', kind: 'error', seq: 1},
            activeMeetings: {byChannelID: {'ch-1': {channelID: 'ch-1', roomID: 'r', hostUserID: 'h', hostName: 'Bob', receivedAt: 1}}},
        },
    }));
    return render(
        <Provider store={store}>
            <NoticeStack/>
        </Provider>,
    );
}

function rect(left: number, width: number): DOMRect {
    return {
        left,
        width,
        right: left + width,
        top: 0,
        height: 0,
        bottom: 0,
        x: left,
        y: 0,
        toJSON: () => ({}),
    } as DOMRect;
}

function addColumnElement(id: string, bounds: DOMRect): HTMLDivElement {
    const el = document.createElement('div');
    el.id = id;
    el.getBoundingClientRect = () => bounds;
    document.body.appendChild(el);
    return el;
}

describe('NoticeStack', () => {
    beforeEach(() => {
        setChannelToastHosted(false);
    });

    afterEach(async () => {
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
        await act(async () => {
            document.getElementById('channel_view')?.remove();
            document.getElementById('sidebar-right')?.remove();
            await Promise.resolve();
        });
    });

    it('stacks the notice, the audio prompt and the fallback toast in one column below the header', () => {
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).toHaveClass('ot-notice-stack', 'ot-surface', 'ot-z-widget');
        expect(stack).not.toHaveClass('ot-notice-stack--toast-hosted');
        expect(stack).toContainElement(screen.getByTestId('opentalk-notice-banner'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-enable-audio'));
        expect(stack).toContainElement(screen.getByTestId('channel-call-toast'));
        expect(screen.getByTestId('channel-call-toast')).toHaveClass('ot-channel-toast--inline');
    });

    it('leaves the channel toast to Mattermost\'s post-list slot when it is hosted there', () => {
        setChannelToastHosted(true);
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).not.toContainElement(screen.queryByTestId('channel-call-toast'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-notice-banner'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-enable-audio'));
        expect(stack).toHaveClass('ot-notice-stack--toast-hosted');
    });

    it('starts below the hosted channel toast band on desktop and mobile', () => {
        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('.ot-notice-stack.ot-notice-stack--toast-hosted { top: calc(44px + 56px + 10px + 32px + 8px); }');
        expect(css).toContain('.ot-notice-stack.ot-notice-stack--toast-hosted { top: calc(44px + 10px + 32px + 8px); }');
    });

    it('caps the column above the widget and wraps the message over its actions in a narrow column', () => {
        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('.ot-notice-stack.ot-notice-stack--with-widget { bottom: calc(var(--ot-widget-bottom, 0px) + var(--ot-widget-height, 0px) + var(--ot-space-2)); }');
        expect(css).toContain('overflow-y: auto;');
        expect(css).toContain('container-type: inline-size;');
        expect(css).toContain('@container (max-width: 380px) { .ot-notice-banner, .ot-reconnecting-banner, .ot-enable-audio, .ot-channel-toast--inline { flex-wrap: wrap; justify-content: flex-end; }');
        expect(css).toContain('.ot-notice-banner__message, .ot-reconnecting-banner__body, .ot-enable-audio__text { flex: 1 1 100%; }');
    });

    it('keeps the column clear of the widget only while the widget is on screen', () => {
        const {unmount} = renderStack({status: 'connected'});
        expect(screen.getByTestId('opentalk-notice-stack')).toHaveClass('ot-notice-stack--with-widget');
        unmount();

        renderStack({status: 'idle'});
        expect(screen.getByTestId('opentalk-notice-stack')).not.toHaveClass('ot-notice-stack--with-widget');
    });

    it('drops the widget clearance in the expanded view, where the widget is hidden', () => {
        renderStack({status: 'connected', expanded: true});
        expect(screen.getByTestId('opentalk-notice-stack')).not.toHaveClass('ot-notice-stack--with-widget');
    });

    it('keeps its minimum width clear of an overlay RHS that leaves a sliver of the channel', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(300, 500));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('60px');
        expect(stack.style.width).toBe('240px');
        expect(stack).toHaveAttribute('data-host', 'channel');
    });

    it('renders the reconnect banner in the column while a call is being restored', () => {
        renderStack({status: 'reconnecting', reconnectAttempt: 2});
        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).toContainElement(screen.getByTestId('reconnecting-banner'));
        expect(screen.getByTestId('reconnecting-banner')).toHaveTextContent('Restoring connection…');
        expect(screen.getByTestId('reconnecting-banner')).toHaveTextContent('Attempt 2 of 5');
    });

    it('centres across the window when no channel column is mounted', () => {
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('0px');
        expect(stack.style.right).toBe('0px');
        expect(stack).toHaveAttribute('data-host', 'window');
    });

    it('stays inside the channel column and clear of an open RHS', () => {
        const view = addColumnElement('channel_view', rect(240, 800));
        const rhs = addColumnElement('sidebar-right', rect(640, 400));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('240px');
        expect(stack.style.width).toBe('400px');
        expect(stack).toHaveAttribute('data-host', 'channel');
        expect(view).toBeInTheDocument();
        expect(rhs).toBeInTheDocument();
    });

    it('keeps the full channel column when the RHS sits beside it as its own column', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(1040, 400));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('240px');
        expect(stack.style.width).toBe('800px');
        expect(stack).toHaveAttribute('data-host', 'channel');
    });

    it('moves into the full-width overlay RHS below its header at the 600px mobile layout', () => {
        addColumnElement('channel_view', rect(0, 600));
        addColumnElement('sidebar-right', rect(0, 600));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).toHaveAttribute('data-host', 'rhs');
        expect(stack.style.left).toBe('0px');
        expect(stack.style.width).toBe('600px');

        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('.ot-notice-stack[data-host=\'rhs\'] { top: calc(56px + 8px); }');
    });

    it('moves into the channel column once it mounts after the admin route', async () => {
        renderStack();
        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('0px');
        expect(stack.style.right).toBe('0px');

        await act(async () => {
            addColumnElement('channel_view', rect(240, 800));
            await Promise.resolve();
        });

        expect(stack.style.left).toBe('240px');
        expect(stack.style.width).toBe('800px');
    });

    it('narrows when an overlay RHS appears without resizing the channel column', async () => {
        addColumnElement('channel_view', rect(240, 800));
        renderStack();
        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.width).toBe('800px');

        await act(async () => {
            addColumnElement('sidebar-right', rect(640, 400));
            await Promise.resolve();
        });

        expect(stack.style.left).toBe('240px');
        expect(stack.style.width).toBe('400px');
    });

    it('follows a replaced channel view and recentres once it is gone', async () => {
        const first = addColumnElement('channel_view', rect(240, 800));
        renderStack();
        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('240px');

        await act(async () => {
            first.remove();
            addColumnElement('channel_view', rect(280, 700));
            await Promise.resolve();
        });
        expect(stack.style.left).toBe('280px');
        expect(stack.style.width).toBe('700px');

        await act(async () => {
            document.getElementById('channel_view')?.remove();
            await Promise.resolve();
        });
        expect(stack.style.left).toBe('0px');
        expect(stack.style.right).toBe('0px');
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
