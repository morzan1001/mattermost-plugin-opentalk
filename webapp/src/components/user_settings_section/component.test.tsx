import {render, screen, fireEvent, act} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

jest.mock('../../conference/controller', () => ({
    applyMicDeviceChange: jest.fn(),
    applyCamDeviceChange: jest.fn(),
}));
jest.mock('../../conference/livekit/devices', () => ({
    getPreferredMicId: jest.fn(() => null),
    setPreferredMicId: jest.fn(),
    getPreferredCamId: jest.fn(() => null),
    setPreferredCamId: jest.fn(),
    getMuteOnJoin: jest.fn(() => false),
    setMuteOnJoin: jest.fn(),
}));

import {OpenTalkSettingsSection} from './component';

import {setMuteOnJoin} from '../../conference/livekit/devices';

function makeStore(locale = 'en') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reducer = (state: any = {}) => state;
    return createStore(reducer, {
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale}}}},
    });
}

function renderSection(locale = 'en') {
    return render(
        <Provider store={makeStore(locale)}>
            <OpenTalkSettingsSection/>
        </Provider>,
    );
}

describe('OpenTalkSettingsSection', () => {
    afterEach(() => {
        document.documentElement.style.removeProperty('--center-channel-bg');
    });

    it('joins calls muted and saves the choice', () => {
        renderSection();
        const box = screen.getByRole('checkbox', {name: 'Join calls muted'}) as HTMLInputElement;

        expect(box.checked).toBe(false);
        fireEvent.click(box);

        expect(setMuteOnJoin).toHaveBeenCalledWith(true);
        expect(box.checked).toBe(true);
    });

    it('uses the call wording in German', () => {
        renderSection('de');

        expect(screen.getByRole('checkbox', {name: 'Anrufen stummgeschaltet beitreten'})).toBeInTheDocument();
        expect(screen.getByRole('checkbox', {name: 'Tastaturkürzel für Anrufe'})).toBeInTheDocument();
    });

    it('turns the call keyboard shortcuts off and on', () => {
        renderSection();
        const box = screen.getByRole('checkbox', {name: 'Call keyboard shortcuts'}) as HTMLInputElement;

        expect(box.checked).toBe(true);
        fireEvent.click(box);
        expect(box.checked).toBe(false);
        expect(localStorage.getItem('opentalk:call-shortcuts:v1')).toBe('false');

        fireEvent.click(box);
        expect(box.checked).toBe(true);
        expect(localStorage.getItem('opentalk:call-shortcuts:v1')).toBe('true');
    });

    it('scopes the section in the plugin surface tokens', () => {
        const {container} = renderSection();

        expect(container.firstChild).toHaveClass('ot-surface');
    });

    it('renders both device selects with theme form-control values and a matching color scheme', () => {
        document.documentElement.style.setProperty('--center-channel-bg', '#191b1f');
        const {container} = renderSection();

        for (const name of ['Microphone', 'Camera']) {
            const select = screen.getByRole('combobox', {name});
            expect(select).toHaveClass('form-control', 'ot-form-control');
            const option = select.querySelector('option');
            expect(option?.style.backgroundColor).toBe('var(--center-channel-bg)');
            expect(option?.style.color).toBe('var(--center-channel-color)');
        }
        expect(container.firstChild).toHaveStyle({colorScheme: 'dark'});

        document.documentElement.style.setProperty('--center-channel-bg', '#ffffff');
        const light = renderSection();
        expect(light.container.firstChild).toHaveStyle({colorScheme: 'light'});
    });
});

describe('OpenTalkSettingsSection device pickers', () => {
    const getUserMedia = jest.fn();
    let devices: Array<Partial<MediaDeviceInfo>>;
    let onDeviceChange: (() => void) | undefined;

    beforeEach(() => {
        getUserMedia.mockReset().mockResolvedValue({getTracks: () => [{stop: jest.fn()}]});
        devices = [{kind: 'audioinput', deviceId: 'mic-1', label: ''}, {kind: 'videoinput', deviceId: 'cam-1', label: ''}];
        onDeviceChange = undefined;
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: {
                getUserMedia,
                enumerateDevices: jest.fn(async () => devices),
                addEventListener: (_type: string, fn: () => void) => {
                    onDeviceChange = fn;
                },
                removeEventListener: jest.fn(),
            },
        });
    });

    afterEach(() => {
        Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: undefined});
    });

    it('lists devices without capturing the microphone or camera', async () => {
        await act(async () => {
            renderSection();
        });

        expect(getUserMedia).not.toHaveBeenCalled();
        expect(screen.getByRole('option', {name: 'mic-1'})).toBeInTheDocument();
    });

    it('lists no blank entry next to Default for the anonymous devices a browser shows before access', async () => {
        devices = [{kind: 'audioinput', deviceId: '', label: ''}, {kind: 'videoinput', deviceId: '', label: ''}];
        await act(async () => {
            renderSection();
        });

        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Default', 'Default']);
        expect(screen.getByTestId('opentalk-show-device-names')).toBeInTheDocument();
    });

    it('labels the device-names button briefly and explains the permission prompt below it', async () => {
        devices = [{kind: 'audioinput', deviceId: '', label: ''}, {kind: 'videoinput', deviceId: '', label: ''}];
        await act(async () => {
            renderSection();
        });

        const button = screen.getByRole('button', {name: 'Show device names'});
        expect(button).toHaveAccessibleDescription('This asks once for microphone and camera access.');
    });

    it('labels the device-names button briefly in German and explains the permission prompt below it', async () => {
        devices = [{kind: 'audioinput', deviceId: '', label: ''}, {kind: 'videoinput', deviceId: '', label: ''}];
        await act(async () => {
            renderSection('de');
        });

        const button = screen.getByRole('button', {name: 'Gerätenamen anzeigen'});
        expect(button).toHaveAccessibleDescription('Dafür wird einmalig der Zugriff auf Mikrofon und Kamera angefragt.');
    });

    it('asks for access only when the user wants the device names', async () => {
        await act(async () => {
            renderSection();
        });
        devices = [{kind: 'audioinput', deviceId: 'mic-1', label: 'Desk mic'}, {kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam'}];

        await act(async () => {
            fireEvent.click(screen.getByTestId('opentalk-show-device-names'));
        });

        expect(getUserMedia).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('option', {name: 'Desk mic'})).toBeInTheDocument();
        expect(screen.queryByTestId('opentalk-show-device-names')).toBeNull();
    });

    it('picks up a device plugged in while the tab is open', async () => {
        await act(async () => {
            renderSection();
        });
        devices = [...devices, {kind: 'audioinput', deviceId: 'mic-2', label: ''}];

        await act(async () => {
            onDeviceChange?.();
        });

        expect(screen.getByRole('option', {name: 'mic-2'})).toBeInTheDocument();
    });
});
