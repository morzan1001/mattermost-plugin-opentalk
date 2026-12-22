package http

import (
	"errors"
	"fmt"
	"html/template"
	nethttp "net/http"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
)

// The OAuth routes run as a browser tab or the Desktop app's plugin popup. They always answer with
// a page: a redirect into a Mattermost URL would be cancelled by Desktop. The page has no host
// stylesheet, so the palette and typography are inlined from Mattermost's light and dark themes.
var connectPageTemplate = template.Must(template.New("connect").Parse(`<!DOCTYPE html>
<html lang="{{.Lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>{{.Title}} · OpenTalk</title>
<style>
:root {
  color-scheme: light dark;
  --ot-bg: #f4f5f7;
  --ot-surface: #ffffff;
  --ot-text: #3f4350;
  --ot-text-secondary: #5a5f6b;
  --ot-border: rgba(63, 67, 80, 0.16);
  --ot-shadow: 0 8px 24px rgba(63, 67, 80, 0.12);
  --ot-primary-bg: #1c58d9;
  --ot-primary-bg-hover: #1748b3;
  --ot-primary-text: #ffffff;
  --ot-secondary-border: #1c58d9;
  --ot-secondary-bg-hover: rgba(63, 67, 80, 0.08);
  --ot-focus: #1c58d9;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ot-bg: #14161a;
    --ot-surface: #1b1d22;
    --ot-text: #e3e4e8;
    --ot-text-secondary: #b8bcc4;
    --ot-border: rgba(227, 228, 232, 0.16);
    --ot-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    --ot-primary-bg: #4370d1;
    --ot-primary-bg-hover: #3a63b6;
    --ot-primary-text: #ffffff;
    --ot-secondary-border: #8fb0ff;
    --ot-secondary-bg-hover: rgba(227, 228, 232, 0.08);
    --ot-focus: #8fb0ff;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: var(--ot-bg);
  color: var(--ot-text);
  font-family: "Open Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 20px;
}
main {
  width: 100%;
  max-width: 440px;
  padding: 32px;
  border: 1px solid var(--ot-border);
  border-radius: 12px;
  background: var(--ot-surface);
  box-shadow: var(--ot-shadow);
  text-align: center;
}
h1 {
  margin: 0 0 8px;
  font-family: "Metropolis", "Open Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
}
.message {
  margin: 0 0 24px;
  color: var(--ot-text-secondary);
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 8px 16px;
  border: 1px solid transparent;
  border-radius: 4px;
  font: inherit;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease;
}
.btn:focus-visible {
  outline: 2px solid var(--ot-focus);
  outline-offset: 2px;
}
.btn-primary {
  background: var(--ot-primary-bg);
  color: var(--ot-primary-text);
}
.btn-primary:hover { background: var(--ot-primary-bg-hover); }
.btn-secondary {
  background: transparent;
  border-color: var(--ot-secondary-border);
  color: var(--ot-text);
}
.btn-secondary:hover { background: var(--ot-secondary-bg-hover); }
.hint {
  margin: 16px 0 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--ot-text-secondary);
}
code {
  font-family: Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 12px;
}
@media (max-width: 480px) {
  main { padding: 24px 20px; }
}
@media (prefers-reduced-motion: reduce) {
  .btn { transition: none; }
}
</style>
</head>
<body>
<main>
<h1>{{.Title}}</h1>
<p class="message" role="status" aria-live="polite">{{.Message}}</p>
<div class="actions">
{{- if .RetryURL}}
<a class="btn btn-primary" href="{{.RetryURL}}">{{.RetryLabel}}</a>
<button type="button" class="btn btn-secondary" id="close-button">{{.CloseLabel}}</button>
{{- else}}
<button type="button" class="btn btn-primary" id="close-button">{{.CloseLabel}}</button>
{{- end}}
</div>
{{- if .RetryURL}}
<p class="hint">{{.AlternativePrefix}} <code>/opentalk connect</code> {{.AlternativeSuffix}}</p>
{{- end}}
</main>
<script>
document.getElementById('close-button').addEventListener('click', function () {
  window.close();
});
</script>
</body>
</html>`))

type connectPage struct {
	status  int
	title   i18n.Translatable
	message i18n.Translatable
}

var (
	titleFailed = i18n.Translatable{DE: "Verbindung mit OpenTalk fehlgeschlagen", EN: "Could not connect to OpenTalk"}

	pageSignedOut = connectPage{nethttp.StatusUnauthorized, titleFailed, i18n.Translatable{
		DE: "Gehe zurück zu Mattermost und klicke in einem Browser, in dem du bei Mattermost angemeldet bist, erneut auf Verbinden.",
		EN: "Go back to Mattermost and click Connect again in a browser where you are signed in to Mattermost.",
	}}
	pageIncomplete = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Die Antwort der Anmeldung war unvollständig. Gehe zurück zu Mattermost und klicke erneut auf Verbinden.",
		EN: "The sign-in response was incomplete. Go back to Mattermost and click Connect again.",
	}}
	pageExpired = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Dieser Anmeldelink ist abgelaufen oder wurde schon benutzt. Gehe zurück zu Mattermost und klicke erneut auf Verbinden.",
		EN: "This sign-in link has expired or was already used. Go back to Mattermost and click Connect again.",
	}}
	pageOtherAccount = connectPage{nethttp.StatusForbidden, titleFailed, i18n.Translatable{
		DE: "Diese Anmeldung wurde von einem anderen Mattermost-Konto gestartet. Gehe zurück zu Mattermost, melde dich mit dem Konto an, das sie gestartet hat, und klicke erneut auf Verbinden.",
		EN: "This sign-in was started by a different Mattermost account. Go back to Mattermost, sign in with the account that started it and click Connect again.",
	}}
	pageCancelled = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Die Anmeldung wurde abgebrochen. Gehe zurück zu Mattermost und klicke erneut auf Verbinden.",
		EN: "The sign-in was cancelled. Go back to Mattermost and click Connect again.",
	}}
	pageIdentityMismatch = connectPage{nethttp.StatusForbidden, titleFailed, i18n.Translatable{
		DE: "Dieses OpenTalk-Konto hat eine andere E-Mail-Adresse als dein Mattermost-Konto. Gehe zurück zu Mattermost, klicke erneut auf Verbinden und melde dich bei OpenTalk mit dem Konto deiner Mattermost-E-Mail-Adresse an.",
		EN: "This OpenTalk account has a different email address than your Mattermost account. Go back to Mattermost, click Connect again and sign in at OpenTalk with the account of your Mattermost email address.",
	}}
	pageRejected = connectPage{nethttp.StatusBadGateway, titleFailed, i18n.Translatable{
		DE: "OpenTalk hat die Anmeldung abgelehnt. Gehe zurück zu Mattermost und klicke erneut auf Verbinden; wenn es wieder fehlschlägt, bitte deine Systemadministration, die OIDC- und Keycloak-Einstellungen des OpenTalk-Plugins zu prüfen.",
		EN: "OpenTalk refused the sign-in. Go back to Mattermost and click Connect again. Ask your system administrator to check the OpenTalk plugin's OIDC and Keycloak settings if it fails again.",
	}}
	pageUnavailable = connectPage{nethttp.StatusServiceUnavailable, titleFailed, i18n.Translatable{
		DE: "OpenTalk ist gerade nicht erreichbar. Warte ein paar Minuten und klicke dann auf Erneut versuchen.",
		EN: "OpenTalk cannot be reached right now. Wait a few minutes, then click Try again.",
	}}
	pageNotConfigured = connectPage{nethttp.StatusServiceUnavailable, titleFailed, i18n.Translatable{
		DE: "Das OpenTalk-Plugin ist noch nicht eingerichtet. Bitte wende dich an deine Systemadministration; danach kannst du es hier erneut versuchen.",
		EN: "The OpenTalk plugin is not set up yet. Please contact your system administrator; you can try again here afterwards.",
	}}
	pageNotSaved = connectPage{nethttp.StatusInternalServerError, titleFailed, i18n.Translatable{
		DE: "Die Verbindung konnte nicht gespeichert werden. Versuche es erneut; wenn es wieder fehlschlägt, wende dich an deine Systemadministration.",
		EN: "The connection could not be saved. Try again; if it fails again, contact your system administrator.",
	}}
)

type connectPageView struct {
	Lang              string
	Title             string
	Message           string
	RetryURL          string
	RetryLabel        string
	CloseLabel        string
	AlternativePrefix string
	AlternativeSuffix string
}

func renderConnectPage(w nethttp.ResponseWriter, locale string, status int, title, message, retryURL string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = connectPageTemplate.Execute(w, connectPageView{
		Lang:              i18n.T(locale, i18n.Translatable{DE: "de", EN: "en"}),
		Title:             title,
		Message:           message,
		RetryURL:          retryURL,
		RetryLabel:        i18n.T(locale, i18n.Translatable{DE: "Erneut versuchen", EN: "Try again"}),
		CloseLabel:        i18n.T(locale, i18n.Translatable{DE: "Schließen", EN: "Close"}),
		AlternativePrefix: i18n.T(locale, i18n.Translatable{DE: "Alternativ kannst du in Mattermost", EN: "Alternatively, run"}),
		AlternativeSuffix: i18n.T(locale, i18n.Translatable{DE: "ausführen.", EN: "in Mattermost."}),
	})
}

func (p connectPage) render(w nethttp.ResponseWriter, locale, retryURL string) {
	renderConnectPage(w, locale, p.status, i18n.T(locale, p.title), i18n.T(locale, p.message), retryURL)
}

func renderConnected(w nethttp.ResponseWriter, locale, email string) {
	renderConnectPage(w, locale, nethttp.StatusOK,
		i18n.T(locale, i18n.Translatable{DE: "Mit OpenTalk verbunden", EN: "Connected to OpenTalk"}),
		fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Angemeldet als %s. Du kannst dieses Fenster jetzt schließen.",
			EN: "Signed in as %s. You can close this window now.",
		}), email),
		"")
}

func pageFor(err error) connectPage {
	switch {
	case errors.Is(err, connection.ErrIdentityMismatch):
		return pageIdentityMismatch
	case errors.Is(err, oidc.ErrInvalidGrant):
		return pageExpired
	}
	switch connection.Classify(err) {
	case connection.FailureUnavailable:
		return pageUnavailable
	case connection.FailureTokenRejected, connection.FailureRejected:
		return pageRejected
	}
	return pageNotSaved
}
