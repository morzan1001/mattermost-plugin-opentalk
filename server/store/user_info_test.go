package store

import (
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var testKey = []byte("0123456789abcdef0123456789abcdef")

func TestUserInfo_RoundTrip(t *testing.T) {
	api := &plugintest.API{}
	s := New(api)

	info := &UserInfo{
		MattermostUserID: "mm-user-id-1",
		Issuer:           "https://keycloak.example/realms/opentalk",
		ClientID:         "mattermost-plugin-opentalk",
		OpenTalkSub:      "kc-sub-xyz",
		OpenTalkEmail:    "alice@example.com",
		AccessToken:      "access-jwt",
		RefreshToken:     "refresh-jwt",
		AccessExpiry:     time.Now().Add(5 * time.Minute).UTC().Round(time.Second),
		ConnectedAt:      time.Now().UTC().Round(time.Second),
	}

	var stored []byte
	api.On("KVSetWithExpiry", UserInfoKey("mm-user-id-1"), mock.Anything, int64(0)).
		Run(func(args mock.Arguments) { stored = args.Get(1).([]byte) }).
		Return(nil)

	require.NoError(t, s.SaveUserInfo(testKey, info))
	assert.NotEmpty(t, stored)
	assert.NotContains(t, string(stored), "refresh-jwt", "tokens must be encrypted at rest")

	api.On("KVGet", UserInfoKey("mm-user-id-1")).Return(stored, nil)

	got, raw, err := s.LoadUserInfo(testKey, "mm-user-id-1")
	require.NoError(t, err)
	assert.Equal(t, stored, raw, "the stored value is the CAS precondition")
	assert.Equal(t, info, got)
}

func TestUserInfo_KeyIsVersioned(t *testing.T) {
	assert.Regexp(t, `^user_info_v2_[0-9a-f]{16}$`, UserInfoKey("mm-user"))
}

func TestUserInfo_LoadMissingReturnsNotFound(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", UserInfoKey("absent")).Return([]byte(nil), nil)

	_, _, err := New(api).LoadUserInfo(testKey, "absent")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestUserInfo_UndecryptableRecordReturnsItsValue(t *testing.T) {
	api := &plugintest.API{}
	s := New(api)
	var stored []byte
	api.On("KVSetWithExpiry", UserInfoKey("u1"), mock.Anything, int64(0)).
		Run(func(args mock.Arguments) { stored = args.Get(1).([]byte) }).Return(nil)
	require.NoError(t, s.SaveUserInfo(testKey, &UserInfo{MattermostUserID: "u1"}))
	api.On("KVGet", UserInfoKey("u1")).Return(stored, nil)

	_, raw, err := s.LoadUserInfo([]byte("a-regenerated-key-a-regenerated-key"), "u1")
	assert.ErrorIs(t, err, ErrUndecryptable)
	assert.Equal(t, stored, raw)
}

func TestUserInfo_CiphertextIsBoundToItsUser(t *testing.T) {
	api := &plugintest.API{}
	s := New(api)

	var victimRecord []byte
	api.On("KVSetWithExpiry", UserInfoKey("victim"), mock.Anything, int64(0)).
		Run(func(args mock.Arguments) { victimRecord = args.Get(1).([]byte) }).
		Return(nil)
	require.NoError(t, s.SaveUserInfo(testKey, &UserInfo{MattermostUserID: "victim", RefreshToken: "victim-rt"}))

	api.On("KVGet", UserInfoKey("attacker")).Return(victimRecord, nil)
	_, _, err := s.LoadUserInfo(testKey, "attacker")
	assert.ErrorIs(t, err, ErrUndecryptable, "a record copied onto another user's key must not decrypt")
}

func TestUserInfo_SaveCASUsesThePreviousValue(t *testing.T) {
	api := &plugintest.API{}
	prev := []byte("previous-ciphertext")
	api.On("KVSetWithOptions", UserInfoKey("u1"), mock.Anything, mock.MatchedBy(func(o model.PluginKVSetOptions) bool {
		return o.Atomic && string(o.OldValue) == string(prev) && o.ExpireInSeconds == 0
	})).Return(false, (*model.AppError)(nil))

	ok, err := New(api).SaveUserInfoCAS(testKey, &UserInfo{MattermostUserID: "u1"}, prev)
	require.NoError(t, err)
	assert.False(t, ok)
}

func TestUserInfo_Delete(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVDelete", UserInfoKey("mm-user")).Return(nil)
	api.On("KVCompareAndDelete", UserInfoKey("mm-user"), []byte("prev")).Return(true, (*model.AppError)(nil))

	s := New(api)
	require.NoError(t, s.DeleteUserInfo("mm-user"))
	ok, err := s.DeleteUserInfoCAS("mm-user", []byte("prev"))
	require.NoError(t, err)
	assert.True(t, ok)
	api.AssertExpectations(t)
}

func TestConnectionRevision_MissingIsNil(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", ConnectionRevisionKey("u1")).Return([]byte(nil), nil)

	rev, err := New(api).LoadConnectionRevision("u1")
	require.NoError(t, err)
	assert.Nil(t, rev)
}

func TestConnectionRevision_BumpsToNewValues(t *testing.T) {
	api := &plugintest.API{}
	s := New(api)
	var stored [][]byte
	api.On("KVSetWithExpiry", ConnectionRevisionKey("u1"), mock.Anything, int64(0)).
		Run(func(args mock.Arguments) { stored = append(stored, args.Get(1).([]byte)) }).Return(nil)

	require.NoError(t, s.BumpConnectionRevision("u1"))
	require.NoError(t, s.BumpConnectionRevision("u1"))
	require.Len(t, stored, 2)
	assert.NotEmpty(t, stored[0])
	assert.NotEqual(t, stored[0], stored[1])

	api.On("KVGet", ConnectionRevisionKey("u1")).Return(stored[1], nil)
	rev, err := s.LoadConnectionRevision("u1")
	require.NoError(t, err)
	assert.Equal(t, stored[1], rev)
}

func TestDeleteLegacyUserInfo_RemovesOnlyRecordsBeforeV2(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVList", 0, 200).Return([]string{"user_info_0123456789abcdef", UserInfoKey("u1"), ConnectionRevisionKey("u1"), "meeting_ch-1", "user_info_fedcba9876543210"}, nil)
	api.On("KVDelete", "user_info_0123456789abcdef").Return(nil).Once()
	api.On("KVDelete", "user_info_fedcba9876543210").Return(nil).Once()

	deleted, err := New(api).DeleteLegacyUserInfo()
	require.NoError(t, err)

	assert.Equal(t, 2, deleted)
	api.AssertExpectations(t)
}
