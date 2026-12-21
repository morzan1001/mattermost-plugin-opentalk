package http

import (
	"encoding/json"
	"errors"
	nethttp "net/http"
	"net/url"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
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
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
}

// failOpenTalk logs err and answers with the contract code for a failed OpenTalk connection or controller call.
func (h *Handlers) failOpenTalk(w nethttp.ResponseWriter, logTag string, err error) {
	if h.LogWarn != nil {
		h.LogWarn("[opentalk] "+logTag, "err", err.Error())
	}
	status, code := openTalkFailure(err)
	writeError(w, status, code)
}

func openTalkFailure(err error) (int, string) {
	switch {
	case errors.Is(err, connection.ErrNotConnected), errors.Is(err, connection.ErrReauthRequired):
		return nethttp.StatusUnauthorized, codeReauthRequired
	case errors.Is(err, connection.ErrTokenRejected):
		return nethttp.StatusBadGateway, codeTokenRejected
	case errors.Is(err, oidc.ErrUnavailable):
		return nethttp.StatusServiceUnavailable, codeUnavailable
	case errors.Is(err, oidc.ErrRejected), errors.Is(err, opentalk.ErrUnexpectedResponse):
		return nethttp.StatusBadGateway, codeOpenTalkError
	}
	if apiErr, ok := errors.AsType[*opentalk.APIError](err); ok {
		switch apiErr.Status {
		case nethttp.StatusBadGateway, nethttp.StatusServiceUnavailable, nethttp.StatusGatewayTimeout:
			return nethttp.StatusServiceUnavailable, codeUnavailable
		}
		return nethttp.StatusBadGateway, codeOpenTalkError
	}
	if _, ok := errors.AsType[*url.Error](err); ok {
		return nethttp.StatusServiceUnavailable, codeUnavailable
	}
	return nethttp.StatusInternalServerError, codeOpenTalkError
}
