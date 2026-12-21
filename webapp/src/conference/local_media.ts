import type {Store, Action} from 'redux';

import {isElectron, getDesktopSources, captureDesktopStream} from './livekit/desktop_capturer';
import {participantIdFromIdentity, type LiveKitRoom} from './livekit/room';
import {pickScreenSource} from './livekit/screen_picker';
import * as trackRegistry from './livekit/track_registry';

import {participantMediaChanged, speakingChanged} from '../store/slice_participants';
import {setCamEnabled, setMicEnabled, setScreenShareEnabled} from '../store/slice_session';
import {activeSpeakersChanged, trackSubscribed, trackUnsubscribed, type TrackKind} from '../store/slice_tracks';
import {t} from '../util/i18n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Store<any, Action>;

// Synthetic id: LiveKit's LocalTrack.sid is undefined until publication round-trips.
export function localTrackId(lk: LiveKitRoom, kind: 'video' | 'screen'): string {
    return `local:${lk.getLocalIdentity()}:${kind}`;
}

// Publishes the enabled camera into registry and slice so self-view tiles
// resolve a track; shared by toggle, device-change and rejoin paths.
export function registerLocalCamTrack(store: AnyStore, lk: LiveKitRoom): void {
    if (!lk.camTrack) {
        return;
    }
    const trackId = localTrackId(lk, 'video');
    trackRegistry.register(trackId, lk.camTrack);
    store.dispatch(trackSubscribed({participantId: lk.getLocalIdentity(), kind: 'video', trackId}));
}

export async function setLocalMic(lk: LiveKitRoom, store: AnyStore, on: boolean): Promise<void> {
    if (on) {
        await lk.enableMic();
    } else {
        await lk.disableMic();
    }
    store.dispatch(setMicEnabled(on));
}

export async function setLocalCam(lk: LiveKitRoom, store: AnyStore, on: boolean): Promise<void> {
    if (on) {
        await lk.enableCam();
        registerLocalCamTrack(store, lk);
    } else {
        const trackId = localTrackId(lk, 'video');
        trackRegistry.unregister(trackId);
        store.dispatch(trackUnsubscribed({participantId: lk.getLocalIdentity(), kind: 'video', trackId}));
        await lk.disableCam();
    }
    store.dispatch(setCamEnabled(on));
}

export async function reapplyMicDevice(lk: LiveKitRoom, store: AnyStore): Promise<void> {
    if (!lk.isMicEnabled()) {
        return;
    }
    try {
        await lk.disableMic();
        await lk.enableMic();
    } catch (err) {
        // Re-enable failed (permission revoked, device unplugged, etc.); the
        // mic is gone, so Redux must reflect that or the UI will show an
        // active mic indicator without an actual stream.
        store.dispatch(setMicEnabled(false));
        // eslint-disable-next-line no-console
        console.warn('[opentalk] applyMicDeviceChange failed:', (err as Error).message);
    }
}

export async function reapplyCamDevice(lk: LiveKitRoom, store: AnyStore): Promise<void> {
    if (!lk.isCamEnabled()) {
        return;
    }
    try {
        const trackId = localTrackId(lk, 'video');
        trackRegistry.unregister(trackId);
        store.dispatch(trackUnsubscribed({participantId: lk.getLocalIdentity(), kind: 'video', trackId}));
        await lk.disableCam();
        await lk.enableCam();
        registerLocalCamTrack(store, lk);
    } catch (err) {
        store.dispatch(setCamEnabled(false));
        // eslint-disable-next-line no-console
        console.warn('[opentalk] applyCamDeviceChange failed:', (err as Error).message);
    }
}

export async function stopLocalScreenShare(lk: LiveKitRoom, store: AnyStore): Promise<void> {
    const trackId = localTrackId(lk, 'screen');
    trackRegistry.unregister(trackId);
    store.dispatch(trackUnsubscribed({participantId: lk.getLocalIdentity(), kind: 'screen', trackId}));
    await lk.disableScreenShare();
    store.dispatch(setScreenShareEnabled(false));
}

export async function startLocalScreenShare(lk: LiveKitRoom, store: AnyStore): Promise<void> {
    try {
        let usedGetDisplayMedia = false;
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: false});
            await lk.enableScreenShareFromStream(stream);
            usedGetDisplayMedia = true;
        } catch (gdmErr) {
            if (!isElectron()) {
                throw gdmErr;
            }
            // eslint-disable-next-line no-console
            console.warn('[opentalk] getDisplayMedia failed, trying Electron postMessage bridge', gdmErr);
        }
        if (!usedGetDisplayMedia) {
            const sources = await getDesktopSources().catch((e: Error) => {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] getDesktopSources failed:', e.message);
                throw e;
            });
            if (sources.length === 0) {
                // eslint-disable-next-line no-alert
                window.alert(t({de: 'Keine Bildschirme/Fenster verfügbar zum Teilen.', en: 'No screens or windows available to share.'}));
                return;
            }
            const sourceId = await pickScreenSource(sources);
            if (!sourceId) {
                return;
            }
            const stream = await captureDesktopStream(sourceId);
            await lk.enableScreenShareFromStream(stream);
        }

        const screenTrack = lk.getLocalScreenTrack();
        if (screenTrack) {
            const trackId = localTrackId(lk, 'screen');
            trackRegistry.register(trackId, screenTrack);
            store.dispatch(trackSubscribed({participantId: lk.getLocalIdentity(), kind: 'screen', trackId}));
        }
        store.dispatch(setScreenShareEnabled(true));
    } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[opentalk] enableScreenShare failed:', (err as Error).message);
    }
}

// Mirrors subscribed tracks, speakers and mute states of a LiveKit room into Redux.
export function bindTrackEvents(lk: LiveKitRoom, store: AnyStore): void {
    // Screen share is also kind:'video' and its tab audio kind:'audio'; branch on
    // source or they overwrite the camera tile and the microphone.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const trackKindOf = (sub: any): TrackKind => {
        const source = sub.publication?.source ?? sub.track?.source;
        if (source === 'screen_share_audio') {
            return 'screen_audio';
        }
        if (sub.track?.kind === 'audio') {
            return 'audio';
        }
        if (source === 'screen_share' || source === 'screenShare' || source === 'screen-share') {
            return 'screen';
        }
        return 'video';
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lk.on('track_subscribed', (sub: any) => {
        const trackId: string = sub.publication?.trackSid ?? sub.track?.sid;
        if (!trackId) {
            return;
        }
        trackRegistry.register(trackId, sub.track);
        store.dispatch(trackSubscribed({
            participantId: participantIdFromIdentity(sub.participant.identity),
            kind: trackKindOf(sub),
            trackId,
        }));
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lk.on('track_unsubscribed', (sub: any) => {
        const trackId: string = sub.publication?.trackSid ?? sub.track?.sid;
        if (!trackId) {
            return;
        }
        trackRegistry.unregister(trackId);
        store.dispatch(trackUnsubscribed({
            participantId: participantIdFromIdentity(sub.participant.identity),
            kind: trackKindOf(sub),
            trackId,
        }));
    });

    lk.on('active_speakers_changed', (speakers: unknown) => {
        store.dispatch(activeSpeakersChanged({speakers: speakers as string[]}));
        store.dispatch(speakingChanged({speakers: speakers as string[]}));
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lk.on('track_muted', (data: any) => {
        const source = data?.source as string | undefined;
        if (source === 'microphone') {
            store.dispatch(participantMediaChanged({id: data.participantId, muted: data.muted}));

            // A moderator mute of our own track drives the mic button even when
            // the moderation:muted frame never arrives. Idempotent with the
            // user's own mute.
            if (data.muted && data.participantId === lk.getLocalIdentity()) {
                store.dispatch(setMicEnabled(false));
            }
        } else if (source === 'camera') {
            store.dispatch(participantMediaChanged({id: data.participantId, cameraOff: data.muted}));
        }
    });

    // OS share controls end the screen track outside our toggle path; clear
    // the publication out of Redux and the registry.
    lk.on('local_screen_share_ended', () => {
        const trackId = localTrackId(lk, 'screen');
        trackRegistry.unregister(trackId);
        store.dispatch(trackUnsubscribed({participantId: lk.getLocalIdentity(), kind: 'screen', trackId}));
        store.dispatch(setScreenShareEnabled(false));
    });
}
