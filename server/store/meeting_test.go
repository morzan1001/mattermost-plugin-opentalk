package store

import (
	"fmt"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var testEncKey = []byte("0123456789abcdef0123456789abcdef")

// createMeeting stores am through CreateActiveMeetingAtomic and returns the value it wrote.
func createMeeting(t *testing.T, api *plugintest.API, am *ActiveMeeting) []byte {
	t.Helper()
	var written []byte
	api.On("KVSetWithOptions", meetingKey(am.ChannelID), mock.AnythingOfType("[]uint8"),
		model.PluginKVSetOptions{Atomic: true}).
		Run(func(args mock.Arguments) { written = args.Get(1).([]byte) }).
		Return(true, (*model.AppError)(nil)).Once()
	require.NoError(t, New(api).CreateActiveMeetingAtomic(testEncKey, am))
	return written
}

func TestActiveMeeting_RoundTrip(t *testing.T) {
	api := &plugintest.API{}
	am := &ActiveMeeting{
		ChannelID:             "ch-1",
		EventID:               "event-1",
		RoomID:                "room-1",
		HostUserID:            "host-uid",
		PostID:                "post-1",
		CreatedAt:             time.Date(2026, 5, 5, 18, 0, 0, 0, time.UTC),
		LastHeartbeat:         time.Date(2026, 5, 5, 18, 1, 0, 0, time.UTC),
		RungAt:                time.Date(2026, 5, 5, 18, 0, 0, 0, time.UTC),
		Joiners:               []string{"u2"},
		Dismissed:             []string{"u3"},
		DialInNumber:          "+49 30 555 1234",
		DialInID:              "1234567890",
		DialInPIN:             "4242",
		HostHeartbeatReceived: true,
	}
	written := createMeeting(t, api, am)

	api.On("KVGet", "meeting_ch-1").Return(written, nil)
	got, raw, err := New(api).LoadActiveMeetingRaw(testEncKey, "ch-1")
	require.NoError(t, err)
	assert.Equal(t, am, got, "every field must round-trip through encryption + JSON")
	assert.Equal(t, written, raw)
	assert.NotContains(t, string(written), am.RoomID,
		"room_id grants guest access and must not be readable in plaintext from KV")
}

func TestActiveMeeting_LoadMissingReturnsNotFound(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", meetingKey("ch-x")).Return([]byte(nil), nil)

	_, err := New(api).LoadActiveMeeting(testEncKey, "ch-x")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestActiveMeeting_UndecryptableRecordReturnsItsValue(t *testing.T) {
	api := &plugintest.API{}
	written := createMeeting(t, api, &ActiveMeeting{ChannelID: "ch-1"})
	api.On("KVGet", "meeting_ch-1").Return(written, nil)

	_, raw, err := New(api).LoadActiveMeetingRaw([]byte("a-regenerated-key-a-regenerated-key"), "ch-1")
	assert.ErrorIs(t, err, ErrUndecryptable)
	assert.Equal(t, written, raw, "the caller needs the value to remove the record")
}

func TestActiveMeeting_PlaintextIsNotAccepted(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", "meeting_ch-1").Return([]byte(`{"channel_id":"ch-1","room_id":"room-1"}`), nil)

	_, err := New(api).LoadActiveMeeting(testEncKey, "ch-1")
	assert.ErrorIs(t, err, ErrUndecryptable)
}

func TestActiveMeeting_CiphertextIsBoundToItsChannel(t *testing.T) {
	api := &plugintest.API{}
	written := createMeeting(t, api, &ActiveMeeting{ChannelID: "ch-1"})
	api.On("KVGet", "meeting_ch-2").Return(written, nil)

	_, err := New(api).LoadActiveMeeting(testEncKey, "ch-2")
	assert.ErrorIs(t, err, ErrUndecryptable)
}

func TestActiveMeeting_DeleteCASUsesThePreviousValue(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVCompareAndDelete", "meeting_ch-1", []byte("prev")).Return(false, (*model.AppError)(nil))

	deleted, err := New(api).DeleteActiveMeetingCAS("ch-1", []byte("prev"))
	require.NoError(t, err)
	assert.False(t, deleted)
}

// KVList pages shift when a key is deleted, so every page is read before a record is removed.
func TestListActiveMeetings_ListsEveryPageBeforeRemovingUndecryptableRecords(t *testing.T) {
	api := &plugintest.API{}
	keys := make([]string, 0, 200)
	for i := range 200 {
		keys = append(keys, fmt.Sprintf("other_%d", i))
	}
	live := createMeeting(t, api, &ActiveMeeting{ChannelID: "live", RoomID: "room-live"})
	api.On("KVList", 0, 200).Return(append([]string{"meeting_stale"}, keys[:199]...), nil).Once()
	api.On("KVList", 1, 200).Return([]string{keys[199], "meeting_live"}, nil).Once()
	api.On("KVGet", "meeting_stale").Return([]byte("written-under-another-key"), nil)
	api.On("KVGet", "meeting_live").Return(live, nil)
	api.On("KVCompareAndDelete", "meeting_stale", []byte("written-under-another-key")).Return(true, (*model.AppError)(nil)).Once()
	api.On("LogWarn", mock.Anything, "key", "meeting_stale").Return()

	got, err := New(api).ListActiveMeetings(testEncKey)
	require.NoError(t, err)

	require.Len(t, got, 1)
	assert.Equal(t, "room-live", got[0].RoomID)
	api.AssertExpectations(t)
}
