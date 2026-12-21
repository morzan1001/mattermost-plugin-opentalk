import {createLocalAudioTrack, createLocalVideoTrack, type LocalAudioTrack, type LocalVideoTrack, type Room} from 'livekit-client';

import {getPreferredMicId, getPreferredCamId} from './devices';

export interface MicOptions {
    deviceId?: string;
}

// Rejects with the getUserMedia DOMException (NotAllowedError, NotReadableError, ...) when the device cannot be opened.
export async function publishMic(room: Room, opts: MicOptions = {}): Promise<LocalAudioTrack> {
    const deviceId = opts.deviceId ?? getPreferredMicId();
    const track = await createLocalAudioTrack({
        echoCancellation: true,
        noiseSuppression: true,
        ...(deviceId ? {deviceId} : {}),
    });
    try {
        await room.localParticipant.publishTrack(track);
    } catch (err) {
        // Publish failed (e.g. teardown/reconnect mid-acquire); release the
        // device so the mic isn't left hot with no publication tracking it.
        track.stop();
        throw err;
    }
    return track;
}

export async function unpublishMic(room: Room, track: LocalAudioTrack): Promise<void> {
    await room.localParticipant.unpublishTrack(track);
    track.stop();
}

export interface CamOptions {
    deviceId?: string;
}

// Rejects like publishMic when the camera cannot be opened.
export async function publishCam(room: Room, opts: CamOptions = {}): Promise<LocalVideoTrack> {
    const deviceId = opts.deviceId ?? getPreferredCamId();
    const track = await createLocalVideoTrack({
        ...(deviceId ? {deviceId} : {}),
    });
    try {
        await room.localParticipant.publishTrack(track);
    } catch (err) {
        // Publish failed (e.g. teardown/reconnect mid-acquire); release the
        // device so the camera light isn't left on with no publication.
        track.stop();
        throw err;
    }
    return track;
}

export async function unpublishCam(room: Room, track: LocalVideoTrack): Promise<void> {
    await room.localParticipant.unpublishTrack(track);
    track.stop();
}
