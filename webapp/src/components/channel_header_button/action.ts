import type {Store, Action} from 'redux';

import type {GlobalState} from '@mattermost/types/store';

import {startConnectFlow} from '../../client/connect';
import {createMeeting, getOrCreateDeviceSecret, MeetingActiveError} from '../../client/rest';
import {activeConferenceChannelID, startConferenceConnection} from '../../conference/controller';
import {reportFailure} from '../../conference/notices';
import {callEntryFinished, callEntryStarted} from '../../store/slice_call_button';
import {noticeSet} from '../../store/slice_notice';
import {selectCurrentDisplayName} from '../../util/display_name';
import {t, type Translatable} from '../../util/i18n';
import {isPopoutWindow} from '../../util/popouts';
import {
    selectActiveMeetingsByChannelID,
    selectCallEntry,
    selectChannelCallBlock,
    selectConnectMethod,
    selectCurrentUserId,
    selectOAuthConnection,
    type CallBlockReason,
} from '../../util/selectors';

export type CallEntryBlock = CallBlockReason | 'popout';

const BLOCK_TEXT: Record<CallEntryBlock, Translatable> = {
    popout: {de: 'OpenTalk-Anrufe sind nur im Hauptfenster verfügbar.', en: 'OpenTalk calls are only available in the main window.'},
    archived: {de: 'OpenTalk-Anrufe sind in archivierten Kanälen nicht verfügbar.', en: 'OpenTalk calls are not available in archived channels.'},
    deactivated_dm: {
        de: 'OpenTalk-Anrufe sind in Direktnachrichten mit einem deaktivierten Benutzer nicht verfügbar.',
        en: 'OpenTalk calls are not available in direct messages with a deactivated user.',
    },
    in_call: {de: 'Du bist bereits in diesem Anruf.', en: 'You are already in this call.'},
};

export function callEntryBlockText(reason: CallEntryBlock): Translatable {
    return BLOCK_TEXT[reason];
}

function callEntryBlock(state: GlobalState, channelID: string): CallEntryBlock | null {
    if (isPopoutWindow()) {
        return 'popout';
    }
    return selectChannelCallBlock(state, channelID);
}

export function startMeetingAction(store: Store<GlobalState, Action>) {
    return async (channel?: {id: string} | null) => {
        if (!channel) {
            store.dispatch(noticeSet({
                kind: 'info',
                message: t({de: 'Öffne zuerst einen Kanal, um einen OpenTalk-Anruf zu starten.', en: 'Open a channel first to start an OpenTalk call.'}),
            }));
            return;
        }

        const state = store.getState();
        const block = callEntryBlock(state, channel.id);
        if (block) {
            store.dispatch(noticeSet({kind: 'info', message: t(BLOCK_TEXT[block])}));
            return;
        }

        // While the connection is unknown the server decides; it answers reauth_required when there is none.
        if (selectOAuthConnection(state) === 'disconnected') {
            startConnectFlow(store.dispatch, selectConnectMethod(state));
            return;
        }

        // A meeting created here would ring the channel while its host sits another call.
        const current = activeConferenceChannelID();
        if (current) {
            const message = current === channel.id ? t(BLOCK_TEXT.in_call) : t({de: 'Du bist bereits in einem Anruf. Verlasse ihn, um einen neuen zu starten.', en: 'You are already in a call. Leave it to start a new one.'});
            store.dispatch(noticeSet({kind: 'info', message}));
            return;
        }
        if (selectCallEntry(state)) {
            return;
        }

        store.dispatch(callEntryStarted({channelID: channel.id, joining: Boolean(selectActiveMeetingsByChannelID(state)[channel.id])}));
        const displayName = selectCurrentDisplayName(state);
        try {
            const meeting = await createMeeting(channel.id, getOrCreateDeviceSecret(selectCurrentUserId(state)!));
            await startConferenceConnection(meeting.room_id, channel.id, displayName, store, meeting.websocket_url);
        } catch (e: unknown) {
            if (e instanceof MeetingActiveError) {
                await startConferenceConnection(e.roomID, channel.id, displayName, store);
                return;
            }
            reportFailure(store.dispatch, {de: 'Der Anruf konnte nicht gestartet werden', en: 'Failed to start the call'}, e);
        } finally {
            store.dispatch(callEntryFinished());
        }
    };
}
