// Package connection owns a Mattermost user's link to OpenTalk: the stored OIDC tokens, their
// refresh, and connecting and disconnecting.
package connection

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var (
	ErrNotConnected = errors.New("not connected to OpenTalk")
	// ErrReauthRequired means the stored connection was unusable and has been removed.
	ErrReauthRequired = errors.New("OpenTalk connection expired")
	// ErrTokenRejected means the controller refused even a freshly refreshed token, which points at
	// the Keycloak client setup (controller audience mapper, issuer) rather than at the user.
	ErrTokenRejected = errors.New("OpenTalk controller rejected a fresh access token")
)

const connectedStateEvent = "user_connected_state"

type Manager struct {
	API           plugin.API
	Store         *store.Store
	EncryptionKey []byte
	OIDC          *oidc.Client
}

// Load returns the user's usable connection. A record that no longer decrypts or was issued by
// another IdP or client is removed and reported as ErrReauthRequired.
func (m *Manager) Load(mmUserID string) (*store.UserInfo, error) {
	info, _, err := m.load(mmUserID)
	return info, err
}

func (m *Manager) load(mmUserID string) (*store.UserInfo, []byte, error) {
	info, raw, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		return nil, nil, ErrNotConnected
	case errors.Is(err, store.ErrUndecryptable):
		return nil, nil, m.drop(mmUserID, raw, err)
	case err != nil:
		return nil, nil, err
	case !m.issuedHere(info):
		// Such tokens must never reach the IdP or controller the plugin now talks to.
		return nil, nil, m.drop(mmUserID, raw, fmt.Errorf("tokens were issued by %s to client %s", info.Issuer, info.ClientID))
	}
	return info, raw, nil
}

func (m *Manager) issuedHere(info *store.UserInfo) bool {
	return info.Issuer == m.OIDC.Issuer() && info.ClientID == m.OIDC.ClientID()
}

// drop removes an unusable record unless it changed meanwhile, and tells the user's clients.
func (m *Manager) drop(mmUserID string, raw []byte, cause error) error {
	deleted, err := m.Store.DeleteUserInfoCAS(mmUserID, raw)
	if err != nil {
		return fmt.Errorf("remove unusable OpenTalk connection: %w", err)
	}
	if deleted {
		m.API.LogInfo("[opentalk] removed an unusable OpenTalk connection", "user", mmUserID, "reason", cause.Error())
		m.broadcast(mmUserID, map[string]any{"connected": false})
	}
	return fmt.Errorf("%w: %w", ErrReauthRequired, cause)
}

// CompleteConnect stores the tokens of a finished sign-in, replacing any earlier connection.
func (m *Manager) CompleteConnect(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error {
	err := m.Store.SaveUserInfo(m.EncryptionKey, &store.UserInfo{
		MattermostUserID: mmUserID,
		Issuer:           m.OIDC.Issuer(),
		ClientID:         m.OIDC.ClientID(),
		OpenTalkSub:      info.Sub,
		OpenTalkEmail:    info.Email,
		AccessToken:      tok.AccessToken,
		RefreshToken:     tok.RefreshToken,
		AccessExpiry:     tok.Expiry,
		ConnectedAt:      time.Now().UTC(),
	})
	if err != nil {
		return fmt.Errorf("store OpenTalk connection: %w", err)
	}
	m.broadcast(mmUserID, map[string]any{"connected": true, "email": info.Email})
	return nil
}

// Disconnect ends the IdP session of the stored refresh token (best effort) and removes the connection.
func (m *Manager) Disconnect(ctx context.Context, mmUserID string) error {
	if info, _, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID); err == nil && m.issuedHere(info) {
		if rErr := m.OIDC.RevokeRefreshToken(ctx, info.RefreshToken); rErr != nil {
			m.API.LogWarn("[opentalk] revoking the refresh token failed; its IdP session stays until it expires",
				"user", mmUserID, "err", rErr.Error())
		}
	}
	if err := m.Store.DeleteUserInfo(mmUserID); err != nil {
		return fmt.Errorf("remove OpenTalk connection: %w", err)
	}
	m.broadcast(mmUserID, map[string]any{"connected": false})
	return nil
}

func (m *Manager) broadcast(mmUserID string, payload map[string]any) {
	payload["mm_user_id"] = mmUserID
	m.API.PublishWebSocketEvent(connectedStateEvent, payload, &model.WebsocketBroadcast{UserId: mmUserID})
}
