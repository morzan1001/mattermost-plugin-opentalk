// Package connection owns a Mattermost user's link to OpenTalk: the stored OIDC tokens, their
// refresh, and connecting and disconnecting.
package connection

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/mattermost/mattermost/server/public/pluginapi/cluster"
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
	// ErrUserDeactivated means the Mattermost user was deactivated before the sign-in completed.
	ErrUserDeactivated = errors.New("mattermost user is deactivated")
	// ErrConnectSuperseded means a disconnect or another connect changed the stored connection during the sign-in.
	ErrConnectSuperseded = errors.New("OpenTalk connection changed during the sign-in")
)

var (
	errConfigChanged      = errors.New("plugin configuration changed during the sign-in")
	errDeviceFlowReplaced = errors.New("device connect flow was replaced")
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
	// ConfigChanged reports whether the runtime configuration this Manager was built with was replaced.
	ConfigChanged func() bool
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
	return m.completeConnect(ctx, mmUserID, tok, info, nil)
}

type deviceCompletion struct {
	revision []byte
	current  func() (bool, error)
}

func (m *Manager) completeConnect(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo, device *deviceCompletion) error {
	if tok.RefreshToken == "" {
		m.API.LogError("[opentalk] the IdP issued no refresh token; grant the offline_access scope to the plugin's OIDC client", "user", mmUserID)
		return ErrNoRefreshToken
	}
	revision, err := m.connectRevision(mmUserID, device)
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return fmt.Errorf("read connection revision: %w", err)
	}
	prev, err := m.storedRaw(mmUserID)
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return fmt.Errorf("read stored OpenTalk connection: %w", err)
	}
	profile, err := m.verify(ctx, mmUserID, tok, info)
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return err
	}
	if ctx.Err() != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return ctx.Err()
	}
	if !grantsOfflineAccess(tok) {
		m.API.LogWarn("[opentalk] the IdP did not grant offline_access; the connection ends with the user's IdP session",
			"user", mmUserID, "scope", tok.Extra("scope"))
	}

	lock, err := cluster.NewMutex(m.API, store.UserInfoKey(mmUserID))
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return err
	}
	if lockErr := lock.LockWithContext(ctx); lockErr != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("wait for the connection lock: %w", lockErr)
	}
	defer lock.Unlock()

	if completionErr := m.checkCompletion(ctx, mmUserID, device, revision); completionErr != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return completionErr
	}
	saved, err := m.Store.SaveUserInfoCAS(m.EncryptionKey, &store.UserInfo{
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
	}, prev)
	if err != nil {
		m.revokeUnstored(ctx, mmUserID, tok)
		return fmt.Errorf("store OpenTalk connection: %w", err)
	}
	if !saved {
		m.revokeUnstored(ctx, mmUserID, tok)
		return fmt.Errorf("%w: the stored connection changed", ErrConnectSuperseded)
	}
	m.API.LogInfo("[opentalk] connected to OpenTalk", "user", mmUserID, "sub", info.Sub, "opentalk_user", profile.ID)
	m.broadcast(mmUserID, map[string]any{"connected": true, "email": info.Email})
	return nil
}

func (m *Manager) connectRevision(mmUserID string, device *deviceCompletion) ([]byte, error) {
	if device != nil {
		return device.revision, nil
	}
	return m.Store.LoadConnectionRevision(mmUserID)
}

// storedRaw returns the stored record as the CAS precondition; an undecryptable record is replaced.
func (m *Manager) storedRaw(mmUserID string) ([]byte, error) {
	_, raw, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID)
	switch {
	case err == nil, errors.Is(err, store.ErrUndecryptable):
		return raw, nil
	case errors.Is(err, store.ErrNotFound):
		return nil, nil
	default:
		return nil, err
	}
}

func (m *Manager) checkCompletion(ctx context.Context, mmUserID string, device *deviceCompletion, revision []byte) error {
	if m.configChanged() {
		return fmt.Errorf("%w: plugin settings changed", errConfigChanged)
	}
	if device != nil && device.current != nil {
		current, err := device.current()
		if err != nil {
			return fmt.Errorf("check device connect flow: %w", err)
		}
		if !current {
			return errDeviceFlowReplaced
		}
	}
	currentRevision, err := m.Store.LoadConnectionRevision(mmUserID)
	if err != nil {
		return fmt.Errorf("read connection revision: %w", err)
	}
	if !bytes.Equal(currentRevision, revision) {
		return ErrConnectSuperseded
	}
	if err := m.ensureUserActive(mmUserID); err != nil {
		return err
	}
	// Re-checked immediately before storing: a cancel or settings change may land while the lock is acquired.
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if m.configChanged() {
		return fmt.Errorf("%w: plugin settings changed", errConfigChanged)
	}
	return nil
}

func (m *Manager) configChanged() bool {
	return m.ConfigChanged != nil && m.ConfigChanged()
}

// revokeUnstored ends the IdP session of tokens the plugin does not keep, so it does not outlive the attempt.
func (m *Manager) revokeUnstored(ctx context.Context, mmUserID string, tok *oauth2.Token) {
	if tok == nil || tok.RefreshToken == "" {
		return
	}
	if err := m.OIDC.RevokeRefreshToken(context.WithoutCancel(ctx), tok.RefreshToken); err != nil {
		m.API.LogWarn("[opentalk] revoking the refresh token of a refused connect failed", "user", mmUserID, "err", err.Error())
	}
}

// verify ties the sign-in to the Mattermost user and checks that the controller accepts the token.
func (m *Manager) verify(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) (*opentalk.UserProfile, error) {
	if err := m.checkUser(mmUserID, info); err != nil {
		return nil, err
	}
	profile, err := m.OpenTalk.GetMe(ctx, tok.AccessToken)
	if opentalk.KindOf(err) == opentalk.KindTokenRejected {
		m.API.LogError("[opentalk] the OpenTalk controller rejected a token fresh from the IdP; check that the plugin's Keycloak client "+
			"puts the controller's client ID into the token audience and that OIDC Authority matches the controller's issuer",
			"user", mmUserID, "err", err.Error())
		return nil, fmt.Errorf("%w: %w", ErrTokenRejected, err)
	}
	if err != nil {
		return nil, fmt.Errorf("check token with the OpenTalk controller: %w", err)
	}
	if err := m.checkUser(mmUserID, info); err != nil {
		return nil, err
	}
	return profile, nil
}

func (m *Manager) checkUser(mmUserID string, info *oidc.UserInfo) error {
	user, appErr := m.API.GetUser(mmUserID)
	if appErr != nil {
		return fmt.Errorf("load Mattermost user: %w", appErr)
	}
	if user == nil || user.DeleteAt != 0 {
		m.API.LogWarn("[opentalk] refused a connect: the Mattermost user is deactivated", "user", mmUserID)
		return ErrUserDeactivated
	}
	if m.RequireMatchingEmail && !strings.EqualFold(user.Email, info.Email) {
		m.API.LogWarn("[opentalk] refused a connect: the OpenTalk account's email is not the Mattermost user's",
			"user", mmUserID, "sub", info.Sub)
		return ErrIdentityMismatch
	}
	return nil
}

func (m *Manager) ensureUserActive(mmUserID string) error {
	user, appErr := m.API.GetUser(mmUserID)
	if appErr != nil {
		return fmt.Errorf("load Mattermost user: %w", appErr)
	}
	if user == nil || user.DeleteAt != 0 {
		return ErrUserDeactivated
	}
	return nil
}

// grantsOfflineAccess reports false only when the IdP names the granted scopes and offline_access is missing.
func grantsOfflineAccess(tok *oauth2.Token) bool {
	scope, ok := tok.Extra("scope").(string)
	return !ok || slices.Contains(strings.Fields(scope), "offline_access")
}

// Disconnect ends the IdP session of the stored refresh token (best effort) and removes the connection,
// after cancelling a device connect that would bring it back.
func (m *Manager) Disconnect(ctx context.Context, mmUserID string) error {
	if err := m.abortDeviceConnect(mmUserID); err != nil {
		m.API.LogWarn("[opentalk] cancelling a pending device connect failed; continuing with the disconnect",
			"user", mmUserID, "err", err.Error())
	}
	lock, err := cluster.NewMutex(m.API, store.UserInfoKey(mmUserID))
	if err != nil {
		return err
	}
	if err := lock.LockWithContext(ctx); err != nil {
		return fmt.Errorf("wait for the connection lock: %w", err)
	}
	defer lock.Unlock()

	if err := m.Store.BumpConnectionRevision(mmUserID); err != nil {
		return fmt.Errorf("invalidate in-flight connects: %w", err)
	}
	if info, _, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID); err == nil && m.issuedHere(info) {
		if rErr := m.OIDC.RevokeRefreshToken(context.WithoutCancel(ctx), info.RefreshToken); rErr != nil {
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
