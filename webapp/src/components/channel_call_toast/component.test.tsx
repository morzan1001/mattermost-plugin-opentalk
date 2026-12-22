import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller');
jest.mock('../../client/rest');

import ChannelCallToast from './component';

import {startConferenceConnection, switchConference} from '../../conference/controller';
import {activeMeetingDismissed} from '../../store/slice_active_meetings';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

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

beforeEach(() => {
    jest.clearAllMocks();
    (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
    (switchConference as jest.Mock).mockResolvedValue(undefined);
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

    it('renders banner when active meeting exists in a public channel', () => {
        const store = makeStore({channelType: 'O'});
        renderToast(store);
        expect(screen.getByTestId('channel-call-toast')).toBeInTheDocument();
        expect(screen.getByText('Meeting running · started by Alice')).toBeInTheDocument();
        expect(screen.getByText('Join')).toBeInTheDocument();
        expect(screen.getByLabelText('Dismiss notification')).toBeInTheDocument();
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

        await act(async () => {
            fireEvent.click(screen.getByText('Switch'));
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

    it('dismiss button dispatches activeMeetingDismissed', () => {
        const store = makeStore({channelType: 'O'});
        renderToast(store);

        const dismiss = screen.getByLabelText('Dismiss notification');
        expect(dismiss.querySelector('i')).toHaveClass('icon', 'icon-close');
        expect(screen.getByTestId('channel-call-toast').querySelector('i.icon-phone-in-talk')).not.toBeNull();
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
