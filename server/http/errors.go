package http

import (
	"encoding/json"
	nethttp "net/http"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
)

// Error codes of the plugin REST contract; the webapp maps each to a message.
const (
	codeUnauthorized   = "unauthorized"
	codeForbidden      = "forbidden"
	codeNotFound       = "not_found"
	codeReauthRequired = "reauth_required"
	codeTokenRejected  = "opentalk_token_rejected"
	codeUnavailable    = "opentalk_unavailable"
	codeOpenTalkError  = "opentalk_error"
)

func writeError(w nethttp.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func writeJSON(w nethttp.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// failOpenTalk logs err and answers with the contract code for a failed OpenTalk connection or controller call.
func (h *Handlers) failOpenTalk(w nethttp.ResponseWriter, logTag string, err error) {
	h.logWarn(logTag, err)
	status, code := openTalkFailure(err)
	writeError(w, status, code)
}

func openTalkFailure(err error) (int, string) {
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
	return nethttp.StatusInternalServerError, codeOpenTalkError
}
