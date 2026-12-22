import type React from 'react';
import {useState} from 'react';

import type {PluginManifest} from '@mattermost/types/plugins';

import {DEFAULT_CONTROLLER_CLIENT_ID, keycloakClient} from './keycloak_client';

import manifest from '../../manifest';
import type {AdminConsoleCustomSettingProps} from '../../types/mattermost-webapp';
import {useT} from '../../util/i18n';

const pluginManifest: PluginManifest = manifest;

// Until the plugin's settings are first saved, the System Console shows the manifest defaults.
function savedSetting(config: AdminConsoleCustomSettingProps['config'], key: string): unknown {
    return config.PluginSettings?.Plugins?.[manifest.id]?.[key.toLowerCase()] ??
        pluginManifest.settings_schema?.sections?.flatMap((s) => s.settings).find((s) => s.key === key)?.default;
}

// Revoking the object URL right after click() can cancel the download in some browsers; Mattermost's support packet download waits as long.
const REVOKE_OBJECT_URL_DELAY_MS = 40 * 1000;

function isAbsoluteHTTPURL(raw: string): boolean {
    try {
        const {protocol} = new URL(raw);
        return protocol === 'https:' || protocol === 'http:';
    } catch {
        return false;
    }
}

const KeycloakClientExport: React.FC<AdminConsoleCustomSettingProps> = ({id, config}) => {
    const t = useT();
    const [controllerInput, setControllerInput] = useState(DEFAULT_CONTROLLER_CLIENT_ID);
    const [deviceGrantChoice, setDeviceGrantChoice] = useState<boolean>();

    const siteURL = config.ServiceSettings?.SiteURL ?? '';
    const clientID = String(savedSetting(config, 'OIDCClientID') ?? '');
    const controllerClientID = controllerInput.trim();
    const deviceGrant = deviceGrantChoice ?? savedSetting(config, 'ConnectMethod') !== 'browser';

    let blocker: string | undefined;
    if (!isAbsoluteHTTPURL(siteURL)) {
        blocker = t({de: 'Zuerst unter Umgebung > Webserver eine absolute Seiten-URL festlegen.', en: 'Set an absolute Site URL under Environment > Web Server first.'});
    } else if (!clientID) {
        blocker = t({de: 'Zuerst eine OIDC Client ID speichern.', en: 'Save an OIDC Client ID first.'});
    } else if (!controllerClientID) {
        blocker = t({de: 'Die Client-ID des OpenTalk-Controllers eingeben.', en: "Enter the OpenTalk controller's client ID."});
    }

    const download = () => {
        const client = keycloakClient({siteURL, clientID, controllerClientID, deviceGrant});
        const url = URL.createObjectURL(new Blob([JSON.stringify(client, null, 4) + '\n'], {type: 'application/json'}));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${clientID}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_OBJECT_URL_DELAY_MS);
    };

    return (
        <div style={{display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12}}>
            <div style={{alignSelf: 'stretch'}}>
                <label
                    id={`${id}-controller-label`}
                    htmlFor={id}
                >
                    {t({de: 'Client-ID des OpenTalk-Controllers', en: 'OpenTalk controller client ID'})}
                </label>

                {/* Mattermost's setting title is a second label for this id; aria-labelledby keeps it out of the field's name. */}
                <input
                    id={id}
                    className='form-control'
                    type='text'
                    value={controllerInput}
                    onChange={(e) => setControllerInput(e.target.value)}
                    aria-labelledby={`${id}-controller-label`}
                    aria-describedby={`${id}-controller-hint`}
                />
                <div
                    id={`${id}-controller-hint`}
                    className='help-text'
                >
                    {t({
                        de: 'Der Client, mit dem der Controller Tokens prüft: client_id unter [oidc.controller] in controller.toml. ot-setup verwendet OtBackend, opentalk-compose verwendet Controller.',
                        en: 'The client the controller checks tokens with: client_id under [oidc.controller] in controller.toml. ot-setup uses OtBackend, opentalk-compose uses Controller.',
                    })}
                </div>
            </div>
            <div style={{display: 'flex', flexDirection: 'column', gap: 4}}>
                <label style={{display: 'flex', alignItems: 'center', gap: 8, fontWeight: 'normal', cursor: 'pointer'}}>
                    <input
                        type='checkbox'
                        checked={deviceGrant}
                        onChange={(e) => setDeviceGrantChoice(e.target.checked)}
                        aria-describedby={`${id}-device-grant-hint`}
                    />
                    <span>{t({de: 'Anmeldung per Gerätecode aktivieren', en: 'Enable device code login'})}</span>
                </label>
                <div
                    id={`${id}-device-grant-hint`}
                    className='help-text'
                >
                    {t({de: 'Wird für die Verbindungsart Device code oder Both gebraucht.', en: 'Needed when the connect method is Device code or Both.'})}
                </div>
            </div>
            <button
                type='button'
                className='btn btn-tertiary'
                onClick={download}
                disabled={Boolean(blocker)}
                aria-describedby={blocker ? `${id}-blocker` : undefined}
            >
                {t({de: 'Keycloak-Client herunterladen', en: 'Download Keycloak client'})}
            </button>
            {blocker && (
                <div
                    id={`${id}-blocker`}
                    className='help-text'
                >
                    {blocker}
                </div>
            )}
        </div>
    );
};

export default KeycloakClientExport;
