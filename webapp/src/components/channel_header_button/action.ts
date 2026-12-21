import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {startConnectFlow} from '../../client/connect';
import {createMeeting, getOrCreateDeviceSecret, MeetingActiveError} from '../../client/rest';
import {activeConferenceChannelID, startConferenceConnection} from '../../conference/controller';
import {reportFailure} from '../../conference/notices';
import {noticeSet} from '../../store/slice_notice';
import {selectCurrentDisplayName} from '../../util/display_name';
import {t} from '../../util/i18n';
import {selectConnectMethod, selectCurrentUserId, selectOAuthConnection} from '../../util/selectors';

export function startMeetingAction(store: Store<GlobalState, Action>) {
    let creating = false;

    return async (channel?: {id: string}) => {
        // The App Bar also offers this action in Threads and Drafts, where no channel is open.
        if (!channel) {
            store.dispatch(noticeSet({
                kind: 'info',
                message: t({de: 'Öffne zuerst einen Kanal, um ein OpenTalk-Meeting zu starten.', en: 'Open a channel first to start an OpenTalk meeting.'}),
            }));
            return;
        }

        // While the connection is unknown the server decides; it answers reauth_required when there is none.
        const state = store.getState();
        if (selectOAuthConnection(state) === 'disconnected') {
            startConnectFlow(store.dispatch, selectConnectMethod(state));
            return;
        }

        // A meeting created here would ring the channel while its host sits in another call.
        const current = activeConferenceChannelID();
        if (current) {
            const message = current === channel.id ? t({de: 'Du bist bereits in diesem Meeting.', en: 'You are already in this meeting.'}) : t({de: 'Du bist bereits in einem Meeting. Verlasse es, um ein neues zu starten.', en: 'You are already in a meeting. Leave it to start a new one.'});
            store.dispatch(noticeSet({kind: 'info', message}));
            return;
        }
        if (creating) {
            return;
        }
        creating = true;
        const displayName = selectCurrentDisplayName(state);
        try {
            const meeting = await createMeeting(channel.id, getOrCreateDeviceSecret(selectCurrentUserId(state)!));
            await startConferenceConnection(meeting.room_id, channel.id, displayName, store, meeting.websocket_url);
        } catch (e: unknown) {
            if (e instanceof MeetingActiveError) {
                await startConferenceConnection(e.roomID, channel.id, displayName, store);
                return;
            }
            reportFailure(store.dispatch, {de: 'Meeting konnte nicht erstellt werden', en: 'Failed to create the meeting'}, e);
        } finally {
            creating = false;
        }
    };
}
