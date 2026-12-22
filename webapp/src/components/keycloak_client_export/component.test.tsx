import {render, screen, fireEvent} from '@testing-library/react';
import {Provider} from 'react-redux';
import {createStore} from 'redux';

import type {AdminConfig} from '@mattermost/types/config';

import KeycloakClientExport from './component';
import {keycloakClient} from './keycloak_client';

import manifest from '../../manifest';

function makeStore(locale = 'en') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reducer = (state: any = {}) => state;
    return createStore(reducer, {
        entities: {users: {currentUserId: 'u1', profiles: {u1: {locale}}}},
    });
}

function adminConfig(siteURL: string, pluginSettings?: Record<string, unknown>): Partial<AdminConfig> {
    return {
        ServiceSettings: {SiteURL: siteURL} as AdminConfig['ServiceSettings'],
        PluginSettings: {Plugins: pluginSettings ? {[manifest.id]: pluginSettings} : {}} as AdminConfig['PluginSettings'],
    };
}

const SETTING_ID = 'PluginSettings.Plugins.opentalk.keycloakclientexport';

// With showTitle, Mattermost wraps the component in a Setting whose title label points at the same id.
function renderExport(config: Partial<AdminConfig>, locale?: string) {
    return render(
        <Provider store={makeStore(locale)}>
            <label htmlFor={SETTING_ID}>{'Keycloak client'}</label>
            <KeycloakClientExport
                id={SETTING_ID}
                config={config}
            />
        </Provider>,
    );
}

// jsdom's Blob has no text().
function blobText(blob: Blob): Promise<string> {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
    });
}

function downloadButton(): HTMLButtonElement {
    return screen.getByRole('button', {name: 'Download Keycloak client'});
}

describe('KeycloakClientExport', () => {
    let blobs: Blob[];
    let downloads: Array<{href: string; download: string}>;

    beforeEach(() => {
        blobs = [];
        downloads = [];
        URL.createObjectURL = jest.fn((blob: Blob) => {
            blobs.push(blob);
            return 'blob:keycloak-client';
        });
        URL.revokeObjectURL = jest.fn();
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
            downloads.push({href: this.href, download: this.download});
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    async function downloadedClient(): Promise<unknown> {
        fireEvent.click(downloadButton());
        expect(blobs).toHaveLength(1);
        return JSON.parse(await blobText(blobs[0]));
    }

    it('downloads the client for the saved Site URL, OIDC client and connect method', async () => {
        renderExport(adminConfig('https://example.com/chat', {oidcclientid: 'mm-opentalk', connectmethod: 'both'}));

        expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
        expect(await downloadedClient()).toEqual(keycloakClient({
            siteURL: 'https://example.com/chat',
            clientID: 'mm-opentalk',
            controllerClientID: 'OtBackend',
            deviceGrant: true,
        }));
        expect(downloads).toEqual([{href: 'blob:keycloak-client', download: 'mm-opentalk.json'}]);
    });

    it('releases the file only a while after the download started', () => {
        jest.useFakeTimers();
        renderExport(adminConfig('https://chat.example.com'));

        fireEvent.click(downloadButton());
        jest.advanceTimersByTime(39 * 1000);
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1000);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:keycloak-client');
    });

    it('uses the manifest defaults while the plugin settings were never saved', async () => {
        renderExport(adminConfig('https://chat.example.com'));

        expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
        expect(await downloadedClient()).toEqual(keycloakClient({
            siteURL: 'https://chat.example.com',
            clientID: 'mattermost-plugin-opentalk',
            controllerClientID: 'OtBackend',
            deviceGrant: false,
        }));
    });

    it('takes the controller client ID and the device grant from the form', async () => {
        renderExport(adminConfig('https://chat.example.com', {oidcclientid: 'mattermost-plugin-opentalk', connectmethod: 'browser'}));

        fireEvent.change(screen.getByRole('textbox', {name: 'OpenTalk controller client ID'}), {target: {value: ' Controller '}});
        fireEvent.click(screen.getByRole('checkbox'));

        expect(await downloadedClient()).toEqual(keycloakClient({
            siteURL: 'https://chat.example.com',
            clientID: 'mattermost-plugin-opentalk',
            controllerClientID: 'Controller',
            deviceGrant: true,
        }));
    });

    it.each([
        ['no Site URL', adminConfig(''), 'Set an absolute Site URL under Environment > Web Server first.'],
        ['a relative Site URL', adminConfig('chat.example.com'), 'Set an absolute Site URL under Environment > Web Server first.'],
        ['an empty OIDC client ID', adminConfig('https://chat.example.com', {oidcclientid: ''}), 'Save an OIDC Client ID first.'],
    ])('blocks the download with %s', (_case, config, hint) => {
        renderExport(config);

        expect(downloadButton().disabled).toBe(true);
        expect(downloadButton()).toHaveAccessibleDescription(hint);
    });

    it('blocks the download without a controller client ID', () => {
        renderExport(adminConfig('https://chat.example.com'));

        fireEvent.change(screen.getByRole('textbox', {name: 'OpenTalk controller client ID'}), {target: {value: '  '}});

        expect(downloadButton().disabled).toBe(true);
        expect(downloadButton()).toHaveAccessibleDescription("Enter the OpenTalk controller's client ID.");
    });

    it('stays English for a German admin like the manifest settings around it', () => {
        renderExport(adminConfig('https://chat.example.com'), 'de');

        expect(downloadButton()).toBeInTheDocument();
        expect(screen.getByText(/ot-setup uses OtBackend, opentalk-compose uses Controller\./)).toBeInTheDocument();
        const checkbox = screen.getByRole('checkbox', {name: 'Include device code login in the client'});
        expect(checkbox).toHaveAccessibleDescription('Needed when Connect method is Device code or Both. Preset from the saved Connect method.');
    });

    it('renders inside the plugin surface scope so contrast-safe button and form rules apply', () => {
        const {container} = renderExport(adminConfig('https://chat.example.com'));
        const root = container.querySelector('.ot-surface');
        expect(root).toBeInTheDocument();
        expect(root).toContainElement(downloadButton());
        expect(screen.getByRole('textbox', {name: 'OpenTalk controller client ID'})).toHaveClass('form-control', 'ot-form-control');
    });

    it('explains below the checkbox when device code login is needed', () => {
        renderExport(adminConfig('https://chat.example.com'));

        const checkbox = screen.getByRole('checkbox', {name: 'Include device code login in the client'});
        expect(checkbox).toHaveAccessibleDescription('Needed when Connect method is Device code or Both. Preset from the saved Connect method.');
    });
});
