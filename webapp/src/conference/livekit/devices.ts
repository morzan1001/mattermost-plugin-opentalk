const MIC_DEVICE_KEY = 'opentalk:preferred-mic-id';
const CAM_DEVICE_KEY = 'opentalk:preferred-cam-id';
const MUTE_ON_JOIN_KEY = 'opentalk:mute-on-join';

function readSetting(key: string): string | undefined {
    try {
        return window.localStorage.getItem(key) ?? undefined;
    } catch {
        return undefined;
    }
}

function writeSetting(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        /* swallow */
    }
}

export function getPreferredMicId(): string | undefined {
    return readSetting(MIC_DEVICE_KEY);
}
export function setPreferredMicId(id: string): void {
    writeSetting(MIC_DEVICE_KEY, id);
}

export function getPreferredCamId(): string | undefined {
    return readSetting(CAM_DEVICE_KEY);
}
export function setPreferredCamId(id: string): void {
    writeSetting(CAM_DEVICE_KEY, id);
}

export function getMuteOnJoin(): boolean {
    return readSetting(MUTE_ON_JOIN_KEY) === 'true';
}
export function setMuteOnJoin(value: boolean): void {
    writeSetting(MUTE_ON_JOIN_KEY, value ? 'true' : 'false');
}
