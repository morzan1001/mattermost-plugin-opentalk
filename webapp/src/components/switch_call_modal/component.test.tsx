import {readFileSync} from 'fs';
import {resolve} from 'path';

import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest');
jest.mock('../../conference/controller');
jest.mock('../../hooks/use_ringtone', () => {
    const start = jest.fn();
    const stop = jest.fn();
    return {useRingtone: () => ({start, stop})};
});

import SwitchCallModal from './component';

import {dismissIncomingCall} from '../../client/rest';
import {switchConference} from '../../conference/controller';
import {useRingtone} from '../../hooks/use_ringtone';
import {incomingCallDismissed, incomingCallCleared, incomingCallsReducer, type IncomingCall} from '../../store/slice_incoming_calls';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import * as liveRegion from '../ui/live_region';

const stateKey = PLUGIN_STATE_KEY;

function mockCall(overrides: Partial<IncomingCall> = {}): IncomingCall {
    return {
        channelID: 'ch-1',
        roomID: 'room-1',
        hostUserID: 'host-user-1',
        hostName: 'Bob Caller',
        rungAt: 1000,
        receivedAt: Date.now(),
        dismissed: false,
        ...overrides,
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore(sessionOverrides: any = {}, initialCalls: any = {byChannelID: {}}) {
    const dispatched: unknown[] = [];
    let session = {status: 'connected', ...sessionOverrides};
    let incomingCalls = initialCalls;

    // test/session stands in for the session moving to another call.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = createStore((_state: unknown, action: any) => {
        if (action.type === 'test/session') {
            session = action.session;
        }
        incomingCalls = incomingCallsReducer(incomingCalls, action);
        return {
            entities: {
                users: {
                    currentUserId: 'u1',
                    profiles: {
                        u1: {username: 'tester', nickname: '', first_name: '', last_name: '', locale: 'en'},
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

let announceSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    announceSpy = jest.spyOn(liveRegion, 'announce').mockImplementation(() => {});
    (dismissIncomingCall as jest.Mock).mockResolvedValue(undefined);
    (switchConference as jest.Mock).mockResolvedValue(undefined);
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

function setWidgetVars(vars: {left: number; bottom: number; width: number; height: number; gap: number}) {
    const style = document.documentElement.style;
    style.setProperty('--ot-widget-left', `${vars.left}px`);
    style.setProperty('--ot-widget-bottom', `${vars.bottom}px`);
    style.setProperty('--ot-widget-width', `${vars.width}px`);
    style.setProperty('--ot-widget-height', `${vars.height}px`);
    style.setProperty('--ot-widget-gap', `${vars.gap}px`);
}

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

    it('shows the switch prompt as a non-blocking region stacked above the call widget', () => {
        const store = makeStore(
            {status: 'connected', channelID: 'ch-live'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);

        const stack = screen.getByRole('region', {name: 'Incoming calls'});
        expect(stack).toBe(screen.getByTestId('switch-call-modal'));
        expect(stack).toHaveClass('ot-z-ring', 'ot-surface');

        // Without a channel view jsdom falls back to the desktop column at 65+240 px and the default widget height.
        expect(stack).toHaveStyle({left: '321px', bottom: '288px'});
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('ring-card-switch')).toHaveTextContent('You are already in a call');
        expect(screen.getByTestId('ring-card-switch')).toHaveTextContent('Bob Caller is calling you. Do you want to leave the current call and switch?');
        expect(screen.getByRole('button', {name: 'Switch: Bob Caller'})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: 'Cancel: Bob Caller'})).toBeInTheDocument();
        expect(announceSpy).toHaveBeenCalledWith('Bob Caller is calling you. Press Tab to Switch or Cancel.');
    });

    it('stacks above the widget at its dragged position and measured height', () => {
        setWidgetVars({left: 100, bottom: 200, width: 400, height: 260, gap: 8});
        const store = makeStore(
            {status: 'connected', channelID: 'ch-live'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);
        expect(screen.getByTestId('switch-call-modal')).toHaveStyle({left: '100px', bottom: '468px'});
    });

    it('moves the switch prompt over the widget body in a short viewport, clear of the header', () => {
        const viewportHeight = 460;
        Object.defineProperty(window, 'innerHeight', {value: viewportHeight, configurable: true});
        setWidgetVars({left: 16, bottom: 130, width: 360, height: 212, gap: 8});
        try {
            const store = makeStore(
                {status: 'connected', channelID: 'ch-live'},
                {byChannelID: {'ch-1': mockCall()}},
            );
            renderModal(store);
            const stack = screen.getByTestId('switch-call-modal');
            expect(stack).toHaveStyle({left: '16px', bottom: '350px'});

            stack.getBoundingClientRect = () => ({
                width: 306,
                height: 170,
                top: 0,
                left: 0,
                right: 306,
                bottom: 170,
                x: 0,
                y: 0,
                toJSON: () => ({}),
            } as DOMRect);
            act(() => {
                window.dispatchEvent(new Event('resize'));
            });

            expect(stack.style.maxHeight).toBe('258px');
            const bottom = parseFloat(stack.style.bottom);
            expect(bottom).toBe(96);
            const cardTop = viewportHeight - bottom - 170;
            const widgetTop = viewportHeight - 130 - 212;
            expect(cardTop).toBe(194);
            expect(cardTop).toBeGreaterThanOrEqual(88);
            expect(cardTop).toBeGreaterThanOrEqual(widgetTop + 76);
        } finally {
            Object.defineProperty(window, 'innerHeight', {value: 768, configurable: true});
        }
    });

    it('clamps long caller names to two lines in the switch card', () => {
        const css = readFileSync(resolve(__dirname, '../incoming_call_modal/ring_stack.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
        expect(css).toContain('.ot-ring-card--switch:not(.ot-ring-card--condensed) .ot-ring-card__name { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }');
        expect(css).toContain('overflow-y: auto;');
        expect(css).toContain('.ot-ring-stack > * { flex: 0 0 auto; }');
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

    it('click Cancel calls dismissIncomingCall and dispatches incomingCallDismissed then incomingCallCleared', async () => {
        jest.useFakeTimers();
        const store = makeStore(
            {status: 'connected'},
            {byChannelID: {'ch-1': mockCall()}},
        );
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Cancel: Bob Caller'}));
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

    it('switches through the controller and clears the ring once the session moved to the caller', async () => {
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
        (switchConference as jest.Mock).mockImplementation(async () => {
            store.dispatch({type: 'test/session', session: {status: 'connecting', channelID: 'ch-1'}});
        });
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Switch: Bob Caller'}));
        });

        expect(switchConference).toHaveBeenCalledWith('room-1', 'ch-1', 'tester', store);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
    });

    it('keeps the ring and re-enables the buttons when the switch was refused', async () => {
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Switch: Bob Caller'}));
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        expect((store as any).dispatchedActions).not.toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        expect(screen.getByRole('button', {name: 'Switch: Bob Caller'})).toBeEnabled();
    });

    it('shows a localized busy label while switching', async () => {
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
        (switchConference as jest.Mock).mockReturnValue(new Promise(() => {}));
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Switch: Bob Caller'}));
        });

        expect(screen.getByRole('button', {name: 'Switching…: Bob Caller'})).toBeDisabled();
        expect(screen.getByRole('button', {name: 'Cancel: Bob Caller'})).toBeDisabled();
    });

    it('disables every ringing card while a switch is in flight', async () => {
        const now = Date.now();
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {
            'ch-1': mockCall({receivedAt: now - 5000, hostName: 'Alice First'}),
            'ch-2': mockCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-2', hostName: 'Bob Later', receivedAt: now}),
        }});
        (switchConference as jest.Mock).mockReturnValue(new Promise(() => {}));
        renderModal(store);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Switch: Bob Later'}));
        });

        expect(screen.getByRole('button', {name: 'Switch: Alice First'})).toBeDisabled();
        expect(screen.getByRole('button', {name: 'Cancel: Alice First'})).toBeDisabled();
        expect(screen.getByRole('button', {name: 'Switching…: Bob Later'})).toBeDisabled();
    });

    it('renders two simultaneous rings as a stack and surfaces the older one after the newest is handled', async () => {
        const now = Date.now();
        const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {
            'ch-1': mockCall({receivedAt: now - 5000, hostName: 'Alice First'}),
            'ch-2': mockCall({channelID: 'ch-2', roomID: 'room-2', hostUserID: 'host-2', hostName: 'Bob Later', receivedAt: now}),
        }});
        renderModal(store);

        expect(screen.getByTestId('ring-card-switch')).toHaveTextContent('Bob Later is calling you.');
        expect(screen.getByTestId('incoming-call-count')).toHaveTextContent('2 calls');
        expect(screen.getByTestId('ring-card-condensed')).toHaveTextContent('Alice First');

        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Cancel: Bob Later'}));
        });

        expect(screen.getByTestId('ring-card-switch')).toHaveTextContent('Alice First is calling you.');
        expect(screen.queryByTestId('ring-card-condensed')).not.toBeInTheDocument();
    });

    describe('ring timeout', () => {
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
            expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'timeout');
            expect(announceSpy).toHaveBeenCalledWith('Missed call from Bob Caller');
        });

        it('lets a ring time out without a decline after the user tried to switch', async () => {
            jest.useFakeTimers();
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Switch: Bob Caller'}));
            });
            await act(async () => {
                jest.advanceTimersByTime(30000);
            });

            expect(dismissIncomingCall).not.toHaveBeenCalled();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            expect((store as any).dispatchedActions).toContainEqual(incomingCallCleared({channelID: 'ch-1', roomID: 'room-1'}));
        });
    });

    describe('ringing and keyboard', () => {
        it('rings once for the switch prompt and stops when the call is handled', async () => {
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);
            const {start, stop} = useRingtone() as unknown as {start: jest.Mock; stop: jest.Mock};

            expect(start).toHaveBeenCalledTimes(1);
            expect(start).toHaveBeenCalledWith(expect.objectContaining({channelID: 'ch-1', hostName: 'Bob Caller'}));

            await act(async () => {
                fireEvent.click(screen.getByRole('button', {name: 'Cancel: Bob Caller'}));
            });
            expect(stop).toHaveBeenCalled();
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

        it('Escape neither cancels nor switches the call', async () => {
            const store = makeStore({status: 'connected', channelID: 'ch-0'}, {byChannelID: {'ch-1': mockCall()}});
            renderModal(store);

            await act(async () => {
                fireEvent.keyDown(window, {key: 'Escape'});
            });

            expect(dismissIncomingCall).not.toHaveBeenCalled();
            expect(switchConference).not.toHaveBeenCalled();
            expect(screen.getByTestId('switch-call-modal')).toBeInTheDocument();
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
