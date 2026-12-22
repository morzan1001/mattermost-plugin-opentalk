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
import {isCallShortcutsEnabled, setCallShortcutsEnabled} from '../../hooks/use_call_shortcuts';
import {useT} from '../../util/i18n';

interface DeviceOption {
    id: string;
    label: string;
}

const optionStyle: React.CSSProperties = {
    backgroundColor: 'var(--center-channel-bg)',
    color: 'var(--center-channel-color)',
};

const RGB_PATTERN = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/;

// Native select popups paint with the OS colour scheme unless told otherwise.
function colorSchemeOf(background: string): 'light' | 'dark' | undefined {
    const value = background.trim().toLowerCase();
    let rgb: [number, number, number] | undefined;
    if (value.startsWith('#')) {
        const hex = value.slice(1);
        if (hex.length === 3) {
            rgb = [...hex].map((c) => parseInt(c + c, 16)) as [number, number, number];
        } else if (hex.length === 6) {
            rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        }
    } else {
        const match = RGB_PATTERN.exec(value);
        if (match) {
            rgb = [Number(match[1]), Number(match[2]), Number(match[3])];
        }
    }
    if (!rgb || rgb.some(Number.isNaN)) {
        return undefined;
    }
    const luminance = (0.2126 * rgb[0]) + (0.7152 * rgb[1]) + (0.0722 * rgb[2]);
    return luminance < 127.5 ? 'dark' : 'light';
}

export const OpenTalkSettingsSection: React.FC = () => {
    const t = useT();
    const [muteOnJoin, setMuteOnJoinState] = useState<boolean>(getMuteOnJoin);
    const [shortcutsEnabled, setShortcutsEnabledState] = useState<boolean>(isCallShortcutsEnabled);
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

    const onMuteOnJoinChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.checked;
        setMuteOnJoinState(next);
        setMuteOnJoin(next);
    };

    const onShortcutsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.checked;
        setShortcutsEnabledState(next);
        setCallShortcutsEnabled(next);
    };

    const onMicChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const v = e.target.value;
        setMicIdState(v);
        setPreferredMicId(v);

        // If a call is live and the mic is on, restart the track so the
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

    const colorScheme = colorSchemeOf(getComputedStyle(document.documentElement).getPropertyValue('--center-channel-bg'));

    return (
        <div
            className='ot-surface'
            style={{padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 16, colorScheme}}
        >
            <label style={{display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer'}}>
                <input
                    type='checkbox'
                    checked={muteOnJoin}
                    onChange={onMuteOnJoinChange}
                />
                <span>{t({de: 'Anrufen stummgeschaltet beitreten', en: 'Join calls muted'})}</span>
            </label>

            <label style={{display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer'}}>
                <input
                    type='checkbox'
                    data-testid='opentalk-call-shortcuts-toggle'
                    checked={shortcutsEnabled}
                    onChange={onShortcutsChange}
                />
                <span>{t({de: 'Tastaturkürzel für Anrufe', en: 'Call keyboard shortcuts'})}</span>
            </label>

            <label style={{display: 'flex', flexDirection: 'column', gap: 4}}>
                <span>{t({de: 'Mikrofon', en: 'Microphone'})}</span>
                <select
                    value={micId}
                    onChange={onMicChange}
                    className='form-control ot-form-control'
                >
                    <option
                        value=''
                        style={optionStyle}
                    >{t({de: 'Standard', en: 'Default'})}</option>
                    {audioDevices.map((d) => (
                        <option
                            key={d.id}
                            value={d.id}
                            style={optionStyle}
                        >{d.label}</option>
                    ))}
                </select>
            </label>

            <label style={{display: 'flex', flexDirection: 'column', gap: 4}}>
                <span>{t({de: 'Kamera', en: 'Camera'})}</span>
                <select
                    value={camId}
                    onChange={onCamChange}
                    className='form-control ot-form-control'
                >
                    <option
                        value=''
                        style={optionStyle}
                    >{t({de: 'Standard', en: 'Default'})}</option>
                    {videoDevices.map((d) => (
                        <option
                            key={d.id}
                            value={d.id}
                            style={optionStyle}
                        >{d.label}</option>
                    ))}
                </select>
            </label>

            {namesHidden && (
                <div style={{alignSelf: 'flex-start', display: 'flex', flexDirection: 'column', gap: 4}}>
                    <button
                        type='button'
                        data-testid='opentalk-show-device-names'
                        className='btn btn-tertiary'
                        aria-describedby='opentalk-show-device-names-hint'
                        onClick={showDeviceNames}
                        style={{alignSelf: 'flex-start'}}
                    >
                        {t({de: 'Gerätenamen anzeigen', en: 'Show device names'})}
                    </button>
                    <div
                        id='opentalk-show-device-names-hint'
                        className='help-text'
                    >
                        {t({de: 'Dafür wird einmalig der Zugriff auf Mikrofon und Kamera angefragt.', en: 'This asks once for microphone and camera access.'})}
                    </div>
                </div>
            )}
        </div>
    );
};
