package http

import (
	"errors"
	nethttp "net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
)

func getActive(h *Handlers, query, mmUserID string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(nethttp.MethodGet, "/api/v1/meetings/active"+query, nil)
	if mmUserID != "" {
		req.Header.Set("Mattermost-User-ID", mmUserID)
	}
	rr := httptest.NewRecorder()
	NewRouter(h).ServeHTTP(rr, req)
	return rr
}

func TestMeetingsActive_ReturnsTheRunningMeeting(t *testing.T) {
	var got []string
	h, _ := meetingHandlers(&stubMeetings{t: t, active: func(channelID, userID string) (*meeting.ActiveSnapshot, error) {
		got = []string{channelID, userID}
		return &meeting.ActiveSnapshot{
			ChannelID:  "ch-1",
			RoomID:     "room-1",
			HostUserID: "host-1",
			HostName:   "Alice",
			PostID:     "post-1",
		}, nil
	}})

	rr := getActive(h, "?channel_id=ch-1", "bob-1")

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"meeting":{"channel_id":"ch-1","room_id":"room-1","host_user_id":"host-1",
		"host_name":"Alice","post_id":"post-1"}}`, rr.Body.String())
	assert.Equal(t, []string{"ch-1", "bob-1"}, got)
}

func TestMeetingsActive_NoMeetingIsNull(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, active: func(string, string) (*meeting.ActiveSnapshot, error) {
		return nil, nil
	}})

	rr := getActive(h, "?channel_id=ch-1", "bob-1")

	require.Equal(t, nethttp.StatusOK, rr.Code)
	assert.JSONEq(t, `{"meeting":null}`, rr.Body.String())
}

func TestMeetingsActive_RequiresChannelAndSession(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t})

	rr := getActive(h, "", "bob-1")
	assert.Equal(t, nethttp.StatusBadRequest, rr.Code)
	assert.JSONEq(t, `{"error":"bad_request"}`, rr.Body.String())

	rr = getActive(h, "?channel_id=ch-1", "")
	assert.Equal(t, nethttp.StatusUnauthorized, rr.Code)
	assert.JSONEq(t, `{"error":"unauthorized"}`, rr.Body.String())
}

func TestMeetingsActive_NonMemberIsForbidden(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, active: func(string, string) (*meeting.ActiveSnapshot, error) {
		return nil, meeting.ErrForbidden
	}})

	rr := getActive(h, "?channel_id=ch-1", "carol-1")

	assert.Equal(t, nethttp.StatusForbidden, rr.Code)
	assert.JSONEq(t, `{"error":"forbidden"}`, rr.Body.String())
}

func TestMeetingsActive_StoreFailureIsNotEchoed(t *testing.T) {
	h, logged := meetingHandlers(&stubMeetings{t: t, active: func(string, string) (*meeting.ActiveSnapshot, error) {
		return nil, errors.New("pq: connection to db-7.corp refused")
	}})

	rr := getActive(h, "?channel_id=ch-1", "bob-1")

	assert.Equal(t, nethttp.StatusInternalServerError, rr.Code)
	assert.JSONEq(t, `{"error":"internal_error"}`, rr.Body.String())
	require.Len(t, *logged, 1)
	assert.Contains(t, (*logged)[0], "db-7.corp")
}
