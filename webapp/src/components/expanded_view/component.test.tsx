import {act, render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import ExpandedView, {darkBackgroundFromSidebar} from './component';

import {lowerAllHands, resetHand, leaveActiveConference, endActiveMeeting, toggleMic} from '../../conference/controller';
import * as trackRegistry from '../../conference/livekit/track_registry';
import {setExpanded} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {announce} from '../ui/live_region';

jest.mock('../../conference/controller', () => ({
    leaveActiveConference: jest.fn().mockResolvedValue(undefined),
    endActiveMeeting: jest.fn().mockResolvedValue(undefined),
    toggleMic: jest.fn().mockResolvedValue(undefined),
    toggleCam: jest.fn().mockResolvedValue(undefined),
    toggleScreenShare: jest.fn().mockResolvedValue(undefined),
    raiseLocalHand: jest.fn(),
    lowerLocalHand: jest.fn(),
    resetHand: jest.fn(),
    lowerAllHands: jest.fn(),
}));

jest.mock('../ui/live_region', () => ({
    announce: jest.fn(),
}));

jest.mock('../../conference/livekit/track_registry', () => {
    const {makeTrackRegistryMock} = require('../../test/track_registry_mock');
    return makeTrackRegistryMock((id: string) => ({attach: jest.fn(), detach: jest.fn(), sid: id}));
});

const stateKey = PLUGIN_STATE_KEY;

const STORAGE_KEY = 'opentalk:layout-mode:v1';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(session: any = {}, extra: any = {}) {
    return createStore(() => ({
        [stateKey]: {
            session: {
                status: 'idle',
                expanded: false,
                joinedAt: undefined,
                participantCount: 0,
                micEnabled: false,
                camEnabled: false,
                screenShareEnabled: false,
                isHost: false,
                ...session,
            },
            participants: {byId: {}, order: [], ...extra.participants},
            tracks: {perParticipant: {}, activeSpeakers: [], ...extra.tracks},
        },
    }));
}

interface ExpandedOverrides {
    expanded?: boolean;
    order?: string[];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    byId?: Record<string, any>;
}

function renderExpanded(overrides: ExpandedOverrides) {
    const store = makeStore(
        {expanded: overrides.expanded ?? true, status: 'connected'},
        {participants: {byId: overrides.byId ?? {}, order: overrides.order ?? []}},
    );
    store.dispatch = jest.fn();

    render(
        <Provider store={store}>
            <ExpandedView/>
        </Provider>,
    );

    return store;
}

const originalWidth = window.innerWidth;

function setViewportWidth(width: number): void {
    Object.defineProperty(window, 'innerWidth', {configurable: true, writable: true, value: width});
    act(() => {
        window.dispatchEvent(new Event('resize'));
    });
}

beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty('--sidebar-bg');
    setViewportWidth(originalWidth);
    (announce as jest.Mock).mockClear();
    (trackRegistry.get as jest.Mock).mockImplementation((id: string) => ({
        attach: jest.fn(),
        detach: jest.fn(),
        sid: id,
    }));
});

afterEach(() => {
    document.documentElement.style.removeProperty('--sidebar-bg');
    setViewportWidth(originalWidth);
});

describe('ExpandedView', () => {
    it('renders nothing when session.expanded === false (for any status)', () => {
        const store = makeStore({expanded: false, status: 'connected'});
        const {container} = render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.queryByTestId('expanded-view')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders nothing when expanded=true but status !== connected', () => {
        const store = makeStore({expanded: true, status: 'connecting'});
        const {container} = render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.queryByTestId('expanded-view')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders nothing when expanded=true and status=idle', () => {
        const store = makeStore({expanded: true, status: 'idle'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.queryByTestId('expanded-view')).not.toBeInTheDocument();
    });

    it('renders the overlay when expanded=true and status=connected', () => {
        const store = makeStore({expanded: true, status: 'connected', joinedAt: Date.now()});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByTestId('expanded-view')).toBeInTheDocument();
        expect(screen.getByTestId('expanded-view')).toHaveClass('ot-z-expanded');
    });

    it('renders the OpenTalk call label in the header', () => {
        const store = makeStore({expanded: true, status: 'connected'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByText('OpenTalk call')).toBeInTheDocument();
    });

    it('is a modal dialog labelled by the header title and focuses itself on open', () => {
        renderExpanded({});
        const dialog = screen.getByRole('dialog', {name: 'OpenTalk call'});
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        const labeledBy = dialog.getAttribute('aria-labelledby');
        expect(labeledBy).toBeTruthy();
        expect(document.getElementById(labeledBy!)).toHaveTextContent('OpenTalk call');
        expect(document.activeElement).toBe(dialog);
    });

    it('traps Tab and Shift+Tab inside the dialog', () => {
        renderExpanded({});
        const dialog = screen.getByTestId('expanded-view');
        const first = screen.getByTestId('layout-switcher-speaker');
        const last = screen.getByTestId('controls-leave');

        expect(document.activeElement).toBe(dialog);
        fireEvent.keyDown(dialog, {key: 'Tab'});
        expect(document.activeElement).toBe(first);

        fireEvent.keyDown(first, {key: 'Tab', shiftKey: true});
        expect(document.activeElement).toBe(last);

        fireEvent.keyDown(last, {key: 'Tab'});
        expect(document.activeElement).toBe(first);
    });

    it('restores focus to the mini-bar expand button when it closes', () => {
        const active = makeStore({expanded: true, status: 'connected'});
        const collapsed = makeStore({expanded: false, status: 'connected'});
        const {rerender} = render(
            <Provider store={active}>
                <ExpandedView/>
                <button data-testid='controls-expand'>{'Expand'}</button>
            </Provider>,
        );
        expect(document.activeElement).toBe(screen.getByTestId('expanded-view'));

        rerender(
            <Provider store={collapsed}>
                <ExpandedView/>
                <button data-testid='controls-expand'>{'Expand'}</button>
            </Provider>,
        );
        expect(document.activeElement).toBe(screen.getByTestId('controls-expand'));
    });

    it('applies the dark surface on an inner element so the menu portal keeps theme tokens', () => {
        document.documentElement.style.setProperty('--sidebar-bg', '#1e325c');
        renderExpanded({});
        const root = screen.getByTestId('expanded-view');
        expect(root).not.toHaveClass('ot-dark-surface');
        expect(root).not.toHaveClass('ot-root');

        const surface = root.querySelector('.ot-dark-surface') as HTMLElement;
        expect(surface).not.toBeNull();
        expect(surface.style.getPropertyValue('--ot-dark-bg')).toBe(darkBackgroundFromSidebar('#1e325c'));
        expect(surface).toHaveClass('ot-expanded-view__surface');
    });

    it('falls back to #0c1018 when the theme has no sidebar colour', () => {
        renderExpanded({});
        const surface = screen.getByTestId('expanded-view').querySelector('.ot-dark-surface') as HTMLElement;
        expect(surface.style.getPropertyValue('--ot-dark-bg')).toBe('#0c1018');
        expect(darkBackgroundFromSidebar('not-a-colour')).toBe('#0c1018');
        expect(darkBackgroundFromSidebar('')).toBe('#0c1018');
    });

    it('derives the dark background from the sidebar colour at 16% lightness', () => {
        expect(darkBackgroundFromSidebar('#1e325c')).toBe('#14213e');
        expect(darkBackgroundFromSidebar('#f4f4f6')).toBe('#25252d');
        expect(darkBackgroundFromSidebar('rgb(32, 34, 40)')).toBe('#24272d');
    });

    it('follows a live theme change while open', async () => {
        document.documentElement.style.setProperty('--sidebar-bg', '#1e325c');
        renderExpanded({});
        const surface = screen.getByTestId('expanded-view').querySelector('.ot-dark-surface') as HTMLElement;

        await act(async () => {
            document.documentElement.style.setProperty('--sidebar-bg', '#f4f4f6');
            await Promise.resolve();
        });
        expect(surface.style.getPropertyValue('--ot-dark-bg')).toBe('#25252d');
    });

    it('default layout mode (speaker) renders SpeakerLayout', () => {
        // No localStorage entry → default is 'speaker'
        const store = makeStore({expanded: true, status: 'connected'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByTestId('expanded-view')).toBeInTheDocument();
        expect(screen.getByTestId('speaker-layout-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('grid-layout')).not.toBeInTheDocument();
        expect(screen.queryByTestId('grid-layout-empty')).not.toBeInTheDocument();
    });

    it('localStorage grid → renders GridLayout', () => {
        localStorage.setItem(STORAGE_KEY, 'grid');
        const store = makeStore({expanded: true, status: 'connected'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByTestId('expanded-view')).toBeInTheDocument();

        // GridLayout with no participants shows grid-layout-empty
        expect(screen.getByTestId('grid-layout-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('speaker-layout')).not.toBeInTheDocument();
        expect(screen.queryByTestId('speaker-layout-empty')).not.toBeInTheDocument();
    });

    it('localStorage screen-focus → renders ScreenFocusLayout (fallback to grid when no screen share)', () => {
        localStorage.setItem(STORAGE_KEY, 'screen-focus');
        const store = makeStore({expanded: true, status: 'connected'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByTestId('expanded-view')).toBeInTheDocument();

        // No screen share active → ScreenFocusLayout falls back to GridLayout
        // Either screen-focus-layout or grid-layout-empty is acceptable
        const screenFocus = screen.queryByTestId('screen-focus-layout');
        const gridLayout = screen.queryByTestId('grid-layout');
        const gridEmpty = screen.queryByTestId('grid-layout-empty');
        expect(screenFocus !== null || gridLayout !== null || gridEmpty !== null).toBe(true);
    });

    it('renders the LayoutSwitcher in the header', () => {
        const store = makeStore({expanded: true, status: 'connected'});
        render(
            <Provider store={store}>
                <ExpandedView/>
            </Provider>,
        );
        expect(screen.getByTestId('layout-switcher-speaker')).toBeInTheDocument();
        expect(screen.getByTestId('layout-switcher-grid')).toBeInTheDocument();
        expect(screen.getByTestId('layout-switcher-screen-focus')).toBeInTheDocument();
    });

    describe('raised-hand queue strip', () => {
        const raisedParticipants = {
            byId: {
                p1: {id: 'p1', displayName: 'Alice', handRaised: true},
                p2: {id: 'p2', displayName: 'Bob', handRaised: true},
            },
            order: ['p1', 'p2'],
        };

        beforeEach(() => {
            (resetHand as jest.Mock).mockClear();
        });

        it('renders one chip per raised participant with a labelled heading and icon', () => {
            const store = makeStore({expanded: true, status: 'connected'}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(screen.getByTestId('raised-hand-chip-p1')).toBeInTheDocument();
            expect(screen.getByTestId('raised-hand-chip-p2')).toBeInTheDocument();
            expect(screen.getByRole('heading', {level: 2, name: 'Raised hands'})).toBeInTheDocument();
            const queueIcon = screen.getByTestId('raised-hands-icon');
            expect(queueIcon).toHaveAttribute('aria-hidden', 'true');
            expect(queueIcon.querySelector('i')).toHaveClass('icon', 'icon-hand-right');
            expect(queueIcon.querySelector('i')).toHaveAttribute('aria-hidden', 'true');
        });

        it('truncates chip labels and caps the strip to a scrolling single row', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            const chip = screen.getByTestId('raised-hand-chip-p1');
            expect(chip.querySelector('.ot-hand-queue__chip-label')).toHaveTextContent('Alice');
            expect(chip).toHaveClass('ot-hand-queue__chip');
            expect(screen.getByTestId('raised-hands-lower-all')).toHaveClass('ot-hand-queue__lower-all');
        });

        it('host chips are clickable and name the person whose hand they lower', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            const chip = screen.getByRole('button', {name: 'Lower Alice\'s hand'});
            expect(chip).toHaveTextContent('Alice');
            fireEvent.click(chip);
            expect(resetHand).toHaveBeenCalledWith('p1');
            expect(resetHand).not.toHaveBeenCalledWith('p2');
        });

        it('non-host chips are read-only and do not call resetHand on click', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: false}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            const chip = screen.getByTestId('raised-hand-chip-p1');
            expect(chip.tagName).not.toBe('BUTTON');
            fireEvent.click(chip);
            expect(resetHand).not.toHaveBeenCalled();
        });

        it('offers hosts one action to lower every hand', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByTestId('raised-hands-lower-all'));
            expect(lowerAllHands).toHaveBeenCalledTimes(1);
        });

        it('shows no lower-all action to participants', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: false}, {participants: raisedParticipants});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(screen.queryByTestId('raised-hands-lower-all')).not.toBeInTheDocument();
        });
    });

    describe('live announcements', () => {
        it('announces joins, raised hands and leaves without announcing the initial state', () => {
            const initial = makeStore(
                {expanded: true, status: 'connected'},
                {participants: {byId: {p1: {id: 'p1', displayName: 'Alice'}}, order: ['p1']}},
            );
            const {rerender} = render(
                <Provider store={initial}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(announce).not.toHaveBeenCalled();

            const joined = makeStore(
                {expanded: true, status: 'connected'},
                {participants: {byId: {p1: {id: 'p1', displayName: 'Alice'}, p2: {id: 'p2', displayName: 'Bob', handRaised: true}}, order: ['p1', 'p2']}},
            );
            rerender(
                <Provider store={joined}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(announce).toHaveBeenLastCalledWith('Bob joined the call Bob raised their hand');

            const left = makeStore(
                {expanded: true, status: 'connected'},
                {participants: {byId: {p1: {id: 'p1', displayName: 'Alice'}}, order: ['p1']}},
            );
            rerender(
                <Provider store={left}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(announce).toHaveBeenLastCalledWith('Bob left the call');
        });
    });

    describe('keyboard shortcuts and participant panel', () => {
        beforeEach(() => {
            (toggleMic as jest.Mock).mockClear();
        });

        it('collapses on Escape', () => {
            const store = renderExpanded({});
            fireEvent.keyDown(window, {key: 'Escape'});
            expect(store.dispatch).toHaveBeenCalledWith(setExpanded(false));
        });

        it('collapses through the Minimize button', () => {
            const store = renderExpanded({});
            fireEvent.click(screen.getByRole('button', {name: 'Exit expanded view'}));
            expect(store.dispatch).toHaveBeenCalledWith(setExpanded(false));
        });

        it('closes an open leave prompt on Escape instead of collapsing', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true, isRoomOwner: true});
            store.dispatch = jest.fn();
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByRole('button', {name: /Leave or end call/}));
            expect(screen.getByRole('button', {name: 'End call for everyone'})).toBeInTheDocument();

            fireEvent.keyDown(window, {key: 'Escape'});
            expect(screen.queryByRole('button', {name: 'End call for everyone'})).toBeNull();
            expect(store.dispatch).not.toHaveBeenCalledWith(setExpanded(false));
        });

        it('closes an open participant menu on Escape without collapsing', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'false');
            const store = makeStore(
                {expanded: true, status: 'connected', isHost: true, localParticipantId: 'me'},
                {participants: {byId: {me: {id: 'me', displayName: 'Me'}, p1: {id: 'p1', displayName: 'Anna'}}, order: ['me', 'p1']}},
            );
            store.dispatch = jest.fn();
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByTestId('participant-menu-trigger-p1'));
            expect(screen.getByTestId('participant-menu-mute-p1')).toBeInTheDocument();

            fireEvent.keyDown(window, {key: 'Escape'});

            expect(screen.queryByTestId('participant-menu-mute-p1')).toBeNull();
            expect(store.dispatch).not.toHaveBeenCalledWith(setExpanded(false));
        });

        it('toggles the microphone on Ctrl/Cmd+Shift+Space', () => {
            renderExpanded({});
            fireEvent.keyDown(window, {key: ' ', ctrlKey: true, shiftKey: true});
            expect(toggleMic).toHaveBeenCalled();
        });

        it('ignores bare single-key shortcuts', () => {
            renderExpanded({});
            fireEvent.keyDown(window, {key: 'm'});
            fireEvent.keyDown(window, {key: '2'});
            expect(toggleMic).not.toHaveBeenCalled();
            expect(screen.queryByTestId('grid-layout')).not.toBeInTheDocument();
        });

        it('switches to the grid layout on Ctrl/Cmd+2', () => {
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            fireEvent.keyDown(window, {key: '2', ctrlKey: true});
            expect(screen.getByTestId('grid-layout')).toBeInTheDocument();
        });

        it('shows shortcut hints in the control tooltips', () => {
            renderExpanded({});
            fireEvent.focus(screen.getByTestId('controls-mic'));
            const tooltip = screen.getByRole('tooltip');
            expect(tooltip).toHaveTextContent('Ctrl');
            expect(tooltip).toHaveTextContent('Shift');
            expect(tooltip).toHaveTextContent('Space');
        });

        it('omits shortcut hints from control tooltips when shortcuts are disabled', () => {
            localStorage.setItem('opentalk:call-shortcuts:v1', 'false');
            renderExpanded({});
            fireEvent.focus(screen.getByTestId('controls-mic'));
            const tooltip = screen.getByRole('tooltip');
            expect(tooltip).toHaveTextContent('Unmute microphone');
            expect(tooltip.querySelector('.ot-tooltip__shortcut')).toBeNull();
        });

        it('renders the participant panel when it is open', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'true');
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            expect(screen.getAllByTestId(/^participant-row-/)).toHaveLength(1);
        });

        it('hides the panel when it is closed', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'false');
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            expect(screen.queryByTestId('participant-row-p1')).toBeNull();
        });

        it('binds no shortcuts while collapsed', () => {
            renderExpanded({expanded: false});
            fireEvent.keyDown(window, {key: ' ', ctrlKey: true, shiftKey: true});
            expect(toggleMic).not.toHaveBeenCalled();
        });

        it('closes the panel through the header toggle', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'true');
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            expect(screen.getByTestId('participant-panel')).toBeInTheDocument();

            fireEvent.click(screen.getByTestId('expanded-header-panel-toggle'));
            expect(screen.queryByTestId('participant-panel')).toBeNull();
            expect(localStorage.getItem('opentalk:panel-open:v1')).toBe('false');
        });

        it('opens the panel as an overlay drawer below the narrow breakpoint without overwriting the preference', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'true');
            setViewportWidth(600);
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            expect(screen.queryByTestId('participant-panel')).toBeNull();

            fireEvent.click(screen.getByTestId('expanded-header-panel-toggle'));
            const panel = screen.getByTestId('participant-panel');
            expect(panel).toHaveClass('ot-participant-panel', 'ot-participant-panel--drawer');
            expect(screen.getByTestId('expanded-header-panel-toggle')).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByTestId('expanded-header-panel-toggle')).toHaveAttribute('aria-controls', 'participant-panel');
            expect(localStorage.getItem('opentalk:panel-open:v1')).toBe('true');
        });

        it('shows the panel inline on a wide viewport', () => {
            localStorage.setItem('opentalk:panel-open:v1', 'true');
            renderExpanded({order: ['p1'], byId: {p1: {id: 'p1', displayName: 'Anna'}}});
            const panel = screen.getByTestId('participant-panel');
            expect(panel).not.toHaveClass('ot-participant-panel--drawer');
        });

        it('requests fullscreen on the overlay through the header toggle', () => {
            const requestFullscreen = jest.fn();

            // jsdom implements no fullscreen API at all.
            (HTMLElement.prototype as unknown as {requestFullscreen: unknown}).requestFullscreen = requestFullscreen;

            renderExpanded({});
            fireEvent.click(screen.getByTestId('expanded-header-fullscreen-toggle'));
            expect(requestFullscreen).toHaveBeenCalled();
            expect(requestFullscreen.mock.instances[0]).toBe(screen.getByTestId('expanded-view'));

            delete (HTMLElement.prototype as unknown as {requestFullscreen?: unknown}).requestFullscreen;
        });
    });

    describe('fullscreen portal targets', () => {
        function setFullscreenElement(el: Element | null) {
            Object.defineProperty(document, 'fullscreenElement', {configurable: true, writable: true, value: el});
            act(() => {
                document.dispatchEvent(new Event('fullscreenchange'));
            });
        }

        afterEach(() => setFullscreenElement(null));

        function renderAsHost() {
            localStorage.setItem('opentalk:panel-open:v1', 'false');
            localStorage.setItem(STORAGE_KEY, 'grid');
            const store = makeStore(
                {expanded: true, status: 'connected', isHost: true, isRoomOwner: true, localParticipantId: 'me'},
                {participants: {byId: {p1: {id: 'p1', displayName: 'Anna'}}, order: ['p1']}},
            );
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            return screen.getByTestId('expanded-view');
        }

        it('mounts the leave prompt inside the fullscreen element', () => {
            const overlay = renderAsHost();
            setFullscreenElement(overlay);
            fireEvent.click(screen.getByRole('button', {name: /Leave or end call/}));
            expect(overlay).toContainElement(screen.getByRole('button', {name: 'End call for everyone'}));
        });

        it('mounts the leave prompt outside the overlay when not in fullscreen', () => {
            const overlay = renderAsHost();
            fireEvent.click(screen.getByRole('button', {name: /Leave or end call/}));
            expect(overlay).not.toContainElement(screen.getByRole('button', {name: 'End call for everyone'}));
        });

        it('mounts the moderation menu inside the fullscreen element', () => {
            const overlay = renderAsHost();
            setFullscreenElement(overlay);
            fireEvent.click(screen.getByTestId('participant-menu-trigger-p1'));
            expect(overlay).toContainElement(screen.getByTestId('participant-menu-mute-p1'));
        });

        it('mounts the moderation menu outside the overlay when not in fullscreen', () => {
            const overlay = renderAsHost();
            fireEvent.click(screen.getByTestId('participant-menu-trigger-p1'));
            expect(overlay).not.toContainElement(screen.getByTestId('participant-menu-mute-p1'));
        });
    });

    describe('leave prompt lifecycle', () => {
        it('drops a pending leave prompt when the meeting ends from outside', () => {
            const owner = {expanded: true, status: 'connected', isHost: true, isRoomOwner: true};
            const {rerender} = render(
                <Provider store={makeStore(owner)}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByRole('button', {name: /Leave or end call/}));
            expect(screen.getByRole('button', {name: 'End call for everyone'})).toBeInTheDocument();

            rerender(
                <Provider store={makeStore({...owner, status: 'idle'})}>
                    <ExpandedView/>
                </Provider>,
            );
            rerender(
                <Provider store={makeStore(owner)}>
                    <ExpandedView/>
                </Provider>,
            );
            expect(screen.queryByRole('button', {name: 'End call for everyone'})).toBeNull();
        });
    });

    describe('end-for-everyone gating', () => {
        beforeEach(() => {
            (leaveActiveConference as jest.Mock).mockClear();
            (endActiveMeeting as jest.Mock).mockClear();
        });

        it('room owner leaving a non-DM channel is offered "End call for everyone"', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true, isRoomOwner: true});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByRole('button', {name: /Leave or end call/}));
            fireEvent.click(screen.getByRole('button', {name: 'End call for everyone'}));
            expect(endActiveMeeting).toHaveBeenCalled();
        });

        it('promoted moderator (isHost but not room owner) only leaves, no end-for-everyone', () => {
            const store = makeStore({expanded: true, status: 'connected', isHost: true, isRoomOwner: false});
            render(
                <Provider store={store}>
                    <ExpandedView/>
                </Provider>,
            );
            fireEvent.click(screen.getByRole('button', {name: /Leave/}));
            expect(leaveActiveConference).toHaveBeenCalled();
            expect(endActiveMeeting).not.toHaveBeenCalled();
            expect(screen.queryByRole('button', {name: 'End call for everyone'})).not.toBeInTheDocument();
        });
    });
});
