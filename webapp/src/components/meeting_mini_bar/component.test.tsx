import {act, render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
    endActiveMeeting: jest.fn().mockResolvedValue(undefined),
    toggleMic: jest.fn().mockResolvedValue(undefined),
    toggleCam: jest.fn().mockResolvedValue(undefined),
    toggleScreenShare: jest.fn().mockResolvedValue(undefined),
    raiseLocalHand: jest.fn(),
    lowerLocalHand: jest.fn(),
    muteAll: jest.fn(),
}));

import MeetingMiniBar from './component';
import {DEFAULT_STRIP_WIDTH, OVERFLOW_TILE_WIDTH, TILE_GAP, TILE_WIDTH} from './tile_strip';

import {leaveActiveConference, endActiveMeeting, toggleMic, toggleCam, toggleScreenShare} from '../../conference/controller';
import {WIDGET_COMPACT_BELOW} from '../../hooks/use_draggable';
import {setMinimized} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {LiveRegion, clearAnnouncements} from '../ui/live_region';

const stateKey = PLUGIN_STATE_KEY;

interface StoreOpts {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    session?: any;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    participants?: any;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tracks?: any;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    entities?: any;
}

// Connected sessions have working media unless a test says otherwise.
function makeStore(opts: StoreOpts = {}) {
    const channel = {id: 'c1', type: 'O', display_name: 'Engineering'};
    const entities = opts.entities ?? {
        users: {currentUserId: 'me', profiles: {me: {username: 'me'}, bob: {first_name: 'Bob', last_name: 'B'}, cleo: {first_name: 'Cleo', last_name: 'C'}}},
        channels: {currentChannelId: 'c1', channels: {c1: channel, 'dm-1': {id: 'dm-1', type: 'D', name: 'me__bob'}, 'gm-1': {id: 'gm-1', type: 'G', display_name: 'Team'}}},
    };
    return createStore(() => ({
        entities,
        [stateKey]: {
            session: {livekitConnected: true, screenSharePermitted: true, raiseHandsEnabled: true, reconnectAttempt: 0, ...opts.session},
            participants: opts.participants ?? {byId: {}, order: []},
            tracks: opts.tracks ?? {perParticipant: {}},
        },
    }));
}

function renderBar(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <MeetingMiniBar/>
        </Provider>,
    );
}

function setViewport(width: number, height: number) {
    Object.defineProperty(window, 'innerWidth', {value: width, configurable: true});
    Object.defineProperty(window, 'innerHeight', {value: height, configurable: true});
}

beforeEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
    setViewport(1024, 768);
    (leaveActiveConference as jest.Mock).mockClear();
    (endActiveMeeting as jest.Mock).mockClear();
    (toggleMic as jest.Mock).mockClear();
    (toggleCam as jest.Mock).mockClear();
    (toggleScreenShare as jest.Mock).mockClear();
    act(() => clearAnnouncements());
});

describe('MeetingMiniBar', () => {
    it('renders nothing when idle', () => {
        const {container} = renderBar(makeStore({session: {status: 'idle', participantCount: 0}}));
        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing while the expanded view is open', () => {
        const {container} = renderBar(makeStore({session: {status: 'connected', expanded: true, participantCount: 1}}));
        expect(container).toBeEmptyDOMElement();
    });

    it('renders the connecting state and announces it', () => {
        render(
            <Provider store={makeStore({session: {status: 'connecting', participantCount: 0}})}>
                <LiveRegion/>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(document.querySelector('.opentalk-mini-bar')).toHaveTextContent('Connecting to OpenTalk call…');
        expect(screen.getByRole('status')).toHaveTextContent('Connecting to OpenTalk call…');
    });

    it.each(['connecting', 'waiting'])('does not offer resizing while %s without a measured row minimum', (status) => {
        renderBar(makeStore({session: {status, participantCount: 0}}));
        expect(screen.queryByTestId('mini-bar-resize-handle')).not.toBeInTheDocument();
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(bar.style.width).toBe('360px');
    });

    it('lets the user cancel a join that does not complete', () => {
        renderBar(makeStore({session: {status: 'connecting', participantCount: 0}}));
        fireEvent.click(screen.getByLabelText('Cancel joining'));
        expect(leaveActiveConference).toHaveBeenCalledTimes(1);
    });

    it('renders the waiting room with a way out and no native title tooltips', () => {
        render(
            <Provider store={makeStore({session: {status: 'waiting', participantCount: 0}})}>
                <LiveRegion/>
                <MeetingMiniBar/>
            </Provider>,
        );
        const waiting = screen.getByTestId('mini-bar-waiting');
        expect(waiting).toHaveTextContent('Waiting for a moderator to let you in…');
        expect(waiting.textContent).not.toMatch(/in \u2026/);
        expect(screen.queryByRole('button', {name: /Mute microphone/})).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Waiting for a moderator to let you in…');

        const leave = screen.getByRole('button', {name: 'Leave the waiting room'});
        expect(leave.querySelector('i')).toHaveClass('icon', 'icon-phone-hangup', 'icon-16', 'icon--no-spacing');
        expect(leave).not.toHaveAttribute('title');
        fireEvent.click(leave);
        expect(leaveActiveConference).toHaveBeenCalled();
    });

    it('renders connected with theme tone, controls, timer and expand/minimize labels', () => {
        const joinedAt = Date.now() - 65000;
        renderBar(makeStore({session: {status: 'connected', participantCount: 3, micEnabled: true, camEnabled: false, screenShareEnabled: false, joinedAt}}));

        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(bar).toHaveClass('ot-surface', 'ot-z-widget');
        expect(bar).toHaveAttribute('role', 'region');
        expect(bar).toHaveAttribute('aria-label', 'OpenTalk call');
        expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('3 participants');
        expect(screen.getByText('1:05')).toBeInTheDocument();

        expect(screen.getByRole('button', {name: 'Mute microphone'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Turn on camera'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Share screen'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Raise hand'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Minimize'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Expand view'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Leave call'})).toBeInTheDocument();

        // No native title= tooltips anywhere on the widget chrome.
        expect(bar.querySelectorAll('[title]')).toHaveLength(0);
    });

    it('draws the drag and resize handles as keyboard-accessible controls with names', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));

        const drag = screen.getByTestId('mini-bar-drag-handle');
        expect(drag).toHaveAttribute('aria-label', 'Move call widget');
        expect(drag.tagName).toBe('BUTTON');

        const resize = screen.getByTestId('mini-bar-resize-handle');
        expect(resize).toHaveAttribute('role', 'separator');
        expect(resize).toHaveAttribute('aria-orientation', 'vertical');
        expect(resize).toHaveAttribute('aria-label', 'Resize call widget');
        expect(resize).toHaveAttribute('aria-valuenow', '360');
        expect(resize).toHaveAttribute('aria-valuemin', '0');
        expect(resize).toHaveAttribute('aria-valuemax', '643');
        expect(resize).toHaveAttribute('aria-valuetext', '360 px');
        expect(resize).toHaveAttribute('tabindex', '0');
    });

    it('positions the widget by left/bottom inside the channel column, never by top or right', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(bar.style.left).toBe('329px');
        expect(bar.style.bottom).toBe('112px');
        expect(bar.style.top).toBe('');
        expect(bar.style.right).toBe('');
    });

    it('defaults to a width of at most 360px', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(parseInt(bar.style.width, 10)).toBeLessThanOrEqual(360);
        expect(bar.style.width).toBe('360px');
        expect(screen.getByTestId('controls-mic').querySelector('i')).toHaveClass('icon-16');
    });

    it('clamps a stored wide widget to the mobile channel column on mount', () => {
        setViewport(600, 460);
        localStorage.setItem('opentalk:widget-size:v10', JSON.stringify({width: 743}));
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(parseInt(bar.style.width, 10)).toBeLessThanOrEqual(568);
        expect(bar.style.width).toBe('568px');
    });

    it('clamps the widget width when the window shrinks', () => {
        localStorage.setItem('opentalk:widget-size:v10', JSON.stringify({width: 600}));
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
        expect(bar.style.width).toBe('600px');

        setViewport(600, 460);
        act(() => {
            window.dispatchEvent(new Event('resize'));
        });
        expect(bar.style.width).toBe('568px');
    });

    it('sizes the widget to the controls row minimum and follows width changes', () => {
        let rowWidth = 400;
        const scrollWidth = jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation((function(this: Element) {
            return this.classList.contains('ot-mini-bar__controls-row') ? rowWidth : 0;
        }) as unknown as () => number);
        let notifyResize = () => {};
        class FakeResizeObserver {
            constructor(callback: () => void) {
                notifyResize = callback;
            }
            observe() {}
            disconnect() {}
        }
        const stubResizeObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

        try {
            const {container} = renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
            const bar = container.querySelector('.opentalk-mini-bar') as HTMLElement;
            expect(bar.style.width).toBe('400px');

            rowWidth = 460;
            act(() => notifyResize());
            expect(bar.style.width).toBe('460px');

            // Observer callbacks run before paint; outside act, as in a browser, the new
            // width must be committed by the time the callback returns.
            const actEnvironment = globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean};
            actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
            try {
                rowWidth = 520;
                notifyResize();
                expect(bar.style.width).toBe('520px');
            } finally {
                actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
            }
        } finally {
            globalThis.ResizeObserver = stubResizeObserver;
            scrollWidth.mockRestore();
        }
    });

    it('lets arrow keys move and resize the widget and Home resets each', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;

        const drag = screen.getByTestId('mini-bar-drag-handle');
        fireEvent.keyDown(drag, {key: 'ArrowRight'});
        expect(bar.style.left).toBe('345px');
        fireEvent.keyDown(drag, {key: 'Home'});
        expect(bar.style.left).toBe('329px');

        const resize = screen.getByTestId('mini-bar-resize-handle');
        fireEvent.keyDown(resize, {key: 'ArrowRight'});
        expect(bar.style.width).toBe('376px');
        expect(resize).toHaveAttribute('aria-valuenow', '376');
        expect(resize).toHaveAttribute('aria-valuetext', '376 px');
        fireEvent.keyDown(resize, {key: 'Home'});
        expect(bar.style.width).toBe('360px');
        expect(resize).toHaveAttribute('aria-valuenow', '360');
    });

    it('lets a host shrink back below the compact threshold and reset with Home', () => {
        const scrollWidth = jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation((function(this: Element) {
            if (!this.classList.contains('ot-mini-bar__controls-row')) {
                return 0;
            }

            // Host row widths: compact 8x32 buttons, non-compact 8x40, plus divider, gaps and row padding.
            return this.querySelector('.ot-controls-bar--compact') ? 337 : 401;
        }) as unknown as () => number);
        let notifyResize = () => {};
        class FakeResizeObserver {
            constructor(callback: () => void) {
                notifyResize = callback;
            }
            observe() {}
            disconnect() {}
        }
        const notifyLayout = () => {
            act(() => notifyResize());
        };
        const stubResizeObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
        try {
            renderBar(makeStore({session: {status: 'connected', participantCount: 1, isHost: true}}));
            const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
            const resize = screen.getByTestId('mini-bar-resize-handle');
            expect(bar.style.width).toBe('360px');

            for (let i = 0; i < 8; i++) {
                fireEvent.keyDown(resize, {key: 'ArrowRight'});
                notifyLayout();
            }
            expect(parseInt(bar.style.width, 10)).toBeGreaterThanOrEqual(WIDGET_COMPACT_BELOW);
            expect(bar.style.width).toBe('488px');
            expect(bar.querySelector('.ot-controls-bar--compact')).toBeNull();

            for (let i = 0; i < 8; i++) {
                fireEvent.keyDown(resize, {key: 'ArrowLeft'});
                notifyLayout();
            }
            expect(parseInt(bar.style.width, 10)).toBeLessThan(400);
            expect(bar.style.width).toBe('360px');
            expect(bar.querySelector('.ot-controls-bar--compact')).not.toBeNull();

            fireEvent.keyDown(resize, {key: 'ArrowRight'});
            notifyLayout();
            fireEvent.keyDown(resize, {key: 'Home'});
            expect(bar.style.width).toBe('360px');
        } finally {
            globalThis.ResizeObserver = stubResizeObserver;
            scrollWidth.mockRestore();
        }
    });

    it('resets to the 360 default layout on Home from the widened host row', () => {
        const scrollWidth = jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation((function(this: Element) {
            if (!this.classList.contains('ot-mini-bar__controls-row')) {
                return 0;
            }
            return this.querySelector('.ot-controls-bar--compact') ? 337 : 401;
        }) as unknown as () => number);
        let notifyResize = () => {};
        class FakeResizeObserver {
            constructor(callback: () => void) {
                notifyResize = callback;
            }
            observe() {}
            disconnect() {}
        }
        const stubResizeObserver = globalThis.ResizeObserver;
        globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
        const notifyLayout = () => {
            act(() => notifyResize());
        };
        try {
            renderBar(makeStore({session: {status: 'connected', participantCount: 1, isHost: true}}));
            const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
            const resize = screen.getByTestId('mini-bar-resize-handle');
            expect(bar.style.width).toBe('360px');

            for (let i = 0; i < 8; i++) {
                fireEvent.keyDown(resize, {key: 'ArrowRight'});
                notifyLayout();
            }
            expect(bar.style.width).toBe('488px');
            expect(bar.querySelector('.ot-controls-bar--compact')).toBeNull();

            fireEvent.keyDown(resize, {key: 'Home'});
            notifyLayout();
            expect(bar.style.width).toBe('360px');
            expect(bar.querySelector('.ot-controls-bar--compact')).not.toBeNull();
            expect(resize).toHaveAttribute('aria-valuenow', '360');
            expect(JSON.parse(localStorage.getItem('opentalk:widget-size:v10') ?? 'null')).toEqual({width: 360});
        } finally {
            globalThis.ResizeObserver = stubResizeObserver;
            scrollWidth.mockRestore();
        }
    });

    it('settles a single fast pointer drag below the compact threshold at the compact width', () => {
        const scrollWidth = jest.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation((function(this: Element) {
            if (!this.classList.contains('ot-mini-bar__controls-row')) {
                return 0;
            }
            return this.querySelector('.ot-controls-bar--compact') ? 337 : 401;
        }) as unknown as () => number);
        const pointerEvent = (type: 'pointerdown' | 'pointermove' | 'pointerup', pageX: number, buttons: number) => {
            const ev = new MouseEvent(type, {bubbles: true, button: 0});
            Object.defineProperty(ev, 'pageX', {value: pageX, configurable: true});
            Object.defineProperty(ev, 'pageY', {value: 100, configurable: true});
            Object.defineProperty(ev, 'buttons', {value: buttons, configurable: true});
            return ev;
        };
        try {
            localStorage.setItem('opentalk:widget-size:v10', JSON.stringify({width: 488}));
            renderBar(makeStore({session: {status: 'connected', participantCount: 1, isHost: true}}));
            const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
            const resize = screen.getByTestId('mini-bar-resize-handle');
            expect(bar.style.width).toBe('488px');

            act(() => {
                resize.dispatchEvent(pointerEvent('pointerdown', 200, 1));
            });
            act(() => {
                window.dispatchEvent(pointerEvent('pointermove', 72, 1));
            });
            expect(bar.style.width).toBe('360px');

            act(() => {
                window.dispatchEvent(pointerEvent('pointerup', 72, 0));
            });
            expect(bar.style.width).toBe('360px');
            expect(bar.querySelector('.ot-controls-bar--compact')).not.toBeNull();
            expect(JSON.parse(localStorage.getItem('opentalk:widget-size:v10') ?? 'null')).toEqual({width: 360});
        } finally {
            act(() => {
                window.dispatchEvent(pointerEvent('pointerup', 72, 0));
            });
            scrollWidth.mockRestore();
        }
    });

    it('lists the widget corner geometry as CSS custom properties for stacked panels', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        const root = document.documentElement.style;
        expect(root.getPropertyValue('--ot-widget-left')).toBe('329px');
        expect(root.getPropertyValue('--ot-widget-bottom')).toBe('112px');
        expect(root.getPropertyValue('--ot-widget-width')).toBe('360px');
        expect(root.getPropertyValue('--ot-widget-gap')).toBe('8px');
    });

    it('minimized state is a labelled restore pill in the widget corner, not a bare count circle', () => {
        const store = makeStore({session: {status: 'connected', participantCount: 3, minimized: true}});
        store.dispatch = jest.fn();
        renderBar(store);

        const container = screen.getByTestId('mini-bar-restore-container');
        expect(container).toHaveClass('ot-z-widget', 'ot-surface');
        expect(container.style.left).toBe('329px');
        expect(container.style.bottom).toBe('112px');
        expect(container.style.right).toBe('');
        expect(parseInt(container.style.bottom, 10)).toBeGreaterThanOrEqual(112);

        const restore = screen.getByRole('button', {name: 'Restore OpenTalk call, 3 participants'});
        expect(restore).toHaveAttribute('data-testid', 'mini-bar-restore');
        expect(restore).toHaveTextContent('Restore OpenTalk call');
        expect(screen.getByTestId('mini-bar-restore-drag')).toHaveAttribute('aria-label', 'Move call widget');

        fireEvent.click(restore);
        expect(store.dispatch).toHaveBeenCalledWith(setMinimized(false));
    });

    it('keeps the restore pill above the composer at 600x460 without reaching Send', () => {
        setViewport(600, 460);
        renderBar(makeStore({session: {status: 'connected', participantCount: 3, minimized: true}}));
        const container = screen.getByTestId('mini-bar-restore-container');
        expect(container.style.left).toBe('24px');
        expect(container.style.bottom).toBe('112px');

        const pillTop = 460 - 112 - 40;
        const pillBottom = 460 - 112;
        const sendTop = 460 - 24 - 40;
        const sendLeft = 600 - 24 - 40;
        expect(pillBottom).toBeLessThanOrEqual(sendTop);
        expect(24).toBeLessThan(sendLeft);
        expect(pillTop).toBeGreaterThan(44);
    });

    it('shares the stored widget position with the restore pill', () => {
        localStorage.setItem('opentalk:widget-position:v3', JSON.stringify({left: 400, bottom: 200}));
        renderBar(makeStore({session: {status: 'connected', participantCount: 3, minimized: true}}));
        const container = screen.getByTestId('mini-bar-restore-container');
        expect(container.style.left).toBe('400px');
        expect(container.style.bottom).toBe('200px');
    });

    it('counts a single participant in the singular', () => {
        const {unmount} = renderBar(makeStore({session: {status: 'connected', participantCount: 1}}));
        expect(screen.getByText('1 participant')).toBeInTheDocument();
        unmount();

        renderBar(makeStore({session: {status: 'connected', participantCount: 1, minimized: true}}));
        expect(screen.getByRole('button', {name: 'Restore OpenTalk call, 1 participant'})).toBeInTheDocument();
    });

    it('uses the German copy rows and restore label', () => {
        const entities = {
            users: {currentUserId: 'me', profiles: {me: {locale: 'de'}}},
            channels: {channels: {}},
        };
        const {unmount} = renderBar(makeStore({entities, session: {status: 'waiting', participantCount: 0}}));
        expect(screen.getByTestId('mini-bar-waiting')).toHaveTextContent('Warte darauf, dass ein Moderator dich einlässt…');
        unmount();

        renderBar(makeStore({entities, session: {status: 'reconnecting', participantCount: 3}}));
        expect(screen.getByTestId('mini-bar-reconnecting')).toHaveTextContent('Verbindung wird wiederhergestellt (1/5)…');
        unmount();

        renderBar(makeStore({entities, session: {status: 'connected', participantCount: 3, minimized: true}}));
        const restore = screen.getByRole('button', {name: 'OpenTalk-Anruf wiederherstellen, 3 Teilnehmer'});
        expect(restore).toHaveTextContent('OpenTalk-Anruf wiederherstellen');
    });

    it('clicking mic, cam and screen buttons calls the controller toggles', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false}}));
        fireEvent.click(screen.getByRole('button', {name: 'Unmute microphone'}));
        fireEvent.click(screen.getByRole('button', {name: 'Turn on camera'}));
        fireEvent.click(screen.getByRole('button', {name: 'Share screen'}));
        expect(toggleMic).toHaveBeenCalled();
        expect(toggleCam).toHaveBeenCalled();
        expect(toggleScreenShare).toHaveBeenCalled();
    });

    it('clicking leave button calls leaveActiveConference for a guest', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 1, micEnabled: false, camEnabled: false, screenShareEnabled: false}}));
        fireEvent.click(screen.getByRole('button', {name: 'Leave call'}));
        expect(leaveActiveConference).toHaveBeenCalled();
    });

    it('room owner leaving a non-DM channel is offered the leave prompt', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 2, isHost: true, isRoomOwner: true, micEnabled: false, camEnabled: false, screenShareEnabled: false}}));
        fireEvent.click(screen.getByRole('button', {name: 'Leave or end call'}));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(endActiveMeeting).not.toHaveBeenCalled();
        expect(leaveActiveConference).not.toHaveBeenCalled();
    });

    it('drops a pending leave prompt when the call disappears and a new call starts', () => {
        const owner = {status: 'connected', isHost: true, isRoomOwner: true, participantCount: 2, micEnabled: false, camEnabled: false, screenShareEnabled: false};
        const {rerender} = render(
            <Provider store={makeStore({session: owner})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Leave or end call'}));
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        rerender(
            <Provider store={makeStore({session: {status: 'idle', participantCount: 0}})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        rerender(
            <Provider store={makeStore({session: owner})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('drops a pending leave prompt when the widget is minimized', () => {
        const owner = {status: 'connected', isHost: true, isRoomOwner: true, participantCount: 2, micEnabled: false, camEnabled: false, screenShareEnabled: false};
        const {rerender} = render(
            <Provider store={makeStore({session: owner})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Leave or end call'}));
        expect(screen.getByRole('dialog')).toBeInTheDocument();

        rerender(
            <Provider store={makeStore({session: {...owner, minimized: true}})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.getByTestId('mini-bar-restore-container')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        rerender(
            <Provider store={makeStore({session: owner})}>
                <MeetingMiniBar/>
            </Provider>,
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('room owner hanging up a DM call ends it outright', () => {
        renderBar(makeStore({session: {status: 'connected', channelID: 'dm-1', participantCount: 1, isHost: true, isRoomOwner: true}}));
        fireEvent.click(screen.getByRole('button', {name: 'Leave or end call'}));
        expect(endActiveMeeting).toHaveBeenCalled();
    });

    it('promoted moderator (isHost but not room owner) only leaves, no end-for-everyone', () => {
        renderBar(makeStore({session: {status: 'connected', participantCount: 2, isHost: true, isRoomOwner: false, micEnabled: false, camEnabled: false, screenShareEnabled: false}}));
        fireEvent.click(screen.getByRole('button', {name: 'Leave call'}));
        expect(leaveActiveConference).toHaveBeenCalled();
        expect(endActiveMeeting).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', {name: 'End call for everyone'})).not.toBeInTheDocument();
    });

    describe('outgoing DM/GM ring', () => {
        it('shows "Calling {name}…" with timer and controls while the callee has not joined', () => {
            const joinedAt = Date.now() - 5000;
            render(
                <Provider store={makeStore({session: {status: 'connected', channelID: 'dm-1', participantCount: 1, isRoomOwner: true, isHost: true, joinedAt, outgoingRingStartedAt: joinedAt}})}>
                    <LiveRegion/>
                    <MeetingMiniBar/>
                </Provider>,
            );
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('Calling Bob B…');
            expect(screen.getByText('0:05')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Unmute microphone'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Leave or end call'})).toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent('Calling Bob B…');
        });

        it('names every recipient in a group call', () => {
            const entities = {
                users: {currentUserId: 'me', profiles: {bob: {first_name: 'Bob', last_name: 'B'}, cleo: {first_name: 'Cleo', last_name: 'C'}}},
                channels: {currentChannelId: 'gm-1', channels: {'gm-1': {id: 'gm-1', type: 'G', display_name: 'Team'}}, membersInChannel: {'gm-1': {me: {}, bob: {}, cleo: {}}}},
            };
            renderBar(makeStore({entities, session: {status: 'connected', channelID: 'gm-1', participantCount: 1, isRoomOwner: true, joinedAt: Date.now(), outgoingRingStartedAt: Date.now()}}));
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('Calling Bob B, Cleo C…');
        });

        it('falls back to a generic calling label without recipient names', () => {
            const entities = {users: {}, channels: {channels: {'dm-x': {id: 'dm-x', type: 'D', name: 'me__?', display_name: 'Someone'}}}};
            renderBar(makeStore({entities, session: {status: 'connected', channelID: 'dm-x', participantCount: 1, isRoomOwner: true, joinedAt: Date.now(), outgoingRingStartedAt: Date.now()}}));
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('Calling…');
        });

        it('switches back to the participant count once ringing ends', () => {
            renderBar(makeStore({session: {status: 'connected', channelID: 'dm-1', participantCount: 2, joinedAt: Date.now()}}));
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('2 participants');
        });
    });

    describe('reconnecting', () => {
        it('keeps the call visible with title, timer, attempt count and a leave action', () => {
            const joinedAt = Date.now() - 125000;
            render(
                <Provider store={makeStore({session: {status: 'reconnecting', channelID: 'c1', roomID: 'r1', participantCount: 3, joinedAt, reconnectAttempt: 2}})}>
                    <LiveRegion/>
                    <MeetingMiniBar/>
                </Provider>,
            );
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('Engineering');
            expect(screen.getByText('2:05')).toBeInTheDocument();
            expect(screen.getByTestId('mini-bar-reconnecting')).toHaveTextContent('Reconnecting (2/5)…');
            expect(screen.getByRole('status')).toHaveTextContent('Reconnecting (2/5)…');
            expect(screen.getByTestId('mini-bar-resize-handle')).toBeInTheDocument();

            // Media toggles are explicitly disabled with the reconnect reason; leave stays available.
            const mic = screen.getByTestId('controls-mic');
            expect(mic).toBeDisabled();
            expect(mic).toHaveAttribute('aria-label', 'Unmute microphone. Reconnecting (2/5)…');
            expect(screen.queryByTestId('controls-expand')).not.toBeInTheDocument();

            const leave = screen.getByRole('button', {name: 'Leave call'});
            fireEvent.click(leave);
            expect(leaveActiveConference).toHaveBeenCalled();
            expect(endActiveMeeting).not.toHaveBeenCalled();
        });

        it('falls back to the OpenTalk call title without a channel name', () => {
            renderBar(makeStore({session: {status: 'reconnecting', participantCount: 1, joinedAt: Date.now()}}));
            expect(screen.getByTestId('mini-bar-title')).toHaveTextContent('OpenTalk call');
            expect(screen.getByTestId('mini-bar-reconnecting')).toHaveTextContent('Reconnecting (1/5)…');
        });
    });

    describe('tile strip fit', () => {
        function withRemoteParticipants(count: number) {
            const ids = Array.from({length: count}, (_, i) => `p${i + 1}`);
            const byId: Record<string, {id: string; displayName: string}> = {};
            for (const id of ids) {
                byId[id] = {id, displayName: `User ${id}`};
            }
            return {byId, order: ids};
        }

        it.each([
            [4, 2, '+2'],
            [5, 2, '+3'],
        ])('renders %i remote participants without horizontal overflow at the default width', (participants, expectedTiles, badgeText) => {
            const clientWidth = jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation((function(this: Element) {
                return this.classList.contains('opentalk-tile-strip') ? DEFAULT_STRIP_WIDTH : 0;
            }) as unknown as () => number);
            try {
                const participantsPayload = withRemoteParticipants(participants);
                renderBar(makeStore({
                    session: {status: 'connected', participantCount: participants + 1},
                    participants: participantsPayload,
                }));

                expect(screen.getAllByTestId(/^tile-p/)).toHaveLength(expectedTiles);
                const badge = screen.getByTestId('tile-strip-overflow');
                expect(badge.textContent).toBe(badgeText);

                const tiles = expectedTiles * TILE_WIDTH;
                const gap = expectedTiles * TILE_GAP;
                const stripWidth = tiles + gap + OVERFLOW_TILE_WIDTH;
                expect(stripWidth).toBeLessThanOrEqual(DEFAULT_STRIP_WIDTH);

                const bar = document.querySelector('.opentalk-mini-bar') as HTMLElement;
                const innerWidth = parseInt(bar.style.width, 10) - 24;
                expect(stripWidth).toBeLessThanOrEqual(innerWidth);
            } finally {
                clientWidth.mockRestore();
            }
        });
    });
});
