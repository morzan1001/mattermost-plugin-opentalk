package http

import (
	"context"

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
