import {readFileSync} from 'fs';
import {resolve} from 'path';

import {keycloakClient} from './keycloak_client';

import manifest from '../../manifest';

const templateText = readFileSync(resolve(__dirname, '../../../../keycloak/mattermost-plugin-opentalk.json'), 'utf8');

const options = {
    siteURL: 'https://chat.example.com',
    clientID: 'mattermost-plugin-opentalk',
    controllerClientID: 'OtBackend',
    deviceGrant: false,
};

describe('keycloakClient', () => {
    it('is the template with its placeholders filled in', () => {
        const expected = JSON.parse(templateText.
            replaceAll('__MATTERMOST_SITE_URL__', 'https://chat.example.com').
            replaceAll('__MATTERMOST_ORIGIN__', 'https://chat.example.com').
            replaceAll('__OPENTALK_CONTROLLER_CLIENT_ID__', 'OtBackend'));

        const client = keycloakClient(options);

        expect(client).toEqual(expected);
        expect(JSON.stringify(client)).not.toMatch(/__[A-Z_]+__/);
    });

    it('points the redirect URI at the plugin callback below a subpath and the web origin at its origin', () => {
        const client = keycloakClient({...options, siteURL: 'https://example.com/chat/'});

        expect(client.redirectUris).toEqual([`https://example.com/chat/plugins/${manifest.id}/oauth/callback`]);
        expect(client.webOrigins).toEqual(['https://example.com']);
        expect(client.name).toBe('Mattermost (https://example.com/chat)');
    });

    it('takes the client ID, the controller audience and the device grant from the options', () => {
        const client = keycloakClient({...options, clientID: 'mm-opentalk', controllerClientID: 'Controller', deviceGrant: true});

        expect(client.clientId).toBe('mm-opentalk');
        expect(client.protocolMappers.find((m) => m.protocolMapper === 'oidc-audience-mapper')?.config).toEqual({
            'included.client.audience': 'Controller',
            'access.token.claim': 'true',
            'introspection.token.claim': 'true',
            'id.token.claim': 'false',
        });
        expect(client.attributes['oauth2.device.authorization.grant.enabled']).toBe('true');
    });

    it('fills in values that contain replacement patterns such as $& and $$ literally', () => {
        const client = keycloakClient({...options, siteURL: 'https://example.com/a$&b$$c', controllerClientID: "Ot$'$`$$"});

        expect(client.redirectUris).toEqual([`https://example.com/a$&b$$c/plugins/${manifest.id}/oauth/callback`]);
        expect(client.name).toBe('Mattermost (https://example.com/a$&b$$c)');
        expect(client.protocolMappers.find((m) => m.protocolMapper === 'oidc-audience-mapper')?.config['included.client.audience']).toBe("Ot$'$`$$");
    });

    // Keycloak must never call Mattermost; the stored tokens carry no realm roles but stay full (not lightweight) tokens.
    it('keeps the template a confidential PKCE client without extra grants, role scope, logout URLs or a secret', () => {
        const template = JSON.parse(templateText);

        expect(template).toMatchObject({
            publicClient: false,
            standardFlowEnabled: true,
            implicitFlowEnabled: false,
            directAccessGrantsEnabled: false,
            serviceAccountsEnabled: false,
            frontchannelLogout: false,
            fullScopeAllowed: false,
            optionalClientScopes: ['offline_access'],
            attributes: {
                'pkce.code.challenge.method': 'S256',
                'oauth2.device.authorization.grant.enabled': 'false',
                'client.use.lightweight.access.token.enabled': 'false',
                'use.refresh.tokens': 'true',
            },
        });
        for (const key of ['secret', 'rootUrl', 'adminUrl', 'baseUrl']) {
            expect(template).not.toHaveProperty([key]);
        }
        expect(template.attributes).not.toHaveProperty(['backchannel.logout.url']);
        expect(template.attributes).not.toHaveProperty(['frontchannel.logout.url']);
    });
});
