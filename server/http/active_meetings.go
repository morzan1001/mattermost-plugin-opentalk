package http

import (
	"errors"
	nethttp "net/http"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
)

type activeMeetingResponse struct {
	Meeting *meeting.ActiveSnapshot `json:"meeting"`
}

// MeetingsActive handles GET /api/v1/meetings/active?channel_id=...: the channel's running meeting,
// so the header call button and the channel toast are right after a reload or reconnect.
func (h *Handlers) MeetingsActive(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	channelID := r.URL.Query().Get("channel_id")
	if channelID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	active, err := h.Meetings.Active(channelID, mmUserID)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsActive", err)
	default:
		writeJSON(w, nethttp.StatusOK, activeMeetingResponse{Meeting: active})
	}
}
