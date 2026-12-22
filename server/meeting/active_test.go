package meeting

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
)

func TestActive_ReturnsTheRunningMeetingForAMember(t *testing.T) {
	e := newEnv(t)
	am := e.seed(t, "dm", nil)

	active, err := e.svc.Active("dm", "bob")
	require.NoError(t, err)
	require.NotNil(t, active)

	assert.Equal(t, "dm", active.ChannelID)
	assert.Equal(t, roomID, active.RoomID)
	assert.Equal(t, "host", active.HostUserID)
	assert.Equal(t, "Alice Tester", active.HostName)
	assert.Equal(t, am.PostID, active.PostID)
}

func TestActive_NoMeeting(t *testing.T) {
	e := newEnv(t)

	active, err := e.svc.Active("town", "bob")
	require.NoError(t, err)
	assert.Nil(t, active)
}

func TestActive_NonMemberIsForbidden(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)

	active, err := e.svc.Active("dm", "carol")
	assert.ErrorIs(t, err, ErrForbidden)
	assert.Nil(t, active)
}

func TestActive_RemovesRecordItCannotDecrypt(t *testing.T) {
	e := newEnv(t)
	foreign, err := crypto.Encrypt([]byte("another-key-of-at-least-32-bytes!"), []byte(`{}`), []byte("meeting_town"))
	require.NoError(t, err)
	e.api.kv["meeting_town"] = foreign

	active, err := e.svc.Active("town", "bob")
	require.NoError(t, err)
	assert.Nil(t, active)
	assert.NotContains(t, e.api.kv, "meeting_town")
}

func TestActive_StoreFailure(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	e.api.failKey = "meeting_dm"

	active, err := e.svc.Active("dm", "bob")
	require.Error(t, err)
	assert.Nil(t, active)
}

func TestActive_MissingHostIsAnError(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	delete(e.api.users, "host")

	active, err := e.svc.Active("dm", "bob")
	require.Error(t, err)
	assert.Nil(t, active)
}
