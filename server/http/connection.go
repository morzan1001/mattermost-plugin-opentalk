package http

import (
	"errors"
	nethttp "net/http"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
)

type meResponse struct {
	Connected     bool   `json:"connected"`
	Email         string `json:"email,omitempty"`
	Sub           string `json:"sub,omitempty"`
	ConnectMethod string `json:"connect_method"`
}

// Me handles GET /api/v1/me. It looks up the encrypted UserInfo for the
// requesting Mattermost user and reports whether the user is connected to
// OpenTalk. The webapp uses this on initialize to seed its OAuth-state slice
// after a browser refresh – the WS-broadcast pattern only delivers state
// changes (connect/disconnect events), not the current snapshot.
func (h *Handlers) Me(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}

	info, err := h.Connections.Load(mmUserID)
	resp := meResponse{ConnectMethod: h.ConnectMethod}
	switch {
	case err == nil:
		resp.Connected = true
		resp.Email = info.OpenTalkEmail
		resp.Sub = info.OpenTalkSub
	case errors.Is(err, connection.ErrNotConnected), errors.Is(err, connection.ErrReauthRequired):
	default:
		h.internalError(w, "Me: Load", err)
		return
	}

	writeJSON(w, nethttp.StatusOK, resp)
}
