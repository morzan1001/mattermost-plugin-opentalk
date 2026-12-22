import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {getActiveMeeting, getConnectionStatus} from './client/rest';
import KeycloakClientExport from './components/keycloak_client_export/component';
import {
    activeConferenceChannelID,
    setActiveStore,
    toggleMic,
    toggleCam,
    toggleScreenShare,
    leaveActiveConference,
    endActiveMeeting,
    leaveEndedMeeting,
    debugState,
} from './conference/controller';
import {handleCallJoinRequest, type CallJoinRequest} from './conference/join_request';
import manifest from './manifest';
import {mountPopoutNoticeRoot, mountSessionRoot, registerCallHostComponents} from './root';
import reducer from './store/reducer';
import {activeMeetingStarted, activeMeetingEnded, activeMeetingSnapshot} from './store/slice_active_meetings';
import {deviceConnectEnded, deviceConnectResync, isDeviceConnectEnd} from './store/slice_device_connect';
import {incomingCallReceived, incomingCallCleared} from './store/slice_incoming_calls';
import {noticeSet} from './store/slice_notice';
import {connectionSeeded, connectMethodSet, setConnected} from './store/slice_oauth';
import type {DirectCallOutcome} from './store/slice_session';
import type {PluginRegistry} from './types/mattermost-webapp';
import {registerOpenTalkUserSettings} from './user_settings';
import {setModuleLocale, t} from './util/i18n';
import {isPopoutWindow} from './util/popouts';
import {
    selectActiveMeetingChanges,
    selectCurrentChannelId,
    selectCurrentUserId,
    selectCurrentUserLocale,
    selectNotice,
    selectOAuthChanges,
    selectOAuthConnection,
    selectOAuthEmail,
} from './util/selectors';

declare global {
    interface Window {
        opentalk?: {
            state: typeof debugState;
            toggleMic: typeof toggleMic;
            toggleCam: typeof toggleCam;
            toggleScreenShare: typeof toggleScreenShare;
            leave: typeof leaveActiveConference;
            end: typeof endActiveMeeting;
        };
    }
}

const pluginId: string = manifest.id;

interface ConnectedStateMessage {
    data: {
        mm_user_id: string;
        connected: boolean;
        email?: string;
    };
}

interface DeviceConnectStateMessage {
    data: {
        status: unknown;
    };
}

interface MeetingEndedMessage {
    data: {
        channel_id: string;
        room_id: string;
        outcome?: DirectCallOutcome;
        declined_user_ids?: string[];
    };
}

interface IncomingCallMessage {
    data: {
        channel_id: string;
        room_id: string;
        host_user_id: string;
        host_name: string;
        rung_at?: number;
        post_id?: string;
    };
}

interface MeetingStartedMessage {
    data: {
        channel_id: string;
        room_id: string;
        host_user_id: string;
        host_name: string;
        post_id?: string;
    };
}

interface IncomingCallDismissedMessage {
    data: {
        channel_id: string;
        room_id: string;
        mm_user_id: string;
    };
}

interface CallJoinRequestMessage {
    data: CallJoinRequest;
}

// Only the copy addressed to the removed user (broadcast.user_id) carries data.channel_id.
interface UserRemovedMessage {
    data: {
        channel_id?: string;
    };
    broadcast: {
        user_id: string;
    };
}

// A failed call offered to reconnect the account; once connected that offer is stale and becomes the result.
function retireReauthNotice(store: Store<GlobalState, Action>): void {
    const state = store.getState();
    if (selectOAuthConnection(state) !== 'connected' || selectNotice(state).action !== 'connect') {
        return;
    }
    const email = selectOAuthEmail(state);
    const message = email ? t({de: `Mit OpenTalk verbunden als ${email}`, en: `Connected to OpenTalk as ${email}`}) : t({de: 'Mit OpenTalk verbunden', en: 'Connected to OpenTalk'});
    store.dispatch(noticeSet({kind: 'info', message}));
}

export default class Plugin {
    private stopFollowingLocale?: () => void;
    private unmountRoot?: () => void;

    public initialize(registry: PluginRegistry, store: Store<GlobalState, Action>): void {
        setActiveStore(store);
        registry.registerReducer(reducer);
        registerCallHostComponents(registry, store);

        // A popout has its own store and JS realm; hosting the session surfaces there would mirror the call.
        if (isPopoutWindow()) {
            this.unmountRoot = mountPopoutNoticeRoot(store);
        } else {
            this.unmountRoot = mountSessionRoot(store);
        }

        // Browser-devtools handle: window.opentalk.state() / toggleMic() etc.
        window.opentalk = {
            state: debugState,
            toggleMic,
            toggleCam,
            toggleScreenShare,
            leave: leaveActiveConference,
            end: endActiveMeeting,
        };

        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_user_connected_state`,
            (msg: ConnectedStateMessage) => {
                store.dispatch(setConnected(msg.data.connected === true, msg.data.email));
                retireReauthNotice(store);
            },
        );
        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_device_connect_state`,
            (msg: DeviceConnectStateMessage) => {
                if (msg.data.status === 'replaced') {
                    store.dispatch(deviceConnectResync());
                } else if (isDeviceConnectEnd(msg.data.status)) {
                    store.dispatch(deviceConnectEnded(msg.data.status));
                }
            },
        );

        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_meeting_ended`,
            (msg: MeetingEndedMessage) => {
                // Cluster nodes do not order their events, so the end of an older meeting
                // in this channel can arrive after the next one started.
                leaveEndedMeeting(msg.data.room_id, {outcome: msg.data.outcome, declinedUserIDs: msg.data.declined_user_ids});
                store.dispatch(incomingCallCleared({channelID: msg.data.channel_id, roomID: msg.data.room_id}));
                store.dispatch(activeMeetingEnded({channelID: msg.data.channel_id, roomID: msg.data.room_id}));
            },
        );
        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_meeting_started`,
            (msg: MeetingStartedMessage) => {
                store.dispatch(activeMeetingStarted({
                    channelID: msg.data.channel_id,
                    roomID: msg.data.room_id,
                    hostUserID: msg.data.host_user_id,
                    hostName: msg.data.host_name,
                    postID: msg.data.post_id,
                    receivedAt: Date.now(),
                }));
            },
        );
        const seenRings = new Set<string>();
        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_incoming_call`,
            (msg: IncomingCallMessage) => {
                const myId = selectCurrentUserId(store.getState());

                const ownCall = Boolean(myId && msg.data.host_user_id === myId);

                // A re-ring for the call this tab is in, or is rejoining between attempts:
                // declining or letting it time out would flip the live meeting to MISSED.
                const alreadyHere = activeConferenceChannelID() === msg.data.channel_id;

                // Verbose-level only; visible when devtools is set to Verbose.
                // eslint-disable-next-line no-console
                console.debug('[opentalk] incoming_call received', {
                    channel_id: msg.data.channel_id,
                    host_user_id: msg.data.host_user_id,
                    my_id: myId,
                    own_call: ownCall,
                    already_here: alreadyHere,
                    will_dispatch: !ownCall && !alreadyHere,
                });

                if (ownCall || alreadyHere) {
                    return;
                }

                // DM/GM rings arrive channel-scoped and user-scoped; only a new rung_at is a new ring.
                const ringKey = msg.data.rung_at === undefined ? undefined : `${msg.data.channel_id}:${msg.data.room_id}:${msg.data.rung_at}`;
                if (ringKey !== undefined) {
                    if (seenRings.has(ringKey)) {
                        return;
                    }
                    seenRings.add(ringKey);
                    if (seenRings.size > 200) {
                        const oldest = seenRings.values().next().value;
                        if (oldest !== undefined) {
                            seenRings.delete(oldest);
                        }
                    }
                }

                store.dispatch(incomingCallReceived({
                    channelID: msg.data.channel_id,
                    roomID: msg.data.room_id,
                    hostUserID: msg.data.host_user_id,
                    hostName: msg.data.host_name,
                    rungAt: msg.data.rung_at,
                    receivedAt: Date.now(),
                }));
            },
        );

        // Sync dismissals across tabs of the same user.
        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_incoming_call_dismissed`,
            (msg: IncomingCallDismissedMessage) => {
                if (msg.data.mm_user_id === selectCurrentUserId(store.getState())) {
                    store.dispatch(incomingCallCleared({channelID: msg.data.channel_id, roomID: msg.data.room_id}));
                }
            },
        );
        registry.registerWebSocketEventHandler(
            `custom_${pluginId}_call_join_request`,
            (msg: CallJoinRequestMessage) => {
                handleCallJoinRequest(msg.data, store);
            },
        );
        registerOpenTalkUserSettings(registry);
        registry.registerAdminConsoleCustomSetting('KeycloakClientExport', KeycloakClientExport, {showTitle: true});

        // A user removed from the meeting's channel must not stay in a ghost session.
        registry.registerWebSocketEventHandler(
            'user_removed',
            (msg: UserRemovedMessage) => {
                if (msg.broadcast.user_id === selectCurrentUserId(store.getState()) && activeConferenceChannelID() === msg.data.channel_id) {
                    leaveActiveConference();
                }
            },
        );

        // The websocket only delivers meeting deltas, and never one for the host of a new call.
        let observedChannel = selectCurrentChannelId(store.getState());
        const seedRequests = new Map<string, number>();
        let seedCount = 0;
        const seedActiveMeeting = async (channelID: string) => {
            const request = ++seedCount;
            seedRequests.set(channelID, request);
            const since = selectActiveMeetingChanges(store.getState(), channelID);
            try {
                const meeting = await getActiveMeeting(channelID);
                if (seedRequests.get(channelID) !== request) {
                    return;
                }
                store.dispatch(activeMeetingSnapshot({
                    channelID,
                    since,
                    meeting: meeting ? {
                        channelID,
                        roomID: meeting.room_id,
                        hostUserID: meeting.host_user_id,
                        hostName: meeting.host_name,
                        postID: meeting.post_id,
                        receivedAt: Date.now(),
                    } : null,
                }));
            } catch (err) {
                // The slice stays as it is; live websocket events still update it.
                // eslint-disable-next-line no-console
                console.warn('[opentalk] loading the channel\'s active meeting failed:', err);
            }
        };
        if (observedChannel) {
            seedActiveMeeting(observedChannel);
        }

        // Mattermost changes the language without re-initializing plugins (and may load the
        // profile after this call); imperative text and the string-only settings title follow it here.
        let locale = selectCurrentUserLocale(store.getState());
        setModuleLocale(locale);
        this.stopFollowingLocale = store.subscribe(() => {
            const state = store.getState();
            const next = selectCurrentUserLocale(state);
            if (next !== locale) {
                locale = next;
                setModuleLocale(next);
                registerOpenTalkUserSettings(registry);
            }
            const channelID = selectCurrentChannelId(state);
            if (channelID !== observedChannel) {
                observedChannel = channelID;
                if (channelID) {
                    seedActiveMeeting(channelID);
                }
            }
        });

        // Re-seed the connection snapshot after a websocket reconnect: the
        // custom WS events deliver deltas, not snapshots, so a network blip or
        // laptop-sleep would otherwise leave a stale connection state.
        const seedConnectionStatus = async () => {
            const since = selectOAuthChanges(store.getState());
            try {
                const me = await getConnectionStatus();
                store.dispatch(connectionSeeded(me.connected, since, me.email));
                if (me.connect_method) {
                    store.dispatch(connectMethodSet(me.connect_method));
                }
                retireReauthNotice(store);
            } catch (err) {
                // The connection stays as it was; starting a meeting surfaces the server's answer.
                // eslint-disable-next-line no-console
                console.warn('[opentalk] loading the OpenTalk connection state failed:', err);
            }
        };
        registry.registerReconnectHandler(() => {
            seedConnectionStatus();
            const channelID = selectCurrentChannelId(store.getState());
            if (channelID) {
                seedActiveMeeting(channelID);
            }
            store.dispatch(deviceConnectResync());
        });

        // Seed OAuth state immediately on load — the WS broadcast only delivers
        // state changes, not the current snapshot on page load. Not awaited:
        // Mattermost holds its first render until every plugin's initialize settles.
        seedConnectionStatus();
    }

    // Mattermost unmounts our components on disable, upgrade or failed init, but module state such as a live call survives.
    public uninitialize(): void {
        this.stopFollowingLocale?.();
        this.stopFollowingLocale = undefined;
        this.unmountRoot?.();
        this.unmountRoot = undefined;
        leaveActiveConference();
        delete window.opentalk;
    }
}
