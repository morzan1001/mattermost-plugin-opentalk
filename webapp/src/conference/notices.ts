import type {EndReason} from './signaling/conference_room';

import type {NoticeKind} from '../store/slice_notice';
import {t, type Translatable} from '../util/i18n';

const MEETING_ENDED: Translatable = {de: 'Das Meeting wurde beendet', en: 'The meeting has ended'};

const ENDED_NOTICES: Record<EndReason, {kind: NoticeKind; text: Translatable}> = {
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
