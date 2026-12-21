// Package connection owns a Mattermost user's link to OpenTalk: the stored OIDC tokens, their
// refresh, and connecting and disconnecting.
package connection

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var (
	ErrNotConnected = errors.New("not connected to OpenTalk")
	// ErrReauthRequired means the stored connection was unusable and has been removed.
	ErrReauthRequired = errors.New("OpenTalk connection expired")
	// ErrTokenRejected means the controller refused a token fresh from the IdP, which points at
	// the Keycloak client setup (controller audience mapper, issuer) rather than at the user.
	ErrTokenRejected = errors.New("OpenTalk controller rejected a fresh access token")
	// ErrNoRefreshToken means the IdP issued no refresh token, so the connection would die with the access token.
	ErrNoRefreshToken = errors.New("identity provider issued no refresh token")
	// ErrIdentityMismatch means the OpenTalk account's email differs from the Mattermost user's.
	ErrIdentityMismatch = errors.New("OpenTalk account belongs to another email address")
)

const connectedStateEvent = "user_connected_state"

type Manager struct {
	API           plugin.API
	Store         *store.Store
	EncryptionKey []byte
	OIDC          *oidc.Client
	OpenTalk      *opentalk.Client
	// RequireMatchingEmail refuses a connect whose OpenTalk email is not the Mattermost user's email.
	RequireMatchingEmail bool
	DeviceFlows          *DeviceFlows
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

// CompleteConnect binds the tokens of a finished sign-in to mmUserID, replacing any earlier connection.
func (m *Manager) CompleteConnect(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error {
	if tok.RefreshToken == "" {
		m.API.LogError("[opentalk] the IdP issued no refresh token; grant the offline_access scope to the plugin's OIDC client", "user", mmUserID)
		return ErrNoRefreshToken
	}
	profile, err := m.verify(mmUserID, tok, info)
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return err
	}
	if !grantsOfflineAccess(tok) {
		m.API.LogWarn("[opentalk] the IdP did not grant offline_access; the connection ends with the user's IdP session",
			"user", mmUserID, "scope", tok.Extra("scope"))
	}

	err = m.Store.SaveUserInfo(m.EncryptionKey, &store.UserInfo{
		MattermostUserID: mmUserID,
		Issuer:           m.OIDC.Issuer(),
		ClientID:         m.OIDC.ClientID(),
		OpenTalkSub:      info.Sub,
		OpenTalkUserID:   profile.ID,
		OpenTalkEmail:    info.Email,
		AccessToken:      tok.AccessToken,
		RefreshToken:     tok.RefreshToken,
		AccessExpiry:     tok.Expiry,
		ConnectedAt:      time.Now().UTC(),
	})
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return fmt.Errorf("store OpenTalk connection: %w", err)
	}
	m.API.LogInfo("[opentalk] connected to OpenTalk", "user", mmUserID, "sub", info.Sub, "opentalk_user", profile.ID)
	m.broadcast(mmUserID, map[string]any{"connected": true, "email": info.Email})
	return nil
}

// revokeUnstored ends the IdP session of tokens the plugin does not keep, so it does not outlive the attempt.
func (m *Manager) revokeUnstored(ctx context.Context, mmUserID string, tok *oauth2.Token) {
	if err := m.OIDC.RevokeRefreshToken(ctx, tok.RefreshToken); err != nil {
		m.API.LogWarn("[opentalk] revoking the refresh token of a refused connect failed", "user", mmUserID, "err", err.Error())
	}
}

// verify ties the sign-in to the Mattermost user and checks that the controller accepts the token.
func (m *Manager) verify(mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) (*opentalk.UserProfile, error) {
	if m.RequireMatchingEmail {
		user, appErr := m.API.GetUser(mmUserID)
		if appErr != nil {
			return nil, fmt.Errorf("load Mattermost user: %w", appErr)
		}
		if !strings.EqualFold(user.Email, info.Email) {
			m.API.LogWarn("[opentalk] refused a connect: the OpenTalk account's email is not the Mattermost user's",
				"user", mmUserID, "sub", info.Sub)
			return nil, ErrIdentityMismatch
		}
	}
	profile, err := m.OpenTalk.GetMe(tok.AccessToken)
	if opentalk.KindOf(err) == opentalk.KindTokenRejected {
		m.API.LogError("[opentalk] the OpenTalk controller rejected a token fresh from the IdP; check that the plugin's Keycloak client "+
			"puts the controller's client ID into the token audience and that OIDC Authority matches the controller's issuer",
			"user", mmUserID, "err", err.Error())
		return nil, fmt.Errorf("%w: %w", ErrTokenRejected, err)
	}
	if err != nil {
		return nil, fmt.Errorf("check token with the OpenTalk controller: %w", err)
	}
	return profile, nil
}

// grantsOfflineAccess reports false only when the IdP names the granted scopes and offline_access is missing.
func grantsOfflineAccess(tok *oauth2.Token) bool {
	scope, ok := tok.Extra("scope").(string)
	return !ok || slices.Contains(strings.Fields(scope), "offline_access")
}

// Disconnect ends the IdP session of the stored refresh token (best effort) and removes the connection,
// after cancelling a device connect that would bring it back.
func (m *Manager) Disconnect(ctx context.Context, mmUserID string) error {
	if err := m.CancelDeviceConnect(mmUserID); err != nil {
		return fmt.Errorf("cancel the pending device connect: %w", err)
	}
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
