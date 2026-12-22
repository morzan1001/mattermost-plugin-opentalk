import {
    getPreferredMicId,
    setPreferredMicId,
    getPreferredCamId,
    setPreferredCamId,
    getMuteOnJoin,
    setMuteOnJoin,
} from './devices';

beforeEach(() => {
    window.localStorage.clear();
});

describe('localStorage-backed preference getters/setters', () => {
    it('getPreferredMicId returns undefined when nothing is stored', () => {
        expect(getPreferredMicId()).toBeUndefined();
    });

    it('setPreferredMicId + getPreferredMicId round-trips the value', () => {
        setPreferredMicId('mic-abc');
        expect(getPreferredMicId()).toBe('mic-abc');
    });

    it('getPreferredCamId returns undefined when nothing is stored', () => {
        expect(getPreferredCamId()).toBeUndefined();
    });

    it('setPreferredCamId + getPreferredCamId round-trips the value', () => {
        setPreferredCamId('cam-xyz');
        expect(getPreferredCamId()).toBe('cam-xyz');
    });

    it('getMuteOnJoin defaults to false when nothing is stored', () => {
        expect(getMuteOnJoin()).toBe(false);
    });

    it('setMuteOnJoin(true) + getMuteOnJoin returns true', () => {
        setMuteOnJoin(true);
        expect(getMuteOnJoin()).toBe(true);
    });

    it('setMuteOnJoin(false) + getMuteOnJoin returns false', () => {
        setMuteOnJoin(true);
        setMuteOnJoin(false);
        expect(getMuteOnJoin()).toBe(false);
    });
});

describe('settings stored before the keys were versioned', () => {
    it('are adopted once into the versioned keys', () => {
        window.localStorage.setItem('opentalk:mute-on-join', 'true');
        window.localStorage.setItem('opentalk:preferred-mic-id', 'mic-old');

        expect(getMuteOnJoin()).toBe(true);
        expect(getPreferredMicId()).toBe('mic-old');
        expect(window.localStorage.getItem('opentalk:mute-on-join')).toBeNull();
        expect(window.localStorage.getItem('opentalk:mute-on-join:v1')).toBe('true');
        expect(window.localStorage.getItem('opentalk:preferred-mic-id')).toBeNull();
    });

    it('lose to a value already stored under the versioned key', () => {
        setPreferredCamId('cam-new');
        window.localStorage.setItem('opentalk:preferred-cam-id', 'cam-old');

        expect(getPreferredCamId()).toBe('cam-new');
        expect(window.localStorage.getItem('opentalk:preferred-cam-id')).toBeNull();
    });
});
