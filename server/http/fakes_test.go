package http

import (
	"context"

	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
)

// fakeConnections hands every user the same access token, or fails with err. Load panics.
type fakeConnections struct {
	Connections
	token   string
	err     error
	connect func(mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error
}

func (f fakeConnections) WithAccessToken(_ context.Context, _ string, call func(token string) error) error {
	if f.err != nil {
		return f.err
	}
	return call(f.token)
}

func (f fakeConnections) CompleteConnect(_ context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error {
	return f.connect(mmUserID, tok, info)
}
