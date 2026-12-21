const MIC_DEVICE_KEY = 'opentalk:preferred-mic-id:v1';
const CAM_DEVICE_KEY = 'opentalk:preferred-cam-id:v1';
const MUTE_ON_JOIN_KEY = 'opentalk:mute-on-join:v1';

// Values stored before the keys were versioned. Adopted once: losing mute-on-join would open the mic on the next join.
const UNVERSIONED_KEYS: Record<string, string> = {
    [MIC_DEVICE_KEY]: 'opentalk:preferred-mic-id',
    [CAM_DEVICE_KEY]: 'opentalk:preferred-cam-id',
    [MUTE_ON_JOIN_KEY]: 'opentalk:mute-on-join',
};

function readSetting(key: string): string | undefined {
    try {
        const storage = window.localStorage;
        const unversioned = storage.getItem(UNVERSIONED_KEYS[key]);
        if (unversioned !== null) {
            if (storage.getItem(key) === null) {
                storage.setItem(key, unversioned);
            }
            storage.removeItem(UNVERSIONED_KEYS[key]);
        }
        return storage.getItem(key) ?? undefined;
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
