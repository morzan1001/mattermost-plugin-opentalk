package http

import (
	"context"
	"errors"
	"fmt"
	nethttp "net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// fakeDeviceConnections answers the device-connect calls with its funcs; the others panic.
type fakeDeviceConnections struct {
	Connections
	start   func(mmUserID string) (*store.DeviceFlow, error)
	pending func(mmUserID string) (*store.DeviceFlow, error)
	cancel  func(mmUserID string) error
}

func (f fakeDeviceConnections) StartDeviceConnect(_ context.Context, mmUserID string, _ func(connection.DeviceOutcome)) (*store.DeviceFlow, error) {
	return f.start(mmUserID)
}

func (f fakeDeviceConnections) PendingDeviceConnect(mmUserID string) (*store.DeviceFlow, error) {
	return f.pending(mmUserID)
}

func (f fakeDeviceConnections) CancelDeviceConnect(mmUserID string) error {
	return f.cancel(mmUserID)
}

var testFlow = &store.DeviceFlow{
	UserCode:                "WDJB-MJHT",
	VerificationURI:         "https://kc.example/realms/opentalk/device",
	VerificationURIComplete: "https://kc.example/realms/opentalk/device?user_code=WDJB-MJHT",
	ExpiresAt:               time.Date(2026, 12, 21, 13, 10, 0, 0, time.UTC),
	Interval:                5,
}

const testFlowJSON = `{"user_code":"WDJB-MJHT","verification_uri":"https://kc.example/realms/opentalk/device",
	"verification_uri_complete":"https://kc.example/realms/opentalk/device?user_code=WDJB-MJHT",
	"expires_at":"2026-12-21T13:10:00Z","interval":5}`

func serveDevice(h *Handlers, method, userID string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api/v1/connect/device", nil)
	if userID != "" {
		req.Header.Set("Mattermost-User-ID", userID)
	}
	rr := httptest.NewRecorder()
	NewRouter(h).ServeHTTP(rr, req)
	return rr
}

func TestDeviceConnect_RequiresASession(t *testing.T) {
	h := testHandlers(&Handlers{Connections: fakeDeviceConnections{}, ConnectMethod: connection.ConnectDevice})
	for _, method := range []string{nethttp.MethodPost, nethttp.MethodGet, nethttp.MethodDelete} {
		rr := serveDevice(h, method, "")
		assert.Equal(t, nethttp.StatusUnauthorized, rr.Code, method)
		assert.JSONEq(t, `{"error":"unauthorized"}`, rr.Body.String(), method)
	}
}

func TestDeviceConnectStart(t *testing.T) {
	t.Run("returns the code but never the device code", func(t *testing.T) {
		var startedFor string
		h := testHandlers(&Handlers{ConnectMethod: connection.ConnectBoth, Connections: fakeDeviceConnections{
			start: func(u string) (*store.DeviceFlow, error) { startedFor = u; return testFlow, nil },
		}})

		rr := serveDevice(h, nethttp.MethodPost, "u1")

		require.Equal(t, nethttp.StatusOK, rr.Code)
		assert.Equal(t, "u1", startedFor)
		assert.JSONEq(t, testFlowJSON, rr.Body.String())
		assert.NotContains(t, rr.Body.String(), "device_code")
	})

	t.Run("is off with browser sign-in only", func(t *testing.T) {
		h := testHandlers(&Handlers{ConnectMethod: connection.ConnectBrowser, Connections: fakeDeviceConnections{}})

		rr := serveDevice(h, nethttp.MethodPost, "u1")

		assert.Equal(t, nethttp.StatusServiceUnavailable, rr.Code)
		assert.JSONEq(t, `{"error":"device_connect_unavailable"}`, rr.Body.String())
	})

	failures := []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{"restart within the limit", connection.ErrDeviceStartTooSoon, nethttp.StatusTooManyRequests, "too_many_requests"},
		{"grant not enabled", fmt.Errorf("%w: unauthorized_client", oidc.ErrDeviceGrantUnavailable), nethttp.StatusServiceUnavailable, "device_connect_unavailable"},
		{"IdP down", fmt.Errorf("%w: dial tcp", oidc.ErrUnavailable), nethttp.StatusServiceUnavailable, "opentalk_unavailable"},
		{"IdP refuses the client", fmt.Errorf("%w: invalid_client", oidc.ErrRejected), nethttp.StatusBadGateway, "opentalk_error"},
		{"KV failure", errors.New("pq: connection refused"), nethttp.StatusInternalServerError, "internal_error"},
	}
	for _, tc := range failures {
		t.Run(tc.name, func(t *testing.T) {
			h := testHandlers(&Handlers{
				ConnectMethod: connection.ConnectDevice,
				Connections:   fakeDeviceConnections{start: func(string) (*store.DeviceFlow, error) { return nil, tc.err }},
			})

			rr := serveDevice(h, nethttp.MethodPost, "u1")

			assert.Equal(t, tc.status, rr.Code)
			assert.JSONEq(t, fmt.Sprintf(`{"error":%q}`, tc.code), rr.Body.String())
		})
	}
}

func TestDeviceConnectStatus(t *testing.T) {
	t.Run("pending", func(t *testing.T) {
		h := testHandlers(&Handlers{Connections: fakeDeviceConnections{
			pending: func(string) (*store.DeviceFlow, error) { return testFlow, nil },
		}})

		rr := serveDevice(h, nethttp.MethodGet, "u1")

		require.Equal(t, nethttp.StatusOK, rr.Code)
		assert.JSONEq(t, testFlowJSON, rr.Body.String())
	})

	t.Run("none", func(t *testing.T) {
		h := testHandlers(&Handlers{Connections: fakeDeviceConnections{
			pending: func(string) (*store.DeviceFlow, error) { return nil, store.ErrNotFound },
		}})

		rr := serveDevice(h, nethttp.MethodGet, "u1")

		assert.Equal(t, nethttp.StatusNotFound, rr.Code)
		assert.JSONEq(t, `{"error":"not_found"}`, rr.Body.String())
	})
}

func TestDeviceConnectCancel(t *testing.T) {
	var cancelled string
	h := testHandlers(&Handlers{Connections: fakeDeviceConnections{
		cancel: func(u string) error { cancelled = u; return nil },
	}})

	rr := serveDevice(h, nethttp.MethodDelete, "u1")

	assert.Equal(t, nethttp.StatusNoContent, rr.Code)
	assert.Equal(t, "u1", cancelled)
}
