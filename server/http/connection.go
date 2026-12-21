package http

import (
	"encoding/json"
	"errors"
	nethttp "net/http"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
)

type meResponse struct {
	Connected       bool   `json:"connected"`
	Email           string `json:"email,omitempty"`
	Sub             string `json:"sub,omitempty"`
	RingtoneEnabled *bool  `json:"ringtone_enabled,omitempty"`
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
	resp := meResponse{Connected: false}
	switch {
	case err == nil:
		resp.Connected = true
		resp.Email = info.OpenTalkEmail
		resp.Sub = info.OpenTalkSub
	case errors.Is(err, connection.ErrNotConnected), errors.Is(err, connection.ErrReauthRequired):
	default:
		h.internalError(w, "Me: Load", err, nethttp.StatusInternalServerError, "lookup failed")
		return
	}

	if ring, rErr := h.Store.LoadRingtone(mmUserID); rErr == nil {
		resp.RingtoneEnabled = ring
	} else if h.LogWarn != nil {
		h.LogWarn("[opentalk] Me: LoadRingtone", "err", rErr.Error())
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

type ringtoneRequest struct {
	Enabled *bool `json:"enabled"`
}

// Ringtone handles POST /api/v1/ringtone. It persists the caller's ringtone
// preference server-side and broadcasts ring_setting_changed user-scoped so
// the user's other tabs pick up the change; the originating client applies it
// from its own WS receive too.
func (h *Handlers) Ringtone(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}

	var body ringtoneRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Enabled == nil {
		nethttp.Error(w, "invalid request body", nethttp.StatusBadRequest)
		return
	}

	if err := h.Store.SaveRingtone(mmUserID, *body.Enabled); err != nil {
		h.internalError(w, "Ringtone: SaveRingtone", err, nethttp.StatusInternalServerError, "save failed")
		return
	}

	if h.BroadcastFunc != nil {
		h.BroadcastFunc("ring_setting_changed", map[string]any{
			"mm_user_id": mmUserID,
			"enabled":    *body.Enabled,
		}, &model.WebsocketBroadcast{UserId: mmUserID})
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]bool{"enabled": *body.Enabled})
}
