jest.mock('./client/rest', () => ({
    ...jest.requireActual('./client/rest'),
    getConnectionStatus: jest.fn(),
    setRingtonePref: jest.fn(() => Promise.resolve()),
}));

jest.mock('./conference/controller', () => ({
    ...jest.requireActual('./conference/controller'),
    leaveActiveConference: jest.fn(() => Promise.resolve()),
    leaveEndedMeeting: jest.fn(),
    activeConferenceChannelID: jest.fn(),
    activeConferenceRoomID: jest.fn(),
}));

import type {Action, Store} from 'redux';

import type {PluginManifest} from '@mattermost/types/plugins';
import type {GlobalState} from '@mattermost/types/store';

import {getConnectionStatus, setRingtonePref} from './client/rest';
import KeycloakClientExport from './components/keycloak_client_export/component';
import {activeConferenceChannelID, activeConferenceRoomID, leaveActiveConference, leaveEndedMeeting} from './conference/controller';
import manifest from './manifest';
import Plugin from './plugin';
import type {PluginRegistry} from './types/mattermost-webapp';
import {RINGTONE_CHANGED_EVENT, ringtoneSettingKey} from './user_settings';
import {setModuleLocale, t} from './util/i18n';
import {PLUGIN_STATE_KEY} from './util/selectors';

const pluginId: string = manifest.id;

async function flushPromises(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Plugin', () => {
    const plugins: Plugin[] = [];

    afterEach(() => {
        plugins.splice(0).forEach((plugin) => plugin.uninitialize());
    });

    function setup() {
        let headerButtons = 0;
        const plugin = new Plugin();
        plugins.push(plugin);
        const registerReducer = jest.fn();
        const registerWebSocketEventHandler = jest.fn();
        const registry: PluginRegistry = {
            registerReducer,
            registerWebSocketEventHandler,
            registerPostTypeComponent: jest.fn(),
            registerRootComponent: jest.fn(),
            registerChannelHeaderButtonAction: jest.fn(() => `header-button-${headerButtons++}`),
            registerReconnectHandler: jest.fn(),
            unregisterComponent: jest.fn(),
            registerUserSettings: jest.fn(),
            registerAdminConsoleCustomSetting: jest.fn(),
        };
        const dispatch = jest.fn();
        const fakeStore = {dispatch, getState: jest.fn(), subscribe: jest.fn()};
        const store = fakeStore as typeof fakeStore & Store<GlobalState, Action>;
        return {plugin, registry, store, registerReducer, registerWebSocketEventHandler, dispatch};
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function stateWith(overrides: any = {}) {
        return {
            entities: {users: {currentUserId: 'me'}},
            [PLUGIN_STATE_KEY]: {session: {status: 'idle'}},
            ...overrides,
        };
    }

    function incomingHandler(setupResult: ReturnType<typeof setup>) {
        setupResult.plugin.initialize(setupResult.registry, setupResult.store);
        const handler = setupResult.registerWebSocketEventHandler.mock.calls.find(
            ([event]: [string]) => event === `custom_${pluginId}_incoming_call`,
        )?.[1];
        expect(handler).toBeDefined();
        return handler;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function foreignCallMsg(overrides: any = {}) {
        return {
            data: {
                channel_id: 'ch-1',
                room_id: 'room-1',
                host_user_id: 'someone-else',
                host_name: 'Alice',
                ...overrides,
            },
        };
    }

    function dispatchedReceived(dispatch: jest.Mock) {
        return dispatch.mock.calls.filter(
            ([action]: [{type?: string}]) => action?.type === 'opentalk/incoming_calls/received',
        );
    }

    it('initialize registers a reducer', () => {
        const {plugin, registry, store, registerReducer} = setup();
        plugin.initialize(registry, store);
        expect(registerReducer).toHaveBeenCalledTimes(1);
    });

    it("initialize renders the manifest's custom setting with the Keycloak client export", () => {
        const {plugin, registry, store} = setup();
        plugin.initialize(registry, store);

        expect(registry.registerAdminConsoleCustomSetting).toHaveBeenCalledWith('KeycloakClientExport', KeycloakClientExport, {showTitle: true});
        const settings = (manifest as PluginManifest).settings_schema?.sections?.flatMap((s) => s.settings);
        expect(settings?.find((s) => s.key === 'KeycloakClientExport')?.type).toBe('custom');
    });

    it("initialize seeds the imperative locale from the current user's profile", () => {
        const s = setup();
        (s.store.getState as jest.Mock).mockReturnValue(stateWith({entities: {users: {currentUserId: 'me', profiles: {me: {locale: 'de'}}}}}));
        try {
            s.plugin.initialize(s.registry, s.store);

            expect(t({de: 'Hallo', en: 'Hello'})).toBe('Hallo');
        } finally {
            setModuleLocale(undefined);
        }
    });

    it('follows a language change in imperative text, the settings title and the header tooltip', () => {
        const s = setup();
        let state = stateWith({entities: {users: {currentUserId: 'me', profiles: {me: {locale: 'en'}}}}});
        (s.store.getState as jest.Mock).mockImplementation(() => state);
        const unsubscribe = jest.fn();
        (s.store.subscribe as jest.Mock).mockReturnValue(unsubscribe);
        try {
            s.plugin.initialize(s.registry, s.store);
            const onStoreChange = (s.store.subscribe as jest.Mock).mock.calls[0][0];
            expect(t({de: 'Hallo', en: 'Hello'})).toBe('Hello');
            const headerButton = jest.mocked(s.registry.registerChannelHeaderButtonAction);
            expect(headerButton).toHaveBeenCalledTimes(1);
            expect(headerButton.mock.calls[0][3]).toBe('Start OpenTalk meeting');

            state = stateWith({entities: {users: {currentUserId: 'me', profiles: {me: {locale: 'de'}}}}});
            onStoreChange();

            expect(t({de: 'Hallo', en: 'Hello'})).toBe('Hallo');
            expect(s.registry.registerUserSettings).toHaveBeenCalledTimes(2);
            expect(jest.mocked(s.registry.registerUserSettings).mock.calls[1][0].sections.map((section: {title: string}) => section.title)).toEqual(['OpenTalk-Konto', 'Anrufe']);
            expect(s.registry.unregisterComponent).toHaveBeenCalledWith('header-button-0');
            expect(headerButton).toHaveBeenCalledTimes(2);
            expect(headerButton.mock.calls[1][3]).toBe('OpenTalk-Meeting starten');
            expect(headerButton.mock.calls[1][1]).toBe(headerButton.mock.calls[0][1]);

            s.plugin.uninitialize();
            expect(unsubscribe).toHaveBeenCalled();
        } finally {
            setModuleLocale(undefined);
        }
    });

    it('initialize subscribes to the user_connected_state ws event', () => {
        const {plugin, registry, store, registerWebSocketEventHandler} = setup();
        plugin.initialize(registry, store);
        expect(registerWebSocketEventHandler).toHaveBeenCalledWith(
            `custom_${pluginId}_user_connected_state`,
            expect.any(Function),
        );
    });

    it('ws-event-handler dispatches setConnected on incoming message', () => {
        const {plugin, registry, store, registerWebSocketEventHandler, dispatch} = setup();
        plugin.initialize(registry, store);
        const handler = registerWebSocketEventHandler.mock.calls[0][1];
        handler({data: {mm_user_id: 'u1', connected: true, email: 'alice@example.com'}});
        expect(dispatch).toHaveBeenCalledWith({
            type: 'opentalk/oauth/set_connected',
            connected: true,
            email: 'alice@example.com',
        });
    });

    it('hands the end of a device-code sign-in to the connect dialog, but no status it does not know', () => {
        const {plugin, registry, store, registerWebSocketEventHandler, dispatch} = setup();
        plugin.initialize(registry, store);
        const handler = registerWebSocketEventHandler.mock.calls.find(
            ([event]: [string]) => event === `custom_${pluginId}_device_connect_state`,
        )?.[1];

        handler({data: {mm_user_id: 'u1', status: 'denied'}});
        handler({data: {mm_user_id: 'u1', status: 'toString'}});

        const ends = dispatch.mock.calls.filter(([a]: [{type: string}]) => a.type === 'opentalk/device_connect/ended');
        expect(ends).toEqual([[{type: 'opentalk/device_connect/ended', status: 'denied'}]]);
    });

    it('has the connect dialog check its code when another surface replaced it or the websocket was down', () => {
        const {plugin, registry, store, registerWebSocketEventHandler, dispatch} = setup();
        (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});
        plugin.initialize(registry, store);
        const handler = registerWebSocketEventHandler.mock.calls.find(
            ([event]: [string]) => event === `custom_${pluginId}_device_connect_state`,
        )?.[1];
        const resyncs = () => dispatch.mock.calls.filter(([a]: [{type: string}]) => a.type === 'opentalk/device_connect/resync');

        handler({data: {mm_user_id: 'u1', status: 'replaced'}});
        expect(resyncs()).toHaveLength(1);
        expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/device_connect/ended'}));

        (registry.registerReconnectHandler as jest.Mock).mock.calls[0][0]();
        expect(resyncs()).toHaveLength(2);
    });

    describe('uninitialize', () => {
        beforeEach(() => {
            (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});
            (leaveActiveConference as jest.Mock).mockClear();
        });

        it('leaves the active conference and drops the devtools handle', () => {
            const s = setup();
            s.plugin.initialize(s.registry, s.store);
            expect(window).toHaveProperty('opentalk');

            s.plugin.uninitialize();

            expect(leaveActiveConference).toHaveBeenCalledTimes(1);
            expect(window).not.toHaveProperty('opentalk');
        });
    });

    it('incoming_call handler dispatches even when ringtone is disabled', () => {
        const s = setup();
        (s.store.getState as jest.Mock).mockReturnValue(stateWith());
        try {
            window.localStorage.setItem(ringtoneSettingKey, 'false');
            const handler = incomingHandler(s);

            handler(foreignCallMsg());

            expect(dispatchedReceived(s.dispatch)).toHaveLength(1);
        } finally {
            window.localStorage.removeItem(ringtoneSettingKey);
        }
    });

    it('incoming_call handler dispatches rings without a server timestamp (staleness is owned by the modal)', () => {
        const s = setup();
        (s.store.getState as jest.Mock).mockReturnValue(stateWith());
        const handler = incomingHandler(s);

        handler(foreignCallMsg({created_at_unix_ms: Date.now() - 60000}));

        expect(dispatchedReceived(s.dispatch)).toHaveLength(1);
    });

    it('incoming_call handler drops rings for calls hosted by myself', () => {
        const s = setup();
        (s.store.getState as jest.Mock).mockReturnValue(stateWith());
        const handler = incomingHandler(s);

        handler(foreignCallMsg({host_user_id: 'me'}));

        expect(dispatchedReceived(s.dispatch)).toHaveLength(0);
    });

    it('incoming_call handler drops re-rings for the channel the session is already in', () => {
        const s = setup();
        (s.store.getState as jest.Mock).mockReturnValue(
            stateWith({[PLUGIN_STATE_KEY]: {session: {status: 'connected', channelID: 'ch-1'}}}),
        );
        jest.mocked(activeConferenceChannelID).mockReturnValue('ch-1');
        try {
            const handler = incomingHandler(s);

            handler(foreignCallMsg({channel_id: 'ch-1'}));
            expect(dispatchedReceived(s.dispatch)).toHaveLength(0);

            // A ring for another channel still comes through.
            handler(foreignCallMsg({channel_id: 'ch-2', room_id: 'room-2'}));
            expect(dispatchedReceived(s.dispatch)).toHaveLength(1);
        } finally {
            jest.mocked(activeConferenceChannelID).mockReturnValue(undefined);
        }
    });

    // Between rejoin attempts the session slice is idle and has dropped the call.
    function reconnecting(s: ReturnType<typeof setup>) {
        (s.store.getState as jest.Mock).mockReturnValue(
            stateWith({[PLUGIN_STATE_KEY]: {session: {status: 'idle', reconnectAttempt: 1}}}),
        );
        jest.mocked(activeConferenceChannelID).mockReturnValue('ch-1');
        jest.mocked(activeConferenceRoomID).mockReturnValue('room-1');
    }

    it('incoming_call handler drops re-rings for the call a pending rejoin is restoring', () => {
        const s = setup();
        reconnecting(s);
        try {
            const handler = incomingHandler(s);

            handler(foreignCallMsg({channel_id: 'ch-1'}));

            expect(dispatchedReceived(s.dispatch)).toHaveLength(0);
        } finally {
            jest.mocked(activeConferenceChannelID).mockReturnValue(undefined);
            jest.mocked(activeConferenceRoomID).mockReturnValue(undefined);
        }
    });

    describe('meeting_ended ws handler', () => {
        it('hands the room to the controller and drops its ring and toast', () => {
            (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});
            const s = setup();
            const handler = wsHandler(s, 'meeting_ended');

            handler({data: {channel_id: 'ch-1', room_id: 'room-1'}});

            expect(leaveEndedMeeting).toHaveBeenCalledWith('room-1');
            expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/incoming_calls/cleared', payload: {channelID: 'ch-1', roomID: 'room-1'}});
            expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/active_meetings/ended', payload: {channelID: 'ch-1', roomID: 'room-1'}});
        });
    });

    describe('user_removed ws handler', () => {
        function userRemovedHandler(s: ReturnType<typeof setup>) {
            s.plugin.initialize(s.registry, s.store);
            const handler = s.registerWebSocketEventHandler.mock.calls.find(
                ([event]: [string]) => event === 'user_removed',
            )?.[1];
            expect(handler).toBeDefined();
            return handler;
        }

        function inMeeting(s: ReturnType<typeof setup>) {
            (s.store.getState as jest.Mock).mockReturnValue(
                stateWith({[PLUGIN_STATE_KEY]: {session: {status: 'connected', channelID: 'ch-1'}}}),
            );
            jest.mocked(activeConferenceChannelID).mockReturnValue('ch-1');
        }

        beforeEach(() => {
            (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});
            (leaveActiveConference as jest.Mock).mockClear();
            jest.mocked(activeConferenceChannelID).mockReturnValue(undefined);
        });

        it('leaves the meeting when the current user is removed from its channel', () => {
            const s = setup();
            inMeeting(s);
            const handler = userRemovedHandler(s);

            handler({
                event: 'user_removed',
                data: {channel_id: 'ch-1', remover_id: 'admin'},
                broadcast: {omit_users: null, user_id: 'me', channel_id: '', team_id: ''},
            });

            expect(leaveActiveConference).toHaveBeenCalledTimes(1);
        });

        it('leaves a pending reconnect when the current user is removed from its channel', () => {
            const s = setup();
            reconnecting(s);
            const handler = userRemovedHandler(s);

            handler({
                event: 'user_removed',
                data: {channel_id: 'ch-1', remover_id: 'admin'},
                broadcast: {omit_users: null, user_id: 'me', channel_id: '', team_id: ''},
            });

            expect(leaveActiveConference).toHaveBeenCalledTimes(1);
        });

        it('stays when the current user is removed from another channel', () => {
            const s = setup();
            inMeeting(s);
            const handler = userRemovedHandler(s);

            handler({
                event: 'user_removed',
                data: {channel_id: 'ch-2', remover_id: 'admin'},
                broadcast: {omit_users: null, user_id: 'me', channel_id: '', team_id: ''},
            });

            expect(leaveActiveConference).not.toHaveBeenCalled();
        });

        it('stays when another member is removed from the meeting channel', () => {
            const s = setup();
            inMeeting(s);
            const handler = userRemovedHandler(s);

            handler({
                event: 'user_removed',
                data: {user_id: 'someone-else', remover_id: 'admin'},
                broadcast: {omit_users: null, user_id: '', channel_id: 'ch-1', team_id: ''},
            });

            expect(leaveActiveConference).not.toHaveBeenCalled();
        });
    });

    function wsHandler(s: ReturnType<typeof setup>, eventName: string) {
        s.plugin.initialize(s.registry, s.store);
        const handler = s.registerWebSocketEventHandler.mock.calls.find(
            ([event]: [string]) => event === `custom_${pluginId}_${eventName}`,
        )?.[1];
        expect(handler).toBeDefined();
        return handler;
    }

    describe('ringtone preference sync', () => {
        let events: Array<CustomEvent<boolean>>;
        const recordEvent = (e: Event) => {
            events.push(e as CustomEvent<boolean>);
        };
        beforeEach(() => {
            window.localStorage.clear();

            // Neutral seed default; individual tests override the payload.
            (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});
            events = [];
            window.addEventListener(RINGTONE_CHANGED_EVENT, recordEvent);
        });

        afterEach(() => {
            window.removeEventListener(RINGTONE_CHANGED_EVENT, recordEvent);
            window.localStorage.clear();
        });

        describe('connection seeding', () => {
            it('initialize returns without waiting for the snapshot, which is applied once it arrives', async () => {
                const s = setup();
                let resolveMe: (me: {connected: boolean}) => void = () => {};
                (getConnectionStatus as jest.Mock).mockReturnValue(new Promise((resolve) => {
                    resolveMe = resolve;
                }));

                expect(s.plugin.initialize(s.registry, s.store)).toBeUndefined();

                expect(s.registerReducer).toHaveBeenCalledTimes(1);
                expect(s.registry.registerChannelHeaderButtonAction).toHaveBeenCalledTimes(1);
                expect(s.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/oauth/connection_seeded'}));

                resolveMe({connected: true});
                await flushPromises();

                expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/connection_seeded', connected: true, since: 0});
            });

            it('tags the snapshot with the change count at request time, so a newer pushed change wins', async () => {
                const s = setup();
                (s.store.getState as jest.Mock).mockReturnValue(stateWith({[PLUGIN_STATE_KEY]: {session: {status: 'idle'}, oauth: {connection: 'connected', changes: 3}}}));
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/connection_seeded', connected: false, since: 3});
            });

            it('leaves the connection as it is when the lookup fails', async () => {
                const s = setup();
                const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
                (getConnectionStatus as jest.Mock).mockRejectedValue(new Error('HTTP 503'));
                try {
                    s.plugin.initialize(s.registry, s.store);
                    await flushPromises();
                } finally {
                    warn.mockRestore();
                }

                expect(s.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/oauth/connection_seeded'}));
                expect(s.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({type: 'opentalk/oauth/set_connected'}));
            });

            it('records how the admin lets users connect their OpenTalk account', async () => {
                const s = setup();
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false, connect_method: 'device'});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/connect_method_set', connectMethod: 'device'});
            });

            it('records the linked account', async () => {
                const s = setup();
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: true, email: 'alice@example.com'});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(s.dispatch).toHaveBeenCalledWith({type: 'opentalk/oauth/connection_seeded', connected: true, since: 0, email: 'alice@example.com'});
            });

            it('applies me.ringtone_enabled locally without echoing a POST', async () => {
                const s = setup();
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: true, ringtone_enabled: false});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(window.localStorage.getItem(ringtoneSettingKey)).toBe('false');
                expect(events).toHaveLength(1);
                expect(events[0].detail).toBe(false);
                expect(setRingtonePref).not.toHaveBeenCalled();
            });

            it('seeds true when the server reports an enabled ringtone', async () => {
                const s = setup();
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: false, ringtone_enabled: true});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(window.localStorage.getItem(ringtoneSettingKey)).toBe('true');
                expect(events[0].detail).toBe(true);
            });

            it('leaves the local setting untouched when me omits ringtone_enabled', async () => {
                const s = setup();
                (getConnectionStatus as jest.Mock).mockResolvedValue({connected: true});

                s.plugin.initialize(s.registry, s.store);
                await flushPromises();

                expect(window.localStorage.getItem(ringtoneSettingKey)).toBeNull();
                expect(events).toHaveLength(0);
                expect(setRingtonePref).not.toHaveBeenCalled();
            });
        });

        describe('ring_setting_changed ws handler', () => {
            it('stores the change locally for the own user without POSTing', () => {
                const s = setup();
                (s.store.getState as jest.Mock).mockReturnValue(stateWith());
                const handler = wsHandler(s, 'ring_setting_changed');

                handler({data: {mm_user_id: 'me', enabled: false}});

                expect(window.localStorage.getItem(ringtoneSettingKey)).toBe('false');
                expect(events).toHaveLength(1);
                expect(events[0].detail).toBe(false);
                expect(setRingtonePref).not.toHaveBeenCalled();
            });

            it('ignores changes for other users', () => {
                const s = setup();
                (s.store.getState as jest.Mock).mockReturnValue(stateWith());
                const handler = wsHandler(s, 'ring_setting_changed');

                handler({data: {mm_user_id: 'someone-else', enabled: false}});

                expect(window.localStorage.getItem(ringtoneSettingKey)).toBeNull();
                expect(events).toHaveLength(0);
            });
        });

        describe('window.opentalk handle', () => {
            it('ringtone() persists and POSTs the preference', () => {
                const s = setup();
                (s.store.getState as jest.Mock).mockReturnValue(stateWith());
                s.plugin.initialize(s.registry, s.store);

                const returned = window.opentalk?.ringtone(false);

                expect(returned).toBe(false);
                expect(window.localStorage.getItem(ringtoneSettingKey)).toBe('false');
                expect(setRingtonePref).toHaveBeenCalledTimes(1);
                expect(setRingtonePref).toHaveBeenCalledWith(false);
            });

            it('killRing clears the slice and disables the ringtone persistently', () => {
                const s = setup();
                (s.store.getState as jest.Mock).mockReturnValue(stateWith());
                s.plugin.initialize(s.registry, s.store);

                window.opentalk?.killRing();

                expect(s.dispatch).toHaveBeenCalledWith(
                    expect.objectContaining({type: 'opentalk/incoming_calls/reset'}),
                );
                expect(window.localStorage.getItem(ringtoneSettingKey)).toBe('false');
                expect(setRingtonePref).toHaveBeenCalledWith(false);
            });
        });
    });
});
