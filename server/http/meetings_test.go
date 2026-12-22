package http

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	nethttp "net/http"
	"net/http/httptest"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// stubMeetings answers with its funcs; a call without one fails the test.
type stubMeetings struct {
	t         *testing.T
	create    func(channelID, hostID, deviceSecret string) (*meeting.Started, error)
	join      func(channelID, roomID, userID, deviceSecret string) (string, error)
	endByHost func(channelID, roomID, userID string) (*model.Post, error)
	dismiss   func(channelID, roomID, userID string, reason meeting.DismissReason) (meeting.Dismissal, *model.Post, error)
	heartbeat func(channelID, roomID, userID string) error
	card      func(channelID, postID, userID string) *model.Post
	active    func(channelID, userID string) (*meeting.ActiveSnapshot, error)
}

func (s *stubMeetings) Create(_ context.Context, channelID, hostID, deviceSecret string) (*meeting.Started, error) {
	require.NotNil(s.t, s.create, "unexpected Create")
	return s.create(channelID, hostID, deviceSecret)
}

func (s *stubMeetings) Join(_ context.Context, channelID, roomID, userID, deviceSecret string) (string, error) {
	require.NotNil(s.t, s.join, "unexpected Join")
	return s.join(channelID, roomID, userID, deviceSecret)
}

func (s *stubMeetings) EndByHost(_ context.Context, channelID, roomID, userID string) (*model.Post, error) {
	require.NotNil(s.t, s.endByHost, "unexpected EndByHost")
	return s.endByHost(channelID, roomID, userID)
}

func (s *stubMeetings) Dismiss(_ context.Context, channelID, roomID, userID string, reason meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
	require.NotNil(s.t, s.dismiss, "unexpected Dismiss")
	return s.dismiss(channelID, roomID, userID, reason)
}

func (s *stubMeetings) Heartbeat(channelID, roomID, userID string) error {
	require.NotNil(s.t, s.heartbeat, "unexpected Heartbeat")
	return s.heartbeat(channelID, roomID, userID)
}

func (s *stubMeetings) Card(channelID, postID, userID string) *model.Post {
	require.NotNil(s.t, s.card, "unexpected Card")
	return s.card(channelID, postID, userID)
}

func (s *stubMeetings) Active(channelID, userID string) (*meeting.ActiveSnapshot, error) {
	require.NotNil(s.t, s.active, "unexpected Active")
	return s.active(channelID, userID)
}

func meetingHandlers(m *stubMeetings) (*Handlers, *[]string) {
	var logged []string
	return testHandlers(&Handlers{
		Meetings: m,
		LogWarn: func(msg string, args ...any) {
			logged = append(logged, fmt.Sprint(append([]any{msg}, args...)...))
		},
	}), &logged
}

func serve(h *Handlers, path, mmUserID string, body any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(nethttp.MethodPost, path, bytes.NewReader(raw))
	if mmUserID != "" {
		req.Header.Set("Mattermost-User-ID", mmUserID)
	}
	rr := httptest.NewRecorder()
	NewRouter(h).ServeHTTP(rr, req)
	return rr
}

var createBody = map[string]string{"channel_id": "ch-1", "device_secret": "dev-secret-0123456789"}

func TestMeetingsCreate_StartsTheHost(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, create: func(channelID, hostID, deviceSecret string) (*meeting.Started, error) {
		assert.Equal(t, "ch-1", channelID)
		assert.Equal(t, "host-1", hostID)
		assert.Equal(t, "dev-secret-0123456789", deviceSecret)
		return &meeting.Started{
			Meeting:      &store.ActiveMeeting{RoomID: "room-1", PostID: "post-1"},
			WebSocketURL: "wss://controller.example/v1/signaling/tok",
		}, nil
	}})

	rr := serve(h, "/api/v1/meetings", "host-1", createBody)

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"room_id":"room-1","post_id":"post-1","websocket_url":"wss://controller.example/v1/signaling/tok"}`, rr.Body.String())
}

func TestMeetingsCreate_RunningMeetingIsAConflict(t *testing.T) {
	h, logged := meetingHandlers(&stubMeetings{t: t, create: func(string, string, string) (*meeting.Started, error) {
		return &meeting.Started{Meeting: &store.ActiveMeeting{RoomID: "room-running", PostID: "post-running", HostUserID: "other"}},
			store.ErrMeetingAlreadyActive
	}})

	rr := serve(h, "/api/v1/meetings", "host-1", createBody)

	require.Equal(t, nethttp.StatusConflict, rr.Code)
	assert.JSONEq(t, `{"error":"meeting_active","room_id":"room-running",
		"post_id":"post-running","host_user_id":"other"}`, rr.Body.String())
	assert.Empty(t, *logged)
}

func TestMeetingRoutes_AnswerBadRequestsWithACode(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t})
	for path, body := range map[string]any{
		"/api/v1/meetings":                     map[string]string{"channel_id": "ch-1"},
		"/api/v1/meetings/room-1/join":         map[string]string{"device_secret": "dev-secret-0123456789"},
		"/api/v1/meetings/end":                 map[string]string{},
		"/api/v1/meetings/dismiss":             map[string]string{"channel_id": "ch-1"},
		"/api/v1/meetings/heartbeat":           map[string]string{"channel_id": "ch-1"},
		"/api/v1/meetings/post-action/end":     model.PostActionIntegrationRequest{Context: map[string]any{"channel_id": "ch-1"}},
		"/api/v1/meetings/post-action/dismiss": "not an object",
	} {
		rr := serve(h, path, "u1", body)
		assert.Equal(t, nethttp.StatusBadRequest, rr.Code, path)
		assert.JSONEq(t, `{"error":"bad_request"}`, rr.Body.String(), path)
	}
}

func TestMeetingsCreate_MapsFailuresToContractCodes(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{meeting.ErrForbidden, nethttp.StatusForbidden, "forbidden"},
		{connection.ErrNotConnected, nethttp.StatusUnauthorized, "reauth_required"},
		{fmt.Errorf("%w: invalid_grant", connection.ErrReauthRequired), nethttp.StatusUnauthorized, "reauth_required"},
		{fmt.Errorf("%w: audience", connection.ErrTokenRejected), nethttp.StatusBadGateway, "opentalk_token_rejected"},
		{fmt.Errorf("%w: timeout", oidc.ErrUnavailable), nethttp.StatusServiceUnavailable, "opentalk_unavailable"},
		{fmt.Errorf("%w: unauthorized_client", oidc.ErrRejected), nethttp.StatusBadGateway, "opentalk_error"},
		{&opentalk.APIError{Status: nethttp.StatusBadGateway}, nethttp.StatusServiceUnavailable, "opentalk_unavailable"},
		{&opentalk.APIError{Status: nethttp.StatusConflict, Code: "conflict", Body: "internal host db-7.corp"}, nethttp.StatusBadGateway, "opentalk_error"},
		{&opentalk.APIError{Status: nethttp.StatusForbidden, Code: "feature_disabled", Body: `{"code":"feature_disabled"}`}, nethttp.StatusForbidden, "guests_not_allowed"},
		{errors.New("pq: connection to db-7.corp refused"), nethttp.StatusInternalServerError, "internal_error"},
	}
	for _, tc := range cases {
		t.Run(tc.code+"/"+tc.err.Error(), func(t *testing.T) {
			h, logged := meetingHandlers(&stubMeetings{t: t, create: func(string, string, string) (*meeting.Started, error) {
				return nil, tc.err
			}})

			rr := serve(h, "/api/v1/meetings", "host-1", createBody)

			assert.Equal(t, tc.status, rr.Code)
			assert.JSONEq(t, `{"error":"`+tc.code+`"}`, rr.Body.String())
			assert.NotContains(t, rr.Body.String(), "db-7.corp")
			if tc.err != meeting.ErrForbidden {
				require.Len(t, *logged, 1, "the cause reaches the server log only")
				assert.Contains(t, (*logged)[0], tc.err.Error())
			}
		})
	}
}

var joinBody = map[string]string{"channel_id": "ch-1", "device_secret": "dev-secret-0123456789"}

func TestMeetingsJoin_ReturnsTheStart(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, join: func(channelID, roomID, userID, deviceSecret string) (string, error) {
		assert.Equal(t, []string{"ch-1", "room-1", "u1", "dev-secret-0123456789"}, []string{channelID, roomID, userID, deviceSecret})
		return "wss://controller.example/v1/signaling/tok", nil
	}})

	rr := serve(h, "/api/v1/meetings/room-1/join", "u1", joinBody)

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"websocket_url":"wss://controller.example/v1/signaling/tok"}`, rr.Body.String())
}

func TestMeetingsJoin_MapsFailuresToContractCodes(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{meeting.ErrForbidden, nethttp.StatusForbidden, "forbidden"},
		{meeting.ErrNoMeeting, nethttp.StatusNotFound, "not_found"},
		{connection.ErrNotConnected, nethttp.StatusUnauthorized, "reauth_required"},
		{connection.ErrReauthRequired, nethttp.StatusUnauthorized, "reauth_required"},
		{startRefusal(nethttp.StatusUnauthorized, ""), nethttp.StatusNotFound, "not_found"},
		{startRefusal(nethttp.StatusForbidden, ""), nethttp.StatusNotFound, "not_found"},
		{startRefusal(nethttp.StatusNotFound, "not_found"), nethttp.StatusNotFound, "not_found"},
		{startRefusal(nethttp.StatusForbidden, "banned"), nethttp.StatusForbidden, "banned"},
		{startRefusal(nethttp.StatusUnauthorized, "wrong_room_password"), nethttp.StatusForbidden, "forbidden"},
		{startRefusal(nethttp.StatusInternalServerError, ""), nethttp.StatusBadGateway, "opentalk_error"},
	}
	for _, tc := range cases {
		t.Run(tc.code+"/"+tc.err.Error(), func(t *testing.T) {
			h, _ := meetingHandlers(&stubMeetings{t: t, join: func(string, string, string, string) (string, error) {
				return "", tc.err
			}})

			rr := serve(h, "/api/v1/meetings/room-1/join", "u1", joinBody)

			assert.Equal(t, tc.status, rr.Code)
			assert.JSONEq(t, `{"error":"`+tc.code+`"}`, rr.Body.String())
		})
	}
}

// startRefusal is a /start answer as the controller sends it: JSON with code, or an empty body.
func startRefusal(status int, code string) error {
	apiErr := &opentalk.APIError{Method: "POST", Path: "/v1/rooms/room-1/start", Status: status, Code: code}
	if code != "" {
		apiErr.Body = `{"code":"` + code + `"}`
	}
	return apiErr
}

// notTold is how EndByHost reports a meeting that ended in Mattermost but not in OpenTalk.
func notTold(cause error) error {
	return fmt.Errorf("%w: %w", meeting.ErrEventNotDeleted, cause)
}

func TestMeetingsEnd(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		status int
		body   string
	}{
		{"ended", nil, nethttp.StatusNoContent, ""},
		{"no meeting", meeting.ErrNoMeeting, nethttp.StatusNotFound, `{"error":"not_found"}`},
		{"not the host", meeting.ErrNotHost, nethttp.StatusForbidden, `{"error":"forbidden"}`},
		{"not a member", meeting.ErrForbidden, nethttp.StatusForbidden, `{"error":"forbidden"}`},
		{"OpenTalk unreachable", notTold(&opentalk.APIError{Status: nethttp.StatusServiceUnavailable}), nethttp.StatusBadGateway, `{"error":"opentalk_unavailable"}`},
		{"OpenTalk refused", notTold(&opentalk.APIError{Status: nethttp.StatusInternalServerError}), nethttp.StatusBadGateway, `{"error":"opentalk_error"}`},
		{"host not connected", notTold(connection.ErrNotConnected), nethttp.StatusBadGateway, `{"error":"opentalk_error"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := meetingHandlers(&stubMeetings{t: t, endByHost: func(channelID, roomID, userID string) (*model.Post, error) {
				assert.Equal(t, []string{"ch-1", "", "u1"}, []string{channelID, roomID, userID})
				return nil, tc.err
			}})

			rr := serve(h, "/api/v1/meetings/end", "u1", map[string]string{"channel_id": "ch-1"})

			assert.Equal(t, tc.status, rr.Code)
			if tc.body != "" {
				assert.JSONEq(t, tc.body, rr.Body.String())
			}
		})
	}
}

func TestMeetingsEnd_StoreFailureIsNotEchoed(t *testing.T) {
	h, logged := meetingHandlers(&stubMeetings{t: t, endByHost: func(string, string, string) (*model.Post, error) {
		return nil, errors.New("pq: connection to db-7.corp refused")
	}})

	rr := serve(h, "/api/v1/meetings/end", "u1", map[string]string{"channel_id": "ch-1"})

	assert.Equal(t, nethttp.StatusInternalServerError, rr.Code)
	assert.JSONEq(t, `{"error":"internal_error"}`, rr.Body.String())
	require.Len(t, *logged, 1)
	assert.Contains(t, (*logged)[0], "db-7.corp")
}

func postAction(channelID, roomID, postID string) model.PostActionIntegrationRequest {
	return model.PostActionIntegrationRequest{
		PostId:  postID,
		Context: map[string]any{"channel_id": channelID, "room_id": roomID},
	}
}

func decodePostAction(t *testing.T, rr *httptest.ResponseRecorder) model.PostActionIntegrationResponse {
	t.Helper()
	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	var resp model.PostActionIntegrationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &resp))
	return resp
}

func TestMeetingsPostActionEnd_EndsTheCardsMeeting(t *testing.T) {
	ended := &model.Post{Id: "post-1", Props: model.StringInterface{"status": "ENDED"}}
	h, _ := meetingHandlers(&stubMeetings{t: t, endByHost: func(channelID, roomID, userID string) (*model.Post, error) {
		assert.Equal(t, []string{"ch-1", "room-1", "host"}, []string{channelID, roomID, userID},
			"the card's room decides, so a stale card cannot end a newer meeting")
		return ended, nil
	}})

	resp := decodePostAction(t, serve(h, "/api/v1/meetings/post-action/end", "host", postAction("ch-1", "room-1", "post-1")))

	require.NotNil(t, resp.Update)
	assert.Equal(t, "ENDED", resp.Update.GetProp("status"))
}

func TestMeetingsPostActionEnd_Replies(t *testing.T) {
	cases := []struct {
		name string
		err  error
		text string
	}{
		{"not the host", meeting.ErrNotHost, "Only the host can end this call."},
		{"card not updated", nil, "Call ended."},
		{"OpenTalk not told", notTold(errors.New("timeout")), "The call has ended in Mattermost, but ending it in OpenTalk failed: " +
			"anyone still in the OpenTalk room stays connected."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := meetingHandlers(&stubMeetings{t: t, endByHost: func(string, string, string) (*model.Post, error) { return nil, tc.err }})

			resp := decodePostAction(t, serve(h, "/api/v1/meetings/post-action/end", "u1", postAction("ch-1", "room-1", "post-1")))

			assert.Nil(t, resp.Update)
			assert.Equal(t, tc.text, resp.EphemeralText)
		})
	}
}

// A stale card is refreshed only from a meeting card the caller can read, never from any post id they send.
func TestMeetingsPostAction_StaleCardsComeFromTheCardLookup(t *testing.T) {
	current := &model.Post{Id: "post-1", Props: model.StringInterface{"status": "ENDED"}}
	for _, path := range []string{"/api/v1/meetings/post-action/end", "/api/v1/meetings/post-action/dismiss"} {
		t.Run(path, func(t *testing.T) {
			var asked []string
			h, _ := meetingHandlers(&stubMeetings{
				t:         t,
				endByHost: func(string, string, string) (*model.Post, error) { return nil, meeting.ErrNoMeeting },
				dismiss: func(string, string, string, meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
					return meeting.NothingToDecline, nil, nil
				},
				card: func(channelID, postID, userID string) *model.Post {
					asked = []string{channelID, postID, userID}
					return current
				},
			})

			resp := decodePostAction(t, serve(h, path, "u1", postAction("ch-1", "room-1", "post-1")))

			assert.Equal(t, []string{"ch-1", "post-1", "u1"}, asked)
			assert.Equal(t, current.Id, resp.Update.Id)
			assert.Equal(t, "This call is no longer active.", resp.EphemeralText)
		})
	}
}

func TestMeetingsPostActionEnd_RejectsNonMembers(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, endByHost: func(string, string, string) (*model.Post, error) {
		return nil, meeting.ErrForbidden
	}})

	rr := serve(h, "/api/v1/meetings/post-action/end", "outsider", postAction("ch-1", "room-1", "post-1"))

	assert.Equal(t, nethttp.StatusForbidden, rr.Code)
	assert.JSONEq(t, `{"error":"forbidden"}`, rr.Body.String())
}

func TestMeetingsPostAction_RequiresChannelAndRoom(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t})
	for _, path := range []string{"/api/v1/meetings/post-action/end", "/api/v1/meetings/post-action/dismiss"} {
		rr := serve(h, path, "u1", model.PostActionIntegrationRequest{Context: map[string]any{"channel_id": "ch-1"}})
		assert.Equal(t, nethttp.StatusBadRequest, rr.Code, path)
	}
}

func TestMeetingsPostActionEnd_KeepsTheCardWhenOpenTalkWasNotTold(t *testing.T) {
	ended := &model.Post{Id: "post-1", Props: model.StringInterface{"status": "ENDED"}}
	h, _ := meetingHandlers(&stubMeetings{t: t, endByHost: func(string, string, string) (*model.Post, error) {
		return ended, notTold(errors.New("timeout"))
	}})

	resp := decodePostAction(t, serve(h, "/api/v1/meetings/post-action/end", "host", postAction("ch-1", "room-1", "post-1")))

	require.NotNil(t, resp.Update)
	assert.Equal(t, "ENDED", resp.Update.GetProp("status"))
	assert.Contains(t, resp.EphemeralText, "anyone still in the OpenTalk room stays connected")
}

func TestMeetingsPostActionDismiss(t *testing.T) {
	missed := &model.Post{Id: "post-1", Props: model.StringInterface{"status": "MISSED"}}
	cases := []struct {
		name    string
		outcome meeting.Dismissal
		card    *model.Post
		text    string
	}{
		{"declined", meeting.Declined, nil, "Call declined."},
		{"missed", meeting.Missed, missed, ""},
		{"host", meeting.HostDeclined, nil, "You are the host of this call."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := meetingHandlers(&stubMeetings{t: t, dismiss: func(channelID, roomID, userID string, reason meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
				assert.Equal(t, []string{"ch-1", "room-1", "u1"}, []string{channelID, roomID, userID})
				assert.Equal(t, meeting.DismissDeclined, reason)
				return tc.outcome, tc.card, nil
			}})

			resp := decodePostAction(t, serve(h, "/api/v1/meetings/post-action/dismiss", "u1", postAction("ch-1", "room-1", "post-1")))

			assert.Equal(t, tc.text, resp.EphemeralText)
			if tc.card != nil {
				assert.Equal(t, "MISSED", resp.Update.GetProp("status"))
			}
		})
	}
}

func TestMeetingsPostAction_RepliesInTheUsersLanguage(t *testing.T) {
	cases := []struct {
		path string
		m    *stubMeetings
		text string
	}{
		{"/api/v1/meetings/post-action/end", &stubMeetings{
			endByHost: func(string, string, string) (*model.Post, error) { return nil, meeting.ErrNotHost },
		}, "Nur der Gastgeber kann diesen Anruf beenden."},
		{"/api/v1/meetings/post-action/end", &stubMeetings{
			endByHost: func(string, string, string) (*model.Post, error) { return nil, nil },
		}, "Anruf beendet."},
		{"/api/v1/meetings/post-action/end", &stubMeetings{
			endByHost: func(string, string, string) (*model.Post, error) { return nil, meeting.ErrNoMeeting },
			card:      func(string, string, string) *model.Post { return nil },
		}, "Dieser Anruf ist nicht mehr aktiv."},
		{"/api/v1/meetings/post-action/end", &stubMeetings{
			endByHost: func(string, string, string) (*model.Post, error) {
				return nil, notTold(errors.New("timeout"))
			},
		}, "Der Anruf ist in Mattermost beendet, in OpenTalk ist das Beenden aber fehlgeschlagen: Wer noch im OpenTalk-Raum ist, bleibt verbunden."},
		{"/api/v1/meetings/post-action/dismiss", &stubMeetings{
			dismiss: func(string, string, string, meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
				return meeting.Declined, nil, nil
			},
		}, "Anruf abgelehnt."},
		{"/api/v1/meetings/post-action/dismiss", &stubMeetings{
			dismiss: func(string, string, string, meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
				return meeting.HostDeclined, nil, nil
			},
		}, "Du bist der Gastgeber dieses Anrufs."},
	}
	for _, tc := range cases {
		t.Run(tc.text, func(t *testing.T) {
			tc.m.t = t
			h, _ := meetingHandlers(tc.m)
			h.LocaleOf = func(mmUserID string) string {
				assert.Equal(t, "u1", mmUserID)
				return "de"
			}

			resp := decodePostAction(t, serve(h, tc.path, "u1", postAction("ch-1", "room-1", "post-1")))

			assert.Equal(t, tc.text, resp.EphemeralText)
		})
	}
}

func TestMeetingsPostActionDismiss_RejectsNonMembers(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t, dismiss: func(string, string, string, meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
		return meeting.NothingToDecline, nil, meeting.ErrForbidden
	}})

	rr := serve(h, "/api/v1/meetings/post-action/dismiss", "outsider", postAction("ch-1", "room-1", "post-1"))

	assert.Equal(t, nethttp.StatusForbidden, rr.Code)
}

func TestMeetingsDismiss(t *testing.T) {
	cases := []struct {
		name       string
		body       map[string]string
		wantReason meeting.DismissReason
		err        error
		status     int
	}{
		{"recorded", map[string]string{"channel_id": "ch-1", "room_id": "room-1"}, meeting.DismissDeclined, nil, nethttp.StatusNoContent},
		{"timed out", map[string]string{"channel_id": "ch-1", "room_id": "room-1", "reason": "timeout"}, meeting.DismissTimeout, nil, nethttp.StatusNoContent},
		{"unknown reason counts as declined", map[string]string{"channel_id": "ch-1", "room_id": "room-1", "reason": "other"}, meeting.DismissDeclined, nil, nethttp.StatusNoContent},
		{"not a member", map[string]string{"channel_id": "ch-1", "room_id": "room-1"}, meeting.DismissDeclined, meeting.ErrForbidden, nethttp.StatusForbidden},
		{"store failure", map[string]string{"channel_id": "ch-1", "room_id": "room-1"}, meeting.DismissDeclined, errors.New("pq: connection to db-7.corp refused"), nethttp.StatusInternalServerError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := meetingHandlers(&stubMeetings{t: t, dismiss: func(channelID, roomID, userID string, reason meeting.DismissReason) (meeting.Dismissal, *model.Post, error) {
				assert.Equal(t, []string{"ch-1", "room-1", "u1"}, []string{channelID, roomID, userID})
				assert.Equal(t, tc.wantReason, reason)
				return meeting.Declined, nil, tc.err
			}})

			rr := serve(h, "/api/v1/meetings/dismiss", "u1", tc.body)

			assert.Equal(t, tc.status, rr.Code)
			assert.NotContains(t, rr.Body.String(), "db-7.corp")
			if tc.status != nethttp.StatusNoContent {
				assert.Contains(t, rr.Body.String(), `"error"`)
			}
		})
	}
}

var heartbeatBody = map[string]string{"channel_id": "ch-1", "room_id": "room-1"}

func TestMeetingsHeartbeat(t *testing.T) {
	var got []string
	h, _ := meetingHandlers(&stubMeetings{t: t, heartbeat: func(channelID, roomID, userID string) error {
		got = []string{channelID, roomID, userID}
		return nil
	}})

	rr := serve(h, "/api/v1/meetings/heartbeat", "u1", heartbeatBody)

	assert.Equal(t, nethttp.StatusNoContent, rr.Code)
	assert.Equal(t, []string{"ch-1", "room-1", "u1"}, got)
}

func TestMeetingsHeartbeat_StoreFailureIsNotEchoed(t *testing.T) {
	h, logged := meetingHandlers(&stubMeetings{t: t, heartbeat: func(string, string, string) error {
		return errors.New("pq: connection to db-7.corp refused")
	}})

	rr := serve(h, "/api/v1/meetings/heartbeat", "u1", heartbeatBody)

	assert.Equal(t, nethttp.StatusInternalServerError, rr.Code)
	assert.JSONEq(t, `{"error":"internal_error"}`, rr.Body.String())
	require.Len(t, *logged, 1)
	assert.Contains(t, (*logged)[0], "db-7.corp")
}

func TestMeetingRoutes_RequireAMattermostSession(t *testing.T) {
	h, _ := meetingHandlers(&stubMeetings{t: t})
	for _, path := range []string{
		"/api/v1/meetings", "/api/v1/meetings/room-1/join", "/api/v1/meetings/end", "/api/v1/meetings/dismiss",
		"/api/v1/meetings/heartbeat", "/api/v1/meetings/post-action/end", "/api/v1/meetings/post-action/dismiss",
	} {
		rr := serve(h, path, "", map[string]string{})
		assert.Equal(t, nethttp.StatusUnauthorized, rr.Code, path)
		assert.JSONEq(t, `{"error":"unauthorized"}`, rr.Body.String(), path)
	}
}
