import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest');
jest.mock('../../conference/controller');

import SwitchCallModal from './component';

import {dismissIncomingCall} from '../../client/rest';
import {switchConference} from '../../conference/controller';
import {incomingCallDismissed, incomingCallCleared} from '../../store/slice_incoming_calls';
import {PLUGIN_STATE_KEY} from '../../util/selectors';

const stateKey = PLUGIN_STATE_KEY;

function mockCall() {
    return {
        channelID: 'ch-1',
        roomID: 'room-1',
        hostUserID: 'host-user-1',
        hostName: 'Bob Caller',
        receivedAt: Date.now(),
        dismissed: false,
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(sessionOverrides: any = {}, incomingCalls: any = {byChannelID: {}}) {
    const dispatched: unknown[] = [];
    let session = {status: 'connected', ...sessionOverrides};

    // test/session stands in for the session moving to another call.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore((_state: unknown, action: any) => {
        if (action.type === 'test/session') {
            session = action.session;
        }
        return {
            entities: {
                users: {
                    currentUserId: 'u1',
                    profiles: {
                        u1: {username: 'tester', nickname: '', first_name: '', last_name: ''},
                    },
                },
            },
            [stateKey]: {session, incomingCalls},
        };
    });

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

function renderModal(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <SwitchCallModal/>
        </Provider>,
    );
}

beforeEach(() => {
    jest.clearAllMocks();
    (dismissIncomingCall as jest.Mock).mockResolvedValue(undefined);
    (switchConference as jest.Mock).mockResolvedValue(undefined);
    jest.useRealTimers();
});

describe('SwitchCallModal', () => {
    it('returns null when there is no incoming call', () => {
        const store = makeStore({status: 'connected'}, {byChannelID: {}});
        const {container} = renderModal(store);
        expect(screen.queryByTestId('switch-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('returns null when user is idle (IncomingCallModal handles that case)', () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        const {container} = renderModal(store);
        expect(screen.queryByTestId('switch-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders modal when user is in another call AND there is an incoming call', () => {
        const store = makeStore(
            {status: 'connected', channelID: 'ch-live'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);
        expect(screen.getByTestId('switch-call-modal')).toBeInTheDocument();
        expect(screen.getByText('You are already in a meeting')).toBeInTheDocument();
        expect(screen.getByText('Bob Caller')).toBeInTheDocument();
        expect(screen.getByText('Switch')).toBeInTheDocument();
        expect(screen.getByText('Cancel')).toBeInTheDocument();
    });

    it('renders modal while the session is leaving the current meeting', () => {
        const store = makeStore(
            {status: 'leaving', channelID: 'ch-live'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);
        expect(screen.getByTestId('switch-call-modal')).toBeInTheDocument();
    });

    it('returns null when every ringing entry is dismissed', () => {
        const store = makeStore(
            {status: 'connected', channelID: 'ch-live'},
            {byChannelID: {'ch-1': {...mockCall(), dismissed: true}}},
        );
        const {container} = renderModal(store);
        expect(screen.queryByTestId('switch-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('hidden when the ringing call is the channel the session is connecting to', () => {
        const store = makeStore(
            {status: 'connecting', channelID: 'ch-1'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        const {container} = renderModal(store);
        expect(screen.queryByTestId('switch-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('visible when the session is connecting to a different channel than the ringing call', () => {
        const store = makeStore(
            {status: 'connecting', channelID: 'ch-other'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);
        expect(screen.getByTestId('switch-call-modal')).toBeInTheDocument();
    });

    it('hidden when the ringing call is the channel the session is connected to', () => {
        const store = makeStore(
            {status: 'connected', channelID: 'ch-1'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        const {container} = renderModal(store);
        expect(screen.queryByTestId('switch-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('click Cancel calls dismissIncomingCall and dispatches incomingCallDismissed', async () => {
        jest.useFakeTimers();
        const store = makeStore(
            {status: 'connected'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByText('Cancel'));
        });

        expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1');

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        const dismissedAction = incomingCallDismissed({channelID: 'ch-1'});
        expect(dispatched).toEqual(
            expect.arrayContaining([
                expect.objectContaining(dismissedAction),
            ]),
        );

        // Advance timers to trigger the setTimeout for incomingCallCleared
        await act(async () => {
            jest.advanceTimersByTime(300);
        });

        const clearedAction = incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'});
        expect(dispatched).toEqual(
            expect.arrayContaining([
                expect.objectContaining(clearedAction),
            ]),
        );

        jest.useRealTimers();
    });

    it('switches through the controller and clears the ring once the session moved to the caller', async () => {
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
        (switchConference as jest.Mock).mockImplementation(async () => {
            store.dispatch({type: 'test/session', session: {status: 'connecting', channelID: 'ch-1'}});
        });
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByText('Switch'));
        });

        expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
    });

    it('keeps the ring and re-enables the buttons when the switch was refused', async () => {
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByText('Switch'));
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        expect((store as any).dispatchedActions).not.toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        expect(screen.getByText('Switch')).not.toBeDisabled();
    });

    describe('ring timeout', () => {
        afterEach(() => {
            jest.useRealTimers();
        });

        it('declines a ring the user ignored once it times out', async () => {
            jest.useFakeTimers();
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            await act(async () => {
                jest.advanceTimersByTime(29999);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(1);
            });
            expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1');
        });

        it('lets a ring time out without a decline after the user tried to switch', async () => {
            jest.useFakeTimers();
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            await act(async () => {
                fireEvent.click(screen.getByText('Switch'));
            });
            await act(async () => {
                jest.advanceTimersByTime(30000);
            });

            expect(dismissIncomingCall).not.toHaveBeenCalled();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        });
    });

    describe('keyboard', () => {
        it('focuses the dialog rather than Switch when a call rings', () => {
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            expect(document.activeElement).toBe(screen.getByRole('dialog'));
        });

        it('leaves the focus in the text field the user is typing in', () => {
            const composer = document.createElement('textarea');
            document.body.appendChild(composer);
            composer.focus();
            try {
                const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
                renderModal(store);

                expect(screen.getByTestId('switch-call-modal')).toBeInTheDocument();
                expect(document.activeElement).toBe(composer);
            } finally {
                composer.remove();
            }
        });
    });

    it('shows inside the fullscreen call view, which hides everything else', () => {
        const fullscreenView = document.createElement('div');
        document.body.appendChild(fullscreenView);
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fullscreenView});
        try {
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            expect(fullscreenView).toContainElement(screen.getByTestId('switch-call-modal'));
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
            fullscreenView.remove();
        }
    });
});
