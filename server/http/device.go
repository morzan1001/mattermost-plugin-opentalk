package http

import (
	"errors"
	nethttp "net/http"
	"time"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// deviceConnectResponse never carries the device code: whoever holds it receives the user's tokens.
type deviceConnectResponse struct {
	UserCode                string    `json:"user_code"`
	VerificationURI         string    `json:"verification_uri"`
	VerificationURIComplete string    `json:"verification_uri_complete,omitempty"`
	ExpiresAt               time.Time `json:"expires_at"`
	Interval                int64     `json:"interval"`
}

func writeDeviceFlow(w nethttp.ResponseWriter, flow *store.DeviceFlow) {
	writeJSON(w, nethttp.StatusOK, deviceConnectResponse{
		UserCode:                flow.UserCode,
		VerificationURI:         flow.VerificationURI,
		VerificationURIComplete: flow.VerificationURIComplete,
		ExpiresAt:               flow.ExpiresAt,
		Interval:                flow.Interval,
	})
}

// DeviceConnectStart handles POST /api/v1/connect/device: it replaces the user's pending device
// connect with a new one; the outcome arrives as user_connected_state or device_connect_state.
func (h *Handlers) DeviceConnectStart(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	if h.ConnectMethod == connection.ConnectBrowser {
		writeError(w, nethttp.StatusServiceUnavailable, codeDeviceUnavailable)
		return
	}
	flow, err := h.Connections.StartDeviceConnect(r.Context(), mmUserID, nil)
	switch {
	case errors.Is(err, connection.ErrDeviceStartTooSoon):
		writeError(w, nethttp.StatusTooManyRequests, codeTooManyRequests)
		return
	case errors.Is(err, oidc.ErrDeviceGrantUnavailable):
		writeError(w, nethttp.StatusServiceUnavailable, codeDeviceUnavailable)
		return
	case err != nil:
		h.failOpenTalk(w, "DeviceConnectStart", err)
		return
	}
	writeDeviceFlow(w, flow)
}

// DeviceConnectStatus handles GET /api/v1/connect/device, so a reloaded page can show a running code again.
func (h *Handlers) DeviceConnectStatus(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	flow, err := h.Connections.PendingDeviceConnect(mmUserID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, nethttp.StatusNotFound, codeNotFound)
		return
	}
	if err != nil {
		h.internalError(w, "DeviceConnectStatus", err)
		return
	}
	writeDeviceFlow(w, flow)
}

// DeviceConnectCancel handles DELETE /api/v1/connect/device.
func (h *Handlers) DeviceConnectCancel(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	if err := h.Connections.CancelDeviceConnect(mmUserID); err != nil {
		h.internalError(w, "DeviceConnectCancel", err)
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}
