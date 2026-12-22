import {useCallback, useEffect} from 'react';
import {useStore} from 'react-redux';

import type {GlobalState} from '@mattermost/types/store';

import {t} from '../util/i18n';
import {selectIncomingCallsByChannelID} from '../util/selectors';

const RING_LENGTH_MS = 30000;
const DEFAULT_RING_SOUND = 'Calm';
const DEFAULT_NOTIFICATION_SOUND = 'Bing';

interface RingingCall {
    channelID: string;
    hostName: string;
}

interface NotificationRules {
    ring: boolean;
    desktopSound: boolean;
    desktopNotification: boolean;
    ringSound: string;
    notificationSound: string;
}

interface RingState {
    ringing: boolean;
    timer: number | null;
    didRing: Set<string>;
    didNotify: Set<string>;
}

const ringStates = new WeakMap<object, RingState>();

function ringStateOf(store: object): RingState {
    let state = ringStates.get(store);
    if (!state) {
        state = {ringing: false, timer: null, didRing: new Set(), didNotify: new Set()};
        ringStates.set(store, state);
    }
    return state;
}

function stopRingSound(state: RingState): void {
    if (!state.ringing) {
        return;
    }
    state.ringing = false;
    window.WebappUtils?.notificationSounds?.stopRing?.();
}

// Mirrors the Calls plugin: channel mute, DND/OOO and the user's notification props gate ringing and notifications.
function notificationRules(state: GlobalState, channelID: string): NotificationRules | null {
    const {currentUserId, profiles, statuses} = state.entities.users;
    const user = profiles[currentUserId];
    if (!user) {
        return null;
    }
    const member = state.entities.channels.myMembers[channelID];
    const status = statuses[currentUserId];
    if (!member || member.notify_props?.mark_unread === 'mention' || status === 'dnd' || status === 'ooo') {
        return null;
    }
    const props = user.notify_props;
    return {
        ring: !props || ((props.calls_desktop_sound || 'true') === 'true' && props.desktop !== 'none'),
        desktopSound: member.notify_props?.desktop_sound !== 'off' && (!props || props.desktop_sound === 'true'),
        desktopNotification: member.notify_props?.desktop !== 'none' && (!props || props.desktop !== 'none'),
        ringSound: props?.calls_notification_sound || DEFAULT_RING_SOUND,
        notificationSound: member.notify_props?.desktop_notification_sound || props?.desktop_notification_sound || DEFAULT_NOTIFICATION_SOUND,
    };
}

// The incoming call record carries the room and arrival time that make one ring distinct from the next in the same channel.
function callKey(state: GlobalState, call: RingingCall): string {
    const stored = selectIncomingCallsByChannelID(state)[call.channelID];
    return stored ? `${stored.channelID}:${stored.roomID}:${stored.receivedAt}` : `${call.channelID}:${call.hostName}`;
}

export function useRingtone(): {start: (call: RingingCall) => void; stop: () => void} {
    const store = useStore();

    const stop = useCallback(() => {
        const state = ringStateOf(store);
        if (state.timer !== null) {
            window.clearTimeout(state.timer);
            state.timer = null;
        }
        stopRingSound(state);
    }, [store]);

    const start = useCallback((call: RingingCall) => {
        const state = store.getState() as GlobalState;
        const rules = notificationRules(state, call.channelID);
        if (!rules) {
            return;
        }
        const ringState = ringStateOf(store);
        const key = callKey(state, call);

        if (rules.ring) {
            const sounds = window.WebappUtils?.notificationSounds;
            if (ringState.ringing) {
                ringState.didRing.add(key);
            } else if (!ringState.didRing.has(key) && typeof sounds?.ring === 'function') {
                ringState.didRing.add(key);
                ringState.ringing = true;
                sounds.ring(rules.ringSound);
                ringState.timer = window.setTimeout(() => {
                    ringState.timer = null;
                    stopRingSound(ringState);
                }, RING_LENGTH_MS);
            }
        }

        if (rules.desktopNotification && document.visibilityState === 'hidden') {
            const channel = state.entities.channels.channels[call.channelID];
            const send = window.WebappUtils?.sendDesktopNotificationToMe;
            if (!channel || typeof send !== 'function' || ringState.didNotify.has(key)) {
                return;
            }
            ringState.didNotify.add(key);
            const team = state.entities.teams.teams[channel.team_id || state.entities.teams.currentTeamId];
            const action = send(
                call.hostName,
                t({
                    de: `${call.hostName} lädt dich zu einem Anruf ein`,
                    en: `${call.hostName} is inviting you to a call`,
                }),
                call.channelID,
                channel.team_id || '',
                !rules.desktopSound,
                rules.notificationSound,
                team ? `/${team.name}/channels/${channel.name}` : `/channels/${channel.name}`,
            );
            (store.dispatch as (action: unknown) => unknown)(action);
        }
    }, [store]);

    useEffect(() => {
        return () => {
            stop();
        };
    }, [stop]);

    return {start, stop};
}
