import {act, renderHook} from '@testing-library/react';
import type {ReactNode} from 'react';
import {Provider} from 'react-redux';
import {applyMiddleware, createStore} from 'redux';
import type {Dispatch, Middleware} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {useRingtone} from './use_ringtone';

import type {IncomingCall} from '../store/slice_incoming_calls';
import {setModuleLocale} from '../util/i18n';
import {PLUGIN_STATE_KEY} from '../util/selectors';

interface StateOptions {
    notifyProps?: Record<string, unknown>;
    memberNotifyProps?: Record<string, unknown> | null;
    status?: string;
    channel?: {name: string; team_id: string; type?: string} | null;
    team?: {name: string};
    incomingCall?: IncomingCall;
}

function makeState(options: StateOptions = {}): GlobalState {
    const notifyProps = options.notifyProps ?? {};
    const memberNotifyProps = options.memberNotifyProps === undefined ? {} : options.memberNotifyProps;
    const channel = options.channel === undefined ? {id: 'ch-1', name: 'town-square', team_id: 'team-1', type: 'O'} : options.channel;
    const team = options.team ?? {id: 'team-1', name: 'myteam'};
    return {
        entities: {
            users: {
                currentUserId: 'u1',
                profiles: {u1: {id: 'u1', notify_props: notifyProps}},
                statuses: options.status ? {u1: options.status} : {},
            },
            channels: {
                channels: channel ? {'ch-1': channel} : {},
                myMembers: memberNotifyProps === null ? {} : {'ch-1': {notify_props: memberNotifyProps}},
            },
            teams: {
                currentTeamId: 'team-1',
                teams: {'team-1': team},
            },
        },
        [PLUGIN_STATE_KEY]: {
            incomingCalls: {
                byChannelID: options.incomingCall ? {[options.incomingCall.channelID]: options.incomingCall} : {},
            },
        },
    } as unknown as GlobalState;
}

const ring = jest.fn();
const stopRing = jest.fn();
const notifyThunk = jest.fn();
const sendDesktopNotificationToMe = jest.fn(() => notifyThunk);

const thunkMiddleware: Middleware = (api) => (next) => (action) => {
    if (typeof action === 'function') {
        return (action as unknown as (dispatch: Dispatch, getState: unknown) => unknown)(api.dispatch, api.getState);
    }
    return next(action);
};

function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: state});
}

function renderRingtone(options: StateOptions = {}) {
    const store = createStore((s: GlobalState = makeState(options)) => s, makeState(options), applyMiddleware(thunkMiddleware));
    const dispatch = jest.spyOn(store, 'dispatch');
    const wrapper = ({children}: {children: ReactNode}) => (
        <Provider store={store}>{children}</Provider>
    );
    const rendered = renderHook(() => useRingtone(), {wrapper});
    const setIncomingCall = (call?: IncomingCall) => {
        const state = store.getState() as unknown as {[key: string]: {incomingCalls: {byChannelID: Record<string, IncomingCall>}}};
        state[PLUGIN_STATE_KEY].incomingCalls.byChannelID = call ? {[call.channelID]: call} : {};
    };
    return {...rendered, dispatch, setIncomingCall};
}

const CALL = {channelID: 'ch-1', hostName: 'Alice Tester'};

beforeEach(() => {
    ring.mockReset();
    stopRing.mockReset();
    notifyThunk.mockReset();
    sendDesktopNotificationToMe.mockReset().mockReturnValue(notifyThunk);
    window.WebappUtils = {
        notificationSounds: {ring, stopRing},
        sendDesktopNotificationToMe,
    };
    setVisibility('visible');
});

afterEach(() => {
    delete window.WebappUtils;
    setVisibility('visible');
    setModuleLocale(undefined);
    jest.useRealTimers();
});

describe('useRingtone ringing', () => {
    it('rings with the Calm sound by default and stops after 30 seconds', () => {
        jest.useFakeTimers();
        const {result} = renderRingtone({status: 'online'});

        act(() => {
            result.current.start(CALL);
        });
        expect(ring).toHaveBeenCalledTimes(1);
        expect(ring).toHaveBeenCalledWith('Calm');
        expect(stopRing).not.toHaveBeenCalled();

        act(() => {
            jest.advanceTimersByTime(29999);
        });
        expect(stopRing).not.toHaveBeenCalled();

        act(() => {
            jest.advanceTimersByTime(1);
        });
        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('uses the user\'s chosen call ringtone when set', () => {
        const {result} = renderRingtone({notifyProps: {calls_notification_sound: 'Urgent'}, status: 'online'});

        act(() => {
            result.current.start(CALL);
        });

        expect(ring).toHaveBeenCalledWith('Urgent');
    });

    it.each([
        ['calls desktop sound is off', {notifyProps: {calls_desktop_sound: 'false'}, status: 'online'}],
        ['desktop notifications are off', {notifyProps: {desktop: 'none'}, status: 'online'}],
        ['the channel is muted', {memberNotifyProps: {mark_unread: 'mention'}, status: 'online'}],
        ['the user is not a channel member', {memberNotifyProps: null, status: 'online'}],
        ['the user is in Do Not Disturb', {status: 'dnd'}],
        ['the user is out of office', {status: 'ooo'}],
    ])('does not ring when %s', (_case, options) => {
        const {result} = renderRingtone(options);

        act(() => {
            result.current.start(CALL);
        });

        expect(ring).not.toHaveBeenCalled();
        expect(stopRing).not.toHaveBeenCalled();
    });

    it('rings while the user is away', () => {
        const {result} = renderRingtone({status: 'away'});

        act(() => {
            result.current.start(CALL);
        });

        expect(ring).toHaveBeenCalledWith('Calm');
    });

    it('stop() stops the ring and cancels the auto-stop timer', () => {
        jest.useFakeTimers();
        const {result} = renderRingtone({status: 'online'});

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            result.current.stop();
        });
        act(() => {
            jest.advanceTimersByTime(31000);
        });

        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('stop() before start() does not touch the host ringtone', () => {
        const {result} = renderRingtone({status: 'online'});

        act(() => {
            result.current.stop();
        });

        expect(stopRing).not.toHaveBeenCalled();
    });

    it('unmount stops the ring', () => {
        const {result, unmount} = renderRingtone({status: 'online'});

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            unmount();
        });

        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('does not start a second ring while already ringing for another call', () => {
        const {result} = renderRingtone({status: 'online'});

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            result.current.start({channelID: 'ch-1', hostName: 'Bob'});
        });

        expect(ring).toHaveBeenCalledTimes(1);
        expect(ring).toHaveBeenCalledWith('Calm');
        expect(stopRing).not.toHaveBeenCalled();

        act(() => {
            result.current.stop();
        });
        act(() => {
            result.current.start({channelID: 'ch-1', hostName: 'Bob'});
        });
        expect(ring).toHaveBeenCalledTimes(1);
        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('rings once per call', () => {
        const call: IncomingCall = {
            channelID: 'ch-1',
            roomID: 'room-1',
            hostUserID: 'host-1',
            hostName: 'Alice Tester',
            rungAt: 1000,
            receivedAt: 1000,
        };
        const {result} = renderRingtone({status: 'online', incomingCall: call});

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            result.current.stop();
        });
        act(() => {
            result.current.start(CALL);
        });

        expect(ring).toHaveBeenCalledTimes(1);
        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('rings for a new call that replaces the previous one in the same channel', () => {
        const first: IncomingCall = {
            channelID: 'ch-1',
            roomID: 'room-1',
            hostUserID: 'host-1',
            hostName: 'Alice Tester',
            rungAt: 1000,
            receivedAt: 1000,
        };
        const {result, setIncomingCall} = renderRingtone({status: 'online', incomingCall: first});

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            result.current.stop();
        });
        setIncomingCall({...first, roomID: 'room-2', rungAt: 2000, receivedAt: 2000});
        act(() => {
            result.current.start(CALL);
        });

        expect(ring).toHaveBeenCalledTimes(2);
        expect(stopRing).toHaveBeenCalledTimes(1);
    });

    it('does not throw when the host exposes no ring method', () => {
        window.WebappUtils = {};
        const {result} = renderRingtone({status: 'online'});

        expect(() => {
            act(() => {
                result.current.start(CALL);
            });
        }).not.toThrow();
        expect(stopRing).not.toHaveBeenCalled();
    });
});

describe('useRingtone desktop notification', () => {
    it('notifies once while the tab is hidden, with the channel URL and sound settings', () => {
        setVisibility('hidden');
        const {result, dispatch} = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true', calls_notification_sound: 'Cheerful'},
            memberNotifyProps: {desktop: 'all', desktop_sound: 'on', desktop_notification_sound: 'Hello', mark_unread: 'all'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledTimes(1);
        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            'Alice Tester',
            'Alice Tester is inviting you to a call',
            'ch-1',
            'team-1',
            false,
            'Hello',
            '/myteam/channels/town-square',
        );
        expect(dispatch).toHaveBeenCalledWith(notifyThunk);
        expect(notifyThunk).toHaveBeenCalledTimes(1);
        expect(ring).toHaveBeenCalledWith('Cheerful');
    });

    it('notifies once for a duplicate start of the same ring', () => {
        setVisibility('hidden');
        const incomingCall: IncomingCall = {
            channelID: 'ch-1',
            roomID: 'room-1',
            hostUserID: 'host-1',
            hostName: 'Alice Tester',
            rungAt: 1000,
            receivedAt: 1000,
        };
        const {result} = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true'},
            status: 'online',
            incomingCall,
        });

        act(() => {
            result.current.start(CALL);
        });
        act(() => {
            result.current.stop();
        });
        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledTimes(1);
        expect(notifyThunk).toHaveBeenCalledTimes(1);
    });

    it('skips the desktop notification when the channel is not in the store', () => {
        setVisibility('hidden');
        const {result} = renderRingtone({
            channel: null,
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).not.toHaveBeenCalled();
        expect(ring).toHaveBeenCalledTimes(1);
    });

    it('does not notify while the tab is visible', () => {
        const {result} = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).not.toHaveBeenCalled();
        expect(ring).toHaveBeenCalledTimes(1);
    });

    it('stays silent on the desktop notification when either desktop sound is turned off', () => {
        setVisibility('hidden');
        const {result} = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'false'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            'ch-1',
            'team-1',
            true,
            'Bing',
            '/myteam/channels/town-square',
        );
        jest.mocked(sendDesktopNotificationToMe).mockClear();

        const channelOff = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'true', desktop_sound: 'true'},
            memberNotifyProps: {desktop: 'all', desktop_sound: 'off'},
            status: 'online',
        });
        act(() => {
            channelOff.result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            'ch-1',
            'team-1',
            true,
            'Bing',
            '/myteam/channels/town-square',
        );
    });

    it('picks the channel notification sound before the user preference', () => {
        setVisibility('hidden');
        const {result} = renderRingtone({
            notifyProps: {desktop: 'all', desktop_notification_sound: 'Ripple'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            'ch-1',
            'team-1',
            true,
            'Ripple',
            expect.any(String),
        );
    });

    it('uses the URL of the current team for direct message channels', () => {
        setVisibility('hidden');
        const {result} = renderRingtone({
            channel: {name: 'u1__u2', team_id: '', type: 'D'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            expect.any(String),
            expect.any(String),
            'ch-1',
            '',
            true,
            'Bing',
            '/myteam/channels/u1__u2',
        );
    });

    it('writes the notification in German for German users', () => {
        setModuleLocale('de');
        setVisibility('hidden');
        const {result} = renderRingtone({status: 'online'});

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).toHaveBeenCalledWith(
            'Alice Tester',
            'Alice Tester lädt dich zu einem Anruf ein',
            'ch-1',
            'team-1',
            true,
            'Bing',
            '/myteam/channels/town-square',
        );
    });

    it.each([
        ['desktop notifications are off for the user', {notifyProps: {desktop: 'none'}, status: 'online'}],
        ['desktop notifications are off for the channel', {memberNotifyProps: {desktop: 'none'}, status: 'online'}],
        ['the user has Do Not Disturb on', {status: 'dnd'}],
        ['the user is out of office', {status: 'ooo'}],
        ['the channel is muted', {memberNotifyProps: {mark_unread: 'mention'}, status: 'online'}],
    ])('does not notify when %s', (_case, options) => {
        setVisibility('hidden');
        const {result} = renderRingtone(options);

        act(() => {
            result.current.start(CALL);
        });

        expect(sendDesktopNotificationToMe).not.toHaveBeenCalled();
    });

    it('notifies even when only the call ring sound is turned off', () => {
        setVisibility('hidden');
        const {result} = renderRingtone({
            notifyProps: {desktop: 'all', calls_desktop_sound: 'false', desktop_sound: 'true'},
            status: 'online',
        });

        act(() => {
            result.current.start(CALL);
        });

        expect(ring).not.toHaveBeenCalled();
        expect(sendDesktopNotificationToMe).toHaveBeenCalledTimes(1);
    });

    it('does not throw when the host exposes no desktop notification action', () => {
        setVisibility('hidden');
        window.WebappUtils = {};
        const {result} = renderRingtone({status: 'online'});

        expect(() => {
            act(() => {
                result.current.start(CALL);
            });
        }).not.toThrow();
    });
});
