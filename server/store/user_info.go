package store

import (
	cryptorand "crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
)

type UserInfo struct {
	MattermostUserID string `json:"mm_user_id"`
	// Issuer and ClientID name the OIDC client the tokens were issued to.
	Issuer      string `json:"issuer"`
	ClientID    string `json:"client_id"`
	OpenTalkSub string `json:"sub"`
	// OpenTalkUserID is the controller's id of the account, which differs from the IdP subject.
	OpenTalkUserID string    `json:"opentalk_user_id"`
	OpenTalkEmail  string    `json:"email"`
	AccessToken    string    `json:"access_token"`
	RefreshToken   string    `json:"refresh_token"`
	AccessExpiry   time.Time `json:"access_expiry"`
	ConnectedAt    time.Time `json:"connected_at"`
}

const userInfoKeyPrefix = "user_info_v2_"

func UserInfoKey(mmUserID string) string {
	return hashKey(userInfoKeyPrefix, mmUserID)
}

func encodeUserInfo(encKey []byte, info *UserInfo) ([]byte, error) {
	raw, err := json.Marshal(info) //nolint:gosec // G117: the JSON is only stored encrypted.
	if err != nil {
		return nil, fmt.Errorf("marshal UserInfo: %w", err)
	}
	encrypted, err := crypto.Encrypt(encKey, raw, []byte(UserInfoKey(info.MattermostUserID)))
	if err != nil {
		return nil, fmt.Errorf("encrypt UserInfo: %w", err)
	}
	return encrypted, nil
}

func (s *Store) SaveUserInfo(encKey []byte, info *UserInfo) error {
	encrypted, err := encodeUserInfo(encKey, info)
	if err != nil {
		return err
	}
	return s.Set(UserInfoKey(info.MattermostUserID), encrypted, 0)
}

// SaveUserInfoCAS writes info only if the stored value still equals prev. It returns false when the
// record changed or was deleted meanwhile, so a refresh cannot bring back a disconnected user.
func (s *Store) SaveUserInfoCAS(encKey []byte, info *UserInfo, prev []byte) (bool, error) {
	encrypted, err := encodeUserInfo(encKey, info)
	if err != nil {
		return false, err
	}
	ok, appErr := s.api.KVSetWithOptions(UserInfoKey(info.MattermostUserID), encrypted, model.PluginKVSetOptions{
		Atomic:   true,
		OldValue: prev,
	})
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// LoadUserInfo also returns the stored value as the precondition for the CAS writes. It is
// returned with ErrUndecryptable as well, so the caller can remove that record.
func (s *Store) LoadUserInfo(encKey []byte, mmUserID string) (*UserInfo, []byte, error) {
	key := UserInfoKey(mmUserID)
	encrypted, err := s.Get(key)
	if err != nil {
		return nil, nil, err
	}
	raw, err := crypto.Decrypt(encKey, encrypted, []byte(key))
	if errors.Is(err, crypto.ErrDecrypt) {
		return nil, encrypted, ErrUndecryptable
	}
	if err != nil {
		return nil, nil, fmt.Errorf("decrypt UserInfo: %w", err)
	}
	var info UserInfo
	if err := json.Unmarshal(raw, &info); err != nil {
		return nil, nil, fmt.Errorf("unmarshal UserInfo: %w", err)
	}
	return &info, encrypted, nil
}

const connectionRevisionPrefix = "connection_revision_"

func ConnectionRevisionKey(mmUserID string) string {
	return hashKey(connectionRevisionPrefix, mmUserID)
}

// LoadConnectionRevision returns the user's current revision marker, or nil when no connection was removed yet.
func (s *Store) LoadConnectionRevision(mmUserID string) ([]byte, error) {
	raw, err := s.Get(ConnectionRevisionKey(mmUserID))
	if errors.Is(err, ErrNotFound) {
		return nil, nil
	}
	return raw, err
}

// BumpConnectionRevision invalidates creates that captured an earlier revision, including when no connection was stored.
func (s *Store) BumpConnectionRevision(mmUserID string) error {
	token := make([]byte, 16)
	if _, err := cryptorand.Read(token); err != nil {
		return fmt.Errorf("generate connection revision: %w", err)
	}
	return s.Set(ConnectionRevisionKey(mmUserID), token, 0)
}

func (s *Store) DeleteUserInfo(mmUserID string) error {
	return s.Delete(UserInfoKey(mmUserID))
}

func (s *Store) DeleteUserInfoCAS(mmUserID string, prev []byte) (bool, error) {
	ok, appErr := s.api.KVCompareAndDelete(UserInfoKey(mmUserID), prev)
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// DeleteLegacyUserInfo removes the connections of plugin versions before the v2 records. Nothing
// reads them, but each still holds an offline refresh token under the unchanged encryption key.
func (s *Store) DeleteLegacyUserInfo() (int, error) {
	keys, err := s.keysWithPrefix("user_info_")
	if err != nil {
		return 0, err
	}
	deleted := 0
	for _, k := range keys {
		if strings.HasPrefix(k, userInfoKeyPrefix) {
			continue
		}
		if err := s.Delete(k); err != nil {
			return deleted, err
		}
		deleted++
	}
	return deleted, nil
}
