import {render, screen, fireEvent, act, within} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest', () => ({
    ...jest.requireActual('../../client/rest'),
    dismissIncomingCall: jest.fn(),
}));
jest.mock('../../conference/controller');
jest.mock('../../hooks/use_ringtone', () => {
    const start = jest.fn();
    const stop = jest.fn();
    return {useRingtone: () => ({start, stop})};
});

import IncomingCallModal from './component';

import {dismissIncomingCall} from '../../client/rest';
import {startConferenceConnection} from '../../conference/controller';
import {useRingtone} from '../../hooks/use_ringtone';
import {
    incomingCallDismissed,
    incomingCallCleared,
    incomingCallReceived,
    incomingCallsReducer,
    type IncomingCall,
    type IncomingCallsState,
} from '../../store/slice_incoming_calls';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import * as liveRegion from '../ui/live_region';

const stateKey = PLUGIN_STATE_KEY;

function makeCall(overrides: Partial<IncomingCall> = {}): IncomingCall {
    return {
        channelID: 'ch-1',
        roomID: 'room-1',
        hostUserID: 'host-user-1',
        hostName: 'Alice Tester',
        rungAt: 1000,
        receivedAt: Date.now(),
        dismissed: false,
        ...overrides,
    };
}

// Reducer-backed incoming-calls slice so tests can dispatch incomingCallReceived
// mid-test (e.g. a same-channel re-ring) and have the stack observe it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(sessionOverrides: any = {}, initialIncomingCalls: IncomingCallsState = {byChannelID: {}}) {
    const dispatched: unknown[] = [];

    // Stable session object so tests can mutate status mid-flow (e.g. a mocked
    // startConferenceConnection flipping it to 'connected') and have selectors
    // observe the change through getState().
    const session = {status: 'idle', ...sessionOverrides};

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reducer = (state: any, action: any) => ({
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {
                    u1: {username: 'tester', nickname: '', first_name: '', last_name: '', locale: 'en'},
                },
            },
        },
        [stateKey]: {
            session,
            incomingCalls: incomingCallsReducer(
                state === undefined ? initialIncomingCalls : state[stateKey].incomingCalls,
                action,
            ),
        },
    });

    const store = createStore(reducer);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (store as any).setSessionStatus = (s: string) => {
        session.status = s;
    };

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

function renderStack(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <IncomingCallModal/>
        </Provider>,
    );
}

// The mocked hook returns one stable {start, stop} pair; grab it to assert.
function useRingtoneMock(): {start: jest.Mock; stop: jest.Mock} {
    return useRingtone() as unknown as {start: jest.Mock; stop: jest.Mock};
}

let announceSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    announceSpy = jest.spyOn(liveRegion, 'announce').mockImplementation(() => {});
    (dismissIncomingCall as jest.Mock).mockResolvedValue(undefined);
    (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
    jest.useRealTimers();
});

afterEach(() => {
    announceSpy.mockRestore();
    jest.useRealTimers();
    const style = document.documentElement.style;
    for (const name of ['--ot-widget-left', '--ot-widget-bottom', '--ot-widget-width', '--ot-widget-height', '--ot-widget-gap']) {
        style.removeProperty(name);
    }
});

describe('IncomingCallModal', () => {
    it('renders nothing when there are no incoming calls', () => {
        const store = makeStore({status: 'idle'}, {byChannelID: {}});
        const {container} = renderStack(store);
        expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('renders nothing while the user is in a call (the switch prompt takes over)', () => {
        for (const status of ['connecting', 'connected', 'waiting', 'reconnecting']) {
            const store = makeStore(
                {status},
                {byChannelID: {'ch-1': makeCall()}},
            );
            const {container, unmount} = renderStack(store);
            expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();
            expect(container.firstChild).toBeNull();
            unmount();
        }
    });

    it('renders nothing when all incoming calls are dismissed', () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall({dismissed: true})}},
        );
        const {container} = renderStack(store);
        expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();
        expect(container.firstChild).toBeNull();
    });

    it('shows a non-blocking region with the caller and joins the ring zone above the widget corner', () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        renderStack(store);

        const stack = screen.getByRole('region', {name: 'Incoming calls'});
        expect(stack).toBe(screen.getByTestId('incoming-call-modal'));
        expect(stack).toHaveClass('ot-z-ring', 'ot-surface');
        expect(stack).not.toHaveAttribute('role', 'dialog');
        expect(stack).not.toHaveAttribute('aria-modal');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        // jsdom has no channel view, so the desktop column fallback starts at 65+240 px.
        expect(stack).toHaveStyle({left: '321px', bottom: '120px'});
        expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Alice Tester is calling…');
        expect(screen.getByText('ringing…')).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Accept: Alice Tester'})).toHaveClass('ot-ring-card__btn--accept');
        expect(screen.getByRole('button', {name: 'Decline: Alice Tester'})).toHaveClass('ot-ring-card__btn--decline');
    });

    it('stays at the default corner in idle even when the widget left its variables behind', () => {
        const style = document.documentElement.style;
        style.setProperty('--ot-widget-left', '100px');
        style.setProperty('--ot-widget-bottom', '200px');
        style.setProperty('--ot-widget-width', '400px');
        style.setProperty('--ot-widget-height', '260px');
        style.setProperty('--ot-widget-gap', '8px');
        const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall()}});
        renderStack(store);
        expect(screen.getByTestId('incoming-call-modal')).toHaveStyle({left: '321px', bottom: '120px'});
    });

    it('caps a tall ring stack below the header clearance in a short viewport', () => {
        const viewportHeight = 460;
        Object.defineProperty(window, 'innerHeight', {value: viewportHeight, configurable: true});
        try {
            const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall()}});
            renderStack(store);
            const stack = screen.getByTestId('incoming-call-modal');

            stack.getBoundingClientRect = () => ({
                width: 306,
                height: 400,
                top: 0,
                left: 0,
                right: 306,
                bottom: 400,
                x: 0,
                y: 0,
                toJSON: () => ({}),
            } as DOMRect);
            act(() => {
                window.dispatchEvent(new Event('resize'));
            });

            expect(stack.style.maxHeight).toBe('364px');
            const bottom = parseFloat(stack.style.bottom);
            expect(bottom).toBe(8);
            expect(viewportHeight - bottom - 364).toBe(88);
        } finally {
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('keeps the newest of many simultaneous rings visible by capping the stack height', () => {
        const viewportHeight = 460;
        Object.defineProperty(window, 'innerHeight', {value: viewportHeight, configurable: true});
        const now = Date.now();
        const byChannelID: Record<string, IncomingCall> = {};
        for (let i = 0; i < 8; i++) {
            byChannelID[`ch-${i}`] = makeCall({
                channelID: `ch-${i}`,
                roomID: `room-${i}`,
                hostUserID: `host-${i}`,
                hostName: `Caller ${i}`,
                receivedAt: now - (i * 1000),
            });
        }
        try {
            const store = makeStore({status: 'idle'}, {byChannelID});
            renderStack(store);
            const stack = screen.getByTestId('incoming-call-modal');
            Object.defineProperty(stack, 'scrollHeight', {value: 520, configurable: true});
            act(() => {
                window.dispatchEvent(new Event('resize'));
            });

            expect(stack.style.maxHeight).toBe('364px');
            expect(screen.getAllByTestId('ring-caller-name')[0]).toHaveTextContent('Caller 0');
            expect(screen.getAllByTestId('ring-card-condensed')).toHaveLength(7);
        } finally {
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('aligns with the channel column when the channel view is on screen', () => {
        const column = document.createElement('div');
        column.id = 'channel_view';
        column.getBoundingClientRect = () => ({left: 240, width: 900, top: 0, height: 600, right: 1140, bottom: 600, x: 240, y: 0, toJSON: () => ({})});
        document.body.appendChild(column);
        try {
            const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall()}});
            renderStack(store);
            expect(screen.getByTestId('incoming-call-modal')).toHaveStyle({left: '256px'});
        } finally {
            column.remove();
        }
    });

    it('renders inside the fullscreen element while one is open', () => {
        const fullscreenView = document.createElement('div');
        document.body.appendChild(fullscreenView);
        Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => fullscreenView});
        try {
            const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall()}});
            renderStack(store);
            expect(fullscreenView).toContainElement(screen.getByTestId('incoming-call-modal'));
        } finally {
            Object.defineProperty(document, 'fullscreenElement', {configurable: true, get: () => null});
            fullscreenView.remove();
        }
    });

    it('announces the caller in the polite live region without taking focus', () => {
        const composer = document.createElement('textarea');
        document.body.appendChild(composer);
        composer.focus();
        try {
            const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall()}});
            renderStack(store);

            expect(announceSpy).toHaveBeenCalledWith('Alice Tester is calling. Press Tab to Accept or Decline.');
            expect(document.activeElement).toBe(composer);
        } finally {
            composer.remove();
        }
    });

    it('starts ringing for the call on show', () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        renderStack(store);

        expect(useRingtoneMock().start).toHaveBeenCalledWith(expect.objectContaining({
            channelID: 'ch-1',
            hostName: 'Alice Tester',
        }));
    });

    it('Accept starts the call, stops the ringtone and clears the ring', async () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        (startConferenceConnection as jest.Mock).mockImplementation(async () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (store as any).setSessionStatus('connected');
        });
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Accept: Alice Tester'}));
        });

        expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', expect.any(Object));
        expect(useRingtoneMock().stop).toHaveBeenCalled();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        expect(dispatched).toEqual(
            expect.arrayContaining([expect.objectContaining(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}))]),
        );
    });

    it('Accept that fails to connect keeps the ringing call for a retry', async () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Accept: Alice Tester'}));
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        expect(dispatched).not.toEqual(expect.arrayContaining([expect.objectContaining(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}))]));
        expect(screen.getByRole('button', {name: 'Accept: Alice Tester'})).toBeEnabled();
    });

    describe('after a failed accept', () => {
        it('shows the call again without restarting the ringtone or declining it on timeout', async () => {
            jest.useFakeTimers();
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall()}},
            );
            (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
            renderStack(store);
            const {start} = useRingtone();
            expect(start).toHaveBeenCalledTimes(1);

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Accept: Alice Tester'}));
            });
            expect(screen.getByTestId('incoming-call-modal')).toBeInTheDocument();
            expect(start).toHaveBeenCalledTimes(1);

            await act(async () => {
                jest.advanceTimersByTime(30000);
            });

            expect(dismissIncomingCall).not.toHaveBeenCalled();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        });
    });

    it('neither rings nor declines a call the user tried to accept, once the session went back to idle', async () => {
        jest.useFakeTimers();
        try {
            const store = makeStore({status: 'idle'}, {byChannelID: {'ch-1': makeCall({answered: true})}});
            renderStack(store);
            const {start} = useRingtone();

            expect(screen.getByTestId('incoming-call-modal')).toBeInTheDocument();
            expect(start).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(30000);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        } finally {
            jest.useRealTimers();
        }
    });

    it('starts the countdown bar at the time left, not full', () => {
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall({receivedAt: Date.now() - 15000})}},
        );
        renderStack(store);

        const width = parseFloat(screen.getByTestId('incoming-call-countdown').style.width);
        expect(width).toBeLessThanOrEqual(50);
        expect(width).toBeGreaterThan(45);
    });

    describe('several ringing calls', () => {
        function twoRingStore(first: IncomingCall, second: IncomingCall) {
            return makeStore({status: 'idle'}, {byChannelID: {[first.channelID]: first, [second.channelID]: second}});
        }

        it('shows the newest call full, older calls condensed and the count of ringing calls', () => {
            const now = Date.now();
            const store = twoRingStore(
                makeCall({channelID: 'ch-1', roomID: 'room-1', receivedAt: now - 5000}),
                makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-user-2', hostName: 'Bob Later', receivedAt: now}),
            );
            renderStack(store);

            const full = screen.getByTestId('ring-card-ring');
            expect(full).toHaveTextContent('Bob Later is calling…');
            expect(screen.getByTestId('incoming-call-count')).toHaveTextContent('2 calls');

            const condensed = screen.getByTestId('ring-card-condensed');
            expect(condensed).toHaveTextContent('Alice Tester');
            expect(screen.getByRole('button', {name: 'Accept: Alice Tester'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Decline: Alice Tester'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Accept: Bob Later'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Decline: Bob Later'})).toBeInTheDocument();
        });

        it('surfaces the next call with its remaining time once the newest is declined', async () => {
            jest.useFakeTimers();
            const now = Date.now();
            const store = twoRingStore(
                makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now - 5000}),
                makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-user-2', hostName: 'Bob Later', receivedAt: now}),
            );
            renderStack(store);
            expect(useRingtoneMock().start).toHaveBeenLastCalledWith(expect.objectContaining({hostName: 'Bob Later'}));

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Decline: Bob Later'}));
            });

            expect(screen.queryByTestId('ring-card-condensed')).not.toBeInTheDocument();
            expect(screen.queryByTestId('incoming-call-count')).not.toBeInTheDocument();
            expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Alice Tester is calling…');
            expect(useRingtoneMock().start).toHaveBeenLastCalledWith(expect.objectContaining({hostName: 'Alice Tester'}));
            const remaining = parseFloat(screen.getByTestId('incoming-call-countdown').style.width);
            expect(remaining).toBeGreaterThan(75);
            expect(remaining).toBeLessThan(90);
        });

        it('rings once per call and stops on a stack change', async () => {
            const now = Date.now();
            const store = makeStore({status: 'idle'}, {byChannelID: {}});
            renderStack(store);
            const {start, stop} = useRingtoneMock();

            act(() => {
                store.dispatch(incomingCallReceived(makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now})));
            });
            expect(start).toHaveBeenCalledTimes(1);
            expect(start).toHaveBeenLastCalledWith(expect.objectContaining({hostName: 'Alice Tester'}));

            act(() => {
                store.dispatch(incomingCallReceived(makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-2', hostName: 'Bob Later', receivedAt: now + 1000})));
            });
            expect(stop).toHaveBeenCalled();
            expect(start).toHaveBeenCalledTimes(2);
            expect(start).toHaveBeenLastCalledWith(expect.objectContaining({hostName: 'Bob Later'}));

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Decline: Bob Later'}));
            });

            // Alice becomes the full card again but already had her ring.
            expect(start).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Alice Tester is calling…');
        });

        it('announces an older call that expires while it waits, keeping the top call ringing', async () => {
            jest.useFakeTimers();
            const now = Date.now();
            const store = twoRingStore(
                makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now - 29000}),
                makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-user-2', hostName: 'Bob Later', receivedAt: now}),
            );
            renderStack(store);
            const {start, stop} = useRingtoneMock();
            expect(start).toHaveBeenCalledTimes(1);
            expect(start).toHaveBeenLastCalledWith(expect.objectContaining({hostName: 'Bob Later'}));

            await act(async () => {
                jest.advanceTimersByTime(1000);
            });

            expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'timeout');
            expect(announceSpy).toHaveBeenCalledWith('Missed call from Alice Tester');
            expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Bob Later is calling…');
            expect(stop).not.toHaveBeenCalled();
            expect(start).toHaveBeenCalledTimes(1);
        });

        it('keeps the top call ringing when the condensed call is declined', async () => {
            const now = Date.now();
            const store = twoRingStore(
                makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now - 5000}),
                makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-user-2', hostName: 'Bob Later', receivedAt: now}),
            );
            renderStack(store);
            const {start, stop} = useRingtoneMock();
            expect(start).toHaveBeenCalledTimes(1);

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
            });

            expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'declined');
            expect(screen.queryByTestId('ring-card-condensed')).not.toBeInTheDocument();
            expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Bob Later is calling…');
            expect(stop).not.toHaveBeenCalled();
            expect(start).toHaveBeenCalledTimes(1);
        });

        it('keeps the top call ringing when a condensed Accept fails', async () => {
            const now = Date.now();
            const store = twoRingStore(
                makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now - 5000}),
                makeCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-user-2', hostName: 'Bob Later', receivedAt: now}),
            );
            (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
            renderStack(store);
            const {start, stop} = useRingtoneMock();
            expect(start).toHaveBeenCalledTimes(1);

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Accept: Alice Tester'}));
            });

            expect(startConferenceConnection).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', expect.any(Object));
            expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Bob Later is calling…');
            expect(screen.getByRole('button', {name: 'Accept: Alice Tester'})).toBeEnabled();
            expect(stop).not.toHaveBeenCalled();
            expect(start).toHaveBeenCalledTimes(1);
        });
    });

    it('Decline failure warns, keeps the entry and re-enables the buttons for a re-ring', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        (dismissIncomingCall as jest.Mock).mockRejectedValue(new Error('network down'));
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
        });

        expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'declined');
        expect(warnSpy).toHaveBeenCalledWith('[opentalk] dismiss failed:', 'network down');

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        expect(dispatched).not.toEqual(
            expect.arrayContaining([expect.objectContaining(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}))]),
        );

        await act(async () => {
            store.dispatch(incomingCallReceived(makeCall({rungAt: 2000})));
        });
        expect(screen.getByRole('button', {name: 'Accept: Alice Tester'})).toBeEnabled();
        expect(screen.getByRole('button', {name: 'Decline: Alice Tester'})).toBeEnabled();

        warnSpy.mockRestore();
    });

    it('enables the buttons for the next ring while an earlier decline is still in flight', async () => {
        (dismissIncomingCall as jest.Mock).mockReturnValue(new Promise(() => {}));
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
        });
        act(() => {
            store.dispatch(incomingCallReceived(makeCall({
                channelID: 'ch-2',
                roomID: 'room-2',
                hostUserID: 'host-user-2',
                hostName: 'Bob Fields',
            })));
        });

        expect(screen.getByTestId('ring-card-ring')).toHaveTextContent('Bob Fields is calling…');
        expect(screen.getByRole('button', {name: 'Accept: Bob Fields'})).toBeEnabled();
        expect(screen.getByRole('button', {name: 'Decline: Bob Fields'})).toBeEnabled();
    });

    it('keeps the busy state of a new ring when an earlier decline fails late', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        let rejectFirst: (err: Error) => void = () => {};
        (dismissIncomingCall as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, reject) => {
            rejectFirst = reject;
        }));
        (startConferenceConnection as jest.Mock).mockReturnValue(new Promise(() => {}));
        const now = Date.now();
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester', receivedAt: now - 5000})}},
        );
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
        });
        act(() => {
            store.dispatch(incomingCallReceived(makeCall({
                channelID: 'ch-2',
                roomID: 'room-2',
                hostUserID: 'host-user-2',
                hostName: 'Bob Later',
                receivedAt: now,
            })));
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Accept: Bob Later'}));
        });
        expect(screen.getByRole('button', {name: 'Decline: Bob Later'})).toBeDisabled();

        await act(async () => {
            rejectFirst(new Error('network down'));
            await Promise.resolve();
        });

        expect(screen.getByRole('button', {name: 'Accept: Bob Later'})).toBeDisabled();
        expect(screen.getByRole('button', {name: 'Decline: Bob Later'})).toBeDisabled();
        warnSpy.mockRestore();
    });

    it('Decline calls dismissIncomingCall with (channelID, roomID), dispatches dismissed then cleared', async () => {
        jest.useFakeTimers();
        const store = makeStore(
            {status: 'idle'},
            {byChannelID: {'ch-1': makeCall()}},
        );
        renderStack(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
        });

        expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'declined');

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dispatched = (store as any).dispatchedActions as unknown[];
        expect(dispatched).toEqual(expect.arrayContaining([expect.objectContaining(incomingCallDismissed({channelID: 'ch-1'}))]));

        await act(async () => {
            jest.advanceTimersByTime(300);
        });

        expect(dispatched).toEqual(expect.arrayContaining([expect.objectContaining(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}))]));
    });

    describe('duplicate delivery', () => {
        it('collapses the channel- and user-scoped frames of one ring into a single ring and deadline', async () => {
            jest.useFakeTimers();
            const rungAt = 1700000000000;
            const now = Date.now();
            const store = makeStore({status: 'idle'}, {byChannelID: {}});
            renderStack(store);
            const {start, stop} = useRingtoneMock();

            const frame = makeCall({rungAt, receivedAt: now});
            const delayed = makeCall({rungAt, receivedAt: now + 10});
            const deliver = async (delivery: IncomingCall) => {
                await act(async () => {
                    store.dispatch(incomingCallReceived(delivery));
                });
            };
            await deliver(frame);
            await deliver(frame);
            await deliver(delayed);
            await deliver(delayed);

            expect(start).toHaveBeenCalledTimes(1);
            expect(stop).not.toHaveBeenCalled();
            expect(announceSpy).toHaveBeenCalledTimes(1);

            await act(async () => {
                jest.advanceTimersByTime(29999);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(1);
            });
            expect(dismissIncomingCall).toHaveBeenCalledTimes(1);
        });

        it('keeps a declined ring declined when a duplicate arrives late', async () => {
            const rungAt = 1700000000000;
            const store = makeStore({status: 'idle'}, {byChannelID: {}});
            renderStack(store);

            await act(async () => {
                store.dispatch(incomingCallReceived(makeCall({rungAt})));
            });
            await act(async () => {
                store.dispatch(incomingCallDismissed({channelID: 'ch-1'}));
                store.dispatch(incomingCallReceived(makeCall({rungAt, receivedAt: Date.now() + 10})));
            });

            expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const state = store.getState() as any;
            expect(state[stateKey].incomingCalls.byChannelID['ch-1'].dismissed).toBe(true);
        });
    });

    describe('freshness window', () => {
        it('auto-declines a fresh call with dismissIncomingCall after 30s and announces it', async () => {
            jest.useFakeTimers();
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall()}},
            );
            renderStack(store);

            await act(async () => {
                jest.advanceTimersByTime(29999);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(1);
            });

            expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'timeout');
            expect(announceSpy).toHaveBeenCalledWith('Missed call from Alice Tester');

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const dispatched = (store as any).dispatchedActions as unknown[];
            expect(dispatched).toEqual(expect.arrayContaining([expect.objectContaining(incomingCallDismissed({channelID: 'ch-1'}))]));
        });

        it('re-ring on the same channel reschedules auto-decline to the new receivedAt + 30s', async () => {
            jest.useFakeTimers();
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall()}},
            );
            renderStack(store);

            await act(async () => {
                jest.advanceTimersByTime(20000);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                store.dispatch(incomingCallReceived(makeCall({rungAt: 2000})));
            });

            await act(async () => {
                jest.advanceTimersByTime(10000);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(19999);
            });
            expect(dismissIncomingCall).not.toHaveBeenCalled();

            await act(async () => {
                jest.advanceTimersByTime(1);
            });
            expect(dismissIncomingCall).toHaveBeenCalledTimes(1);
        });

        it('stale entry (receivedAt 31s ago) expires locally without dismissIncomingCall or MISSED marking', () => {
            const stale = makeCall({receivedAt: Date.now() - 31000});
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': stale}},
            );
            renderStack(store);

            expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const dispatched = (store as any).dispatchedActions as unknown[];
            expect(dispatched).toEqual(expect.arrayContaining([expect.objectContaining(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}))]));
            expect(dispatched).not.toEqual(expect.arrayContaining([expect.objectContaining(incomingCallDismissed({channelID: 'ch-1'}))]));
            expect(dismissIncomingCall).not.toHaveBeenCalled();
        });
    });

    describe('keyboard', () => {
        it('Escape neither declines nor accepts the ringing call', async () => {
            jest.useFakeTimers();
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall()}},
            );
            renderStack(store);

            await act(async () => {
                fireEvent.keyDown(window, {key: 'Escape'});
            });

            expect(dismissIncomingCall).not.toHaveBeenCalled();
            expect(startConferenceConnection).not.toHaveBeenCalled();
            expect(screen.getByTestId('incoming-call-modal')).toBeInTheDocument();
        });

        it('Enter in the composer never accepts the call that just started ringing', async () => {
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall()}},
            );
            const composer = document.createElement('textarea');
            document.body.appendChild(composer);
            composer.focus();
            try {
                renderStack(store);

                await act(async () => {
                    fireEvent.keyDown(composer, {key: 'Enter'});
                    fireEvent.keyDown(window, {key: 'Enter'});
                });

                expect(startConferenceConnection).not.toHaveBeenCalled();
                expect(document.activeElement).toBe(composer);
            } finally {
                composer.remove();
            }
        });
    });

    describe('avatar fallback', () => {
        it('loads the host avatar under the Mattermost subpath', () => {
            window.basename = '/chat';
            try {
                const receivedAt = Date.now();
                const store = makeStore(
                    {status: 'idle'},
                    {byChannelID: {'ch-1': makeCall({hostName: 'Alice Tester', receivedAt})}},
                );
                renderStack(store);

                expect(screen.getByTestId('incoming-call-avatar')).toHaveAttribute('src', `/chat/api/v4/users/host-user-1/image?_=${receivedAt}`);
                expect(screen.getByTestId('incoming-call-avatar')).toHaveAttribute('alt', '');
            } finally {
                delete window.basename;
            }
        });

        it('swaps the avatar image to host initials on image error', () => {
            const store = makeStore(
                {status: 'idle'},
                {byChannelID: {'ch-1': makeCall({hostName: 'Alice Tester'})}},
            );
            renderStack(store);

            expect(screen.queryByTestId('incoming-call-initials')).not.toBeInTheDocument();
            fireEvent.error(screen.getByTestId('incoming-call-avatar'));

            expect(screen.queryByTestId('incoming-call-avatar')).not.toBeInTheDocument();
            expect(screen.getByTestId('incoming-call-initials')).toHaveTextContent('AT');
        });

        it('shows the image again when a different host calls next', () => {
            const store = makeStore({status: 'idle'}, {byChannelID: {}});
            renderStack(store);
            act(() => {
                store.dispatch(incomingCallReceived(makeCall({channelID: 'ch-1', roomID: 'room-1', hostName: 'Alice Tester'})));
            });
            fireEvent.error(screen.getByTestId('incoming-call-avatar'));
            expect(screen.getByTestId('incoming-call-initials')).toHaveTextContent('AT');

            act(() => {
                store.dispatch(incomingCallReceived(makeCall({
                    channelID: 'ch-2',
                    roomID: 'room-2',
                    hostUserID: 'host-user-2',
                    hostName: 'Bob Fields',
                    receivedAt: Date.now() + 1000,
                })));
            });

            const full = screen.getByTestId('ring-card-ring');
            expect(full).toHaveTextContent('Bob Fields');
            expect(within(full).getByTestId('incoming-call-avatar')).toBeInTheDocument();
            expect(within(full).queryByTestId('incoming-call-initials')).not.toBeInTheDocument();
        });
    });
});
