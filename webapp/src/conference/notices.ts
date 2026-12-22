import type {Dispatch} from 'redux';

import {SignalingError, type EndReason} from './signaling/conference_room';

import {RestError} from '../client/rest';
import {activeMeetingEnded} from '../store/slice_active_meetings';
import {incomingCallCleared} from '../store/slice_incoming_calls';
import {noticeSet, type NoticeAction, type NoticeKind} from '../store/slice_notice';
import {setConnected} from '../store/slice_oauth';
import type {DirectCallOutcome} from '../store/slice_session';
import {t, type Translatable} from '../util/i18n';

const MEETING_ENDED: Translatable = {de: 'Der Anruf wurde beendet', en: 'The call has ended'};
const BANNED: Translatable = {de: 'Ein Moderator hat dich aus dem Anruf ausgeschlossen', en: 'A moderator banned you from the call'};

const ENDED_NOTICES: Record<EndReason, {kind: NoticeKind; text: Translatable}> = {
    encrypted: {
        kind: 'error',
        text: {
            de: 'Dieser Anruf ist Ende-zu-Ende-verschlüsselt. Das unterstützt Mattermost nicht; bitte tritt über die OpenTalk-Web-App bei.',
            en: 'This call is end-to-end encrypted, which Mattermost does not support. Please join through the OpenTalk web app.',
        },
    },
    kicked: {kind: 'error', text: {de: 'Ein Moderator hat dich aus dem Anruf entfernt', en: 'A moderator removed you from the call'}},
    banned: {kind: 'error', text: BANNED},
    guest_access_disabled: {kind: 'error', text: {de: 'Der Gastzugang zum Anruf wurde abgeschaltet', en: 'Guest access to the call was turned off'}},
    room_full: {kind: 'error', text: {de: 'Der Anruf ist voll. Versuche es später erneut', en: 'The call is full. Try again later'}},
    debriefed: {kind: 'info', text: {de: 'Ein Moderator hat den Anruf beendet', en: 'A moderator ended the call'}},
    time_limit_reached: {kind: 'info', text: {de: 'Der Anruf hat sein Zeitlimit erreicht', en: 'The call reached its time limit'}},
    room_deleted: {kind: 'info', text: MEETING_ENDED},
    idle_timeout_reached: {kind: 'info', text: MEETING_ENDED},
};

export function endedNotice(reason: EndReason): {kind: NoticeKind; message: string} {
    const {kind, text} = ENDED_NOTICES[reason];
    return {kind, message: t(text)};
}

// The outcome of a DM/GM call nobody answered, named instead of the generic call-ended notice.
export function directCallOutcomeNotice(outcome: DirectCallOutcome, declinedNames: string[] = []): {kind: NoticeKind; message: string} {
    if (outcome === 'no_answer') {
        return {kind: 'info', message: t({de: 'Keine Antwort', en: 'No answer'})};
    }
    if (declinedNames.length === 0) {
        return {kind: 'info', message: t({de: 'Der Anruf wurde abgelehnt', en: 'The call was declined'})};
    }
    const names = declinedNames.join(', ');
    return {
        kind: 'info',
        message: t({
            de: declinedNames.length === 1 ? `${names} hat abgelehnt` : `${names} haben abgelehnt`,
            en: `${names} declined the call`,
        }),
    };
}

const OWNER_PROTECTED: Translatable = {de: 'Der Ersteller des Anrufs kann nicht entfernt oder herabgestuft werden', en: 'The call owner cannot be removed or demoted'};

// Error codes of the raise_hands, moderation, livekit and consent modules, all snake_case.
const COMMAND_ERRORS: Record<string, Translatable> = {
    insufficient_permissions: {de: 'Nur Moderatoren können das. Wende dich an die Moderation.', en: 'Only moderators can do that. Ask a moderator.'},
    raise_hands_disabled: {de: 'Handheben ist in diesem Anruf ausgeschaltet', en: 'Raising hands is turned off in this call'},
    user_cannot_be_moderator: {de: 'Nur angemeldete, eingeladene Teilnehmer können Moderator werden', en: 'Only signed-in, invited participants can become moderators'},
    cannot_ban_guests: {de: 'Gäste können nicht verbannt werden', en: 'Guests cannot be banned'},
    cannot_kick_room_owner: OWNER_PROTECTED,
    cannot_ban_room_owner: OWNER_PROTECTED,
    cannot_change_room_owner_role: OWNER_PROTECTED,
    livekit_unavailable: {de: 'Der Medienserver ist nicht erreichbar', en: 'The media server is unavailable'},
};

export function commandErrorMessage(error: string): string {
    return t(COMMAND_ERRORS[error] ?? {de: 'Die Aktion hat nicht geklappt. Versuche es erneut', en: 'The action did not work. Try again'});
}

// Error codes of the plugin REST contract.
const REST_ERRORS: Record<string, Translatable> = {
    unauthorized: {
        de: 'Deine Mattermost-Sitzung ist nicht mehr gültig. Lade die Seite neu und melde dich erneut an.',
        en: 'Your Mattermost session is no longer valid. Reload the page and sign in again.',
    },
    bad_request: {de: 'Der Server hat die Anfrage nicht verstanden. Lade die Seite neu und versuche es erneut.', en: 'The server did not understand the request. Reload the page and try again.'},
    not_configured: {
        de: 'Das OpenTalk-Plugin ist noch nicht eingerichtet. Bitte wende dich an deine Systemadministration.',
        en: 'The OpenTalk plugin is not set up yet. Please contact your system administrator.',
    },
    internal_error: {de: 'Mattermost konnte die Anfrage nicht bearbeiten. Details stehen im Mattermost-Serverlog.', en: 'Mattermost could not process the request. The Mattermost server log has the details.'},
    meeting_active: {de: 'In diesem Kanal läuft bereits ein Anruf', en: 'A call is already running in this channel'},

    // Also what a never-connected user gets while /api/v1/me has not answered yet.
    reauth_required: {de: 'Dein OpenTalk-Konto ist nicht verbunden, oder die Verbindung ist abgelaufen', en: 'Your OpenTalk account is not connected, or its connection has expired'},
    opentalk_token_rejected: {
        de: 'OpenTalk lehnt die Anmeldung des Plugins ab. Ein Administrator muss die Keycloak-Einstellungen des Plugins prüfen (Audience-Mapper).',
        en: 'OpenTalk rejects the plugin\'s sign-in. An administrator needs to check the plugin\'s Keycloak settings (audience mapper).',
    },
    opentalk_unavailable: {de: 'OpenTalk ist gerade nicht erreichbar. Versuche es gleich noch einmal.', en: 'OpenTalk cannot be reached right now. Try again in a moment.'},
    opentalk_error: {de: 'OpenTalk hat die Anfrage abgelehnt. Details stehen im Mattermost-Serverlog.', en: 'OpenTalk rejected the request. The Mattermost server log has the details.'},
    forbidden: {de: 'Das kannst du in diesem Kanal nicht. Wende dich an einen Administrator des Kanals.', en: 'You cannot do that in this channel. Please contact a channel administrator.'},
    not_found: {de: 'Dieser Anruf läuft nicht mehr', en: 'This call is no longer running'},
    guests_not_allowed: {de: 'Der OpenTalk-Tarif des Gastgebers lässt keine Gäste zu. Bitte wende dich an deine Systemadministration.', en: 'The host\'s OpenTalk plan does not allow guests. Please contact your system administrator.'},
    banned: BANNED,
    too_many_requests: {de: 'Du hast gerade erst einen Code angefordert. Versuche es in ein paar Sekunden erneut.', en: 'You requested a code moments ago. Try again in a few seconds.'},
    device_connect_unavailable: {
        de: 'Die Anmeldung mit einem Code ist nicht eingerichtet. Bitte wende dich an deine Systemadministration.',
        en: 'Signing in with a code is not set up. Please contact your system administrator.',
    },
};

export function failureReason(err: unknown): string {
    if (err instanceof SignalingError) {
        return t({de: 'Die Verbindung zu OpenTalk ist fehlgeschlagen', en: 'The connection to OpenTalk failed'});
    }

    // Mattermost unreachable, or an answer of unexpected shape.
    if (!(err instanceof RestError)) {
        return t({de: 'Die Anfrage ist fehlgeschlagen. Prüfe deine Verbindung und versuche es erneut', en: 'The request failed. Check your connection and try again'});
    }
    const known = err.code === undefined ? undefined : REST_ERRORS[err.code];
    if (err.code !== undefined && known === undefined) {
        // eslint-disable-next-line no-console
        console.warn(`[opentalk] unknown error code "${err.code}" (HTTP ${err.status})`);
    }
    return t(known ?? {
        de: `Der Server hat mit einem Fehler geantwortet (HTTP ${err.status}). Versuche es erneut; wenn es weiter passiert, wende dich an deine Systemadministration.`,
        en: `The server answered with an error (HTTP ${err.status}). Try again; if it persists, contact your system administrator.`,
    });
}

// A dead OpenTalk connection also flips the account to disconnected and offers to reconnect.
export function reportFailure(dispatch: Dispatch, prefix: Translatable, err: unknown, opts: {action?: NoticeAction} = {}): void {
    const reauth = err instanceof RestError && err.code === 'reauth_required';
    if (reauth) {
        dispatch(setConnected(false));
    }
    if (!(err instanceof RestError)) {
        // eslint-disable-next-line no-console
        console.warn(`[opentalk] ${prefix.en}:`, err);
    }
    dispatch(noticeSet({kind: 'error', message: `${t(prefix)}: ${failureReason(err)}`, action: reauth ? 'connect' : opts.action}));
}

// Toasts and rings arrive as deltas; one for a meeting the server no longer runs must not offer it again.
export function reportJoinFailure(dispatch: Dispatch, prefix: Translatable, err: unknown, meeting: {channelID: string; roomID: string}): void {
    if (err instanceof RestError && err.code === 'not_found') {
        dispatch(activeMeetingEnded(meeting));
        dispatch(incomingCallCleared(meeting));
    }
    reportFailure(dispatch, prefix, err);
}

type MediaFailure = 'denied' | 'missing' | 'busy' | 'failed';

// getUserMedia DOMException names. livekit-client retries a stale preferred device id as a mere hint, so OverconstrainedError means none fits.
function mediaFailureOf(err: unknown): MediaFailure {
    switch ((err as {name?: string} | undefined)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
        return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
        return 'missing';
    case 'NotReadableError':
    case 'AbortError':
        return 'busy';
    default:
        return 'failed';
    }
}

const MEDIA_FAILURES: Record<'mic' | 'cam', Record<MediaFailure, Translatable>> = {
    mic: {
        denied: {de: 'Der Browser verweigert den Zugriff auf das Mikrofon. Erlaube ihn in den Website-Einstellungen.', en: 'The browser denies access to the microphone. Allow it in the site settings.'},
        missing: {de: 'Kein Mikrofon gefunden. Schließe ein Mikrofon an und versuche es erneut.', en: 'No microphone found. Connect one and try again.'},
        busy: {de: 'Das Mikrofon wird gerade von einer anderen Anwendung verwendet. Schließe die Anwendung und versuche es erneut.', en: 'The microphone is in use by another application. Close it and try again.'},
        failed: {de: 'Das Mikrofon konnte nicht eingeschaltet werden. Versuche es erneut.', en: 'The microphone could not be turned on. Try again.'},
    },
    cam: {
        denied: {de: 'Der Browser verweigert den Zugriff auf die Kamera. Erlaube ihn in den Website-Einstellungen.', en: 'The browser denies access to the camera. Allow it in the site settings.'},
        missing: {de: 'Keine Kamera gefunden. Schließe eine Kamera an und versuche es erneut.', en: 'No camera found. Connect one and try again.'},
        busy: {de: 'Die Kamera wird gerade von einer anderen Anwendung verwendet. Schließe die Anwendung und versuche es erneut.', en: 'The camera is in use by another application. Close it and try again.'},
        failed: {de: 'Die Kamera konnte nicht eingeschaltet werden. Versuche es erneut.', en: 'The camera could not be turned on. Try again.'},
    },
};

export function reportMediaFailure(dispatch: Dispatch, device: 'mic' | 'cam', err: unknown): void {
    // eslint-disable-next-line no-console
    console.warn(`[opentalk] enabling the ${device} failed:`, err);
    dispatch(noticeSet({kind: 'error', message: t(MEDIA_FAILURES[device][mediaFailureOf(err)])}));
}
