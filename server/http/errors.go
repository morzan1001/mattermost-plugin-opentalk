package http

import (
	"encoding/json"
	nethttp "net/http"
	"strings"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
)

// Error codes of the plugin REST contract; the webapp maps each to a message.
const (
	codeUnauthorized      = "unauthorized"
	codeBadRequest        = "bad_request"
	codeForbidden         = "forbidden"
	codeNotFound          = "not_found"
	codeMeetingActive     = "meeting_active"
	codeReauthRequired    = "reauth_required"
	codeTokenRejected     = "opentalk_token_rejected"
	codeUnavailable       = "opentalk_unavailable"
	codeOpenTalkError     = "opentalk_error"
	codeGuestsDenied      = "guests_not_allowed"
	codeBanned            = "banned"
	codeInternal          = "internal_error"
	codeNotConfigured     = "not_configured"
	codeTooManyRequests   = "too_many_requests"
	codeDeviceUnavailable = "device_connect_unavailable"
)

func writeError(w nethttp.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func writeJSON(w nethttp.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// NotConfigured answers any plugin route while no valid configuration is loaded. The OAuth routes
// are browser navigations and get a page.
func NotConfigured(w nethttp.ResponseWriter, r *nethttp.Request, locale, oauthStartURL string) {
	if strings.HasPrefix(r.URL.Path, "/oauth/") {
		pageNotConfigured.render(w, locale, oauthStartURL)
		return
	}
	writeError(w, nethttp.StatusServiceUnavailable, codeNotConfigured)
}

// internalError logs err and answers with a bare code: errors from the store, OIDC or OpenTalk can
// carry token bodies or internal host names, which must not reach the browser.
func (h *Handlers) internalError(w nethttp.ResponseWriter, logTag string, err error) {
	h.logWarn(logTag, err)
	writeError(w, nethttp.StatusInternalServerError, codeInternal)
}

func (h *Handlers) logWarn(logTag string, err error) {
	h.LogWarn("[opentalk] "+logTag, "err", err.Error())
}

// failOpenTalk logs err and answers with the contract code for a failed OpenTalk connection or controller call.
func (h *Handlers) failOpenTalk(w nethttp.ResponseWriter, logTag string, err error) {
	h.logWarn(logTag, err)
	status, code := openTalkFailure(err)
	writeError(w, status, code)
}

func openTalkFailure(err error) (int, string) {
	switch opentalk.KindOf(err) {
	case opentalk.KindFeatureDisabled:
		// core::guests_allowed is the only tariff feature the plugin's calls depend on.
		return nethttp.StatusForbidden, codeGuestsDenied
	case opentalk.KindBanned:
		return nethttp.StatusForbidden, codeBanned
	case opentalk.KindWrongPassword:
		// Plugin rooms have no password; someone set one in OpenTalk.
		return nethttp.StatusForbidden, codeForbidden
	case opentalk.KindAuthRequired, opentalk.KindForbidden, opentalk.KindNotFound:
		// /start answers so when the room is gone or no longer admits guests.
		return nethttp.StatusNotFound, codeNotFound
	}
	switch connection.Classify(err) {
	case connection.FailureReauth:
		return nethttp.StatusUnauthorized, codeReauthRequired
	case connection.FailureTokenRejected:
		return nethttp.StatusBadGateway, codeTokenRejected
	case connection.FailureUnavailable:
		return nethttp.StatusServiceUnavailable, codeUnavailable
	case connection.FailureRejected:
		return nethttp.StatusBadGateway, codeOpenTalkError
	}
	return nethttp.StatusInternalServerError, codeInternal
}

// eventNotDeletedCode is the code for an end that Mattermost completed but OpenTalk did not confirm.
func eventNotDeletedCode(err error) string {
	if connection.Classify(err) == connection.FailureUnavailable {
		return codeUnavailable
	}
	return codeOpenTalkError
}
