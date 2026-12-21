import type {Store, Action} from 'redux';

import type {LiveKitRoom} from './livekit/room';
import {setLocalCam, setLocalMic, stopLocalScreenShare} from './local_media';

import {selectMicBlockedByConsent, selectVideoBlockedByConsent} from '../util/selectors';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

export type LocalMediaState = {mic: boolean; cam: boolean};

// Media switched off, or held back at join, while consent is pending; restored once given.
let held: LocalMediaState = {mic: false, cam: false};

export function consentHeldMedia(): LocalMediaState {
    return held;
}

export function setConsentHeldMedia(media: LocalMediaState): void {
    held = media;
}

// Switches off what the pending consent covers. Screen share is not restored
// afterwards: restarting it needs a user gesture. Also runs after every publish,
// since consent can be required while one is in flight.
export async function holdMediaForConsent(lk: LiveKitRoom | null, store: AnyStore): Promise<void> {
    if (!lk) {
        return;
    }
    const state = store.getState();
    try {
        if (selectMicBlockedByConsent(state) && lk.isMicEnabled()) {
            held.mic = true;
            await setLocalMic(lk, store, false);
        }
        if (selectVideoBlockedByConsent(state)) {
            if (lk.isCamEnabled()) {
                held.cam = true;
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

export async function restoreConsentHeldMedia(lk: LiveKitRoom | null, store: AnyStore): Promise<void> {
    const media = held;
    held = {mic: false, cam: false};
    if (!lk) {
        return;
    }
    try {
        if (media.mic) {
            await setLocalMic(lk, store, true);
        }
        if (media.cam) {
            await setLocalCam(lk, store, true);
        }
    } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] restoring media after consent failed:', (err as Error).message);
    }
}
