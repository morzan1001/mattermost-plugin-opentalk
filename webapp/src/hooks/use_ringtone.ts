import {useCallback, useEffect, useRef} from 'react';
import {useStore} from 'react-redux';

import type {GlobalState} from '@mattermost/types/store';

import {t} from '../util/i18n';

const RING_LENGTH_MS = 30000;
const DEFAULT_RING_SOUND = 'Calm';
const DEFAULT_NOTIFICATION_SOUND = 'Bing';

export interface RingingCall {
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

function channelURL(state: GlobalState, channelID: string): string {
    const channel = state.entities.channels.channels[channelID];
    if (!channel) {
        return '';
    }
    const team = state.entities.teams.teams[channel.team_id || state.entities.teams.currentTeamId];
    return team ? `/${team.name}/channels/${channel.name}` : `/channels/${channel.name}`;
}

export function useRingtone(): {start: (call: RingingCall) => void; stop: () => void} {
    const store = useStore();
    const ringingRef = useRef(false);
    const ringTimerRef = useRef<number | null>(null);

    const stopSound = useCallback(() => {
        if (!ringingRef.current) {
            return;
        }
        ringingRef.current = false;
        window.WebappUtils?.notificationSounds?.stopRing?.();
    }, []);

    const stop = useCallback(() => {
        if (ringTimerRef.current !== null) {
            window.clearTimeout(ringTimerRef.current);
            ringTimerRef.current = null;
        }
        stopSound();
    }, [stopSound]);

    const start = useCallback((call: RingingCall) => {
        stop();

        const state = store.getState() as GlobalState;
        const rules = notificationRules(state, call.channelID);
        if (!rules) {
            return;
        }

        if (rules.ring) {
            const sounds = window.WebappUtils?.notificationSounds;
            if (typeof sounds?.ring === 'function') {
                ringingRef.current = true;
                sounds.ring(rules.ringSound);
                ringTimerRef.current = window.setTimeout(() => {
                    ringTimerRef.current = null;
                    stopSound();
                }, RING_LENGTH_MS);
            }
        }

        if (rules.desktopNotification && document.visibilityState === 'hidden') {
            const send = window.WebappUtils?.sendDesktopNotificationToMe;
            if (typeof send === 'function') {
                const channel = state.entities.channels.channels[call.channelID];
                const action = send(
                    call.hostName,
                    t({
                        de: `${call.hostName} lädt dich zu einem Anruf ein`,
                        en: `${call.hostName} is inviting you to a call`,
                    }),
                    call.channelID,
                    channel?.team_id ?? '',
                    !rules.desktopSound,
                    rules.notificationSound,
                    channelURL(state, call.channelID),
                );
                (store.dispatch as (action: unknown) => unknown)(action);
            }
        }
    }, [store, stop, stopSound]);

    useEffect(() => {
        return () => {
            stop();
        };
    }, [stop]);

    return {start, stop};
}
