# OpenTalk for Mattermost

A Mattermost plugin that brings OpenTalk video calls into Mattermost. Start a call from any channel or direct message, take part without leaving Mattermost, and ring the other side of a direct message like a phone call. Audio, video and screen sharing run on the OpenTalk stack (the controller with its room server, and LiveKit); Mattermost carries no media.

## Supported versions

| Component | Supported |
|---|---|
| OpenTalk | 26.3 (controller 0.35.x) and 26.4 (controller 3.0.x) |
| Mattermost server | 12.0 or later |
| Identity provider | the Keycloak realm of the OpenTalk deployment |

- OpenTalk 26.1 and older (controller 0.33 and older) use a signaling protocol this version no longer speaks; plugin 0.0.7 is the last release for them. OpenTalk 26.2 (controller 0.34) is not tested.
- The plugin does not switch behaviour by controller version. Where 26.4 differs (the consent module, the guest role, how a dismissed participant leaves), it follows what the room announces on join. It logs the controller version once per configuration load (`[opentalk] controller version`).
- The OpenTalk controller supports only Keycloak as its identity provider, so the plugin's OIDC client lives in that Keycloak realm.

## Features

- Start a call from the channel header's **Start call** button or with `/opentalk start`. The button follows the call's state (Join call, Starting call…, or the reason the call is unavailable); with the Calls plugin installed, Mattermost lists both under one Call menu and marks OpenTalk's entries as OpenTalk. A floating widget in the Mattermost theme holds microphone, camera, screen share, raise hand, minimize, expand and leave; drag it anywhere and resize its width.
- Expanded view on a dark surface derived from the theme, with speaker, grid and screen-focus layouts and a participant panel that becomes a drawer in narrow windows. Keyboard shortcuts use Ctrl (Cmd on macOS): Shift+Space microphone, Shift+V camera, Shift+E screen share, Shift+Y hand, Shift+P participant panel, Shift+F fullscreen, Shift+L leave, Shift+1 to Shift+3 layouts, and Esc to minimize. Call shortcuts can be turned off under **Settings > OpenTalk**. Pinning a participant affects only your own view.
- Calls in direct and group messages ring with a non-blocking card at the bottom left (Accept / Decline), stacked like Mattermost Calls when several calls ring at once, each with its own 30-second auto-decline; when you are already in a call, the same card offers Switch / Cancel. A push notification goes to each recipient following their Mattermost push settings, Do Not Disturb included. Ringing plays Mattermost's call notification sound and follows the user's notification settings, and a desktop notification is sent while Mattermost is in the background. A call that every recipient declines ends as missed.
- While a call runs in another channel, a Join bar appears at the top of its message list like Calls', and plugin notices such as errors and prompts show in a column below the channel header. In the Mattermost web app and Desktop, the call card offers Join, a guest link to copy and dial-in details; ended and missed cards collapse to a single line. In the Mattermost mobile app, the post has a Join call link, dial-in details, an End call button (only the host's tap ends the call) and, in direct and group message calls, a Decline button.
- Moderation for the host: mute, remove, grant screen sharing, lower hands, and admit people from the waiting room.
- Ending a call closes the OpenTalk room for every participant, whether they joined from Mattermost or from the OpenTalk web app.
- On OpenTalk 26.4, a consent prompt when a moderator starts a recording, a live stream, live subtitles or automatic call minutes (automatic meeting protocol). The microphone stays off until you agree; for a recording or a live stream, the camera stays off and screen sharing is stopped too.
- Two ways to connect an OpenTalk account: browser sign-in, and a device code that also works from the mobile app.
- Native screen picker in Mattermost Desktop; custom status "In an OpenTalk call" while you are in one.
- German and English, following each user's Mattermost language.

## How it works

- **Server (Go).** Talks to Keycloak and the OpenTalk controller on behalf of users. It creates each call as an ad-hoc OpenTalk event owned by the host, posts the call card, rings recipients, fetches single-use signaling tokens and deletes the event to end the call. Each user's OpenTalk tokens are stored encrypted in the plugin's KV store.
- **Webapp (TypeScript, React).** Runs the call inside Mattermost: the user's browser or Desktop app opens the OpenTalk signaling WebSocket and the LiveKit media connection itself.
- **Accounts.** Only people who start calls need a connected OpenTalk account: the call is an event they own, and they join it as owner and moderator. Everyone else joins from Mattermost as an OpenTalk guest under their Mattermost display name, without an OpenTalk account.
- **Lifetime.** While someone takes part from Mattermost, their webapp sends a heartbeat every 30 seconds. A call ends when the host ends it, when every recipient of a direct or group call declines, or when the reaper finds it stale: no heartbeat from the host or anyone who joined from Mattermost for 5 minutes, or no heartbeat at all within 30 minutes of the start. Ending deletes the OpenTalk event, which closes the room for everyone in it. People who joined from the mobile app, by phone or with the guest link send no heartbeats, so a call that only they attend ends when these limits run out.

## Installation

Prerequisites for building:
- Go 1.27.5 (pinned in `.go-version`)
- Node 24 (pinned in `.nvmrc`)
- GNU Make

```bash
make dist
```

This produces `dist/com.github.morzan1001.mattermost-plugin-opentalk-<version>.tar.gz`. Upload it in the System Console under **Plugin Management > Upload Plugin** and enable the plugin. When you replace an installed version, disable and remove the old one first. Afterwards users should reload Mattermost in the browser (Ctrl+Shift+R, or Cmd+Shift+R on macOS), so that no tab keeps running the old webapp bundle against the new server.

## Setup

1. Install and enable the plugin.
2. In **System Console > Plugins > OpenTalk**, enter Controller URL, Frontend URL, OIDC Authority and OIDC Client ID, and save. See the [settings reference](#plugin-settings).
3. Create the plugin's client in the OpenTalk Keycloak realm, preferably by importing the file the System Console generates ([Keycloak client](#keycloak-client)).
4. Copy the client's secret into **OIDC Client Secret** and save.
5. Check the [OpenTalk requirements](#opentalk-requirements): the host's tariff, call-in, screen sharing for guests, the reverse proxy.
6. Users who start calls connect their OpenTalk account once: the first click on the call button offers it, or `/opentalk connect`, or **Settings > OpenTalk > OpenTalk account**.

Mattermost's **Site URL** (Environment > Web Server) must be an absolute http(s) URL: the sign-in redirect URI is built from it. The plugin refuses a configuration without one.

## Keycloak client

The plugin signs users in with its own OIDC client in the Keycloak realm that OpenTalk uses. The OpenTalk controller accepts the plugin's access tokens only if that client is set up as described here.

### Import the client

The System Console generates an importable client. Under **System Console > Plugins > OpenTalk > Keycloak client**:

1. Enter the **OpenTalk controller client ID**: the `client_id` under `[oidc.controller]` in the controller's `controller.toml`. ot-setup deployments use `OtBackend`, opentalk-compose deployments use `Controller`.
2. Click **Download Keycloak client**. The file is built from the saved Site URL, OIDC Client ID and Connect method and is named after the client ID. It includes the device code grant when Connect method is Device code or Both; with Browser sign-in it stays off. If you switch Connect method later, download and import the client again or switch on **OAuth 2.0 Device Authorization Grant** on the client.
3. In the Keycloak Admin Console, open the OpenTalk realm, go to **Clients > Import client**, select the file and save.
4. On the new client's **Credentials** tab, copy the client secret into the plugin's **OIDC Client Secret** and save.

The file contains no secret; Keycloak generates one on import.

Without the System Console, start from [`keycloak/mattermost-plugin-opentalk.json`](keycloak/mattermost-plugin-opentalk.json) and replace its placeholders:

| Placeholder | Value |
|---|---|
| `__MATTERMOST_SITE_URL__` | Mattermost's Site URL, subpath included, without a trailing slash, e.g. `https://chat.example.com` |
| `__MATTERMOST_ORIGIN__` | its origin (scheme, host and port only) |
| `__OPENTALK_CONTROLLER_CLIENT_ID__` | the controller's client ID, e.g. `OtBackend` |

```bash
sed -e 's#__MATTERMOST_SITE_URL__#https://chat.example.com#g' \
    -e 's#__MATTERMOST_ORIGIN__#https://chat.example.com#g' \
    -e 's#__OPENTALK_CONTROLLER_CLIENT_ID__#OtBackend#g' \
    keycloak/mattermost-plugin-opentalk.json > mattermost-plugin-opentalk.json
```

The template's client ID is `mattermost-plugin-opentalk`, and its device grant is off; set `oauth2.device.authorization.grant.enabled` to `"true"` before the import if you offer device code login.

### What the client needs

The same settings, for setting the client up by hand or checking an existing one. Labels are those of the Keycloak 26 Admin Console.

| Where | Setting | Value |
|---|---|---|
| General settings | Client ID | `mattermost-plugin-opentalk`, the same as the plugin's OIDC Client ID |
| General settings | Name | e.g. `Mattermost (https://chat.example.com)`. Keycloak shows it on the consent page of a device code sign-in, so users can tell what they approve. |
| Capability config | Client authentication | On (confidential client). See [public clients](#public-or-confidential). |
| Capability config | Standard flow | On, for browser sign-in |
| Capability config | OAuth 2.0 Device Authorization Grant | On only if Connect method is Device code or Both |
| Capability config | Direct access grants, Implicit flow, Service account roles, Standard Token Exchange, JWT Authorization Grant, OIDC CIBA Grant | Off |
| Capability config | Require PKCE / PKCE Method | On / S256. The plugin sends a PKCE challenge in both sign-in flows. |
| Access settings | Valid redirect URIs | `<Site URL>/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback`, exactly, without wildcards |
| Access settings | Web origins | Mattermost's origin |
| Access settings | Root URL, Home URL, Admin URL | empty |
| Logout settings | Front channel logout; Backchannel logout URL | Off; empty. Keycloak never needs to reach Mattermost. |
| Advanced > Advanced settings | Always use lightweight access token | **Off**. Keycloak's userinfo endpoint refuses lightweight tokens, and the controller reads the user from userinfo; with the switch on, the controller answers 500. |
| Advanced > OpenID Connect Compatibility Modes | Use refresh tokens | On |
| Client scopes | Default | `web-origins`, `acr`, `basic`, `roles`, `profile`, `email`, `phone` |
| Client scopes | Optional | `offline_access`. The plugin requests it, so the connection outlives the user's Keycloak browser session. |
| Client scopes > `<client>-dedicated` | Mappers | the Audience mapper and the two mirrored mappers below |
| Client scopes > `<client>-dedicated` > Scope | Full scope allowed | Off. The controller reads no roles from user tokens. |

#### Audience mapper (mandatory)

The controller checks every access token by introspecting it at Keycloak with its own client. Since Keycloak 26.6.2, introspection reports a token as inactive unless the introspecting client is listed in the token's `aud` claim ([Keycloak upgrading guide](https://www.keycloak.org/docs/26.6.4/upgrading/), [OpenTalk controller docs](https://gitlab.opencode.de/opentalk/controller/-/blob/v0.35.6/docs/admin/core/keycloak.md)). Without the mapper the controller rejects every plugin request with HTTP 401, body `{"code":"unauthorized","message":"Authentication failed"}` and `WWW-Authenticate: Bearer error="invalid_token", error_description="The provided access token expired"`, although the token is fresh. The sign-in at Keycloak itself succeeds; the plugin's check with the controller right after it fails, so connecting ends on "OpenTalk refused the sign-in".

Add it under **Clients > mattermost-plugin-opentalk > Client scopes > mattermost-plugin-opentalk-dedicated > Add mapper > By configuration > Audience**:

| Field | Value |
|---|---|
| Name | `opentalk-controller-audience` |
| Included Client Audience | the controller's client: `client_id` under `[oidc.controller]` in `controller.toml` (`OtBackend` in ot-setup, `Controller` in opentalk-compose) |
| Add to ID token | Off |
| Add to access token | On |
| Add to token introspection | On |

- The value must name the controller's client exactly. A mapper that names a client the realm does not have adds nothing, and an audience mapper on OpenTalk's web client (`OtFrontend`) does nothing for the plugin's tokens.
- Realms imported from the ot-setup example export of v26.1.1 or later set **Allow token introspection without audience check** on `OtBackend`, so they accept tokens without the mapper. Realms created earlier and opentalk-compose realms do not. Keycloak marks that switch as deprecated; add the mapper in any case.

#### Mirrored claim mappers

The controller updates the user's OpenTalk profile from Keycloak's userinfo every time it sees a new token, the plugin's tokens included. Claims that the plugin's client does not provide are cleared: without `x_grp` the user drops out of all their OpenTalk groups until they next use the OpenTalk web app, and without `phone_number` their phone number is removed when call-in is configured on the controller. Give the plugin's client the same claim mappers as OpenTalk's web client; in an ot-setup realm, `OtFrontend` has these two:

| Name | Mapper type | Configuration |
|---|---|---|
| `group membership` | Group Membership (`oidc-group-membership-mapper`) | Token Claim Name `x_grp`, full group path On (as on the web client), add to ID token, access token and userinfo |
| `phone number` | User Attribute (`oidc-usermodel-attribute-mapper`) | User Attribute `phone`, Token Claim Name `phone_number`, JSON type String, add to ID token, access token and userinfo |

If the web client has further mappers, for example `tenant_id` or `tariff_id` for external tenant or tariff assignment, copy those too. The `email` claim is mandatory: the controller refuses a userinfo without it.

#### Device code login (optional)

For Connect method Device code or Both, switch on **OAuth 2.0 Device Authorization Grant** in the client's capability config. By default a code is valid for 10 minutes and the plugin polls every 5 seconds (**Realm settings > Tokens**: OAuth 2.0 Device Code Lifespan and Polling Interval; the client attributes `oauth2.device.code.lifespan` and `oauth2.device.polling.interval` override them). Keycloak shows a consent page with the client's name after every device sign-in.

#### Public or confidential

A confidential client (client authentication on, secret in **OIDC Client Secret**) is recommended, since the plugin runs on a server. A public client works as well: switch client authentication off and leave **OIDC Client Secret** empty; the plugin then authenticates with PKCE alone, in both sign-in flows.

#### Check the client

- **Clients > mattermost-plugin-opentalk > Client scopes > Evaluate**, pick a user: **Generated access token** must list the controller's client in `aud`, and **Generated user info** must carry `email`, `given_name`, `family_name`, `x_grp` and `phone_number` like the web client's.
- The plugin checks every new connection with the controller (`GET /v1/users/me`). A connect that ends on "OpenTalk refused the sign-in" together with the log line `the OpenTalk controller rejected a token fresh from the IdP` means the Audience mapper or the OIDC Authority is wrong.

## OpenTalk requirements

| Requirement | Why |
|---|---|
| The tariff of everyone who starts calls includes `core::guests_allowed` | Every plugin call lets guests in, and everyone but the host joins as a guest. Without the feature, creating a call fails with `guests_not_allowed`. |
| For dial-in: `[call_in]` configured in `controller.toml`, the host's tariff includes `core::call_in`, and **Show dial-in details** is on | Only then does the controller hand out a number, conference ID and PIN for the call. |
| `[roomserver.conference] signaling_salt` in `controller.toml` has at least 24 characters | A guest keeps their place in the call across reconnects only while the salt stays the same. The room server replaces a shorter one by a random salt at every start. |
| For screen sharing by guests: `screen_share_requires_permission = false` under `[roomserver.defaults]` in `controller.toml` | The room server's default is `true`: only moderators share, unless the host grants it per participant from the participant menu. |
| The reverse proxy in front of the controller passes `Host` and `X-Forwarded-Proto` and upgrades WebSockets on `/v1/signaling/` | With the embedded room server, the controller builds the signaling address it hands out from the plugin's own request. See [Signaling URL override](#signaling-url-override). |
| Optional: the controller's `adhoc-event-cleanup` job is scheduled | It removes ad-hoc events a while after creation (one day by default), including events the plugin could not delete when a call ended. |

## Plugin settings

All settings are in **System Console > Plugins > OpenTalk**.

The plugin's settings page is English-only in every System Console language: its labels and help texts come from the plugin manifest, and the **Keycloak client** section keeps to English as well. Only the controls Mattermost itself renders (for example the Regenerate button and the True/False switches) follow the admin's language.

| Setting | Key | Default | Meaning |
|---|---|---|---|
| Controller URL | `OpenTalkControllerURL` | | Base URL of the controller as the Mattermost server reaches it, e.g. `https://controller.opentalk.example`. Required. |
| Frontend URL | `OpenTalkFrontendURL` | | Base URL of the OpenTalk web app. Call cards link to `<Frontend URL>/room/<room id>`. Required. |
| Signaling URL override | `SignalingURLOverride` | empty | Optional base URL (http, https, ws or wss) on which browsers open the signaling WebSocket. Empty uses the address the controller returns. See [Signaling URL override](#signaling-url-override). |
| OIDC Authority | `OIDCAuthority` | | Issuer of the Keycloak realm. It must equal the issuer the controller trusts character for character; `GET <controller>/v1/auth/login` shows it as `oidc.url`, e.g. `https://accounts.example.com/auth/realms/opentalk`. Changing it disconnects every user. Required. |
| OIDC Client ID | `OIDCClientID` | `mattermost-plugin-opentalk` | The plugin's Keycloak client. Changing it disconnects every user. |
| OIDC Client Secret | `OIDCClientSecret` | empty | The client's secret; empty for a public client. |
| OIDC Scopes | `OIDCScopes` | `openid email profile offline_access` | Space-separated. Must include `openid` and `offline_access`, or the plugin refuses the configuration. |
| Token Encryption Key | `TokenEncryptionKey` | generated | Encrypts the stored tokens and meeting records; at least 32 characters. **Regenerate** disconnects every user, and calls running at that moment can no longer be ended from Mattermost, so rotate it while no call runs. |
| Connect method | `ConnectMethod` | `browser` | `browser` (Browser sign-in), `device` (Device code) or `both`. See [Connect methods](#connect-methods). |
| Require matching email | `RequireMatchingEmail` | on | Only an OpenTalk account whose email equals the user's Mattermost email (case-insensitive) can be connected. |
| Keycloak client | `KeycloakClientExport` | | The download of the plugin's Keycloak client; stores nothing. |
| Show dial-in details | `ShowDialInDetails` | off | Shows phone number, conference ID and PIN on the call card and in `/opentalk dial-in`, when the controller provides them. |
| Enable waiting room by default | `DefaultWaitingRoom` | off | Off: everyone enters directly. On: everyone but the host waits until a moderator admits them; in one-to-one direct messages the callee joins directly. See [Waiting room](#waiting-room). |

An invalid configuration is not applied; the server log names the reason (`invalid plugin configuration: ...`). If the plugin has had no valid configuration since it was enabled, every plugin API route answers `not_configured`, the sign-in routes render the "not set up yet" page, and `/opentalk` replies that the plugin is not set up. Otherwise it keeps running with the last valid settings.

### Removed and renamed in 0.0.8

| 0.0.7 setting | 0.0.8 |
|---|---|
| `OpenTalkRoomserverURL` (required) | removed. The controller now returns the signaling address; the optional `SignalingURLOverride` replaces it only where needed. The old value is not carried over. |
| `DefaultEnableSIP` | replaced by `ShowDialInDetails`: OpenTalk gives every plugin call call-in details when call-in is configured, so the setting only decides whether Mattermost shows them. |
| `InviteExpirationHours` | removed: OpenTalk 26.3 has no invite links any more; the call link is the room link. |
| `DefaultWaitingRoom` | kept, with a new meaning: it decides whether guests wait for admission. |

Values of removed settings that remain in Mattermost's configuration are ignored. `/opentalk ring` and the plugin's ringtone toggle were removed as well: incoming calls play Mattermost's call notification sound and follow Mattermost's notification settings, including Do Not Disturb.

## Connect methods

A user connects their OpenTalk account once; the plugin then refreshes the tokens in the background. Only users who start calls need a connection.

- **Browser sign-in** (`browser`). The plugin opens `<Site URL>/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start` in a new tab (Mattermost Desktop: in its popup window for plugin pages), the user signs in at Keycloak, and Keycloak redirects the browser back to the plugin's callback. The sign-in must end in a browser that is signed in to Mattermost with the same account that started it. Keycloak needs the redirect URI registered, but it never connects to Mattermost: the return is a redirect in the user's browser.
- **Device code** (`device`). The plugin shows a code and a link to Keycloak's device page; the user opens it on any device, for example their phone, signs in and confirms the code there. The plugin polls Keycloak until the user approved, denied or the code expired. No redirect URI is involved, and the code is shown only to the user who asked for it: in a dialog, or in an ephemeral bot message for `/opentalk connect`.
- **Both** (`both`). Users choose between the two.

| Situation | Method |
|---|---|
| Web browser or Mattermost Desktop, and the user's browser reaches Keycloak | Browser sign-in |
| Mattermost mobile app | Device code: the mobile app opens links in the system browser, which has no Mattermost session, so a browser sign-in started there cannot complete. Run `/opentalk connect` in the app. |
| Mattermost on an internal address, OpenTalk public, and the Keycloak operators refuse to register a redirect URI on an internal host | Device code |
| The computer's browser cannot reach Keycloak, but the user's phone can | Device code |
| Mattermost Desktop when Keycloak resolves to a private address (see [Mattermost Desktop](#mattermost-desktop)) | Device code: its link opens in the system browser |

Internal Mattermost with an external OpenTalk works with both methods: the Mattermost server only connects out to Keycloak and the controller, and nothing connects in to Mattermost.

**Require matching email** binds a connection to the Mattermost user: a sign-in whose OpenTalk email differs from the user's Mattermost email is refused, and the tokens it produced are revoked at Keycloak. This matters most for device codes, which anyone holding them can approve with their own account. Keycloak does not limit attempts at entering a user code; the short lifespan and this check are what bound the risk.

`/opentalk disconnect` (or a deactivated Mattermost account) revokes the stored refresh token at Keycloak and removes the connection.

## Network requirements

| From | To | What |
|---|---|---|
| Mattermost server | Keycloak | OIDC discovery, token, userinfo, revocation and device authorization requests (honours `HTTPS_PROXY` and `NO_PROXY`) |
| Mattermost server | Controller URL | REST: create and delete events, `POST /v1/rooms/<id>/start`, `GET /v1/users/me`, `GET /v1/openapi.json` |
| User's browser or Desktop app | Keycloak | the sign-in page (browser sign-in) |
| Any device of the user | Keycloak | the device page (device code) |
| User's browser or Desktop app | controller (signaling address) | WebSocket `/v1/signaling/<token>`, `ws://` or `wss://` following the signaling address the controller returns (or Signaling URL override); an https Mattermost page requires `wss://`, since browsers block `ws://` from an https page |
| User's browser or Desktop app | LiveKit | the LiveKit URL the controller hands out, and WebRTC media, on the same ports and TURN setup the OpenTalk web app needs |
| Mobile app users | OpenTalk web app (Frontend URL) | the Join call link on the call post |
| External guests | OpenTalk web app (Frontend URL) | the guest link on the desktop call card, or a link they were sent |
| Keycloak, controller, LiveKit | Mattermost | nothing |

### Signaling URL override

With the embedded room server (the default in ot-setup and opentalk-compose), the controller answers the plugin's `/start` with a signaling address made from the scheme and host of that request, as the controller sees it after `Forwarded`, `X-Forwarded-*` and `Host`. Browsers can use that address only if the Mattermost server reaches the controller under the same public URL as they do. When the Mattermost server uses an internal name (`http://controller:8090`), split-horizon DNS that leads to an internal proxy, or a proxy that drops `Host` or `X-Forwarded-Proto`, browsers get an address they cannot reach, or `ws://` from an https page. Set **Signaling URL override** to the controller's public URL, e.g. `https://controller.opentalk.example`. The plugin appends `/v1/signaling/<token>` and turns `http(s)` into `ws(s)`.

### Mattermost Desktop

- Browser sign-in opens in Desktop's popup window for plugin pages; the Keycloak login runs inside it.
- Mattermost Desktop 6.2.3 and later cancel requests from Mattermost windows to hosts that are `localhost` or resolve to a private, loopback, link-local or unique-local address, unless the host is the Mattermost server's own origin. If the controller, LiveKit or Keycloak resolve to such addresses for your users (internal DNS, split-horizon setups), calls and the browser sign-in fail in Desktop while they work in a browser. Device code links open in the system browser and are not affected.

## Calls

### Joining

- **The host** starts the call and joins it as owner and moderator. `/opentalk start` creates the call and opens it in the Mattermost web app; if no web app tab reacts (for example in the mobile app), the reply carries the browser link.
- **Everyone else in Mattermost** joins as an OpenTalk guest under their Mattermost display name (nickname, else full name, else username). On OpenTalk 26.3 guests cannot be made moderators or banned; the host can remove them. `/opentalk join` opens the running call in the Mattermost web app; if the user is already in another call it switches, and the reply carries the browser link as the fallback.
- **Mobile app users** tap the Join call link on the post, or run `/opentalk start` or `/opentalk join`; the browser link opens the OpenTalk web app in the system browser.
- **External guests** use the guest link shown on the desktop call card, `<Frontend URL>/room/<room id>`.
- **Phone**: with Show dial-in details on, the card shows number, conference ID and PIN.

### Waiting room

| Enable waiting room by default | Effect |
|---|---|
| Off | The call allows direct guest access: everyone with the link or from Mattermost enters right away. |
| On | Everyone but the host waits in the waiting room. The host sees a panel with **Admit** per person; when two or more people wait, it also offers **Admit everyone and stop waiting**, which lets later arrivals in directly. In one-to-one direct messages the person you call is let in directly when they accept. |

The setting applies to calls created after the change. When a moderator removes someone, OpenTalk turns the waiting room on for guests of that call, so later guests wait for admission even with the setting off; the host's panel shows them.

### Ending

- The host ends a call for everyone with **End call for everyone** in the leave dialog, with the **End call** button on the mobile call post (other users' taps get a note that only the host can end the call), or with `/opentalk end`. The plugin deletes the OpenTalk event, and OpenTalk closes the room for every participant.
- If OpenTalk cannot be told (the host's OpenTalk connection is gone, the controller is down or refuses), the call still ends in Mattermost. When the host ends it from the call, their client dismisses everyone in the room itself; from the post's End call button or the slash command, the reply says that people already in the OpenTalk room stay connected. The event is left behind for the `adhoc-event-cleanup` job, or for the host to end in OpenTalk.
- The reaper ends calls without heartbeats, as described under [How it works](#how-it-works).

### Consent (OpenTalk 26.4)

When a moderator starts a recording, a live stream, live subtitles or automatic call minutes (automatic meeting protocol) in OpenTalk 26.4, every participant has to agree before they are included. The plugin shows a prompt listing the running features. Until the user agrees, their microphone stays off, and for a recording or a live stream their camera stays off and their screen sharing is stopped. Agreeing switches the microphone and camera back on; a stopped screen share has to be started again. Declining keeps the microphone off, and where applicable the camera and screen sharing, for as long as the feature runs.

## Slash commands

| Command | What it does |
|---|---|
| `/opentalk connect` | Connect your OpenTalk account, by browser sign-in or device code depending on Connect method. Connecting again replaces the current connection. |
| `/opentalk disconnect` | Remove the connection and revoke its refresh token at Keycloak. |
| `/opentalk info` | Show the connected OpenTalk account, its OpenTalk user ID and subject, and since when it is connected. `/opentalk status` is an alias. |
| `/opentalk start` | Start a call in the current channel and open it in Mattermost; the reply's browser link is the fallback. |
| `/opentalk join` | Join the channel's running call and open it in Mattermost; the reply's browser link is the fallback. |
| `/opentalk end` | End the channel's call for everyone (host only). |
| `/opentalk dial-in` | Show number, conference ID and PIN of the channel's call (needs Show dial-in details). |
| `/opentalk help` | Show the command list. |

## Troubleshooting

Start with the Mattermost server log, filtered for `[opentalk]`. Every API failure below is logged there with its cause, while users only see a short message; the sign-in pages for a browser without a Mattermost session, a missing or expired sign-in state, or an unconfigured plugin are rendered without a log line. `/opentalk info` shows whether a user is connected. In the browser's developer tools, failed API requests (`/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/...`) carry a JSON body `{"error": "<code>"}`; the sign-in routes (`/oauth/start`, `/oauth/callback`) are browser navigations and answer with an HTML page instead.

### Error codes

The API routes answer these codes as JSON. The sign-in routes never answer JSON: they render the pages listed under [Sign-in pages and device codes](#sign-in-pages-and-device-codes).

| Code | HTTP | Meaning | What to do |
|---|---|---|---|
| `unauthorized` | 401 | The request carried no Mattermost session. | Reload Mattermost and sign in again. |
| `bad_request` | 400 | The request body is malformed or misses a field, typically a browser still running the webapp of an older plugin version. | Reload Mattermost (Ctrl+Shift+R). |
| `not_configured` | 503 | No valid plugin configuration is loaded. | Fix the setting the log names (`invalid plugin configuration: ...`) and save. |
| `internal_error` | 500 | A failure inside Mattermost, such as the KV store. | The log line of the request (`[opentalk] MeetingsCreate`, `MeetingsJoin`, ...) has the cause. |
| `meeting_active` | 409 | The channel already has a running call. | Not an error: the webapp joins that call instead. |
| `reauth_required` | 401 | The user has no usable OpenTalk connection: never connected, or the plugin removed the connection (log: `removed an unusable OpenTalk connection`, with the reason). | The user connects again; the webapp offers it. Reasons in the log: `invalid_grant` from Keycloak (offline session expired or revoked, client recreated), `tokens were issued by ... to client ...` (OIDC Authority or Client ID changed), `does not decrypt with the current encryption key` (key regenerated). |
| `opentalk_token_rejected` | 502 | The controller refused a token that Keycloak had just issued. Log: `the OpenTalk controller rejected a token fresh from the IdP`, with the controller's `WWW-Authenticate` header. | Add the [Audience mapper](#audience-mapper-mandatory) and check that OIDC Authority equals the controller's issuer. Keycloak reports the missing audience as event `INTROSPECT_TOKEN_ERROR` with reason `Client '<controller client>' is not in the token audience`. |
| `opentalk_unavailable` | 503 (end: 502) | Keycloak or the controller could not be reached or timed out, the controller answered 502, 503 or 504, or Keycloak answered with a server error or 429. | Check connectivity from the Mattermost server; the log line has the URL and the error. |
| `opentalk_error` | 502 | Keycloak or the controller refused the request. | The log line has the answer. Common ones are listed [below](#keycloak-and-controller-answers). |
| `forbidden` | 403 | Not allowed: not a member of the channel, no permission to post in it, an archived channel, a non-host ending the call, or a room password someone set in OpenTalk. | Check the user's channel membership and permissions; plugin calls have no password, so remove one set in OpenTalk. |
| `not_found` | 404 | The call is no longer running: the channel has no call to end or join, the room is not the channel's current call, or the controller refused a guest start because the room is gone, its guest access was turned off, or the host's tariff no longer has `core::guests_allowed`. `GET /api/v1/connect/device` also answers `not_found` when no device code is pending. | The webapp shows "This call is no longer running" and drops the ring and notice of that call; the device status check treats `not_found` as no pending code, not as an error. |
| `guests_not_allowed` | 403 | Creating the call failed: the host's tariff lacks `core::guests_allowed` (controller answer `feature_disabled`). | Enable the feature in the host's tariff. |
| `banned` | 403 | A moderator banned this account from the call. | |
| `too_many_requests` | 429 | A device code was requested less than 10 seconds after the previous one. | Wait a few seconds. |
| `device_connect_unavailable` | 503 | Device code login is off: Connect method is Browser sign-in, or Keycloak does not offer the device grant to the plugin's client. Log: `the IdP does not offer the device authorization grant to the plugin's client`. | Switch on **OAuth 2.0 Device Authorization Grant** on the client, or use Browser sign-in. |

`room_full` is not a REST code: when the room has reached its participant limit, OpenTalk refuses the join in signaling, and the webapp shows "The call is full. Try again later".

An end that answers 502 (`opentalk_unavailable` or `opentalk_error`) has ended the call in Mattermost all the same; see [Ending](#ending). The log says `the host is not connected to OpenTalk, so the OpenTalk meeting stays open ...` or `deleting the OpenTalk event failed, so the OpenTalk meeting stays open ...`.

### Sign-in pages and device codes

| Message | Cause |
|---|---|
| Go back to Mattermost and click Connect again in a browser where you are signed in to Mattermost. | The sign-in route saw no Mattermost session, typically from the mobile app or after the Mattermost session expired. Use a device code, or sign in to Mattermost and click Connect again. This page is not logged. |
| The sign-in response was incomplete. Go back to Mattermost and click Connect again. | The callback arrived without `state` or `code`, for example from a truncated or reloaded callback URL. This page is not logged. |
| This sign-in link has expired or was already used. Go back to Mattermost and click Connect again. | A sign-in link is valid for 10 minutes and once; the state is missing from the plugin's store. Also shown when Keycloak answers `invalid_grant` at code exchange (logged under `OAuthCallback: code exchange`); the expired-state page is not logged. |
| This sign-in was started by a different Mattermost account. | The sign-in ended in a browser signed in to another Mattermost account. |
| The connection could not be saved. Try again; if it fails again, contact your system administrator. | Saving the sign-in state or the new connection failed; the log line (`OAuthStart: SaveOAuthState` or `OAuthCallback: CompleteConnect`) has the cause. |
| The OpenTalk plugin is not set up yet. Please contact your system administrator; you can try again here afterwards. | The plugin has no valid configuration loaded; the server log names the rejected setting (`invalid plugin configuration: ...`) when the configuration was saved. This page is not logged. |
| The sign-in was cancelled. | The user cancelled at Keycloak. |
| This OpenTalk account has a different email address than your Mattermost account. | Require matching email refused the account. Sign in with the account of the Mattermost email address, or switch the setting off if the addresses legitimately differ. If the addresses are the same, the plugin's Keycloak client does not deliver the `email` claim: add the `email` default scope. |
| OpenTalk refused the sign-in. | Keycloak or the controller refused: client secret, redirect URI, missing Audience mapper, missing `email`, lightweight tokens. The log line `OAuthCallback: ...` has the answer. |
| OpenTalk cannot be reached right now. | Keycloak or the controller is unreachable from the Mattermost server. |
| Device code: declined, expired, cancelled | The user denied the sign-in at Keycloak, did not confirm the code in time, or cancelled it in Mattermost. |
| Device code: Connecting to OpenTalk failed. | Keycloak or the controller refused the finished sign-in; log: `device connect failed at the IdP` or `device connect could not be completed`. |

Each failure page has a **Try again** link that starts a new sign-in; every page has a **Close** button, and the success page no longer closes itself. After signing in, go back to Mattermost to continue.

### Keycloak and controller answers

These appear in the `err` field of the plugin's log lines.

| Log text | Cause and fix |
|---|---|
| `oauth2: "unauthorized_client" "Invalid client or Invalid client credentials"` | Wrong or missing client secret on a confidential client. Copy the secret from the client's Credentials tab into OIDC Client Secret. A refresh failing this way also logs `the IdP rejected a token refresh; check the OIDC client ID and secret`. |
| `oauth2: "invalid_grant" "Offline session not active"` or `"Offline user session not found"` | The user's offline session at Keycloak expired (realm setting **Offline Session Idle**, 30 days in ot-setup) or was revoked. The plugin removes the connection; the user connects again. |
| `oauth2: "invalid_grant" "Session doesn't have required client"` | The Keycloak client was recreated. Users connect again. |
| `HTTP 401 unauthorized: Authentication failed (WWW-Authenticate: Bearer error="invalid_token", error_description="The provided access token expired")` | On a token fresh from Keycloak: the Audience mapper is missing or names the wrong client, or OIDC Authority is not the controller's issuer. |
| `HTTP 401 revoked_token: token has been revoked by sub logout` | The user signed out of OpenTalk elsewhere. The plugin refreshes the token once and retries; if the error stays, the user connects again. |
| `HTTP 400 bad_request: userinfo claims are missing mandatory 'email' field` | The plugin's client does not put `email` into userinfo: add the `email` default scope. |
| `HTTP 500` from the controller on every request, after a successful sign-in | **Always use lightweight access token** is on for the plugin's client. |
| `HTTP 403 feature_disabled` on `POST /v1/events` | The host's tariff lacks `core::guests_allowed`. |
| `oidc: issuer URL provided to client (...) did not match the issuer URL returned by provider (...)` | OIDC Authority differs from the realm's issuer. Copy the issuer exactly. |
| `the IdP issued no refresh token; grant the offline_access scope to the plugin's OIDC client` | `offline_access` is not an optional scope of the client, or the user may not use it. |
| `the IdP did not grant offline_access; the connection ends with the user's IdP session` | A warning: the connection works until the user's Keycloak browser session ends. Make `offline_access` available to the client. |
| `OIDC discovery failed; it is retried when a sign-in or token refresh needs it` | Keycloak was unreachable when the configuration loaded, or OIDC Authority is wrong. The plugin retries on the next sign-in or refresh. |
| `Connect method offers a device code, but the IdP announces no device_authorization_endpoint` | Keycloak's discovery lacks the device endpoint; device code login cannot work. |
| `removed a meeting record that no longer decrypts` | The Token Encryption Key was regenerated, or the record dates from plugin 0.0.7. That call's card stays as it was, and its OpenTalk room is not closed. |

### After changing Keycloak

- The controller caches the outcome of checking a token, a rejection included, for up to five minutes. The plugin works around it: when the controller rejects a token, the plugin refreshes it once and retries with the new token, so a fix in Keycloak takes effect on the next attempt. When you test with curl, use a new token for the same reason.
- A refresh picks up the client's mappers and default scopes as they are now, but keeps the optional scopes granted at sign-in, such as `offline_access`. After changing scopes, or when an error persists after a Keycloak change, the affected users connect again: a new sign-in replaces the stored tokens.
- The plugin reads Keycloak's discovery document once per configuration load. After moving Keycloak, save the plugin settings again or disable and enable the plugin.

## Upgrading from 0.0.7

1. **OpenTalk.** 0.0.8 needs OpenTalk 26.3 or 26.4; 0.0.7 does not work with either.
2. **End running calls first.** 0.0.8 cannot read the meeting records of 0.0.7 and deletes them on start (`removed a meeting record that no longer decrypts`). Cards of calls that ran during the upgrade stay in the started state, and their OpenTalk rooms are not closed; joining such a card reports that the call is no longer running.
3. **Keycloak.** Add the [Audience mapper](#audience-mapper-mandatory) and the [mirrored mappers](#mirrored-claim-mappers) to the plugin's client, check that lightweight access tokens are off, and switch on the device grant if you plan to offer device codes. Alternatively import a fresh client from the System Console and point OIDC Client ID and Secret at it.
4. **Settings.** See [Removed and renamed in 0.0.8](#removed-and-renamed-in-008). Check the new ones: Connect method (defaults to Browser sign-in), Require matching email (on by default), Show dial-in details (off by default: switch it on to keep showing dial-in), and the new meaning of Enable waiting room by default. OIDC Scopes must now include `openid` and `offline_access`, and Mattermost's Site URL must be set; otherwise the plugin refuses the configuration. `/opentalk ring` is gone; ringing follows Mattermost's notification settings.
5. **Everyone connects again.** 0.0.8 stores connections in a new format bound to the Keycloak issuer and client, and deletes the 0.0.7 connections on activation (`removed OpenTalk connections of an earlier plugin version`). Their offline sessions in Keycloak are not revoked and expire with Offline Session Idle. Users are offered to connect on their next start.
6. **Reload.** Users reload Mattermost in the browser, so that no tab runs the 0.0.7 webapp against the new server.

## Development

```bash
make deploy       # build and deploy to a local Mattermost (MM_SERVICESETTINGS_SITEURL + admin token)
make test         # go test + jest
make check-style  # golangci-lint + eslint + type check
make watch        # webapp in watch mode
```

The webapp suite covers components, store slices, the REST client, conference signaling and the LiveKit wrapper. The server suite covers the slash commands, HTTP handlers, OIDC and device flows, connections and token refresh, the meeting lifecycle, the OpenTalk client, the post builder, the reaper and the store.

## License

Two licenses apply, identified per file via SPDX headers; full texts are in [`LICENSES/`](LICENSES/):

- **Apache-2.0** — plugin code authored in this repository (default).
- **EUPL-1.2** — files under `webapp/src/conference/signaling/` ported from the OpenTalk web frontend; each carries an SPDX header crediting OpenTalk GmbH.

The top-level [`LICENSE`](LICENSE) file (Apache-2.0) is preserved at the root so GitHub auto-detection works.
