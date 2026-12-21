package http

import (
	"context"

	"github.com/mattermost/mattermost/server/public/model"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
)

// fakeConnections completes connects with connect. Load panics.
type fakeConnections struct {
	Connections
	connect func(mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error
}

func (f fakeConnections) CompleteConnect(_ context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error {
	return f.connect(mmUserID, tok, info)
}

// testHandlers fills the dependencies that ServeHTTP always sets and a test leaves out with no-ops.
func testHandlers(h *Handlers) *Handlers {
	if h.LogWarn == nil {
		h.LogWarn = func(string, ...any) {}
	}
	if h.LocaleOf == nil {
		h.LocaleOf = func(string) string { return "" }
	}
	if h.BroadcastFunc == nil {
		h.BroadcastFunc = func(string, map[string]any, *model.WebsocketBroadcast) {}
	}
	return h
}
