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

func TestDeviceFlow_RoundTripIsEncrypted(t *testing.T) {
	api := &plugintest.API{}
	s := New(api)
	flow := &DeviceFlow{
		UserCode:                "WDJB-MJHT",
		VerificationURI:         "https://keycloak.example/realms/opentalk/device",
		VerificationURIComplete: "https://keycloak.example/realms/opentalk/device?user_code=WDJB-MJHT",
		ExpiresAt:               time.Now().Add(10 * time.Minute).UTC().Round(time.Second),
		Interval:                5,
	}
	var stored []byte
	api.On("KVSetWithExpiry", DeviceFlowKey("u1"), mock.Anything, int64(615)).
		Run(func(args mock.Arguments) { stored = args.Get(1).([]byte) }).
		Return(nil)

	raw, err := s.SaveDeviceFlow(testKey, "u1", flow, 614*time.Second+time.Millisecond)
	require.NoError(t, err)
	assert.Equal(t, stored, raw, "the stored value is the CAS precondition")
	assert.NotContains(t, string(stored), "WDJB-MJHT", "the user code must be encrypted at rest")

	api.On("KVGet", DeviceFlowKey("u1")).Return(stored, nil)
	got, err := s.LoadDeviceFlow(testKey, "u1")
	require.NoError(t, err)
	assert.Equal(t, flow, got)

	_, err = s.LoadDeviceFlow([]byte("another-key-another-key-another-k"), "u1")
	assert.ErrorIs(t, err, ErrUndecryptable)
}

func TestDeviceFlow_KeysAreHashed(t *testing.T) {
	assert.Regexp(t, `^device_flow_[0-9a-f]{16}$`, DeviceFlowKey("mm-user"))
	assert.Regexp(t, `^device_flow_limit_[0-9a-f]{16}$`, deviceFlowLimitKey("mm-user"))
}

func TestDeleteDeviceFlow(t *testing.T) {
	t.Run("removes the current record", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("KVGet", DeviceFlowKey("u1")).Return([]byte("record"), nil)
		api.On("KVCompareAndDelete", DeviceFlowKey("u1"), []byte("record")).Return(true, nil)

		deleted, err := New(api).DeleteDeviceFlow("u1")
		require.NoError(t, err)
		assert.True(t, deleted)
	})

	t.Run("reports a missing record", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("KVGet", DeviceFlowKey("u1")).Return([]byte(nil), nil)

		deleted, err := New(api).DeleteDeviceFlow("u1")
		require.NoError(t, err)
		assert.False(t, deleted)
	})
}

func TestClaimDeviceFlowStart_IsAnAtomicInsertWithExpiry(t *testing.T) {
	api := &plugintest.API{}
	opts := model.PluginKVSetOptions{Atomic: true, OldValue: nil, ExpireInSeconds: 10}
	api.On("KVSetWithOptions", deviceFlowLimitKey("u1"), []byte{1}, opts).Return(true, nil).Once()
	api.On("KVSetWithOptions", deviceFlowLimitKey("u1"), []byte{1}, opts).Return(false, nil).Once()
	s := New(api)

	claimed, err := s.ClaimDeviceFlowStart("u1", 10*time.Second)
	require.NoError(t, err)
	assert.True(t, claimed)

	claimed, err = s.ClaimDeviceFlowStart("u1", 10*time.Second)
	require.NoError(t, err)
	assert.False(t, claimed, "a second start inside the window must be refused")
	api.AssertExpectations(t)
}
