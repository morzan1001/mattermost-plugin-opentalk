import type {Store, Action} from 'redux';

import {OpenTalkConferenceClient} from './client';
import {startHeartbeat, stopHeartbeat} from './heartbeat';
import {getMuteOnJoin} from './livekit/devices';
import {LiveKitRoom, type DisconnectedEvent} from './livekit/room';
import * as trackRegistry from './livekit/track_registry';
import {
    bindTrackEvents,
    reapplyCamDevice,
    reapplyMicDevice,
    registerLocalCamTrack,
    setLocalCam,
    setLocalMic,
    startLocalScreenShare,
    stopLocalScreenShare,
} from './local_media';
import {commandErrorMessage, endedNotice, reportFailure} from './notices';
import {JoinCancelledError, SessionEndedError, type LivekitAccess} from './signaling/conference_room';
import type {Participant} from './signaling/modules/core';
import {clearOpenTalkStatus, setOpenTalkStatus} from './status';

import {endMeeting, getOrCreateDeviceSecret} from '../client/rest';
import {
    consentAgreed,
    consentDeclined,
    consentGiven,
    consentPromptOpened,
    consentRequired,
    consentReset,
    consentStateSet,
} from '../store/slice_consent';
import {noticeSet} from '../store/slice_notice';
import {
    participantAdded,
    participantRemoved,
    participantsBulkSet,
    participantsReset,
    handRaised,
    handLowered,
    allHandsLowered,
    participantRoleChanged,
    type ParticipantInfo,
} from '../store/slice_participants';
import {
    connectStarted,
    connected,
    participantsChanged,
    disconnected,
    connectError,
    setMicEnabled,
    setCamEnabled,
    setScreenShareEnabled,
    setScreenSharePermitted,
    setLivekitConnected,
    setRaiseHandsEnabled,
    setIsHost,
    setReconnectAttempt,
    waitingForAdmission,
} from '../store/slice_session';
import {tracksReset} from '../store/slice_tracks';
import {waitingRoomSet} from '../store/slice_waiting_room';
import {t} from '../util/i18n';
import {
    PLUGIN_STATE_KEY,
    selectCamEnabled,
    selectChannelID,
    selectConsent,
    selectCurrentUserId,
    selectLocalParticipantId,
    selectMicBlockedByConsent,
    selectMicEnabled,
    selectRaiseHandsEnabled,
    selectReconnectAttempt,
    selectVideoBlockedByConsent,
} from '../util/selectors';

const ALLOWED_ROLES = new Set<string>(['moderator', 'user', 'guest']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

function toParticipantInfo(p: Participant): ParticipantInfo {
    const role = (p.role && ALLOWED_ROLES.has(p.role)) ? p.role as ParticipantInfo['role'] : undefined;
    return {id: p.id, displayName: p.displayName, role, kind: p.kind, isRoomOwner: p.isRoomOwner, handRaised: p.handRaised};
}

let activeClient: OpenTalkConferenceClient | null = null;
let activeLiveKit: LiveKitRoom | null = null;

// Auto-rejoin after a recoverable drop; each attempt is a fresh REST join and signaling session.
const REJOIN_MAX_ATTEMPTS = 5;
const REJOIN_DELAY_MS = 5000;

type LocalMediaState = {mic: boolean; cam: boolean};

interface PendingRejoin {
    roomID: string;
    channelID: string;
    displayName: string;
    store: AnyStore;
    attempt: number;
    timer?: ReturnType<typeof setTimeout>;

    // The first attempt waits on this so a leave racing the gap can still cancel.
    after?: Promise<void>;
}

let pendingRejoin: PendingRejoin | null = null;
let pendingMediaRestore: LocalMediaState | null = null;

// Media switched off, or held back at join, while consent is pending; restored once given.
let consentHeldMedia: LocalMediaState = {mic: false, cam: false};

// The toggle, leave and end entry points take no store argument and dispatch through this one.
let activeStore: AnyStore | null = null;

// Drops the local media state at once and hands back the room still to disconnect.
function releaseMedia(store: AnyStore | null): LiveKitRoom | null {
    const lk = activeLiveKit;
    activeLiveKit = null;
    consentHeldMedia = {mic: false, cam: false};
    trackRegistry.clear();
    if (store) {
        store.dispatch(tracksReset());
        store.dispatch(setMicEnabled(false));
        store.dispatch(setCamEnabled(false));
        store.dispatch(setScreenShareEnabled(false));
        store.dispatch(setScreenSharePermitted(false));
        store.dispatch(setLivekitConnected(false));
    }
    return lk;
}

function disconnectQuietly(lk: LiveKitRoom | null): void {
    lk?.disconnect().catch(() => { /* already disconnecting */ });
}

// Safe to overlap: each call releases only what was active when it started.
async function tearDownActiveConference(): Promise<void> {
    const c = activeClient;
    activeClient = null;

    // UI must observe disconnect synchronously; socket teardown happens after.
    stopHeartbeat();
    clearOpenTalkStatus();
    const lk = releaseMedia(activeStore);
    if (activeStore) {
        activeStore.dispatch(participantsReset());
        activeStore.dispatch(waitingRoomSet([]));
        activeStore.dispatch(consentReset());
        activeStore.dispatch(disconnected());
    }

    // leave() drops the signaling listeners before anything here yields, so no
    // late frame of this client reaches the store. It no-ops on a closed socket.
    if (c) {
        try {
            await c.leave();
        } catch {
            // socket may already be closed
        }
    }
    if (lk) {
        try {
            await lk.disconnect();
        } catch {
            // already disconnecting
        }
    }
}

// Media held back for consent still counts as wanted.
function readLocalMediaState(store: AnyStore): LocalMediaState {
    const state = store.getState();
    return {mic: selectMicEnabled(state) || consentHeldMedia.mic, cam: selectCamEnabled(state) || consentHeldMedia.cam};
}

function cancelPendingRejoin(): void {
    const rejoin = pendingRejoin;
    pendingRejoin = null;
    pendingMediaRestore = null;
    if (rejoin?.timer !== undefined) {
        clearTimeout(rejoin.timer);
    }
}

function runRejoinAttempt(rejoin: PendingRejoin): void {
    const proceed = () => {
        if (pendingRejoin !== rejoin) {
            return;
        }
        rejoin.attempt += 1;
        rejoin.store.dispatch(setReconnectAttempt(rejoin.attempt));
        establishConference(rejoin.roomID, rejoin.channelID, rejoin.displayName, rejoin.store, {notifyOnFailure: false}).then((joined) => {
            if (pendingRejoin !== rejoin) {
                return;
            }
            if (joined) {
                pendingRejoin = null;
                return;
            }
            if (rejoin.attempt >= REJOIN_MAX_ATTEMPTS) {
                pendingRejoin = null;
                rejoin.store.dispatch(setReconnectAttempt(0));
                rejoin.store.dispatch(noticeSet({
                    kind: 'error',
                    message: t({de: 'Verbindung konnte nicht wiederhergestellt werden', en: 'Could not restore the meeting connection'}),
                }));
                return;
            }
            rejoin.timer = setTimeout(() => {
                rejoin.timer = undefined;
                runRejoinAttempt(rejoin);
            }, REJOIN_DELAY_MS);
        }).catch((e: unknown) => {
            // The server ended the session for good; stop retrying and say why.
            if (pendingRejoin !== rejoin || !(e instanceof SessionEndedError)) {
                return;
            }
            pendingRejoin = null;
            rejoin.store.dispatch(setReconnectAttempt(0));
            rejoin.store.dispatch(noticeSet(endedNotice(e.reason)));
        });
    };
    if (rejoin.after) {
        rejoin.after.then(proceed);
    } else {
        proceed();
    }
}

function beginRejoin(roomID: string, channelID: string, displayName: string,
    store: AnyStore, media: LocalMediaState, after?: Promise<void>): void {
    cancelPendingRejoin();
    pendingMediaRestore = media;
    const rejoin: PendingRejoin = {roomID, channelID, displayName, store, attempt: 0, after};
    pendingRejoin = rejoin;
    runRejoinAttempt(rejoin);
}

export function setActiveStore(store: AnyStore): void {
    activeStore = store;
}

// signalingURL: one the caller already holds, such as the host's from creating the meeting.
export async function startConferenceConnection(
    roomID: string,
    channelID: string,
    displayName: string,
    store: AnyStore,
    signalingURL?: string,
): Promise<void> {
    // A manual join supersedes an in-flight rejoin; its client must be torn
    // down first or the join below would silently no-op.
    const rejoining = selectReconnectAttempt(store.getState()) > 0;
    cancelPendingRejoin();
    store.dispatch(setReconnectAttempt(0));
    if (rejoining && activeClient) {
        await tearDownActiveConference();
    }
    try {
        await establishConference(roomID, channelID, displayName, store, {notifyOnFailure: true, signalingURL});
    } catch (e: unknown) {
        if (e instanceof SessionEndedError) {
            store.dispatch(noticeSet(endedNotice(e.reason)));
        }
    }
}

// Resolves true on 'connected', false on failure or cancellation; rejoin attempts
// report through their loop. Rejects with SessionEndedError when the server ends the session.
async function establishConference(
    roomID: string,
    channelID: string,
    displayName: string,
    store: AnyStore,
    opts: {notifyOnFailure: boolean; signalingURL?: string},
): Promise<boolean> {
    if (activeClient) {
        return false;
    }
    setActiveStore(store);
    const client = new OpenTalkConferenceClient();
    activeClient = client;
    let joinSettled = false;

    const rejoinAfterDrop = (mediaWanted: LocalMediaState = readLocalMediaState(store)) => {
        // Capture media intent before teardown wipes it and register the
        // rejoin so a racing leave can cancel it.
        const teardown = tearDownActiveConference();
        beginRejoin(roomID, channelID, displayName, store, mediaWanted, teardown);
    };

    // LiveKit gave up while signaling stays: fresh credentials restore media
    // without a new signaling session; failing that, rejoin from scratch.
    const recoverMedia = () => {
        const mediaWanted = readLocalMediaState(store);
        disconnectQuietly(releaseMedia(store));
        client.requestLivekitAccess().
            then((access) => {
                if (activeClient !== client) {
                    return;
                }
                pendingMediaRestore = mediaWanted;
                bringUpLiveKit(access, store, {joinMuted: false, onDrop: recoverMedia, onConnectFailure: () => rejoinAfterDrop(mediaWanted)});
            }).
            catch(() => {
                if (activeClient === client) {
                    rejoinAfterDrop(mediaWanted);
                }
            });
    };

    client.on('connected', (data) => {
        // Moderation rights: ownership or moderator role at join; promotions arrive via role_updated.
        const isModerator = data.isRoomOwner || data.self.role === 'moderator';
        const participants = [data.self, ...data.peers];

        store.dispatch(connected({
            participantCount: participants.length,
            isHost: isModerator,
            isRoomOwner: data.isRoomOwner,
            localParticipantId: data.self.id,
            raiseHandsEnabled: data.raiseHandsEnabled,
        }));

        store.dispatch(participantsBulkSet({
            participants: participants.map(toParticipantInfo),
        }));
        store.dispatch(waitingRoomSet(data.waitingRoom));
        if (data.consent) {
            store.dispatch(consentStateSet(data.consent));
        }

        if (data.livekit) {
            bringUpLiveKit(data.livekit, store, {
                joinMuted: data.joinMutedAndCameraOff,
                onDrop: recoverMedia,
                onConnectFailure: () => {
                    // The OpenTalk session stays up, so nothing else tells the user media is
                    // dead. Silent for auto-rejoin attempts; their loop reports once.
                    if (opts.notifyOnFailure) {
                        store.dispatch(noticeSet({
                            kind: 'error',
                            message: t({
                                de: 'Keine Medienverbindung zum Meeting. Audio und Video funktionieren nicht — bitte verlassen und erneut beitreten.',
                                en: 'No media connection to the meeting. Audio and video will not work — please leave and rejoin.',
                            }),
                        }));
                    }
                },
            });
        }

        startHeartbeat(channelID);
        setOpenTalkStatus();
    });
    client.on('waiting', () => {
        if (activeClient !== client) {
            return;
        }
        if (joinSettled) {
            // A moderator moved us back: the socket stays, LiveKit access is revoked.
            disconnectQuietly(releaseMedia(store));
            store.dispatch(participantsReset());
            store.dispatch(waitingRoomSet([]));
            store.dispatch(consentReset());
            store.dispatch(noticeSet({kind: 'info', message: t({de: 'Ein Moderator hat dich in den Warteraum verschoben', en: 'A moderator moved you to the waiting room'})}));
        }
        store.dispatch(waitingForAdmission());
    });
    client.on('participant_joined', (p) => {
        store.dispatch(participantsChanged({participantCount: client.getParticipants().length}));
        store.dispatch(participantAdded({participant: toParticipantInfo(p)}));
    });
    client.on('waiting_room_changed', (participants) => {
        store.dispatch(waitingRoomSet(participants));
    });
    client.on('hand_raised', ({participantId}) => {
        store.dispatch(handRaised({participantID: participantId}));
    });
    client.on('hand_lowered', ({participantId}) => {
        store.dispatch(handLowered({participantID: participantId}));
    });
    client.on('raise_hands_toggled', ({enabled}) => {
        store.dispatch(setRaiseHandsEnabled(enabled));
        if (!enabled) {
            store.dispatch(allHandsLowered());
        }
    });
    client.on('muted', () => {
        // LiveKit already muted the track server-side; release the device and sync the button.
        const lk = activeLiveKit;
        if (lk?.isMicEnabled()) {
            setLocalMic(lk, store, false).catch(() => { /* track already gone */ });
        }
        store.dispatch(noticeSet({kind: 'info', message: t({de: 'Ein Moderator hat dein Mikrofon stummgeschaltet', en: 'A moderator muted your microphone'})}));
    });
    client.on('role_updated', ({participantId, newRole}) => {
        store.dispatch(participantRoleChanged({id: participantId, role: newRole}));
        if (participantId === selectLocalParticipantId(store.getState())) {
            store.dispatch(setIsHost(newRole === 'moderator'));
        }
    });
    client.on('consent_required', (data) => {
        store.dispatch(consentRequired(data));
        holdMediaForConsent(store);
    });
    client.on('consent_given', () => {
        store.dispatch(consentGiven());
        restoreConsentHeldMedia(store);
    });
    client.on('command_error', ({error}) => {
        store.dispatch(noticeSet({kind: 'error', message: commandErrorMessage(error)}));
    });
    client.on('participant_left', ({id}) => {
        store.dispatch(participantsChanged({participantCount: client.getParticipants().length}));
        store.dispatch(participantRemoved({id}));
    });
    let connectErrorDispatched = false;
    const dispatchConnectError = (err: Error) => {
        if (connectErrorDispatched) {
            return;
        }
        connectErrorDispatched = true;
        store.dispatch(connectError({error: err.message}));

        // Teardown hides the widget, so surface the error here; rejoin attempts stay silent.
        if (opts.notifyOnFailure) {
            reportFailure(store.dispatch, {de: 'Meeting-Beitritt fehlgeschlagen', en: 'Could not join the meeting'}, err);
        }
    };

    client.on('closed', (data) => {
        // Stale events must not touch state that may belong to a newer call,
        // and a join-phase close rejects connect(), whose catch owns reporting.
        if (activeClient !== client || !joinSettled) {
            return;
        }
        if (data.recoverable) {
            rejoinAfterDrop();
            return;
        }
        const notice = endedNotice(data.reason);
        tearDownActiveConference().finally(() => {
            store.dispatch(noticeSet(notice));
        });
    });
    client.on('error', (err) => {
        // Every socket error is followed by a classified close; once joined,
        // that close owns reporting — an error here would mislabel a drop.
        if (activeClient !== client || joinSettled) {
            return;
        }

        // Dispatch after teardown or disconnected() wipes it in the same tick.
        tearDownActiveConference().finally(() => dispatchConnectError(err));
    });

    store.dispatch(connectStarted({channelID, roomID}));

    try {
        await client.connect(roomID, channelID, displayName, getOrCreateDeviceSecret(selectCurrentUserId(store.getState())!), opts.signalingURL);
        joinSettled = true;
        return true;
    } catch (e: unknown) {
        // A superseded attempt (manual join took over) must stay fully inert.
        if (activeClient !== client) {
            return false;
        }
        await tearDownActiveConference();
        if (e instanceof JoinCancelledError) {
            return false;
        }
        if (e instanceof SessionEndedError) {
            throw e;
        }
        dispatchConnectError(e as Error);
        return false;
    }
}

interface LiveKitOptions {

    // join_muted_and_camera_off of the room; a restore after a drop overrides it.
    joinMuted: boolean;
    onDrop: () => void;
    onConnectFailure: () => void;
}

function bringUpLiveKit(access: LivekitAccess, store: AnyStore, opts: LiveKitOptions): void {
    const lk = new LiveKitRoom();
    activeLiveKit = lk;

    // Teardown or a media recovery replaces the room while device prompts and publishes are pending.
    const isCurrent = () => activeLiveKit === lk;

    lk.on('connected', () => {
        if (!isCurrent()) {
            return;
        }
        store.dispatch(setScreenSharePermitted(lk.canShareScreen()));

        // Restore the pre-drop camera; the mic only if mute-on-join permits.
        // Screen share is never restored (browsers require a user gesture).
        const restore = pendingMediaRestore;
        pendingMediaRestore = null;
        const wantMic = restore ? restore.mic && !getMuteOnJoin() : !getMuteOnJoin() && !opts.joinMuted;
        const wantCam = restore?.cam === true;
        const state = store.getState();
        const micBlocked = selectMicBlockedByConsent(state);
        const camBlocked = selectVideoBlockedByConsent(state);
        consentHeldMedia = {mic: wantMic && micBlocked, cam: wantCam && camBlocked};

        if (wantMic && !micBlocked) {
            // Publish before surfacing connected so a racing user toggle cannot double-publish.
            lk.enableMic().
                then(() => {
                    if (isCurrent()) {
                        store.dispatch(setMicEnabled(true));
                    }
                }).
                catch((err: Error) => {
                    // Mic-permission denial just leaves us muted; no need to crash.
                    // eslint-disable-next-line no-console
                    console.warn('[opentalk] enableMic failed:', err.message);
                }).
                finally(() => {
                    if (isCurrent()) {
                        store.dispatch(setLivekitConnected(true));
                    }
                });
        } else {
            store.dispatch(setLivekitConnected(true));
        }

        if (!wantCam || camBlocked) {
            return;
        }
        lk.enableCam().
            then(() => {
                if (isCurrent()) {
                    registerLocalCamTrack(store, lk);
                    store.dispatch(setCamEnabled(true));
                }
            }).
            catch((err: Error) => {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] enableCam failed:', err.message);
            });
    });

    lk.on('permissions_changed', () => {
        if (isCurrent()) {
            store.dispatch(setScreenSharePermitted(lk.canShareScreen()));
        }
    });

    lk.on('disconnected', (data) => {
        // Teardown nulls activeLiveKit first; only an unexpected drop sees it.
        if (!isCurrent()) {
            return;
        }
        if ((data as DisconnectedEvent).recoverable) {
            opts.onDrop();
            return;
        }

        // The signaling session announces why (kick, ban, room end) and owns the teardown.
        activeLiveKit = null;
        store.dispatch(setLivekitConnected(false));
    });

    bindTrackEvents(lk, store);

    lk.connect(access.url, access.token).catch((err: Error) => {
        if (!isCurrent()) {
            return;
        }
        // eslint-disable-next-line no-console
        console.warn('[opentalk] LiveKit connect failed:', err.message);
        store.dispatch(setLivekitConnected(false));
        activeLiveKit = null;
        opts.onConnectFailure();
    });
}

// Between rejoin attempts the session slice is idle and has dropped the channel; the pending rejoin still holds it.
export function activeConferenceChannelID(): string | undefined {
    return pendingRejoin?.channelID ?? selectChannelID(activeStore?.getState());
}

export async function leaveActiveConference(): Promise<void> {
    cancelPendingRejoin();
    activeStore?.dispatch(setReconnectAttempt(0));
    await tearDownActiveConference();
}

export async function endActiveMeeting(): Promise<void> {
    const store = activeStore;
    if (!store) {
        await leaveActiveConference();
        return;
    }
    const channelID = selectChannelID(store.getState());

    // The server deletes the OpenTalk event, which closes the room for every
    // participant. Stay connected until then: the fallback needs the socket.
    if (channelID) {
        try {
            await endMeeting(channelID);
        } catch (err) {
            // Dismiss everyone in-band instead; the room survives until it idles out.
            activeClient?.debrief();

            // The server-side meeting stays "in progress" until the reaper; surface
            // it so the user knows the channel is still blocked for a restart.
            reportFailure(store.dispatch, {de: 'Meeting konnte nicht beendet werden', en: 'Failed to end the meeting'}, err);
        }
    }
    await leaveActiveConference();
}

let micToggleInFlight: Promise<void> | null = null;
let camToggleInFlight: Promise<void> | null = null;
let screenToggleInFlight: Promise<void> | null = null;

// Switches off what the pending consent covers. Screen share is not restored
// afterwards: restarting it needs a user gesture.
async function holdMediaForConsent(store: AnyStore): Promise<void> {
    const lk = activeLiveKit;
    if (!lk) {
        return;
    }
    const state = store.getState();
    try {
        if (selectMicBlockedByConsent(state) && lk.isMicEnabled()) {
            consentHeldMedia.mic = true;
            await setLocalMic(lk, store, false);
        }
        if (selectVideoBlockedByConsent(state)) {
            if (lk.isCamEnabled()) {
                consentHeldMedia.cam = true;
                await setLocalCam(lk, store, false);
            }
            if (lk.isScreenShareEnabled()) {
                await stopLocalScreenShare(lk, store);
            }
        }
    } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] holding media for consent failed:', (err as Error).message);
    }
}

async function restoreConsentHeldMedia(store: AnyStore): Promise<void> {
    const held = consentHeldMedia;
    consentHeldMedia = {mic: false, cam: false};
    const lk = activeLiveKit;
    if (!lk) {
        return;
    }
    try {
        if (held.mic) {
            await setLocalMic(lk, store, true);
        }
        if (held.cam) {
            await setLocalCam(lk, store, true);
        }
    } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] restoring media after consent failed:', (err as Error).message);
    }
}

export function toggleMic(): Promise<void> {
    if (micToggleInFlight) {
        return micToggleInFlight;
    }
    micToggleInFlight = (async () => {
        if (!activeLiveKit || !activeStore) {
            return;
        }
        const enable = !activeLiveKit.isMicEnabled();
        if (enable && selectMicBlockedByConsent(activeStore.getState())) {
            activeStore.dispatch(consentPromptOpened());
            return;
        }
        await setLocalMic(activeLiveKit, activeStore, enable);
    })().finally(() => {
        micToggleInFlight = null;
    });
    return micToggleInFlight;
}

export function toggleCam(): Promise<void> {
    if (camToggleInFlight) {
        return camToggleInFlight;
    }
    camToggleInFlight = (async () => {
        if (!activeLiveKit || !activeStore) {
            return;
        }
        const enable = !activeLiveKit.isCamEnabled();
        if (enable && selectVideoBlockedByConsent(activeStore.getState())) {
            activeStore.dispatch(consentPromptOpened());
            return;
        }
        await setLocalCam(activeLiveKit, activeStore, enable);
    })().finally(() => {
        camToggleInFlight = null;
    });
    return camToggleInFlight;
}

// Re-publish the active track against the newly-selected device. No-op if
// not in a live call or if the device is not currently active.
export async function applyMicDeviceChange(): Promise<void> {
    if (activeLiveKit && activeStore) {
        await reapplyMicDevice(activeLiveKit, activeStore);
    }
}

export async function applyCamDeviceChange(): Promise<void> {
    if (activeLiveKit && activeStore) {
        await reapplyCamDevice(activeLiveKit, activeStore);
    }
}

export function toggleScreenShare(): Promise<void> {
    if (screenToggleInFlight) {
        return screenToggleInFlight;
    }
    screenToggleInFlight = doToggleScreenShare().finally(() => {
        screenToggleInFlight = null;
    });
    return screenToggleInFlight;
}

async function doToggleScreenShare(): Promise<void> {
    if (!activeLiveKit || !activeStore) {
        return;
    }
    const lk = activeLiveKit;
    if (lk.isScreenShareEnabled()) {
        await stopLocalScreenShare(lk, activeStore);
    } else if (selectVideoBlockedByConsent(activeStore.getState())) {
        activeStore.dispatch(consentPromptOpened());
    } else {
        await startLocalScreenShare(lk, activeStore);
    }
}

// Runs an action against the live client; no-op when not in a meeting.
function withClient(fn: (client: OpenTalkConferenceClient) => void): void {
    if (activeClient) {
        fn(activeClient);
    }
}

// Keyboard shortcuts bypass the disabled hand button.
export function raiseLocalHand(): void {
    if (selectRaiseHandsEnabled(activeStore?.getState())) {
        withClient((client) => client.raiseHand());
    }
}

export function lowerLocalHand(): void {
    withClient((client) => client.lowerHand());
}

export function mute(participantId: string): void {
    withClient((client) => client.mute([participantId]));
}

export function muteAll(): void {
    if (!activeClient) {
        return;
    }
    const selfId = selectLocalParticipantId(activeStore?.getState());
    const others = activeClient.getParticipants().map((p) => p.id).filter((id) => id !== selfId);
    activeClient.mute(others);
}

export function kick(participantId: string): void {
    withClient((client) => client.kick(participantId));
}

export function ban(participantId: string): void {
    withClient((client) => client.ban(participantId));
}

export function grantModerator(participantId: string): void {
    withClient((client) => client.updateRole(participantId, 'moderator'));
}

export function revokeModerator(participantId: string): void {
    withClient((client) => client.updateRole(participantId, 'user'));
}

export function resetHand(participantId: string): void {
    withClient((client) => client.resetRaisedHands(participantId));
}

export function lowerAllHands(): void {
    withClient((client) => client.resetRaisedHands());
}

export function setRaiseHandsAllowed(allowed: boolean): void {
    withClient((client) => (allowed ? client.enableRaiseHands() : client.disableRaiseHands()));
}

export function admitParticipant(participantId: string): void {
    withClient((client) => client.accept(participantId));
}

export function admitAllWaiting(): void {
    withClient((client) => client.admitAll());
}

export function agreeToConsent(): void {
    if (!activeStore) {
        return;
    }
    const {shown} = selectConsent(activeStore.getState());
    withClient((client) => client.giveConsent(shown));
    activeStore.dispatch(consentAgreed());
}

// Declining is local only: the protocol has no withdraw command, so media simply stays held.
export function declineConsent(): void {
    activeStore?.dispatch(consentDeclined());
}

export function grantScreenShare(participantId: string): void {
    withClient((client) => client.grantScreenShare([participantId]));
}

export function revokeScreenShare(participantId: string): void {
    withClient((client) => client.revokeScreenShare([participantId]));
}

// eslint-disable-next-line no-underscore-dangle, @typescript-eslint/naming-convention
export function _reset(): void {
    cancelPendingRejoin();
    activeClient = null;
    activeLiveKit = null;
    activeStore = null;
    consentHeldMedia = {mic: false, cam: false};
    stopHeartbeat();
}

// JSON string so devtools doesn't truncate large arrays.
export function debugState(): string {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stateSlice: any = activeStore?.getState()?.[PLUGIN_STATE_KEY] ?? {};
    const snapshot = {
        hasClient: activeClient !== null,
        hasLiveKit: activeLiveKit !== null,
        hasStore: activeStore !== null,
        liveKit: activeLiveKit ? {
            identity: activeLiveKit.getLocalIdentity(),
            mic: activeLiveKit.isMicEnabled(),
            cam: activeLiveKit.isCamEnabled(),
            screenShare: activeLiveKit.isScreenShareEnabled(),
        } : null,
        session: stateSlice.session,
        participants: stateSlice.participants,
        tracks: stateSlice.tracks,
    };
    return JSON.stringify(snapshot, null, 2);
}
