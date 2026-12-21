import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {startConnectFlow} from '../../client/connect';
import {createMeeting, getOrCreateDeviceSecret, MeetingActiveError} from '../../client/rest';
import {startConferenceConnection} from '../../conference/controller';
import {reportFailure} from '../../conference/notices';
import {noticeSet} from '../../store/slice_notice';
import {selectCurrentDisplayName} from '../../util/display_name';
import {t} from '../../util/i18n';
import {selectConnectMethod, selectCurrentUserId, selectOAuthConnected} from '../../util/selectors';

export function startMeetingAction(store: Store<GlobalState, Action>) {
    return async (channel?: {id: string}) => {
        // The App Bar also offers this action in Threads and Drafts, where no channel is open.
        if (!channel) {
            store.dispatch(noticeSet({
                kind: 'info',
                message: t({de: 'Öffne zuerst einen Kanal, um ein OpenTalk-Meeting zu starten.', en: 'Open a channel first to start an OpenTalk meeting.'}),
            }));
            return;
        }

        if (!selectOAuthConnected(store.getState())) {
            startConnectFlow(store.dispatch, selectConnectMethod(store.getState()));
            return;
        }
        try {
            await createMeeting(channel.id, getOrCreateDeviceSecret(selectCurrentUserId(store.getState())!));

            // Success: the bot-post arrives via the channel WebSocket from
            // Mattermost; nothing else to do here.
        } catch (e: unknown) {
            if (e instanceof MeetingActiveError) {
                // A meeting is already active in this channel — auto-join it.
                const displayName = selectCurrentDisplayName(store.getState());
                await startConferenceConnection(e.roomID, channel.id, displayName, store);
                return;
            }
            reportFailure(store.dispatch, {de: 'Meeting konnte nicht erstellt werden', en: 'Failed to create the meeting'}, e);
        }
    };
}
