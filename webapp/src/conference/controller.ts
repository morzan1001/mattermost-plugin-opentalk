import type {Store, Action} from 'redux';

import {OpenTalkConferenceClient} from './client';
import {consentHeldMedia, holdMediaForConsent, restoreConsentHeldMedia, setConsentHeldMedia, type LocalMediaState} from './consent_media';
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
import {commandErrorMessage, endedNotice, reportFailure, reportJoinFailure, reportMediaFailure} from './notices';
import {cancelRejoin, clearFailedOffer, noteDrop, rejoinTarget, reportDropsExhausted, resetDrops, retryFailedCall, startRejoin, teardownSessionAction, type RejoinTarget} from './rejoin';
import {clearOutgoingRing, leaveEndedMeetingFlow, resetSessionFlow, syncOutgoingRing, terminalCloseActions} from './session_flow';
import {JoinCancelledError, SessionEndedError, type LivekitAccess} from './signaling/conference_room';
import type {Participant} from './signaling/modules/core';
import {clearOpenTalkStatus, setOpenTalkStatus} from './status';

import {endMeeting, getOrCreateDeviceSecret, joinMeeting} from '../client/rest';
import {
    consentAgreed,
    consentDeclined,
    consentGiven,
    consentPromptOpened,
    consentRequired,
    consentReset,
    consentStateSet,
} from '../store/slice_consent';
import {incomingCallCleared, incomingCallsExpired} from '../store/slice_incoming_calls';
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
    setMicEnabled,
    setCamEnabled,
    setScreenShareEnabled,
    setScreenSharePermitted,
    setLivekitConnected,
    setRaiseHandsEnabled,
    setIsHost,
    setReconnectAttempt,
    setAudioBlocked,
    waitingForAdmission,
    type MeetingEndedOutcome,
    type SessionView,
} from '../store/slice_session';
import {tracksReset} from '../store/slice_tracks';
import {waitingRoomSet} from '../store/slice_waiting_room';
import {t} from '../util/i18n';
import {
    PLUGIN_STATE_KEY,
    selectCamEnabled,
    selectChannelID,
    selectConsent,
    selectCurrentDisplayName,
    selectCurrentUserId,
    selectLocalParticipantId,
    selectMicBlockedByConsent,
    selectMicEnabled,
    selectRaiseHandsEnabled,
    selectReconnectAttempt,
    selectRoomID,
    selectScreenSharePermitted,
    selectSession,
    selectSessionStatus,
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

// What a rejoin restores once LiveKit is back up.
let pendingMediaRestore: LocalMediaState | null = null;

// What a rejoin restores once signaling is back up, so a network blip keeps the call timer and layout.
let pendingViewRestore: (SessionView & {joinedAt?: number}) | null = null;

// The toggle, leave and end entry points take no store argument and dispatch through this one.
let activeStore: AnyStore | null = null;

// Drops the local media state at once and hands back the room still to disconnect.
function releaseMedia(store: AnyStore | null): LiveKitRoom | null {
    const lk = activeLiveKit;
    activeLiveKit = null;
    setConsentHeldMedia({mic: false, cam: false});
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

type CallTarget = {channelID: string; roomID: string};

// Safe to overlap: each call releases only what was active when it started.
// next goes straight to connecting another call; keepSession holds the call in reconnecting for the rejoin loop.
async function tearDownActiveConference(opts: {next?: CallTarget; keepSession?: boolean} = {}): Promise<void> {
    const c = activeClient;
    activeClient = null;

    // UI must observe disconnect synchronously; socket teardown happens after.
    stopHeartbeat();
    clearOutgoingRing();
    clearOpenTalkStatus();
    const lk = releaseMedia(activeStore);
    if (activeStore) {
        activeStore.dispatch(participantsReset());
        activeStore.dispatch(waitingRoomSet([]));
        activeStore.dispatch(consentReset());

        // A ring ignored during the call must not surface in the idle ring prompt once it ends.
        activeStore.dispatch(incomingCallsExpired({now: Date.now()}));
        activeStore.dispatch(teardownSessionAction(opts));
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
    const held = consentHeldMedia();
    return {mic: selectMicEnabled(state) || held.mic, cam: selectCamEnabled(state) || held.cam};
}

function cancelPendingRejoin(): void {
    cancelRejoin();
    pendingMediaRestore = null;
    pendingViewRestore = null;
}

const JOIN_FAILED = {de: 'Beitritt zum Anruf fehlgeschlagen', en: 'Could not join the call'};

export function setActiveStore(store: AnyStore): void {
    activeStore = store;
}

// signalingURL carries a single-use token from an earlier REST call; without it the join fetches one.
export async function startConferenceConnection(
    roomID: string,
    channelID: string,
    displayName: string,
    store: AnyStore,
    signalingURL?: string,
): Promise<void> {
    // A manual join supersedes an in-flight rejoin and any retry offer of an earlier one; the
    // rejoin's client must be torn down first or the join below would silently no-op.
    const rejoining = selectReconnectAttempt(store.getState()) > 0;
    cancelPendingRejoin();
    resetDrops();
    store.dispatch(setReconnectAttempt(0));
    clearFailedOffer(store);
    if (rejoining && activeClient) {
        await tearDownActiveConference();
    }
    try {
        await establishConference(roomID, channelID, displayName, store, {notifyOnFailure: true, signalingURL});
    } catch (e: unknown) {
        if (e instanceof SessionEndedError) {
            store.dispatch(noticeSet(endedNotice(e.reason)));
        } else {
            reportJoinFailure(store.dispatch, JOIN_FAILED, e, {channelID, roomID});
        }
    }
}

// Fetches the new join before leaving the live call, so a refused join leaves the user where they are.
export async function switchConference(roomID: string, channelID: string, displayName: string, store: AnyStore): Promise<void> {
    let signalingURL: string;
    try {
        signalingURL = (await joinMeeting(roomID, channelID, getOrCreateDeviceSecret(selectCurrentUserId(store.getState())!))).websocket_url;
    } catch (e: unknown) {
        reportJoinFailure(store.dispatch, {de: 'Wechsel fehlgeschlagen, du bleibst im aktuellen Anruf', en: 'Could not switch, you stay in the current call'}, e, {channelID, roomID});
        return;
    }

    // Straight from the old call to connecting this one: an idle moment would show this very ring in the idle ring prompt.
    // Not awaited: the old call is released at once, and its media disconnect can outlast the 30 s signaling token.
    leaveActiveConference({channelID, roomID});
    await startConferenceConnection(roomID, channelID, displayName, store, signalingURL);
}

const rejoinAttempt = (target: RejoinTarget) => establishConference(target.roomID, target.channelID, target.displayName, target.store, {notifyOnFailure: false, rejoin: true});

// Resolves true on 'connected', false when cancelled or another call is active.
// Rejects with what made the join fail; the caller reports it.
async function establishConference(
    roomID: string,
    channelID: string,
    displayName: string,
    store: AnyStore,
    opts: {notifyOnFailure: boolean; signalingURL?: string; rejoin?: boolean},
): Promise<boolean> {
    if (activeClient) {
        return false;
    }
    setActiveStore(store);
    const client = new OpenTalkConferenceClient();
    activeClient = client;
    let joinSettled = false;

    const rejoinAfterDrop = (mediaWanted: LocalMediaState = readLocalMediaState(store)) => {
        // Capture media intent and view before the reconnecting state collapses them and register
        // the rejoin so a racing leave can cancel it.
        const session = selectSession(store.getState());
        const view = {expanded: session.expanded, minimized: session.minimized, pinnedParticipantId: session.pinnedParticipantId, joinedAt: session.joinedAt};
        const teardown = tearDownActiveConference({keepSession: true});
        pendingMediaRestore = mediaWanted;
        pendingViewRestore = view;
        startRejoin({roomID, channelID, displayName, store}, rejoinAttempt, teardown);
    };

    const giveUpAfterDrops = () => {
        tearDownActiveConference().finally(() => reportDropsExhausted(store, channelID, roomID));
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
                bringUpLiveKit(access, store, {joinMuted: false, onDrop: mediaDropped, onConnectFailure: () => rejoinAfterDrop(mediaWanted)});
            }).
            catch(() => {
                // Sent to the waiting room meanwhile: readmission brings fresh credentials.
                if (activeClient === client && selectSessionStatus(store.getState()) !== 'waiting') {
                    rejoinAfterDrop(mediaWanted);
                }
            });
    };
    const mediaDropped = () => (noteDrop() ? recoverMedia() : giveUpAfterDrops());

    client.on('connected', (data) => {
        // Moderation rights: ownership or moderator role at join; promotions arrive via role_updated.
        const isModerator = data.isRoomOwner || data.self.role === 'moderator';
        const participants = [data.self, ...data.peers];
        const restore = pendingViewRestore;
        pendingViewRestore = null;
        const pinStillHere = participants.some((p) => p.id === restore?.pinnedParticipantId);

        store.dispatch(connected({
            participantCount: participants.length,
            joinedAt: restore?.joinedAt ?? Date.now(),
            isHost: isModerator,
            isRoomOwner: data.isRoomOwner,
            localParticipantId: data.self.id,
            raiseHandsEnabled: data.raiseHandsEnabled,
            view: restore ? {expanded: restore.expanded, minimized: restore.minimized, pinnedParticipantId: pinStillHere ? restore.pinnedParticipantId : undefined} : undefined,
        }));
        syncOutgoingRing(store);

        store.dispatch(participantsBulkSet({
            participants: participants.map(toParticipantInfo),
        }));
        store.dispatch(waitingRoomSet(data.waitingRoom));

        // Joining through the post or the toast answers a ring for this call too.
        store.dispatch(incomingCallCleared({channelID, roomID}));
        if (data.consent) {
            store.dispatch(consentStateSet(data.consent));
        }

        if (data.livekit) {
            bringUpLiveKit(data.livekit, store, {
                joinMuted: data.joinMutedAndCameraOff,
                onDrop: mediaDropped,
                onConnectFailure: () => {
                    // The OpenTalk session stays up, so nothing else tells the user media is
                    // dead. Silent for auto-rejoin attempts; their loop reports once.
                    if (opts.notifyOnFailure) {
                        store.dispatch(noticeSet({
                            kind: 'error',
                            message: t({
                                de: 'Keine Medienverbindung zum Anruf. Audio und Video funktionieren nicht. Verlasse den Anruf und tritt erneut bei.',
                                en: 'No media connection to the call. Audio and video will not work. Leave the call and join again.',
                            }),
                        }));
                    }
                },
            });
        }

        startHeartbeat(channelID, roomID, (err) => reportFailure(store.dispatch, {de: 'Mattermost kann den Anruf nicht mehr aktiv halten', en: 'Mattermost can no longer keep the call alive'}, err));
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
        syncOutgoingRing(store);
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
        holdMediaForConsent(activeLiveKit, store);
    });
    client.on('consent_given', () => {
        store.dispatch(consentGiven());
        restoreConsentHeldMedia(activeLiveKit, store);
    });
    client.on('command_error', ({error}) => {
        store.dispatch(noticeSet({kind: 'error', message: commandErrorMessage(error)}));
    });
    client.on('participant_left', ({id}) => {
        store.dispatch(participantsChanged({participantCount: client.getParticipants().length}));
        store.dispatch(participantRemoved({id}));
    });
    client.on('closed', (data) => {
        // Stale events must not touch state that may belong to a newer call,
        // and a join-phase close rejects connect(), whose catch owns reporting.
        if (activeClient !== client || !joinSettled) {
            return;
        }
        if (data.recoverable) {
            if (noteDrop()) {
                rejoinAfterDrop();
            } else {
                giveUpAfterDrops();
            }
            return;
        }
        const actions = terminalCloseActions(store, {reason: data.reason, channelID, roomID, initiatedEnd: endingRoomID === roomID});

        // Teardown resets the session before its first await; these land before a later meeting_ended outcome notice.
        tearDownActiveConference();
        actions.forEach((action) => store.dispatch(action));
    });

    // A rejoin attempt keeps the session in reconnecting until it succeeds or the loop gives up.
    if (!opts.rejoin) {
        store.dispatch(connectStarted({channelID, roomID}));
    }

    try {
        await client.connect(roomID, channelID, displayName, getOrCreateDeviceSecret(selectCurrentUserId(store.getState())!), opts.signalingURL);
        joinSettled = true;
        return true;
    } catch (e: unknown) {
        // A superseded attempt (manual join took over) must stay fully inert.
        if (activeClient !== client) {
            return false;
        }
        await tearDownActiveConference(opts.rejoin ? {keepSession: true} : {});
        if (e instanceof JoinCancelledError) {
            return false;
        }
        throw e;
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
        setConsentHeldMedia({mic: wantMic && micBlocked, cam: wantCam && camBlocked});

        if (wantMic && !micBlocked) {
            // Publish before surfacing connected so a racing user toggle cannot double-publish.
            lk.enableMic().
                then(() => {
                    if (isCurrent()) {
                        store.dispatch(setMicEnabled(true));
                        holdMediaForConsent(lk, store);
                    }
                }).
                catch((err: unknown) => {
                    if (isCurrent()) {
                        reportMediaFailure(store.dispatch, 'mic', err);
                    }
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
                    holdMediaForConsent(lk, store);
                }
            }).
            catch((err: unknown) => {
                if (isCurrent()) {
                    reportMediaFailure(store.dispatch, 'cam', err);
                }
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

export function activeConferenceChannelID(): string | undefined {
    return rejoinTarget()?.channelID ?? selectChannelID(activeStore?.getState());
}

export function activeConferenceRoomID(): string | undefined {
    return rejoinTarget()?.roomID ?? selectRoomID(activeStore?.getState());
}

export async function leaveActiveConference(next?: CallTarget): Promise<void> {
    cancelPendingRejoin();
    resetDrops();
    activeStore?.dispatch(setReconnectAttempt(0));
    await tearDownActiveConference(next ? {next} : {});
}

// Joins the call again after the automatic rejoin gave up.
export function retryFailedConference(): void {
    const store = activeStore;
    if (store) {
        retryFailedCall(store, (roomID, channelID) => {
            startConferenceConnection(roomID, channelID, selectCurrentDisplayName(store.getState()), store);
        });
    }
}

// The room this tab is ending; the end's own meeting_ended must not close the socket its fallback needs.
let endingRoomID: string | undefined;

export function leaveEndedMeeting(roomID: string, ended?: MeetingEndedOutcome): void {
    if (activeStore) {
        leaveEndedMeetingFlow(activeStore, roomID, ended, endingRoomID === roomID, () => leaveActiveConference());
    }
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
        endingRoomID = selectRoomID(store.getState());
        try {
            // Dismiss everyone in-band where OpenTalk keeps the room; it survives until it idles out.
            if (await endMeeting(channelID) === 'mattermost_only') {
                if (activeClient) {
                    activeClient.debrief();
                } else {
                    store.dispatch(noticeSet({
                        kind: 'error',
                        message: t({
                            de: 'Der Anruf ist in Mattermost beendet, in OpenTalk ist das Beenden aber fehlgeschlagen: Wer noch im OpenTalk-Raum ist, bleibt verbunden.',
                            en: 'The call has ended in Mattermost, but ending it in OpenTalk failed: anyone still in the OpenTalk room stays connected.',
                        }),
                    }));
                }
            }
        } catch (err) {
            activeClient?.debrief();

            // The meeting may still run in Mattermost until the reaper, blocking a restart in the channel.
            reportFailure(store.dispatch, {de: 'Der Anruf konnte nicht beendet werden', en: 'Failed to end the call'}, err);
        } finally {
            endingRoomID = undefined;
        }
    }
    await leaveActiveConference();
}

let micToggleInFlight: Promise<void> | null = null;
let camToggleInFlight: Promise<void> | null = null;
let screenToggleInFlight: Promise<void> | null = null;

export function toggleMic(): Promise<void> {
    if (micToggleInFlight) {
        return micToggleInFlight;
    }
    micToggleInFlight = (async () => {
        if (!activeLiveKit || !activeStore) {
            return;
        }
        const lk = activeLiveKit;
        const store = activeStore;
        const enable = !lk.isMicEnabled();
        if (enable && selectMicBlockedByConsent(store.getState())) {
            store.dispatch(consentPromptOpened());
            return;
        }
        try {
            await setLocalMic(lk, store, enable);
            if (enable) {
                await holdMediaForConsent(lk, store);
            }
        } catch (err) {
            if (enable) {
                reportMediaFailure(store.dispatch, 'mic', err);
            } else {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] turning the mic off failed:', err);
            }
        }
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
        const lk = activeLiveKit;
        const store = activeStore;
        const enable = !lk.isCamEnabled();
        if (enable && selectVideoBlockedByConsent(store.getState())) {
            store.dispatch(consentPromptOpened());
            return;
        }
        try {
            await setLocalCam(lk, store, enable);
            if (enable) {
                await holdMediaForConsent(lk, store);
            }
        } catch (err) {
            if (enable) {
                reportMediaFailure(store.dispatch, 'cam', err);
            } else {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] turning the cam off failed:', err);
            }
        }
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
        return;
    }

    // The shortcut bypasses the disabled button; without a grant LiveKit refuses the publish.
    if (!selectScreenSharePermitted(activeStore.getState())) {
        return;
    }
    if (selectVideoBlockedByConsent(activeStore.getState())) {
        activeStore.dispatch(consentPromptOpened());
    } else {
        await startLocalScreenShare(lk, activeStore);
        await holdMediaForConsent(lk, activeStore);
    }
}

// Call straight from the click that asks for it: only a user gesture unblocks playback.
export function resumeRemoteAudio(): void {
    const lk = activeLiveKit;
    const store = activeStore;
    if (!lk || !store) {
        return;
    }
    lk.startAudio().then(() => {
        if (activeLiveKit === lk) {
            store.dispatch(setAudioBlocked(false));
        }
    }, (err: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] starting remote audio failed:', err);
    });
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
    resetDrops();
    resetSessionFlow();
    activeClient = null;
    activeLiveKit = null;
    activeStore = null;
    setConsentHeldMedia({mic: false, cam: false});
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
