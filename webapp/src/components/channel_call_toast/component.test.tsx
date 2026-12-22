import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller');
jest.mock('../../client/rest');

import ChannelCallToast from './component';

import {startConferenceConnection, switchConference} from '../../conference/controller';
import {activeMeetingDismissed} from '../../store/slice_active_meetings';
import {KICKED_TOAST_SUPPRESS_MS} from '../../store/slice_session';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import {clearToastRectVars} from '../incoming_call_modal/overlay_layout';
import * as liveRegion from '../ui/live_region';

const stateKey = PLUGIN_STATE_KEY;

const mockMeeting = {
    channelID: 'ch-1',
    roomID: 'room-1',
    hostUserID: 'host-user-1',
    hostName: 'Alice',
    receivedAt: 1715000000000,
    dismissed: false,
};

interface MakeStoreOptions {
    channelID?: string;
    channelType?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    activeMeetings?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sessionOverrides?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    incomingCalls?: any;
}

function makeStore({
    channelID = 'ch-1',
    channelType = 'O',
    activeMeetings = {byChannelID: {'ch-1': mockMeeting}},
    sessionOverrides = {},
    incomingCalls = {byChannelID: {}},
}: MakeStoreOptions = {}) {
    const dispatched: unknown[] = [];
    const store = createStore(() => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {
                    u1: {username: 'tester', nickname: '', first_name: '', last_name: ''},
                },
            },
            channels: {
                currentChannelId: channelID,
                channels: {
                    [channelID]: {id: channelID, type: channelType},
                },
            },
        },
        [stateKey]: {
            session: {
                status: 'idle',
                channelID: undefined,
                ...sessionOverrides,
            },
            activeMeetings,
            incomingCalls,
        },
    }));

    const originalDispatch = store.dispatch.bind(store);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (store as any).dispatchedActions = dispatched;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    store.dispatch = (action: any) => {
        dispatched.push(action);
        return originalDispatch(action);
    };

    return store;
}

function renderToast(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <ChannelCallToast/>
        </Provider>,
    );
}

let announceSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    announceSpy = jest.spyOn(liveRegion, 'announce').mockImplementation(() => {});
    (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
    (switchConference as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => {
    announceSpy.mockRestore();
    jest.useRealTimers();
    delete window.WebappUtils;
    document.getElementById('channel_view')?.remove();
    document.getElementById('sidebar-right')?.remove();
    clearToastRectVars(document.documentElement.style);
});

describe('ChannelCallToast', () => {
    it('returns null when no active meeting in current channel', () => {
        const store = makeStore({activeMeetings: {byChannelID: {}}});
        const {container} = renderToast(store);
        expect(screen.queryByTestId('channel-call-toast')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('returns null when channel is a DM (type=D)', () => {
        const store = makeStore({channelType: 'D'});
        const {container} = renderToast(store);
        expect(screen.queryByTestId('channel-call-toast')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('returns null when channel is a Group-DM (type=G)', () => {
        const store = makeStore({channelType: 'G'});
        const {container} = renderToast(store);
        expect(screen.queryByTestId('channel-call-toast')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('returns null when user is in the meeting in the same channel', () => {
        const store = makeStore({
            sessionOverrides: {status: 'connected', channelID: 'ch-1'},
        });
        const {container} = renderToast(store);
        expect(screen.queryByTestId('channel-call-toast')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders a theme-surface status bar with the call running in a public channel', () => {
        const store = makeStore({channelType: 'O'});
        renderToast(store);

        const toast = screen.getByTestId('channel-call-toast');
        expect(toast).not.toHaveAttribute('role');
        expect(toast).toHaveClass('ot-channel-toast', 'ot-surface');
        expect(toast).toHaveTextContent('OpenTalk call running · started by Alice');
        expect(toast.querySelector('i.icon-phone-in-talk')).not.toBeNull();
        expect(screen.getByText('OpenTalk call running · started by')).toHaveClass('ot-channel-toast__prefix');
        expect(screen.getByText('Alice')).toHaveClass('ot-channel-toast__host');
        expect(screen.getByText('Join')).toHaveClass('btn', 'btn-primary', 'btn-xs');
        expect(screen.getByText('Join')).not.toHaveClass('ot-channel-toast__join--blocked');
        const dismiss = screen.getByLabelText('Dismiss');
        expect(dismiss).toHaveClass('btn', 'btn-icon', 'btn-xs');
        expect(announceSpy).toHaveBeenCalledWith('OpenTalk call running · started by Alice');
    });

    it('announces through the live region only while the toast is shown', () => {
        const hidden = renderToast(makeStore({channelType: 'D'}));
        expect(announceSpy).not.toHaveBeenCalled();
        hidden.unmount();

        renderToast(makeStore({channelType: 'O'}));
        expect(announceSpy).toHaveBeenCalledTimes(1);
        expect(announceSpy).toHaveBeenCalledWith('OpenTalk call running · started by Alice');
    });

    it('limits the hosted toast to the visible channel column so it stays clear of an open RHS', () => {
        const view = document.createElement('div');
        view.id = 'channel_view';
        view.getBoundingClientRect = () => ({left: 329, width: 651, right: 980, top: 0, bottom: 700, height: 700, x: 329, y: 0, toJSON: () => ({})});
        const rhs = document.createElement('div');
        rhs.id = 'sidebar-right';
        rhs.getBoundingClientRect = () => ({left: 580, width: 400, right: 980, top: 0, bottom: 700, height: 700, x: 580, y: 0, toJSON: () => ({})});
        document.body.append(view, rhs);

        renderToast(makeStore({channelType: 'O'}));

        expect(screen.getByTestId('channel-call-toast')).toHaveStyle({maxWidth: '221px'});
    });

    it('does not widen the hosted toast past the visible channel column when the overlay RHS leaves a sliver', () => {
        const view = document.createElement('div');
        view.id = 'channel_view';
        view.getBoundingClientRect = () => ({left: 240, width: 800, right: 1040, top: 0, bottom: 700, height: 700, x: 240, y: 0, toJSON: () => ({})});
        const rhs = document.createElement('div');
        rhs.id = 'sidebar-right';
        rhs.getBoundingClientRect = () => ({left: 300, width: 500, right: 800, top: 0, bottom: 700, height: 700, x: 300, y: 0, toJSON: () => ({})});
        document.body.append(view, rhs);

        renderToast(makeStore({channelType: 'O'}));

        expect(screen.getByTestId('channel-call-toast')).toHaveStyle({maxWidth: '30px'});
    });

    it('renders banner when active meeting exists in a private channel', () => {
        const store = makeStore({channelType: 'P'});
        renderToast(store);
        expect(screen.getByTestId('channel-call-toast')).toBeInTheDocument();
    });

    it('renders nothing when meeting is dismissed locally', () => {
        const store = makeStore({
            activeMeetings: {byChannelID: {'ch-1': {...mockMeeting, dismissed: true}}},
        });
        const {container} = renderToast(store);
        expect(screen.queryByTestId('channel-call-toast')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders the inline fallback bar inside the notice column', () => {
        const store = makeStore({channelType: 'O'});
        render(
            <Provider store={store}>
                <ChannelCallToast inline={true}/>
            </Provider>,
        );
        expect(screen.getByTestId('channel-call-toast')).toHaveClass('ot-channel-toast', 'ot-channel-toast--inline');
    });

    it('publishes the hosted toast box for overlay placement and clears it on unmount', () => {
        const rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            left: 344,
            right: 565,
            top: 118,
            bottom: 150,
            width: 221,
            height: 32,
            x: 344,
            y: 118,
            toJSON: () => ({}),
        } as DOMRect);
        try {
            const {unmount} = renderToast(makeStore({channelType: 'O'}));
            const style = document.documentElement.style;
            expect(style.getPropertyValue('--ot-toast-left')).toBe('344px');
            expect(style.getPropertyValue('--ot-toast-right')).toBe('565px');
            expect(style.getPropertyValue('--ot-toast-top')).toBe('118px');
            expect(style.getPropertyValue('--ot-toast-bottom')).toBe('150px');

            unmount();
            expect(style.getPropertyValue('--ot-toast-top')).toBe('');
            expect(style.getPropertyValue('--ot-toast-bottom')).toBe('');
        } finally {
            rectSpy.mockRestore();
        }
    });

    it('does not publish the inline fallback toast box', () => {
        const rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            right: 600,
            top: 52,
            bottom: 84,
            width: 600,
            height: 32,
            x: 0,
            y: 52,
            toJSON: () => ({}),
        } as DOMRect);
        try {
            render(
                <Provider store={makeStore({channelType: 'O'})}>
                    <ChannelCallToast inline={true}/>
                </Provider>,
            );
            expect(document.documentElement.style.getPropertyValue('--ot-toast-top')).toBe('');
        } finally {
            rectSpy.mockRestore();
        }
    });

    it('click Join calls startConferenceConnection with (roomID, channelID, displayName, store)', async () => {
        const store = makeStore({channelType: 'O'});
        renderToast(store);

        await act(async () => {
            fireEvent.click(screen.getByText('Join'));
        });

        expect(startConferenceConnection).toHaveBeenCalledWith(
            'room-1',
            'ch-1',
            'tester',
            expect.any(Object),
        );
    });

    it('offers a switch while the user is in a call in another channel, and switches through the controller', async () => {
        const store = makeStore({channelType: 'O', sessionOverrides: {status: 'connected', channelID: 'ch-other'}});
        renderToast(store);

        const join = screen.getByText('Switch');
        fireEvent.focus(join);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Leave the current call and join this one');

        await act(async () => {
            fireEvent.click(join);
        });

        expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
        expect(startConferenceConnection).not.toHaveBeenCalled();
    });

    it('ignores a second click while the join runs', async () => {
        let finish!: () => void;
        (startConferenceConnection as jest.Mock).mockReturnValueOnce(new Promise<void>((resolve) => {
            finish = resolve;
        }));
        renderToast(makeStore({channelType: 'O'}));

        fireEvent.click(screen.getByText('Join'));
        fireEvent.click(screen.getByText('Join'));
        expect(startConferenceConnection).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Join')).toBeDisabled();

        await act(async () => {
            finish();
        });
        expect(screen.getByText('Join')).toBeEnabled();
    });

    it('dismiss button dispatches activeMeetingDismissed and dismisses through a tooltip', () => {
        const store = makeStore({channelType: 'O'});
        const {container} = renderToast(store);

        const dismiss = screen.getByLabelText('Dismiss');
        expect(dismiss.querySelector('i')).toHaveClass('icon', 'icon-close', 'icon--no-spacing');
        expect(container.querySelectorAll('[title]')).toHaveLength(0);

        fireEvent.focus(dismiss);
        expect(screen.getByRole('tooltip')).toHaveTextContent('Dismiss');

        fireEvent.click(dismiss);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        const expectedAction = activeMeetingDismissed({channelID: 'ch-1'});
        expect(dispatched).toEqual(
            expect.arrayContaining([
                expect.objectContaining(expectedAction),
            ]),
        );
    });

    it('stays hidden while a dropped call is rejoining', () => {
        renderToast(makeStore({sessionOverrides: {status: 'idle', reconnectAttempt: 1}}));
        expect(screen.queryByTestId('channel-call-toast')).toBeNull();
    });

    it('stays hidden while the rejoin session is held in reconnecting before the first attempt', () => {
        renderToast(makeStore({sessionOverrides: {status: 'reconnecting', reconnectAttempt: 0}}));
        expect(screen.queryByTestId('channel-call-toast')).toBeNull();
    });

    it('hides the toast after a kick until the suppression window ends', () => {
        jest.useFakeTimers();
        jest.setSystemTime(1_000_000);
        renderToast(makeStore({sessionOverrides: {kickedFrom: {channelID: 'ch-1', roomID: 'room-1', at: 999_000}}}));
        expect(screen.queryByTestId('channel-call-toast')).toBeNull();

        act(() => {
            jest.advanceTimersByTime(KICKED_TOAST_SUPPRESS_MS - 1000);
        });
        expect(screen.getByTestId('channel-call-toast')).toHaveTextContent('Waiting room');
    });

    it('shows waiting-room wording after the kick window when the toast is mounted late', () => {
        const kickedFrom = {channelID: 'ch-1', roomID: 'room-1', at: Date.now() - KICKED_TOAST_SUPPRESS_MS - 1};
        renderToast(makeStore({sessionOverrides: {kickedFrom}}));

        const toast = screen.getByTestId('channel-call-toast');
        expect(toast).toHaveTextContent('OpenTalk call running · started by Alice · Waiting room');
        fireEvent.focus(screen.getByText('Join'));
        expect(screen.getByRole('tooltip')).toHaveTextContent('You will wait in the waiting room until a moderator lets you in');
    });

    it('ignores a kick for another room in the same channel', () => {
        renderToast(makeStore({sessionOverrides: {kickedFrom: {channelID: 'ch-1', roomID: 'room-old', at: Date.now()}}}));
        const toast = screen.getByTestId('channel-call-toast');
        expect(toast).not.toHaveTextContent('Waiting room');
    });

    it('blocks joining from a popout window, where no call controls are mounted', () => {
        window.WebappUtils = {popouts: {isPopoutWindow: () => true}};
        const store = makeStore({channelType: 'O'});
        renderToast(store);

        const join = screen.getByText('Join');
        expect(join).toHaveAttribute('aria-disabled', 'true');
        expect(join).toHaveClass('ot-channel-toast__join--blocked');
        fireEvent.focus(join);
        expect(screen.getByRole('tooltip')).toHaveTextContent('OpenTalk calls are only available in the main window.');
        fireEvent.click(join);
        expect(startConferenceConnection).not.toHaveBeenCalled();
        expect(switchConference).not.toHaveBeenCalled();
    });

    describe('under a ring prompt', () => {
        const ring = {channelID: 'dm-1', roomID: 'room-dm', hostUserID: 'bob', hostName: 'Bob', receivedAt: Date.now(), dismissed: false};

        it('stays hidden while the idle ring prompt is up', () => {
            renderToast(makeStore({incomingCalls: {byChannelID: {'dm-1': ring}}}));
            expect(screen.queryByTestId('channel-call-toast')).toBeNull();
        });

        it('stays hidden while the switch prompt is up', () => {
            renderToast(makeStore({sessionOverrides: {status: 'connected', channelID: 'ch-other'}, incomingCalls: {byChannelID: {'dm-1': ring}}}));
            expect(screen.queryByTestId('channel-call-toast')).toBeNull();
        });

        it('shows while the accepted ring is connecting, which shows no prompt', () => {
            renderToast(makeStore({sessionOverrides: {status: 'connecting', channelID: 'dm-1'}, incomingCalls: {byChannelID: {'dm-1': ring}}}));
            expect(screen.getByTestId('channel-call-toast')).toBeInTheDocument();
        });

        it('shows again once the ring is declined', () => {
            renderToast(makeStore({incomingCalls: {byChannelID: {'dm-1': {...ring, dismissed: true}}}}));
            expect(screen.getByTestId('channel-call-toast')).toBeInTheDocument();
        });
    });

    it('stays off the expanded call view', () => {
        renderToast(makeStore({channelID: 'ch-1', sessionOverrides: {status: 'connected', channelID: 'ch-0', expanded: true}}));
        expect(screen.queryByTestId('channel-call-toast')).toBeNull();
    });
});
