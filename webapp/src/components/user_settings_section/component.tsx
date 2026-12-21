import type React from 'react';
import {useEffect, useState} from 'react';

import {applyMicDeviceChange, applyCamDeviceChange} from '../../conference/controller';
import {
    getPreferredMicId,
    setPreferredMicId,
    getPreferredCamId,
    setPreferredCamId,
    getMuteOnJoin,
    setMuteOnJoin,
} from '../../conference/livekit/devices';
import {readRingtone, writeRingtone, RINGTONE_CHANGED_EVENT, ringtoneSettingKey} from '../../user_settings';
import {useT} from '../../util/i18n';

interface DeviceOption {
    id: string;
    label: string;
}

export const OpenTalkSettingsSection: React.FC = () => {
    const t = useT();
    const [ringtone, setRingtone] = useState<boolean>(readRingtone);
    const [muteOnJoin, setMuteOnJoinState] = useState<boolean>(getMuteOnJoin);
    const [audioDevices, setAudioDevices] = useState<DeviceOption[]>([]);
    const [videoDevices, setVideoDevices] = useState<DeviceOption[]>([]);
    const [micId, setMicIdState] = useState<string>(() => getPreferredMicId() ?? '');
    const [camId, setCamIdState] = useState<string>(() => getPreferredCamId() ?? '');

    const [namesHidden, setNamesHidden] = useState(false);
    const [devicesRevision, setDevicesRevision] = useState(0);

    // Listing devices needs no capture; browsers only blank their names until the site may use them.
    useEffect(() => {
        // Undefined outside a secure context.
        const media = navigator.mediaDevices;
        if (!media) {
            return undefined;
        }
        let cancelled = false;
        const refresh = async () => {
            try {
                const all = await media.enumerateDevices();
                if (cancelled) {
                    return;
                }
                const inputs = all.filter((d) => d.kind === 'audioinput' || d.kind === 'videoinput');

                // Without access a browser may list one anonymous entry per kind, which 'Default' already covers.
                const options = (kind: MediaDeviceKind) => inputs.
                    filter((d) => d.kind === kind && d.deviceId).
                    map((d) => ({id: d.deviceId, label: d.label || d.deviceId}));
                setAudioDevices(options('audioinput'));
                setVideoDevices(options('videoinput'));
                setNamesHidden(inputs.some((d) => !d.label));
            } catch (e) {
                // eslint-disable-next-line no-console
                console.warn('[opentalk] enumerateDevices failed:', e);
            }
        };
        refresh();
        media.addEventListener('devicechange', refresh);
        return () => {
            cancelled = true;
            media.removeEventListener('devicechange', refresh);
        };
    }, [devicesRevision]);

    // Opening the tab must not light the camera; capture briefly only when the user asks for the names.
    const showDeviceNames = async () => {
        // Separately: a combined request fails on a machine without a camera, leaving the mic unnamed too.
        for (const constraints of [{audio: true}, {video: true}]) {
            try {
                // eslint-disable-next-line no-await-in-loop
                const stream = await navigator.mediaDevices.getUserMedia(constraints);
                stream.getTracks().forEach((track) => track.stop());
            } catch {
                /* device absent or denied; try the other kind */
            }
        }
        setDevicesRevision((r) => r + 1);
    };

    // Converge on external writes: the browser 'storage' event reaches other
    // tabs, the custom event same-tab writers (WS echoes, seeding, devtools).
    useEffect(() => {
        const sync = () => setRingtone(readRingtone());
        const onStorage = (e: StorageEvent) => {
            if (e.key === ringtoneSettingKey) {
                setRingtone(readRingtone());
            }
        };
        window.addEventListener('storage', onStorage);
        window.addEventListener(RINGTONE_CHANGED_EVENT, sync);
        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(RINGTONE_CHANGED_EVENT, sync);
        };
    }, []);

    const onRingtoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.checked;
        setRingtone(next);
        writeRingtone(next);
    };

    const onMuteOnJoinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.checked;
        setMuteOnJoinState(next);
        setMuteOnJoin(next);
    };

    const onMicChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const v = e.target.value;
        setMicIdState(v);
        setPreferredMicId(v);

        // If a meeting is live and the mic is on, restart the track so the
        // new device takes effect immediately without the user having to
        // toggle the mic off and back on.
        applyMicDeviceChange();
    };

    const onCamChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const v = e.target.value;
        setCamIdState(v);
        setPreferredCamId(v);
        applyCamDeviceChange();
    };

    return (
        <div style={{padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 16}}>
            <label style={{display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer'}}>
                <input
                    type='checkbox'
                    checked={ringtone}
                    onChange={onRingtoneChange}
                />
                <span>{t({de: 'Klingelton bei eingehenden Anrufen abspielen', en: 'Play ringtone for incoming calls'})}</span>
            </label>

            <label style={{display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer'}}>
                <input
                    type='checkbox'
                    checked={muteOnJoin}
                    onChange={onMuteOnJoinChange}
                />
                <span>{t({de: 'Meetings stummgeschaltet beitreten', en: 'Join meetings muted'})}</span>
            </label>

            <label style={{display: 'flex', flexDirection: 'column', gap: 4}}>
                <span>{t({de: 'Mikrofon', en: 'Microphone'})}</span>
                <select
                    value={micId}
                    onChange={onMicChange}
                    style={{padding: '6px 8px', borderRadius: 4}}
                >
                    <option value=''>{t({de: 'Standard', en: 'Default'})}</option>
                    {audioDevices.map((d) => (
                        <option
                            key={d.id}
                            value={d.id}
                        >{d.label}</option>
                    ))}
                </select>
            </label>

            <label style={{display: 'flex', flexDirection: 'column', gap: 4}}>
                <span>{t({de: 'Kamera', en: 'Camera'})}</span>
                <select
                    value={camId}
                    onChange={onCamChange}
                    style={{padding: '6px 8px', borderRadius: 4}}
                >
                    <option value=''>{t({de: 'Standard', en: 'Default'})}</option>
                    {videoDevices.map((d) => (
                        <option
                            key={d.id}
                            value={d.id}
                        >{d.label}</option>
                    ))}
                </select>
            </label>

            {namesHidden && (
                <button
                    type='button'
                    data-testid='opentalk-show-device-names'
                    className='btn btn-tertiary'
                    onClick={showDeviceNames}
                    style={{alignSelf: 'flex-start'}}
                >
                    {t({de: 'Gerätenamen anzeigen (fragt nach Zugriff auf Mikrofon und Kamera)', en: 'Show device names (asks for microphone and camera access)'})}
                </button>
            )}
        </div>
    );
};
