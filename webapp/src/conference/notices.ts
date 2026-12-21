import type {EndReason} from './signaling/conference_room';

import type {NoticeKind} from '../store/slice_notice';
import {t, type Translatable} from '../util/i18n';

const MEETING_ENDED: Translatable = {de: 'Das Meeting wurde beendet', en: 'The meeting has ended'};

const ENDED_NOTICES: Record<EndReason, {kind: NoticeKind; text: Translatable}> = {
    encrypted: {
        kind: 'error',
        text: {
            de: 'Dieses Meeting ist Ende-zu-Ende-verschlüsselt. Das unterstützt Mattermost nicht; bitte tritt über die OpenTalk-Web-App bei.',
            en: 'This meeting is end-to-end encrypted, which Mattermost does not support. Please join through the OpenTalk web app.',
        },
    },
    kicked: {kind: 'error', text: {de: 'Ein Moderator hat dich aus dem Meeting entfernt', en: 'A moderator removed you from the meeting'}},
    banned: {kind: 'error', text: {de: 'Ein Moderator hat dich aus dem Meeting ausgeschlossen', en: 'A moderator banned you from the meeting'}},
    guest_access_disabled: {kind: 'error', text: {de: 'Der Gastzugang zum Meeting wurde abgeschaltet', en: 'Guest access to the meeting was turned off'}},
    room_full: {kind: 'error', text: {de: 'Das Meeting ist voll', en: 'The meeting is full'}},
    debriefed: {kind: 'info', text: {de: 'Ein Moderator hat das Meeting beendet', en: 'A moderator ended the meeting'}},
    time_limit_reached: {kind: 'info', text: {de: 'Das Meeting hat sein Zeitlimit erreicht', en: 'The meeting reached its time limit'}},
    room_deleted: {kind: 'info', text: MEETING_ENDED},
    idle_timeout_reached: {kind: 'info', text: MEETING_ENDED},
};

export function endedNotice(reason: EndReason): {kind: NoticeKind; message: string} {
    const {kind, text} = ENDED_NOTICES[reason];
    return {kind, message: t(text)};
}

const OWNER_PROTECTED: Translatable = {de: 'Das ist beim Ersteller des Meetings nicht möglich', en: 'This is not possible for the meeting owner'};

// Error codes of the raise_hands, moderation, livekit and consent modules, all snake_case.
const COMMAND_ERRORS: Record<string, Translatable> = {
    insufficient_permissions: {de: 'Dafür fehlen dir die Moderationsrechte', en: 'You lack the moderator rights for this'},
    raise_hands_disabled: {de: 'Handheben ist in diesem Meeting ausgeschaltet', en: 'Raising hands is turned off in this meeting'},
    user_cannot_be_moderator: {de: 'Nur angemeldete, eingeladene Teilnehmer können Moderator werden', en: 'Only signed-in, invited participants can become moderators'},
    cannot_ban_guests: {de: 'Gäste können nicht verbannt werden', en: 'Guests cannot be banned'},
    cannot_kick_room_owner: OWNER_PROTECTED,
    cannot_ban_room_owner: OWNER_PROTECTED,
    cannot_change_room_owner_role: OWNER_PROTECTED,
    livekit_unavailable: {de: 'Der Medienserver ist nicht erreichbar', en: 'The media server is unavailable'},
};

export function commandErrorMessage(error: string): string {
    return t(COMMAND_ERRORS[error] ?? {de: 'Der Server hat die Aktion abgelehnt', en: 'The server rejected the action'});
}
