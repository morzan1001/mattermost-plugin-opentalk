import {act, fireEvent, render, screen} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../client/rest', () => ({
    ...jest.requireActual('../../client/rest'),
    dismissIncomingCall: jest.fn(),
}));
jest.mock('../../conference/controller');

import IncomingCallModal from './component';

import {dismissIncomingCall} from '../../client/rest';
import {startConferenceConnection} from '../../conference/controller';
import {
    incomingCallReceived,
    incomingCallsReducer,
    type IncomingCall,
} from '../../store/slice_incoming_calls';
import {PLUGIN_STATE_KEY} from '../../util/selectors';
import * as liveRegion from '../ui/live_region';

const stateKey = PLUGIN_STATE_KEY;

function initialState() {
    return {
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {
                    u1: {
                        id: 'u1',
                        username: 'tester',
                        nickname: '',
                        first_name: '',
                        last_name: '',
                        locale: 'en',
                        notify_props: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true'},
                    },
                },
                statuses: {u1: 'online'},
            },
            channels: {
                channels: {'ch-1': {id: 'ch-1', name: 'u1__host', team_id: 'team-1', type: 'D'}},
                myMembers: {'ch-1': {notify_props: {desktop: 'all', desktop_sound: 'on', mark_unread: 'all'}}},
            },
            teams: {
                currentTeamId: 'team-1',
                teams: {'team-1': {id: 'team-1', name: 'myteam'}},
            },
        },
        [stateKey]: {
            session: {status: 'idle'},
            incomingCalls: {byChannelID: {}},
        },
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeStore() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return createStore((state: any = initialState(), action: {type: string; payload?: unknown}) => ({
        ...state,
        [stateKey]: {
            ...state[stateKey],
            incomingCalls: incomingCallsReducer(state[stateKey].incomingCalls, action),
        },
    }));
}

function renderStack(store: ReturnType<typeof makeStore>) {
    return render(
        <Provider store={store}>
            <IncomingCallModal/>
        </Provider>,
    );
}

const ringSound = jest.fn();
const stopRing = jest.fn();
const sendDesktopNotificationToMe = jest.fn(() => ({type: 'test/desktop_notification'}));
let announceSpy: jest.SpyInstance;

beforeEach(() => {
    jest.clearAllMocks();
    announceSpy = jest.spyOn(liveRegion, 'announce').mockImplementation(() => {});
    (dismissIncomingCall as jest.Mock).mockResolvedValue(undefined);
    (startConferenceConnection as jest.Mock).mockResolvedValue(undefined);
    window.WebappUtils = {
        notificationSounds: {ring: ringSound, stopRing},
        sendDesktopNotificationToMe,
    };
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
    jest.useFakeTimers();
});

afterEach(() => {
    announceSpy.mockRestore();
    jest.useRealTimers();
    delete window.WebappUtils;
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'visible'});
});

const call = (rungAt: number, receivedAt: number): IncomingCall => ({
    channelID: 'ch-1',
    roomID: 'room-1',
    hostUserID: 'host-1',
    hostName: 'Alice Tester',
    rungAt,
    receivedAt,
});

describe('duplicate ring delivery', () => {
    it('rings, notifies and times out once when both broadcast scopes deliver the same ring', async () => {
        const rungAt = 1700000000000;
        const now = Date.now();
        const store = makeStore();
        renderStack(store);

        const frame = call(rungAt, now);
        const delayed = call(rungAt, now + 10);
        const deliver = async (delivery: IncomingCall) => {
            await act(async () => {
                store.dispatch(incomingCallReceived(delivery));
            });
        };
        await deliver(frame);
        await deliver(frame);
        await deliver(delayed);
        await deliver(delayed);

        expect(ringSound).toHaveBeenCalledTimes(1);
        expect(stopRing).not.toHaveBeenCalled();
        expect(sendDesktopNotificationToMe).toHaveBeenCalledTimes(1);
        expect(announceSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
            jest.advanceTimersByTime(29999);
        });
        expect(dismissIncomingCall).not.toHaveBeenCalled();

        await act(async () => {
            jest.advanceTimersByTime(1);
        });
        expect(dismissIncomingCall).toHaveBeenCalledTimes(1);
        expect(dismissIncomingCall).toHaveBeenCalledWith('ch-1', 'room-1', 'timeout');
    });

    it('keeps a declined ring dismissed when a duplicate arrives late', async () => {
        const rungAt = 1700000000000;
        const now = Date.now();
        const store = makeStore();
        renderStack(store);

        await act(async () => {
            store.dispatch(incomingCallReceived(call(rungAt, now)));
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Decline: Alice Tester'}));
        });
        expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();

        await act(async () => {
            store.dispatch(incomingCallReceived(call(rungAt, now + 10)));
        });

        expect(screen.queryByTestId('incoming-call-modal')).not.toBeInTheDocument();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const state = store.getState() as any;
        expect(state[stateKey].incomingCalls.byChannelID['ch-1'].dismissed).toBe(true);
        expect(ringSound).toHaveBeenCalledTimes(1);
    });

    it('keeps an answered ring answered when a duplicate arrives during a retry', async () => {
        const rungAt = 1700000000000;
        const now = Date.now();
        const store = makeStore();
        renderStack(store);

        await act(async () => {
            store.dispatch(incomingCallReceived(call(rungAt, now)));
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Accept: Alice Tester'}));
        });
        await act(async () => {
            store.dispatch(incomingCallReceived(call(rungAt, now + 10)));
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const state = store.getState() as any;
        expect(state[stateKey].incomingCalls.byChannelID['ch-1'].answered).toBe(true);
        expect(ringSound).toHaveBeenCalledTimes(1);
    });
});
