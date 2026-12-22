# OpenTalk for Mattermost

A Mattermost server plugin that brings OpenTalk video calls into the Mattermost web app. Start and join calls from channels and direct messages with a Calls-style experience, backed by OpenTalk (controller, room server and LiveKit). Mattermost carries no media.

## Features

- Start a call from the channel header call button or `/opentalk start`; join from the call post, the join bar at the top of the channel, the header button or `/opentalk join`.
- Floating call widget with microphone, camera, screen share, raise hand, minimize, expand and leave. Drag it anywhere and resize its width; it follows your Mattermost theme.
- Expanded view with speaker, grid and screen-focus layouts, a participant panel and keyboard shortcuts.
- Direct and group message calls ring with a non-blocking card (Accept / Decline), stacked when several calls ring, each with its own 30-second auto-decline; when you are already in a call, the same card offers Switch / Cancel. A push notification goes to each recipient, following Mattermost's push settings and Do Not Disturb; ringing uses Mattermost's call notification sound and settings.
- Call posts in the web app and Desktop offer Join, a guest link to copy and dial-in details; on the mobile app the post carries a Join call link, dial-in details, an End call button for the host and, in direct and group messages, Decline. A join bar at the top of the channel shows while a call runs.
- Host moderation: mute, remove, grant screen sharing, lower hands, and a waiting room with admission.
- A consent prompt when a recording, stream or transcription starts.
- Native screen picker in Mattermost Desktop; custom status while in a call.
- German and English UI, following each user's Mattermost language.

## Architecture

- **Server (Go):** OIDC bridge against the identity provider OpenTalk uses, OpenTalk controller REST API calls on behalf of users, call creation as OpenTalk events, call posts, push notifications, and a reaper that ends calls whose heartbeat stopped.
- **Webapp (TypeScript + React):** call button, call card, floating widget, expanded view, ring cards, OpenTalk signaling and LiveKit clients.
- **OpenTalk:** calls are ad-hoc OpenTalk events; signaling runs over the room server, media over LiveKit.
- **Auth:** per-user OIDC authorization-code flow with PKCE against the same identity provider OpenTalk uses. Confidential clients (client secret) and public clients (PKCE only) both work.

## Build

Prerequisites:
- Go 1.27 (pinned in `.go-version`; `goenv` recommended)
- Node 24 (pinned in `.nvmrc`; `nvm` recommended)
- GNU Make

```bash
make dist
```

This produces `dist/com.github.morzan1001.mattermost-plugin-opentalk-<version>.tar.gz`. Upload it in the Mattermost System Console under **Plugin Management → Upload Plugin**. Requires Mattermost 12.0 or later.

## Keycloak setup

The plugin signs users in with an OIDC client in the **Keycloak realm of your OpenTalk deployment**. The OpenTalk controller only accepts Keycloak as its identity provider, so the plugin's client lives in that realm.

The plugin's settings page in the System Console generates the client for you:

1. Under **System Console → Plugins → OpenTalk → Keycloak client**, enter the **OpenTalk controller client ID**: the `client_id` under `[oidc.controller]` in the controller's `controller.toml` (usually `OtBackend`).
2. Click **Download Keycloak client**.
3. In the Keycloak Admin Console, open the OpenTalk realm, go to **Clients → Import client**, select the file and save.
4. On the new client's **Credentials** tab, copy the **Client secret** into the plugin's **OIDC Client Secret** and save.

The downloaded file contains no secret; Keycloak generates one on import. It comes with the mapper the controller needs (the controller's client as audience), the same `x_grp` and `phone_number` claim mappers as OpenTalk's web client, and the device-code grant when **Connect method** is Device code or Both. If you switch Connect method later, download and import the client again.

If you create the client by hand instead:

| Where | Setting |
|---|---|
| General settings | Client ID `mattermost-plugin-opentalk` (or your **OIDC Client ID**), client authentication on, Standard flow on, PKCE S256 |
| Access settings | Valid redirect URIs `<Site URL>/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback`, web origins `<Site URL>` |
| Advanced | Always use lightweight access token: off |
| Client scopes | Default `email`, `profile`, `phone`, `roles`; optional `offline_access` |
| Client scopes → dedicated | Audience mapper with the controller's client ID as included client audience; group membership mapper as `x_grp`; user attribute `phone` as `phone_number` |
| Capability config | OAuth 2.0 Device Authorization Grant on only for Device code or Both |

Other OIDC providers are not supported today: the plugin speaks standard OIDC, but the OpenTalk controller only accepts Keycloak as its identity provider.

OpenTalk side: the tariff of everyone who starts calls needs `core::guests_allowed`, because every other participant joins as an OpenTalk guest. Screen sharing by guests and dial-in depend on the controller configuration.

### Plugin settings

All settings are under **System Console → Plugins → OpenTalk**. Their help texts explain each one; the settings page is English-only (Mattermost cannot translate plugin manifest texts).

| Setting | Meaning |
|---|---|
| Controller URL | Base URL of the OpenTalk controller, reachable from the Mattermost server |
| Frontend URL | Base URL of the OpenTalk web app; used for room links in posts |
| OIDC Authority | Issuer URL of the Keycloak realm, e.g. `https://accounts.opentalk.example/auth/realms/opentalk` |
| OIDC Client ID / OIDC Client Secret | The plugin's Keycloak client; leave the secret empty for a public client |
| OIDC Scopes | `openid email profile offline_access` (the default) |
| Token Encryption Key | Encrypts stored tokens; generated on first start, do not regenerate while users are connected |
| Connect method | How users link their account: Browser sign-in, Device code, or Both |
| Require matching email | Only connect an OpenTalk account with the user's Mattermost email address |
| Show dial-in details | Show phone number, conference ID and PIN on call posts when the controller provides them |
| Enable waiting room by default | Guests wait until a moderator admits them |
| Signaling URL override | Optional base URL for the browser's signaling WebSocket when the controller's returned address is not reachable from browsers |

## Slash commands

| Command | What it does |
|---|---|
| `/opentalk connect` | Link the current Mattermost user to OpenTalk. |
| `/opentalk disconnect` | Remove the link. |
| `/opentalk info` (or `status`) | Show the current connection status. |
| `/opentalk start` | Start a call in the current channel and open it in Mattermost. |
| `/opentalk join` | Join the running call in the current channel. |
| `/opentalk end` | End the call (host only). |
| `/opentalk dial-in` | Show the dial-in number, conference ID and PIN of the running call. |
| `/opentalk help` | Show the command list. |

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Log: `the OpenTalk controller rejected a token fresh from the IdP` or `HTTP 401 unauthorized` from the controller | The Audience mapper is missing or names the wrong client. Its included client audience must be the controller's `client_id` (`OtBackend` in ot-setup). Check with **Clients → mattermost-plugin-opentalk → Client scopes → Evaluate**. |
| Log: `oauth2: "unauthorized_client" "Invalid client or Invalid client credentials"` | Wrong client ID or secret, or the client lives in another realm. Copy the secret from the client's **Credentials** tab and check the realm. |
| "This OpenTalk account has a different email address than your Mattermost account." | **Require matching email** refused the sign-in, or the client does not deliver the `email` claim (add the `email` default scope). |
| Controller answers `HTTP 500` after a successful sign-in | **Always use lightweight access token** is on for the client; switch it off. |
| Creating a call fails with `guests_not_allowed` | The host's tariff lacks `core::guests_allowed`. |
| Plugin routes answer `not_configured` | The configuration is invalid or incomplete; the Mattermost server log names the reason (`invalid plugin configuration: ...`). |
| Browser redirect lands on a Keycloak error page | The redirect URI does not match exactly: `<Site URL>/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback`, no trailing slash. |

## Development

```bash
make deploy     # build and deploy to a local Mattermost (MM_SERVICESETTINGS_SITEURL + admin token)
make dist       # build the plugin bundle
make test       # go test + jest
make check-style
make watch      # webapp in watch mode
```

The webapp suite covers components, store slices, conference signaling and the LiveKit wrapper; the server suite covers slash commands, the OIDC flow and connection manager, the OpenTalk client, the call lifecycle, the reaper and the store.

## License

Two licenses apply, identified per file via SPDX headers; full texts are in [`LICENSES/`](LICENSES/):

- **Apache-2.0** — plugin code authored in this repository (default).
- **EUPL-1.2** — files under `webapp/src/conference/signaling/` ported from the OpenTalk web frontend; each carries an SPDX header crediting OpenTalk GmbH.

The top-level [`LICENSE`](LICENSE) file (Apache-2.0) is preserved at the root so GitHub auto-detection works.
