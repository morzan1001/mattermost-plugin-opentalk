import type {Store, Action} from 'redux';

import {consentHeldMedia, holdMediaForConsent, setConsentHeldMedia, type LocalMediaState} from './consent_media';
import {getMuteOnJoin} from './livekit/devices';
import {LiveKitRoom, type DisconnectedEvent} from './livekit/room';
import {bindTrackEvents, registerLocalCamTrack} from './local_media';
import {reportMediaFailure} from './notices';
import type {LivekitAccess} from './signaling/conference_room';

import {setCamEnabled, setLivekitConnected, setMicEnabled, setScreenSharePermitted} from '../store/slice_session';
import {selectCamEnabled, selectMicBlockedByConsent, selectMicEnabled, selectVideoBlockedByConsent} from '../util/selectors';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

// restore null keeps the room's join defaults instead of replaying a pre-drop state.
export interface MediaIntent {
    joinMuted: boolean;
    restore: LocalMediaState | null;
}

// Media held back for consent still counts as wanted.
export function readLocalMediaState(store: AnyStore): LocalMediaState {
    const state = store.getState();
    const held = consentHeldMedia();
    return {mic: selectMicEnabled(state) || held.mic, cam: selectCamEnabled(state) || held.cam};
}

interface LiveKitHandlers {
    intent: MediaIntent;
    onDrop: (intent: MediaIntent) => void;
    onConnectFailure: () => void;
    onIntentApplied: () => void;
    activate: (lk: LiveKitRoom | null) => void;
    isCurrent: (lk: LiveKitRoom) => boolean;
    onTerminal: () => void;
}

export function bringUpLiveKit(access: LivekitAccess, store: AnyStore, opts: LiveKitHandlers): void {
    const lk = new LiveKitRoom();
    opts.activate(lk);
    let intentApplied = false;

    // Teardown or a media recovery replaces the room while device prompts and publishes are pending.
    const isCurrent = () => opts.isCurrent(lk);

    lk.on('connected', () => {
        if (!isCurrent()) {
            return;
        }
        store.dispatch(setScreenSharePermitted(lk.canShareScreen()));

        // Restore the pre-drop camera; the mic only if mute-on-join permits.
        // Screen share is never restored (browsers require a user gesture).
        const {restore, joinMuted} = opts.intent;
        const wantMic = restore ? restore.mic && !getMuteOnJoin() : !getMuteOnJoin() && !joinMuted;
        const wantCam = restore?.cam === true;
        const state = store.getState();
        const micBlocked = selectMicBlockedByConsent(state);
        const camBlocked = selectVideoBlockedByConsent(state);
        setConsentHeldMedia({mic: wantMic && micBlocked, cam: wantCam && camBlocked});

        const pending: Array<Promise<unknown>> = [];
        if (wantMic && !micBlocked) {
            // Publish before surfacing connected so a racing user toggle cannot double-publish.
            pending.push(lk.enableMic().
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
                }));
        } else {
            store.dispatch(setLivekitConnected(true));
        }

        if (wantCam && !camBlocked) {
            pending.push(lk.enableCam().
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
                }));
        }

        const applied = () => {
            if (isCurrent()) {
                intentApplied = true;
                opts.onIntentApplied();
            }
        };
        if (pending.length === 0) {
            applied();
        } else {
            Promise.all(pending).then(applied);
        }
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
            // A failed connect emits disconnected before rejecting, and pending device prompts leave Redux
            // stale; only an applied intent makes live state authoritative.
            opts.onDrop(intentApplied ? {joinMuted: false, restore: readLocalMediaState(store)} : opts.intent);
            return;
        }

        // A terminal media disconnect ends audio and video for good; release the tracks and state.
        opts.onTerminal();
    });

    bindTrackEvents(lk, store);

    lk.connect(access.url, access.token).catch((err: Error) => {
        if (!isCurrent()) {
            return;
        }
        // eslint-disable-next-line no-console
        console.warn('[opentalk] LiveKit connect failed:', err.message);
        store.dispatch(setLivekitConnected(false));
        opts.activate(null);
        opts.onConnectFailure();
    });
}
