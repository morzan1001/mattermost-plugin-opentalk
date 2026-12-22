package connection

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/mattermost/mattermost/server/public/pluginapi/cluster"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const (
	// Refresh this long before expiry, so a token does not lapse between the check and the controller's introspection.
	expiryLeeway = 30 * time.Second
	// Bounds waiting for another node's refresh; the IdP client bounds the refresh itself.
	refreshTimeout = 30 * time.Second
)

// WithAccessToken calls call with the user's access token. When the controller rejects the token,
// it refreshes once and retries: the controller caches a rejection per token for five minutes, so
// retrying the same token cannot succeed.
func (m *Manager) WithAccessToken(ctx context.Context, mmUserID string, call func(token string) error) error {
	token, err := m.accessToken(ctx, mmUserID, "")
	if err != nil {
		return err
	}
	err = call(token)
	if opentalk.KindOf(err) != opentalk.KindTokenRejected {
		return err
	}
	token, err = m.accessToken(ctx, mmUserID, token)
	if err != nil {
		return err
	}
	err = call(token)
	if opentalk.KindOf(err) == opentalk.KindTokenRejected {
		m.API.LogError("[opentalk] the OpenTalk controller rejected a token fresh from the IdP; check that the plugin's Keycloak client "+
			"puts the controller's client ID into the token audience and that OIDC Authority matches the controller's issuer",
			"user", mmUserID, "err", err.Error())
		return fmt.Errorf("%w: %w", ErrTokenRejected, err)
	}
	return err
}

// accessToken returns a valid access token other than rejected.
func (m *Manager) accessToken(ctx context.Context, mmUserID, rejected string) (string, error) {
	info, _, err := m.load(mmUserID)
	if err != nil {
		return "", err
	}
	if usable(info, rejected) {
		return info.AccessToken, nil
	}

	ctx, cancel := context.WithTimeout(ctx, refreshTimeout)
	defer cancel()
	// Cluster-wide, because the IdP may rotate the refresh token: two nodes refreshing with the
	// same one would leave one of them, or with reuse detection both, holding a revoked token.
	lock, err := cluster.NewMutex(m.API, store.UserInfoKey(mmUserID))
	if err != nil {
		return "", err
	}
	if err = lock.LockWithContext(ctx); err != nil {
		return "", fmt.Errorf("%w: wait for a token refresh: %w", oidc.ErrUnavailable, err)
	}
	defer lock.Unlock()

	info, raw, err := m.load(mmUserID)
	if err != nil {
		return "", err
	}
	if usable(info, rejected) {
		return info.AccessToken, nil
	}

	// Not cancelled with the request: once the IdP has rotated the refresh token, only a completed
	// save keeps the connection alive. The IdP client bounds each call on its own.
	tok, err := m.OIDC.Refresh(context.WithoutCancel(ctx), info.RefreshToken)
	if errors.Is(err, oidc.ErrInvalidGrant) {
		return "", m.drop(mmUserID, raw, err)
	}
	if errors.Is(err, oidc.ErrRejected) {
		m.API.LogError("[opentalk] the IdP rejected a token refresh; check the OIDC client ID and secret", "user", mmUserID, "err", err.Error())
	}
	if err != nil {
		return "", err
	}

	refreshed := *info
	refreshed.AccessToken = tok.AccessToken
	refreshed.RefreshToken = tok.RefreshToken
	refreshed.AccessExpiry = tok.Expiry
	saved, err := m.Store.SaveUserInfoCAS(m.EncryptionKey, &refreshed, raw)
	if err != nil {
		m.API.LogError("[opentalk] storing refreshed OpenTalk tokens failed", "user", mmUserID,
			"refresh_token_rotated", tok.RefreshToken != info.RefreshToken, "err", err.Error())
		m.revokeUnlessStored(ctx, mmUserID, tok.RefreshToken)
		return "", fmt.Errorf("store refreshed tokens: %w", err)
	}
	if !saved {
		current, err := m.Load(mmUserID)
		if err != nil {
			m.revokeRotated(ctx, mmUserID, tok.RefreshToken)
			return "", err
		}
		if current.RefreshToken != tok.RefreshToken {
			m.revokeRotated(ctx, mmUserID, tok.RefreshToken)
		}
		return current.AccessToken, nil
	}
	return refreshed.AccessToken, nil
}

func (m *Manager) revokeUnlessStored(ctx context.Context, mmUserID, refreshToken string) {
	info, _, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID)
	if err == nil && info.RefreshToken == refreshToken {
		return
	}
	m.revokeRotated(ctx, mmUserID, refreshToken)
}

func (m *Manager) revokeRotated(ctx context.Context, mmUserID, refreshToken string) {
	if err := m.OIDC.RevokeRefreshToken(context.WithoutCancel(ctx), refreshToken); err != nil {
		m.API.LogError("[opentalk] revoking a rotated refresh token that could not be stored failed",
			"user", mmUserID, "err", err.Error())
		return
	}
	m.API.LogInfo("[opentalk] revoked a rotated refresh token that could not be stored", "user", mmUserID)
}

func usable(info *store.UserInfo, rejected string) bool {
	return info.AccessToken != rejected && time.Now().Add(expiryLeeway).Before(info.AccessExpiry)
}
