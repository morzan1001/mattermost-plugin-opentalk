package http

import (
	"errors"
	"fmt"
	"html/template"
	nethttp "net/http"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
)

// The OAuth routes run as a browser tab or the Desktop app's plugin popup. They always answer with
// a page: a redirect into a Mattermost URL would be cancelled by Desktop.
var connectPageTemplate = template.Must(template.New("connect").Parse(`<!DOCTYPE html>
<html lang="{{.Lang}}"><head><meta charset="utf-8"><title>OpenTalk</title></head>
<body style="font-family:system-ui;text-align:center;padding:48px;">
<h1>{{.Title}}</h1>
<p>{{.Message}}</p>
{{if .Close}}<script>setTimeout(function(){window.close();},1500);</script>{{end}}
</body></html>`))

type connectPage struct {
	status  int
	title   i18n.Translatable
	message i18n.Translatable
}

var (
	titleFailed = i18n.Translatable{DE: "Verbindung mit OpenTalk fehlgeschlagen", EN: "Could not connect to OpenTalk"}

	pageSignedOut = connectPage{nethttp.StatusUnauthorized, titleFailed, i18n.Translatable{
		DE: "Öffne den Link in einem Browser, in dem du bei Mattermost angemeldet bist.",
		EN: "Open the link in a browser where you are signed in to Mattermost.",
	}}
	pageIncomplete = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Die Antwort der Anmeldung ist unvollständig. Starte die Verbindung mit /opentalk connect neu.",
		EN: "The sign-in response is incomplete. Start again with /opentalk connect.",
	}}
	pageExpired = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Dieser Anmeldelink ist abgelaufen oder wurde schon benutzt. Starte die Verbindung mit /opentalk connect neu.",
		EN: "This sign-in link has expired or was already used. Start again with /opentalk connect.",
	}}
	pageOtherAccount = connectPage{nethttp.StatusForbidden, titleFailed, i18n.Translatable{
		DE: "Diese Anmeldung wurde von einem anderen Mattermost-Konto gestartet. Starte sie in diesem Browser mit /opentalk connect neu.",
		EN: "This sign-in was started by a different Mattermost account. Start again with /opentalk connect in this browser.",
	}}
	pageCancelled = connectPage{nethttp.StatusBadRequest, titleFailed, i18n.Translatable{
		DE: "Die Anmeldung wurde abgebrochen. Mit /opentalk connect kannst du es erneut versuchen.",
		EN: "The sign-in was cancelled. Use /opentalk connect to try again.",
	}}
	pageIdentityMismatch = connectPage{nethttp.StatusForbidden, titleFailed, i18n.Translatable{
		DE: "Dieses OpenTalk-Konto hat eine andere E-Mail-Adresse als dein Mattermost-Konto. Melde dich bei OpenTalk ab und mit dem Konto deiner Mattermost-E-Mail-Adresse wieder an.",
		EN: "This OpenTalk account has a different email address than your Mattermost account. Sign out of OpenTalk and sign in with the account of your Mattermost email address.",
	}}
	pageRejected = connectPage{nethttp.StatusBadGateway, titleFailed, i18n.Translatable{
		DE: "OpenTalk hat die Anmeldung abgelehnt. Bitte deine Systemadministration, die OIDC- und Keycloak-Einstellungen des OpenTalk-Plugins zu prüfen.",
		EN: "OpenTalk refused the sign-in. Ask your system administrator to check the OpenTalk plugin's OIDC and Keycloak settings.",
	}}
	pageUnavailable = connectPage{nethttp.StatusServiceUnavailable, titleFailed, i18n.Translatable{
		DE: "OpenTalk ist gerade nicht erreichbar. Versuche es in ein paar Minuten noch einmal.",
		EN: "OpenTalk cannot be reached right now. Try again in a few minutes.",
	}}
	pageNotSaved = connectPage{nethttp.StatusInternalServerError, titleFailed, i18n.Translatable{
		DE: "Die Verbindung konnte nicht gespeichert werden. Versuche es noch einmal.",
		EN: "The connection could not be saved. Please try again.",
	}}
)

func renderConnectPage(w nethttp.ResponseWriter, locale string, status int, title, message string, closeWindow bool) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = connectPageTemplate.Execute(w, map[string]any{
		"Lang":    i18n.T(locale, i18n.Translatable{DE: "de", EN: "en"}),
		"Title":   title,
		"Message": message,
		"Close":   closeWindow,
	})
}

func (p connectPage) render(w nethttp.ResponseWriter, locale string) {
	renderConnectPage(w, locale, p.status, i18n.T(locale, p.title), i18n.T(locale, p.message), false)
}

func renderConnected(w nethttp.ResponseWriter, locale, email string) {
	renderConnectPage(w, locale, nethttp.StatusOK,
		i18n.T(locale, i18n.Translatable{DE: "Mit OpenTalk verbunden", EN: "Connected to OpenTalk"}),
		fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Angemeldet als %s. Du kannst dieses Fenster jetzt schließen.",
			EN: "Signed in as %s. You can close this window now.",
		}), email),
		true)
}

// pageFor picks the page for a failed code exchange or connect.
func pageFor(err error) connectPage {
	switch {
	case errors.Is(err, connection.ErrIdentityMismatch):
		return pageIdentityMismatch
	case errors.Is(err, oidc.ErrInvalidGrant):
		return pageExpired
	case errors.Is(err, connection.ErrNoRefreshToken), errors.Is(err, connection.ErrTokenRejected),
		errors.Is(err, oidc.ErrRejected), errors.Is(err, oidc.ErrIssuerMismatch):
		return pageRejected
	}
	if _, code := openTalkFailure(err); code == codeUnavailable {
		return pageUnavailable
	}
	// The controller refused the token for another reason, e.g. a missing email claim.
	if _, ok := errors.AsType[*opentalk.APIError](err); ok || errors.Is(err, opentalk.ErrUnexpectedResponse) {
		return pageRejected
	}
	return pageNotSaved
}
