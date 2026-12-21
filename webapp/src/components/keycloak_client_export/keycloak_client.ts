import template from '../../../../keycloak/mattermost-plugin-opentalk.json';

type KeycloakClient = typeof template;

export const DEFAULT_CONTROLLER_CLIENT_ID = 'OtBackend';

interface KeycloakClientOptions {

    // Mattermost's SiteURL; it may end in a subpath.
    siteURL: string;
    clientID: string;
    controllerClientID: string;
    deviceGrant: boolean;
}

export function keycloakClient({siteURL, clientID, controllerClientID, deviceGrant}: KeycloakClientOptions): KeycloakClient {
    const base = siteURL.replace(/\/+$/, '');
    const values: Array<[string, string]> = [
        ['__MATTERMOST_SITE_URL__', base],
        ['__MATTERMOST_ORIGIN__', new URL(base).origin],
        ['__OPENTALK_CONTROLLER_CLIENT_ID__', controllerClientID],
    ];

    // A replacer function, because a replacement string would expand $& and $$ in admin input.
    const filled: KeycloakClient = JSON.parse(JSON.stringify(template), (_key, value) => (
        typeof value === 'string' ? values.reduce((s, [placeholder, v]) => s.replaceAll(placeholder, () => v), value) : value
    ));
    return {
        ...filled,
        clientId: clientID,
        attributes: {...filled.attributes, 'oauth2.device.authorization.grant.enabled': String(deviceGrant)},
    };
}
