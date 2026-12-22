import {readFileSync} from 'fs';
import {resolve} from 'path';

import {act, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import NoticeStack from './component';

import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {setChannelToastHosted} from '../channel_call_toast/slot';
import {clearNoticeRectVars, publishToastRect, type WidgetAnchor} from '../incoming_call_modal/overlay_layout';

const WIDGET_VARS: Record<keyof WidgetAnchor, string> = {
    left: '--ot-widget-left',
    bottom: '--ot-widget-bottom',
    width: '--ot-widget-width',
    height: '--ot-widget-height',
    gap: '--ot-widget-gap',
};

function setViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', {value: width, configurable: true});
    Object.defineProperty(window, 'innerHeight', {value: height, configurable: true});
}

function setWidgetVars(vars: Partial<WidgetAnchor>) {
    const style = document.documentElement.style;
    for (const key of Object.keys(WIDGET_VARS) as Array<keyof WidgetAnchor>) {
        if (vars[key] === undefined) {
            style.removeProperty(WIDGET_VARS[key]);
        } else {
            style.setProperty(WIDGET_VARS[key], `${vars[key]}px`);
        }
    }
}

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

// Mirrors the stack's 8px horizontal padding, the banner's 12px padding and 1px border.
function messageWidth(stackWidth: number): number {
    return stackWidth - (2 * 8) - (2 * 12) - 2;
}

describe('NoticeStack', () => {
    beforeEach(() => {
        setViewport(1024, 768);
        setWidgetVars({});
        setChannelToastHosted(false);
    });

    afterEach(async () => {
        setWidgetVars({});
        clearNoticeRectVars(document.documentElement.style);
        publishToastRect(document.documentElement.style, null);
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
        expect(stack.style.top).toBe('108px');
        expect(stack).toContainElement(screen.getByTestId('opentalk-notice-banner'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-enable-audio'));
        expect(stack).toContainElement(screen.getByTestId('channel-call-toast'));
        expect(screen.getByTestId('channel-call-toast')).toHaveClass('ot-channel-toast--inline');
    });

    it('puts the enable-audio action ahead of the notice banner when the column is height-capped', () => {
        setViewport(1024, 700);
        setWidgetVars({left: 345, bottom: 112, width: 219, height: 220, gap: 8});
        addColumnElement('channel_view', rect(329, 651));
        addColumnElement('sidebar-right', rect(580, 400));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.firstElementChild).toHaveClass('ot-enable-audio');
        const audio = screen.getByTestId('opentalk-enable-audio');
        const banner = screen.getByTestId('opentalk-notice-banner');
        expect(audio.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(parseFloat(stack.style.bottom)).toBeGreaterThan(8);
    });

    it('leaves the channel toast to Mattermost\'s post-list slot and reserves its band only while shown', () => {
        setChannelToastHosted(true);
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).not.toContainElement(screen.queryByTestId('channel-call-toast'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-notice-banner'));
        expect(stack).toContainElement(screen.getByTestId('opentalk-enable-audio'));
        expect(stack.style.top).toBe('108px');
    });

    it('starts below the visible hosted channel toast band on desktop and mobile', () => {
        setChannelToastHosted(true);
        publishToastRect(document.documentElement.style, {left: 329, right: 980, top: 118, bottom: 150});
        const {unmount} = renderStack({status: 'idle'});
        expect(screen.getByTestId('opentalk-notice-stack').style.top).toBe('150px');
        unmount();

        publishToastRect(document.documentElement.style, {left: 0, right: 600, top: 62, bottom: 94});
        setViewport(600, 460);
        renderStack({status: 'idle'});
        expect(screen.getByTestId('opentalk-notice-stack').style.top).toBe('94px');
    });

    it('follows the viewport across the mobile header breakpoint', () => {
        renderStack({status: 'idle'});
        expect(screen.getByTestId('opentalk-notice-stack').style.top).toBe('108px');

        act(() => {
            setViewport(600, 460);
            window.dispatchEvent(new Event('resize'));
        });
        expect(screen.getByTestId('opentalk-notice-stack').style.top).toBe('52px');
    });

    it('keeps the column above the widget with a readable message width at 1024x700 with the RHS open', () => {
        setViewport(1024, 700);
        setWidgetVars({left: 345, bottom: 112, width: 219, height: 220, gap: 8});
        addColumnElement('channel_view', rect(329, 651));
        addColumnElement('sidebar-right', rect(580, 400));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        const width = parseFloat(stack.style.width);
        const stackBottom = 700 - parseFloat(stack.style.bottom);
        const widgetTop = 700 - 112 - 220;
        expect(stack.style.left).toBe('329px');
        expect(width).toBe(251);
        expect(stackBottom).toBeLessThanOrEqual(widgetTop - 8);
        expect(messageWidth(width)).toBeGreaterThanOrEqual(200);

        const css = readFileSync(resolve(__dirname, 'component.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('container-type: inline-size;');
        expect(css).toContain('@container (max-width: 380px) { .ot-notice-stack .ot-notice-banner, .ot-notice-stack .ot-reconnecting-banner, .ot-notice-stack .ot-enable-audio, .ot-notice-stack .ot-channel-toast--inline { flex-wrap: wrap; justify-content: flex-end; }');
        expect(css).toContain('.ot-notice-stack .ot-notice-banner__message, .ot-notice-stack .ot-reconnecting-banner__body, .ot-notice-stack .ot-enable-audio__text { flex: 1 1 100%; }');
    });

    it('moves beside the widget at 600x460 when the visible hosted toast leaves less than one banner above it', () => {
        setViewport(600, 460);
        setWidgetVars({left: 17, bottom: 127, width: 330, height: 209, gap: 8});
        setChannelToastHosted(true);
        publishToastRect(document.documentElement.style, {left: 0, right: 600, top: 62, bottom: 94});
        addColumnElement('channel_view', rect(0, 600));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        const left = parseFloat(stack.style.left);
        const width = parseFloat(stack.style.width);
        expect(stack.style.top).toBe('94px');
        expect(stack.style.bottom).toBe('8px');
        expect(left).toBeGreaterThanOrEqual(17 + 330 + 8);
        expect(left + width).toBeLessThanOrEqual(600);
    });

    it('moves the full column below a widened widget at 600x460', () => {
        setViewport(600, 460);
        setWidgetVars({left: 16, bottom: 127, width: 500, height: 209, gap: 8});
        setChannelToastHosted(true);
        publishToastRect(document.documentElement.style, {left: 0, right: 600, top: 62, bottom: 94});
        addColumnElement('channel_view', rect(0, 600));
        renderStack();

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('0px');
        expect(stack.style.width).toBe('600px');
        expect(stack.style.top).toBe('341px');
        expect(stack.style.bottom).toBe('8px');
    });

    it('follows the published widget box when it changes', async () => {
        setViewport(1024, 700);
        setWidgetVars({left: 345, bottom: 112, width: 219, height: 200, gap: 8});
        addColumnElement('channel_view', rect(329, 651));
        addColumnElement('sidebar-right', rect(580, 400));
        renderStack();
        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.bottom).toBe('320px');

        await act(async () => {
            setWidgetVars({left: 345, bottom: 112, width: 219, height: 240, gap: 8});
            await Promise.resolve();
        });
        expect(stack.style.bottom).toBe('360px');
        expect(700 - parseFloat(stack.style.bottom)).toBeLessThanOrEqual(700 - 112 - 240 - 8);
    });

    it('keeps the column clear of the widget only while the widget is on screen', () => {
        const {unmount} = renderStack({status: 'connected'});
        expect(screen.getByTestId('opentalk-notice-stack').style.bottom).toBe('288px');
        unmount();

        renderStack({status: 'idle'});
        expect(screen.getByTestId('opentalk-notice-stack').style.bottom).toBe('8px');
    });

    it('drops the widget clearance in the expanded view, where the widget is hidden', () => {
        setWidgetVars({left: 345, bottom: 112, width: 219, height: 200, gap: 8});
        renderStack({status: 'connected', expanded: true});
        expect(screen.getByTestId('opentalk-notice-stack').style.bottom).toBe('8px');
    });

    it('stays inside the channel view when an overlay RHS leaves only a sliver', () => {
        addColumnElement('channel_view', rect(240, 800));
        addColumnElement('sidebar-right', rect(300, 500));
        renderStack({status: 'idle'});

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack.style.left).toBe('240px');
        expect(stack.style.width).toBe('60px');
        expect(parseFloat(stack.style.left)).toBeGreaterThanOrEqual(240);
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
        setViewport(600, 460);
        addColumnElement('channel_view', rect(0, 600));
        addColumnElement('sidebar-right', rect(0, 600));
        renderStack({status: 'idle'});

        const stack = screen.getByTestId('opentalk-notice-stack');
        expect(stack).toHaveAttribute('data-host', 'rhs');
        expect(stack.style.left).toBe('0px');
        expect(stack.style.width).toBe('600px');
        expect(stack.style.top).toBe('64px');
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

    it('publishes its visible content box for ring and waiting-room placement and clears it on unmount', () => {
        setViewport(600, 460);
        addColumnElement('channel_view', rect(0, 600));
        const {unmount} = renderStack({status: 'idle'});
        const stack = screen.getByTestId('opentalk-notice-stack');
        stack.getBoundingClientRect = () => ({
            left: 0, right: 600, top: 52, bottom: 452, width: 600, height: 400, x: 0, y: 52, toJSON: () => ({}),
        } as DOMRect);
        const banner = screen.getByTestId('opentalk-notice-banner');
        banner.getBoundingClientRect = () => ({
            left: 0, right: 584, top: 52, bottom: 98, width: 584, height: 46, x: 0, y: 52, toJSON: () => ({}),
        } as DOMRect);

        act(() => {
            window.dispatchEvent(new Event('resize'));
        });
        const style = document.documentElement.style;
        expect(style.getPropertyValue('--ot-notice-top')).toBe('52px');
        expect(style.getPropertyValue('--ot-notice-bottom')).toBe('98px');
        expect(style.getPropertyValue('--ot-notice-left')).toBe('0px');
        expect(style.getPropertyValue('--ot-notice-right')).toBe('600px');

        unmount();
        expect(style.getPropertyValue('--ot-notice-top')).toBe('');
        expect(style.getPropertyValue('--ot-notice-bottom')).toBe('');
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
