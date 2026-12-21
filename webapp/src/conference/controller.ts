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
import {endedNotice} from './notices';
import {JoinCancelledError, SessionEndedError} from './signaling/conference_room';
import type {Participant} from './signaling/modules/core';
import {clearOpenTalkStatus, setOpenTalkStatus} from './status';

import {endMeeting, getOrCreateDeviceSecret} from '../client/rest';
import {noticeSet} from '../store/slice_notice';
import {
    participantAdded,
    participantRemoved,
    participantsBulkSet,
    participantsReset,
    handRaised,
    handLowered,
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
    setLivekitConnected,
    setRaiseHandsEnabled,
    setIsHost,
    setReconnectAttempt,
} from '../store/slice_session';
import {tracksReset} from '../store/slice_tracks';
import {t} from '../util/i18n';
import {PLUGIN_STATE_KEY, selectCamEnabled, selectChannelID, selectLocalParticipantId, selectMicEnabled, selectReconnectAttempt} from '../util/selectors';

const ALLOWED_ROLES = new Set<string>(['moderator', 'user', 'guest']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

function toParticipantInfo(p: Participant): ParticipantInfo {
    const role = (p.role && ALLOWED_ROLES.has(p.role)) ? p.role as ParticipantInfo['role'] : undefined;
    return {id: p.id, displayName: p.displayName, role};
}

let activeClient: OpenTalkConferenceClient | null = null;
let activeLiveKit: LiveKitRoom | null = null;
let tearingDown = false;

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

// The toggle, leave and end entry points take no store argument and dispatch through this one.
let activeStore: AnyStore | null = null;

async function tearDownActiveConference(): Promise<void> {
    if (tearingDown) {
        return;
    }
    tearingDown = true;
    try {
        const lk = activeLiveKit;
        const c = activeClient;
        activeLiveKit = null;
        activeClient = null;

        // UI must observe disconnect synchronously; socket teardown happens after.
        stopHeartbeat();
        clearOpenTalkStatus();
        trackRegistry.clear();
        if (activeStore) {
            activeStore.dispatch(tracksReset());
            activeStore.dispatch(participantsReset());
            activeStore.dispatch(setMicEnabled(false));
            activeStore.dispatch(setCamEnabled(false));
            activeStore.dispatch(setScreenShareEnabled(false));
            activeStore.dispatch(setLivekitConnected(false));
            activeStore.dispatch(disconnected());
        }

        if (lk) {
            try {
                await lk.disconnect();
            } catch {
                // already disconnecting
            }
        }

        // A LiveKit drop leaves the socket joined; leave() closes it and no-ops when closed.
        if (c) {
            try {
                await c.leave();
            } catch {
                // socket may already be closed
            }
        }
    } finally {
        tearingDown = false;
    }
}

function readLocalMediaState(store: AnyStore): LocalMediaState {
    const state = store.getState();
    return {mic: selectMicEnabled(state), cam: selectCamEnabled(state)};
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

export async function startConferenceConnection(
    roomID: string,
    channelID: string,
    displayName: string,
    store: AnyStore,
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
        await establishConference(roomID, channelID, displayName, store, {notifyOnFailure: true});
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
    opts: {notifyOnFailure: boolean},
): Promise<boolean> {
    if (activeClient) {
        return false;
    }
    setActiveStore(store);
    const client = new OpenTalkConferenceClient();
    activeClient = client;

    const rejoinAfterDrop = () => {
        // Capture media intent before teardown wipes it and register the
        // rejoin so a racing leave can cancel it.
        const mediaWanted = readLocalMediaState(store);
        const teardown = tearDownActiveConference();
        beginRejoin(roomID, channelID, displayName, store, mediaWanted, teardown);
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
        }));

        store.dispatch(participantsBulkSet({
            participants: participants.map(toParticipantInfo),
        }));

        if (data.livekit) {
            bringUpLiveKit(data.livekit.url, data.livekit.token, store, rejoinAfterDrop, opts.notifyOnFailure);
        }

        startHeartbeat(channelID);
        setOpenTalkStatus();

        // Raise-hands is OFF per room; moderators enable it so raiseHand works.
        if (isModerator) {
            client.enableRaiseHands();
        }
    });
    client.on('livekit_credentials', ({url, token}) => {
        if (activeLiveKit) {
            // Already up from the join's inline credentials; re-credentialing would drop publications.
            return;
        }
        bringUpLiveKit(url, token, store, rejoinAfterDrop, opts.notifyOnFailure);
    });
    client.on('participant_joined', (p) => {
        store.dispatch(participantsChanged({participantCount: client.getParticipants().length}));
        store.dispatch(participantAdded({participant: toParticipantInfo(p)}));
    });
    client.on('hand_raised', ({participantId}) => {
        store.dispatch(handRaised({participantID: participantId}));
    });
    client.on('hand_lowered', ({participantId}) => {
        store.dispatch(handLowered({participantID: participantId}));
    });
    client.on('raise_hands_toggled', ({enabled}) => {
        store.dispatch(setRaiseHandsEnabled(enabled));
    });
    client.on('force_muted', () => {
        // Server-side force-mute via RoomService; sync button, release the device.
        if (!activeLiveKit) {
            return;
        }
        activeLiveKit.disableMic().catch(() => { /* already muted / no track */ });
        store.dispatch(setMicEnabled(false));
    });
    client.on('role_updated', ({participantId, newRole}) => {
        store.dispatch(participantRoleChanged({id: participantId, role: newRole}));
        if (participantId === selectLocalParticipantId(store.getState())) {
            store.dispatch(setIsHost(newRole === 'moderator'));
        }
    });
    client.on('participant_left', ({id}) => {
        store.dispatch(participantsChanged({participantCount: client.getParticipants().length}));
        store.dispatch(participantRemoved({id}));
    });
    let connectErrorDispatched = false;
    const dispatchConnectError = (message: string) => {
        if (connectErrorDispatched) {
            return;
        }
        connectErrorDispatched = true;
        store.dispatch(connectError({error: message}));

        // Teardown hides the widget, so surface the error here; rejoin attempts stay silent.
        if (opts.notifyOnFailure) {
            store.dispatch(noticeSet({
                kind: 'error',
                message: `${t({de: 'Meeting-Beitritt fehlgeschlagen', en: 'Could not join the meeting'})}: ${message}`,
            }));
        }
    };
    let joinSettled = false;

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
        tearDownActiveConference().finally(() => dispatchConnectError(err.message));
    });

    store.dispatch(connectStarted({channelID, roomID}));

    try {
        await client.connect(roomID, channelID, displayName, getOrCreateDeviceSecret());
        joinSettled = true;
        return true;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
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
        dispatchConnectError(e?.message ?? String(e));
        return false;
    }
}

function bringUpLiveKit(url: string, token: string, store: AnyStore, onMediaDrop: () => void, notifyOnFailure: boolean): void {
    const lk = new LiveKitRoom();
    activeLiveKit = lk;

    lk.on('connected', () => {
        // Restore the pre-drop camera; the mic only if mute-on-join permits.
        // Screen share is never restored (browsers require a user gesture).
        const restore = pendingMediaRestore;
        pendingMediaRestore = null;
        const publishMic = restore ? restore.mic && !getMuteOnJoin() : !getMuteOnJoin();

        if (publishMic) {
            // Publish before surfacing connected so a racing user toggle cannot double-publish.
            lk.enableMic().
                then(() => {
                    store.dispatch(setMicEnabled(true));
                }).
                catch((err: Error) => {
                    // Mic-permission denial just leaves us muted; no need to crash.
                    // eslint-disable-next-line no-console
                    console.warn('[opentalk] enableMic failed:', err.message);
                }).
                finally(() => {
                    store.dispatch(setLivekitConnected(true));
                });
        } else {
            store.dispatch(setLivekitConnected(true));
        }

        if (!restore?.cam) {
            return;
        }
        lk.enableCam().
            then(() => {
                registerLocalCamTrack(store, lk);
                store.dispatch(setCamEnabled(true));
            }).
            catch((err: Error) => {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] enableCam failed:', err.message);
            });
    });

    lk.on('disconnected', (data) => {
        // Teardown nulls activeLiveKit first; only an unexpected drop sees it.
        if (activeLiveKit !== lk) {
            return;
        }
        if ((data as DisconnectedEvent).recoverable) {
            onMediaDrop();
            return;
        }

        // The signaling session announces why (kick, ban, room end) and owns the teardown.
        activeLiveKit = null;
        store.dispatch(setLivekitConnected(false));
    });

    bindTrackEvents(lk, store);

    lk.connect(url, token).catch((err: Error) => {
        if (activeLiveKit !== lk) {
            return;
        }
        // eslint-disable-next-line no-console
        console.warn('[opentalk] LiveKit connect failed:', err.message);
        store.dispatch(setLivekitConnected(false));
        activeLiveKit = null;

        // The OpenTalk session stays up, so nothing else tells the user media is
        // dead. Silent for auto-rejoin attempts; their loop reports once.
        if (notifyOnFailure) {
            store.dispatch(noticeSet({
                kind: 'error',
                message: t({
                    de: 'Keine Medienverbindung zum Meeting. Audio und Video funktionieren nicht — bitte verlassen und erneut beitreten.',
                    en: 'No media connection to the meeting. Audio and video will not work — please leave and rejoin.',
                }),
            }));
        }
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

    // Kick everyone on the OpenTalk side first. Best-effort: never block teardown.
    activeClient?.sendDebrief();

    await leaveActiveConference();
    if (!channelID) {
        return;
    }
    try {
        await endMeeting(channelID);
    } catch (err) {
        // The server-side meeting stays "in progress" until the reaper; surface
        // it so the user knows the channel is still blocked for a restart.
        store.dispatch(noticeSet({
            kind: 'error',
            message: t({de: 'Meeting konnte nicht beendet werden', en: 'Failed to end the meeting'}),
        }));
        // eslint-disable-next-line no-console
        console.warn('[opentalk] endActiveMeeting failed:', (err as Error).message);
    }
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
        await setLocalMic(activeLiveKit, activeStore, !activeLiveKit.isMicEnabled());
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
        await setLocalCam(activeLiveKit, activeStore, !activeLiveKit.isCamEnabled());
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

export function raiseLocalHand(): void {
    withClient((client) => client.raiseHand());
}

export function lowerLocalHand(): void {
    withClient((client) => client.lowerHand());
}

export function forceMute(participantId: string): void {
    withClient((client) => client.forceMute([participantId]));
}

export function muteAll(): void {
    if (!activeClient) {
        return;
    }
    const selfId = selectLocalParticipantId(activeStore?.getState());
    const others = activeClient.getParticipants().map((p) => p.id).filter((id) => id !== selfId);
    activeClient.forceMute(others);
}

export function kick(participantId: string): void {
    withClient((client) => client.kick(participantId));
}

export function ban(participantId: string): void {
    withClient((client) => client.ban(participantId));
}

export function grantModerator(participantId: string): void {
    withClient((client) => client.grantModerator(participantId));
}

export function revokeModerator(participantId: string): void {
    withClient((client) => client.revokeModerator(participantId));
}

export function resetHand(participantId: string): void {
    withClient((client) => client.resetRaisedHands(participantId));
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
