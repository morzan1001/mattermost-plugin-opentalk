package http

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	nethttp "net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/mux"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const (
	stubEventID = "fec5750d-fc5d-4ba9-bc4c-9a6b10828c41"
	stubRoomID  = "88b75900-ae55-4f1b-aff6-1a0334ea274a"
	stubToken   = "c6517dbd-34e7-41b6-b42f-97007806df1d"
)

type stubCall struct {
	method, uri, auth string
	body              map[string]any
}

// stubOpenTalkServer fakes a 0.35 controller (event create, start, event delete) and records every call.
func stubOpenTalkServer(t *testing.T) (*httptest.Server, *[]stubCall) {
	t.Helper()
	var mu sync.Mutex
	calls := &[]stubCall{}
	srv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		call := stubCall{method: r.Method, uri: r.URL.RequestURI(), auth: r.Header.Get("Authorization")}
		if r.ContentLength > 0 {
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&call.body))
		}
		mu.Lock()
		*calls = append(*calls, call)
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == nethttp.MethodPost && r.URL.Path == "/v1/events":
			_, _ = w.Write([]byte(`{"id":"` + stubEventID + `","title":"Mattermost meeting","description":"",
				"room":{"id":"` + stubRoomID + `","waiting_room":false,"guest_access":"direct_access","e2e_encryption":false},
				"is_adhoc":true,"is_time_independent":true}`))
		case r.Method == nethttp.MethodPost && r.URL.Path == "/v1/rooms/"+stubRoomID+"/start":
			_, _ = w.Write([]byte(`{"token":"` + stubToken + `","roomserver_address":"https://controller.example/"}`))
		case r.Method == nethttp.MethodDelete && r.URL.Path == "/v1/events/"+stubEventID:
			w.WriteHeader(nethttp.StatusNoContent)
		default:
			w.WriteHeader(nethttp.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, calls
}

func createHandlers(api *plugintest.API, otURL string) (*Handlers, **model.Post) {
	var capturedPost *model.Post
	return &Handlers{
		Store:         store.New(api),
		EncryptionKey: []byte("0123456789abcdef0123456789abcdef"),
		OpenTalk:      opentalk.NewClient(otURL),
		RoomserverURL: "wss://controller.example",
		Connections:   fakeConnections{token: "tok"},
		BotUserID:     "bot-uid",
		FrontendURL:   "https://opentalk.example",
		CreatePost: func(p *model.Post) (*model.Post, error) {
			p.Id = "post-1"
			p.UserId = "bot-uid"
			capturedPost = p
			return p, nil
		},
		HostUsernameOf:    func(_ string) string { return "alice" },
		HostDisplayNameOf: func(_ string) string { return "Alice Tester" },
		IsChannelMember:   func(_, _ string) bool { return true },
	}, &capturedPost
}

func postCreate(h *Handlers) *httptest.ResponseRecorder {
	body := strings.NewReader(`{"channel_id":"ch-1","device_secret":"dev-secret-0123456789"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings", body)
	req.Header.Set("Mattermost-User-ID", "host-1")
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	h.MeetingsCreate(rr, req)
	return rr
}

func TestMeetingsCreate_HappyPath(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)

	api := &plugintest.API{}
	api.On("KVGet", mock.MatchedBy(func(k string) bool { return strings.HasPrefix(k, "meeting_") })).
		Return([]byte(nil), (*model.AppError)(nil))
	// CreateActiveMeetingAtomic uses KVSetWithOptions (atomic CAS); the
	// follow-up SaveActiveMeeting after the bot post uses KVSetWithExpiry.
	var saved []byte
	api.On("KVSetWithOptions", mock.MatchedBy(func(k string) bool { return strings.HasPrefix(k, "meeting_") }),
		mock.Anything, mock.AnythingOfType("model.PluginKVSetOptions")).Return(true, (*model.AppError)(nil))
	api.On("KVSetWithExpiry", mock.MatchedBy(func(k string) bool { return strings.HasPrefix(k, "meeting_") }),
		mock.Anything, int64(0)).Run(func(args mock.Arguments) { saved = args.Get(1).([]byte) }).Return(nil)

	h, capturedPost := createHandlers(api, otSrv.URL)
	rr := postCreate(h)

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	var resp map[string]any
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&resp))
	assert.Equal(t, stubRoomID, resp["room_id"])
	assert.Equal(t, stubToken, resp["token"])
	assert.Equal(t, "https://controller.example/", resp["roomserver_address"])
	assert.Equal(t, "wss://controller.example", resp["roomserver_url"])
	assert.Equal(t, "post-1", resp["post_id"])

	require.Len(t, *calls, 2)
	createCall, startCall := (*calls)[0], (*calls)[1]
	assert.Equal(t, "/v1/events", createCall.uri)
	assert.Equal(t, "Bearer tok", createCall.auth)
	assert.Equal(t, "direct_access", createCall.body["guest_access"])
	assert.Equal(t, "Mattermost meeting", createCall.body["title"])
	assert.Equal(t, "/v1/rooms/"+stubRoomID+"/start", startCall.uri)
	assert.Equal(t, "Bearer tok", startCall.auth, "the host joins its own room as moderator")
	assert.Equal(t, map[string]any{"device_secret": "dev-secret-0123456789"}, startCall.body)

	plain, err := crypto.Decrypt(h.EncryptionKey, saved, []byte("meeting_ch-1"))
	require.NoError(t, err)
	var am store.ActiveMeeting
	require.NoError(t, json.Unmarshal(plain, &am))
	assert.Equal(t, stubEventID, am.EventID, "the event id is needed to end the meeting")
	assert.Equal(t, stubRoomID, am.RoomID)

	require.NotNil(t, *capturedPost, "expected bot-post to be created")
	post := *capturedPost
	assert.Equal(t, "custom_opentalk_meeting", post.Type)
	assert.Equal(t, "alice", post.GetProp("host_username"))
	assert.Equal(t, "Alice Tester", post.GetProp("host_display_name"))
	assert.Equal(t, "OpenTalk meeting", post.Message)
}

func TestMeetingsCreate_DefaultWaitingRoomHoldsGuests(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)

	api := &plugintest.API{}
	api.On("KVGet", mock.Anything).Return([]byte(nil), (*model.AppError)(nil))
	api.On("KVSetWithOptions", mock.Anything, mock.Anything, mock.Anything).Return(true, (*model.AppError)(nil))
	api.On("KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything).Return(nil)

	h, _ := createHandlers(api, otSrv.URL)
	h.Defaults.WaitingRoom = true
	rr := postCreate(h)

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	assert.Equal(t, "waiting_room", (*calls)[0].body["guest_access"])
	_, sent := (*calls)[0].body["waiting_room"]
	assert.False(t, sent, "waiting_room:true would also hold back invitees; guest_access alone decides")
}

// A second node wins the CAS between the pre-check and the write: the event this
// request created must be deleted, and the 409 points at the winner.
func TestMeetingsCreate_RaceLoserDeletesItsEvent(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)

	winner := &store.ActiveMeeting{ChannelID: "ch-1", RoomID: "room-winner", PostID: "post-winner", HostUserID: "other"}
	winnerRaw, err := json.Marshal(winner)
	require.NoError(t, err)
	api := &plugintest.API{}
	api.On("KVGet", "meeting_ch-1").Return([]byte(nil), (*model.AppError)(nil)).Once()
	api.On("KVSetWithOptions", "meeting_ch-1", mock.Anything, mock.AnythingOfType("model.PluginKVSetOptions")).
		Return(false, (*model.AppError)(nil))
	api.On("KVGet", "meeting_ch-1").Return(winnerRaw, (*model.AppError)(nil))

	h, capturedPost := createHandlers(api, otSrv.URL)
	rr := postCreate(h)

	require.Equal(t, nethttp.StatusConflict, rr.Code, rr.Body.String())
	var resp map[string]any
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&resp))
	assert.Equal(t, "room-winner", resp["room_id"])
	require.Len(t, *calls, 3)
	assert.Equal(t, nethttp.MethodDelete, (*calls)[2].method)
	assert.Equal(t, "/v1/events/"+stubEventID+"?suppress_email_notification=true", (*calls)[2].uri)
	assert.Equal(t, "Bearer tok", (*calls)[2].auth)
	assert.Nil(t, *capturedPost, "the loser must not post a meeting card")
}

func TestMeetingsCreate_RejectsMissingUserHeader(t *testing.T) {
	h := &Handlers{}
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings", strings.NewReader(`{}`))
	rr := httptest.NewRecorder()
	h.MeetingsCreate(rr, req)
	assert.Equal(t, nethttp.StatusUnauthorized, rr.Code)
}

func TestMeetingsCreate_RejectsMissingChannelOrDevice(t *testing.T) {
	h := &Handlers{}
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings", strings.NewReader(`{"channel_id":""}`))
	req.Header.Set("Mattermost-User-ID", "host")
	rr := httptest.NewRecorder()
	h.MeetingsCreate(rr, req)
	assert.Equal(t, nethttp.StatusBadRequest, rr.Code)
}

func TestMeetingsCreate_MapsConnectionFailuresToContractCodes(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{connection.ErrNotConnected, nethttp.StatusUnauthorized, "reauth_required"},
		{fmt.Errorf("%w: invalid_grant", connection.ErrReauthRequired), nethttp.StatusUnauthorized, "reauth_required"},
		{fmt.Errorf("%w: audience", connection.ErrTokenRejected), nethttp.StatusBadGateway, "opentalk_token_rejected"},
		{fmt.Errorf("%w: timeout", oidc.ErrUnavailable), nethttp.StatusServiceUnavailable, "opentalk_unavailable"},
		{fmt.Errorf("%w: unauthorized_client", oidc.ErrRejected), nethttp.StatusBadGateway, "opentalk_error"},
	}
	for _, tc := range cases {
		t.Run(tc.code+"/"+tc.err.Error(), func(t *testing.T) {
			api := &plugintest.API{}
			api.On("KVGet", "meeting_ch-1").Return([]byte(nil), (*model.AppError)(nil))
			h, _ := createHandlers(api, "http://unused.invalid")
			h.Connections = fakeConnections{err: tc.err}
			var logged []string
			h.LogWarn = func(msg string, args ...any) { logged = append(logged, fmt.Sprint(append([]any{msg}, args...)...)) }

			rr := postCreate(h)

			assert.Equal(t, tc.status, rr.Code)
			assert.JSONEq(t, `{"error":"`+tc.code+`"}`, rr.Body.String())
			require.Len(t, logged, 1, "the cause reaches the server log only")
			assert.Contains(t, logged[0], tc.err.Error())
		})
	}
}

func TestMeetingsCreate_ControllerFailuresAreClassified(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
		want   int
		code   string
	}{
		{"controller down behind its proxy", nethttp.StatusBadGateway, "", nethttp.StatusServiceUnavailable, "opentalk_unavailable"},
		{"other controller error", nethttp.StatusConflict, `{"code":"conflict","message":"x"}`, nethttp.StatusBadGateway, "opentalk_error"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			otSrv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, _ *nethttp.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			t.Cleanup(otSrv.Close)
			api := &plugintest.API{}
			api.On("KVGet", "meeting_ch-1").Return([]byte(nil), (*model.AppError)(nil))
			h, _ := createHandlers(api, otSrv.URL)

			rr := postCreate(h)

			assert.Equal(t, tc.want, rr.Code)
			assert.JSONEq(t, `{"error":"`+tc.code+`"}`, rr.Body.String())
		})
	}
}

// Joining a running meeting through the 409 needs no OpenTalk token, so a dead connection must not block it.
func TestMeetingsCreate_ExistingMeetingNeedsNoToken(t *testing.T) {
	existing, err := json.Marshal(&store.ActiveMeeting{ChannelID: "ch-1", RoomID: "room-running", HostUserID: "other"})
	require.NoError(t, err)
	api := &plugintest.API{}
	api.On("KVGet", "meeting_ch-1").Return(existing, (*model.AppError)(nil))
	h, _ := createHandlers(api, "http://unused.invalid")
	h.Connections = fakeConnections{err: connection.ErrReauthRequired}

	rr := postCreate(h)

	require.Equal(t, nethttp.StatusConflict, rr.Code, rr.Body.String())
	assert.Contains(t, rr.Body.String(), "room-running")
}

func TestMeetingsCreate_RejectsNonMember(t *testing.T) {
	h := &Handlers{
		IsChannelMember: func(_, _ string) bool { return false },
	}
	body := strings.NewReader(`{"channel_id":"ch-private","device_secret":"d"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings", body)
	req.Header.Set("Mattermost-User-ID", "outsider")
	rr := httptest.NewRecorder()
	h.MeetingsCreate(rr, req)
	assert.Equal(t, nethttp.StatusForbidden, rr.Code)
}

func postJoin(h *Handlers, mmUserID string) *httptest.ResponseRecorder {
	body := strings.NewReader(`{"channel_id":"ch-1","device_secret":"dev-secret-0123456789"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/"+stubRoomID+"/join", body)
	req.Header.Set("Mattermost-User-ID", mmUserID)
	rr := httptest.NewRecorder()
	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.ServeHTTP(rr, req)
	return rr
}

func joinHandlers(t *testing.T, otURL string, isConnected bool) *Handlers {
	t.Helper()
	api := &plugintest.API{}
	raw, err := json.Marshal(&store.ActiveMeeting{ChannelID: "ch-1", EventID: stubEventID, RoomID: stubRoomID, HostUserID: "u-host"})
	require.NoError(t, err)
	api.On("KVGet", "meeting_ch-1").Return(raw, nil)
	api.On("KVGet", "dismiss_ch-1_"+stubRoomID).Return([]byte(nil), nil)
	conns := fakeConnections{token: "tok-xyz"}
	if !isConnected {
		conns.err = connection.ErrNotConnected
	}
	return &Handlers{
		Store:           store.New(api),
		OpenTalk:        opentalk.NewClient(otURL),
		RoomserverURL:   "wss://rs.example",
		Connections:     conns,
		IsChannelMember: func(_, _ string) bool { return true },
	}
}

func TestMeetingsJoin_HostStartsWithBearer(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)
	h := joinHandlers(t, otSrv.URL, true)

	rr := postJoin(h, "u-host")

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	var resp map[string]any
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&resp))
	assert.Equal(t, map[string]any{
		"token":              stubToken,
		"roomserver_address": "https://controller.example/",
		"roomserver_url":     "wss://rs.example",
	}, resp)
	require.Len(t, *calls, 1)
	assert.Equal(t, "/v1/rooms/"+stubRoomID+"/start", (*calls)[0].uri)
	assert.Equal(t, "Bearer tok-xyz", (*calls)[0].auth)
}

// Controller 0.35 gives a non-owner bearer no more than guest access, so
// every non-host joins anonymously, connected to OpenTalk or not.
func TestMeetingsJoin_NonHostStartsAnonymously(t *testing.T) {
	for _, connected := range []bool{true, false} {
		t.Run(fmt.Sprintf("connected=%v", connected), func(t *testing.T) {
			otSrv, calls := stubOpenTalkServer(t)
			h := joinHandlers(t, otSrv.URL, connected)

			rr := postJoin(h, "u-other")

			require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
			require.Len(t, *calls, 1)
			assert.Equal(t, "/v1/rooms/"+stubRoomID+"/start", (*calls)[0].uri)
			assert.Empty(t, (*calls)[0].auth)
			assert.Equal(t, map[string]any{"device_secret": "dev-secret-0123456789"}, (*calls)[0].body,
				"the display name goes into signaling, not /start")
		})
	}
}

func TestMeetingsJoin_HostWithoutConnectionJoinsAsGuest(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)
	h := joinHandlers(t, otSrv.URL, false)

	rr := postJoin(h, "u-host")

	require.Equal(t, nethttp.StatusOK, rr.Code, rr.Body.String())
	require.Len(t, *calls, 1)
	assert.Empty(t, (*calls)[0].auth)
}

func TestMeetingsJoin_HostWithDeadConnectionMustReconnect(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)
	h := joinHandlers(t, otSrv.URL, true)
	h.Connections = fakeConnections{err: connection.ErrReauthRequired}

	rr := postJoin(h, "u-host")

	assert.Equal(t, nethttp.StatusUnauthorized, rr.Code)
	assert.JSONEq(t, `{"error":"reauth_required"}`, rr.Body.String())
	assert.Empty(t, *calls)
}

func TestMeetingsJoin_StartFailureIsBadGateway(t *testing.T) {
	otSrv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, _ *nethttp.Request) {
		w.WriteHeader(nethttp.StatusUnauthorized)
	}))
	defer otSrv.Close()
	h := joinHandlers(t, otSrv.URL, false)
	var logged []string
	h.LogWarn = func(msg string, args ...any) { logged = append(logged, fmt.Sprint(append([]any{msg}, args...)...)) }

	rr := postJoin(h, "u-other")

	assert.Equal(t, nethttp.StatusBadGateway, rr.Code)
	assert.NotContains(t, rr.Body.String(), otSrv.URL)
	require.Len(t, logged, 1)
	assert.Contains(t, logged[0], "HTTP 401 (empty body)")
}

func TestMeetingsJoin_NoActiveMeeting(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", "meeting_ch-x").Return([]byte(nil), nil)

	h := &Handlers{
		Store:           store.New(api),
		IsChannelMember: func(_, _ string) bool { return true },
	}
	body := strings.NewReader(`{"channel_id":"ch-x","device_secret":"dev"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/room-x/join", body)
	req.Header.Set("Mattermost-User-ID", "u1")
	rr := httptest.NewRecorder()
	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.ServeHTTP(rr, req)
	assert.Equal(t, nethttp.StatusNotFound, rr.Code)
}

func TestMeetingsJoin_RoomMismatch(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{ChannelID: "ch-1", RoomID: "room-1"}
	raw, _ := json.Marshal(am)
	api.On("KVGet", "meeting_ch-1").Return(raw, nil)

	h := &Handlers{
		Store:           store.New(api),
		IsChannelMember: func(_, _ string) bool { return true },
	}
	body := strings.NewReader(`{"channel_id":"ch-1","device_secret":"dev"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/room-WRONG/join", body)
	req.Header.Set("Mattermost-User-ID", "u1")
	rr := httptest.NewRecorder()
	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.ServeHTTP(rr, req)
	assert.Equal(t, nethttp.StatusBadRequest, rr.Code)
}

func TestMeetingsJoin_RejectsNonMember(t *testing.T) {
	h := &Handlers{
		IsChannelMember: func(_, _ string) bool { return false },
	}
	body := strings.NewReader(`{"channel_id":"ch-priv","device_secret":"dev"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/room-1/join", body)
	req.Header.Set("Mattermost-User-ID", "outsider")
	rr := httptest.NewRecorder()
	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.ServeHTTP(rr, req)
	assert.Equal(t, nethttp.StatusForbidden, rr.Code,
		"non-members must not receive a join token for a channel they cannot see")
}

func TestMeetingsJoin_RejectsMissingUserHeader(t *testing.T) {
	h := &Handlers{}
	body := strings.NewReader(`{"channel_id":"ch","device_secret":"dev"}`)
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/room-1/join", body)
	rr := httptest.NewRecorder()
	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.ServeHTTP(rr, req)
	assert.Equal(t, nethttp.StatusUnauthorized, rr.Code)
}

func TestMeetingsHeartbeat_FlipsHostHeartbeatReceived(t *testing.T) {
	api := &plugintest.API{}

	am := &store.ActiveMeeting{
		ChannelID:             "ch-1",
		RoomID:                "room-1",
		HostUserID:            "host-uid",
		CreatedAt:             time.Now().UTC().Add(-1 * time.Minute),
		LastHeartbeat:         time.Now().UTC().Add(-1 * time.Minute),
		HostHeartbeatReceived: false,
	}
	stored, err := json.Marshal(am)
	require.NoError(t, err)
	api.On("KVGet", "meeting_ch-1").Return(stored, nil)

	var saved []byte
	api.On("KVSetWithOptions", "meeting_ch-1", mock.AnythingOfType("[]uint8"), mock.AnythingOfType("model.PluginKVSetOptions")).
		Run(func(args mock.Arguments) { saved = args.Get(1).([]byte) }).
		Return(true, (*model.AppError)(nil))

	encKey := []byte("0123456789abcdef0123456789abcdef")
	h := &Handlers{Store: store.New(api), EncryptionKey: encKey, IsChannelMember: func(_, _ string) bool { return true }}

	body, _ := json.Marshal(map[string]string{"channel_id": "ch-1"})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/heartbeat", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "host-uid")
	rr := httptest.NewRecorder()
	h.MeetingsHeartbeat(rr, req)

	assert.Equal(t, nethttp.StatusNoContent, rr.Code)

	plain, err := crypto.Decrypt(encKey, saved, []byte("meeting_ch-1"))
	require.NoError(t, err, "saved meeting must be encrypted at rest")
	var got store.ActiveMeeting
	require.NoError(t, json.Unmarshal(plain, &got))
	assert.True(t, got.HostHeartbeatReceived,
		"first participant heartbeat must flip the flag")
	assert.False(t, got.LastHeartbeat.IsZero(), "LastHeartbeat must be advanced")
}

func TestMeetingsHeartbeat_StoreFailureIsNotEchoed(t *testing.T) {
	api := &plugintest.API{}
	stored, err := json.Marshal(&store.ActiveMeeting{ChannelID: "ch-1", RoomID: "room-1", HostUserID: "host-uid"})
	require.NoError(t, err)
	api.On("KVGet", "meeting_ch-1").Return(stored, nil)
	api.On("KVSetWithOptions", "meeting_ch-1", mock.Anything, mock.Anything).
		Return(false, &model.AppError{Message: "pq: connection to db-7.corp refused"})
	var logged []string
	h := &Handlers{
		Store: store.New(api), EncryptionKey: []byte("0123456789abcdef0123456789abcdef"),
		IsChannelMember: func(_, _ string) bool { return true },
		LogWarn:         func(msg string, args ...any) { logged = append(logged, fmt.Sprint(append([]any{msg}, args...)...)) },
	}

	body, _ := json.Marshal(map[string]string{"channel_id": "ch-1"})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/heartbeat", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "host-uid")
	rr := httptest.NewRecorder()
	h.MeetingsHeartbeat(rr, req)

	assert.Equal(t, nethttp.StatusInternalServerError, rr.Code)
	assert.NotContains(t, rr.Body.String(), "db-7.corp")
	require.Len(t, logged, 1)
	assert.Contains(t, logged[0], "db-7.corp")
}

func TestMeetingsHeartbeat_NonMemberIgnored(t *testing.T) {
	api := &plugintest.API{}
	h := &Handlers{Store: store.New(api), IsChannelMember: func(_, _ string) bool { return false }}

	body, _ := json.Marshal(map[string]string{"channel_id": "ch-1"})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/heartbeat", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "outsider")
	rr := httptest.NewRecorder()
	h.MeetingsHeartbeat(rr, req)

	assert.Equal(t, nethttp.StatusNoContent, rr.Code)
	api.AssertNotCalled(t, "KVGet", mock.Anything)
}

func TestMeetingsPostActionEnd_Host(t *testing.T) {
	api := &plugintest.API{}

	am := &store.ActiveMeeting{
		ChannelID:  "ch-1",
		RoomID:     "room-1",
		HostUserID: "host-uid",
		PostID:     "post-1",
		CreatedAt:  time.Now().UTC().Add(-5 * time.Minute),
	}
	stored, err := json.Marshal(am)
	require.NoError(t, err)
	api.On("KVGet", "meeting_ch-1").Return(stored, nil)
	api.On("KVDelete", "meeting_ch-1").Return(nil)
	api.On("KVDelete", "dismiss_ch-1_room-1").Return(nil)

	var broadcasts []string
	h := &Handlers{
		Store:           store.New(api),
		IsChannelMember: func(_, _ string) bool { return true },
		PostGetter: func(id string) (*model.Post, error) {
			return &model.Post{Id: id, Props: model.StringInterface{
				"started_at":    am.CreatedAt.Unix(),
				"frontend_url":  "https://opentalk.example",
				"host_username": "alice",
			}}, nil
		},
		PostUpdater: func(p *model.Post) error { return nil },
		BroadcastFunc: func(event string, _ map[string]any, b *model.WebsocketBroadcast) {
			broadcasts = append(broadcasts, event)
			require.NotNil(t, b, "broadcast scope must be set")
			require.Equal(t, "ch-1", b.ChannelId, "meeting_ended must be channel-scoped")
		},
	}

	body, _ := json.Marshal(model.PostActionIntegrationRequest{
		UserId:    "host-uid",
		ChannelId: "ch-1",
		PostId:    "post-1",
		Context: map[string]any{
			"channel_id": "ch-1",
			"room_id":    "room-1",
		},
	})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/post-action/end", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "host-uid")
	rr := httptest.NewRecorder()
	h.MeetingsPostActionEnd(rr, req)

	require.Equal(t, nethttp.StatusOK, rr.Code, "host end action returns 200")

	var resp model.PostActionIntegrationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &resp))
	require.NotNil(t, resp.Update, "response must carry an Update post")
	assert.Equal(t, "ENDED", resp.Update.GetProp("status"))
	assert.Contains(t, broadcasts, "meeting_ended")
}

func TestMeetingsPostActionEnd_NonHost(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID:  "ch-1",
		RoomID:     "room-1",
		HostUserID: "host-uid",
		PostID:     "post-1",
	}
	stored, err := json.Marshal(am)
	require.NoError(t, err)
	api.On("KVGet", "meeting_ch-1").Return(stored, nil)

	h := &Handlers{Store: store.New(api), IsChannelMember: func(_, _ string) bool { return true }}

	body, _ := json.Marshal(model.PostActionIntegrationRequest{
		UserId:    "intruder-uid",
		ChannelId: "ch-1",
		Context: map[string]any{
			"channel_id": "ch-1",
		},
	})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/post-action/end", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "intruder-uid")
	rr := httptest.NewRecorder()
	h.MeetingsPostActionEnd(rr, req)

	require.Equal(t, nethttp.StatusOK, rr.Code, "non-host returns 200 with ephemeral text")
	var resp model.PostActionIntegrationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &resp))
	assert.Nil(t, resp.Update)
	assert.NotEmpty(t, resp.EphemeralText, "non-host gets a friendly ephemeral message")
	api.AssertNotCalled(t, "KVDelete", mock.Anything)
}

func TestMeetingsPostActionDismiss_StillLive(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID:  "dm-ch",
		RoomID:     "room-1",
		HostUserID: "host-uid",
		PostID:     "post-1",
	}
	stored, _ := json.Marshal(am)
	api.On("KVGet", "meeting_dm-ch").Return(stored, nil)
	api.On("KVGet", mock.MatchedBy(func(k string) bool {
		return strings.HasPrefix(k, "dismiss_")
	})).Return([]byte(nil), nil)
	api.On("KVSetWithOptions", mock.MatchedBy(func(k string) bool {
		return strings.HasPrefix(k, "dismiss_")
	}), mock.Anything, mock.AnythingOfType("model.PluginKVSetOptions")).Return(true, (*model.AppError)(nil))

	h := &Handlers{
		Store:           store.New(api),
		BroadcastFunc:   func(string, map[string]any, *model.WebsocketBroadcast) {},
		IsChannelMember: func(_, _ string) bool { return true },
		ChannelMembersOf: func(string) []string {
			return []string{"host-uid", "alice", "bob"}
		},
	}

	body, _ := json.Marshal(model.PostActionIntegrationRequest{
		UserId:    "alice",
		ChannelId: "dm-ch",
		Context: map[string]any{
			"channel_id": "dm-ch",
			"room_id":    "room-1",
		},
	})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/post-action/dismiss", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "alice")
	rr := httptest.NewRecorder()
	h.MeetingsPostActionDismiss(rr, req)

	require.Equal(t, nethttp.StatusOK, rr.Code)
	var resp model.PostActionIntegrationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &resp))
	assert.Nil(t, resp.Update, "still-live meeting: no Update")
	assert.NotEmpty(t, resp.EphemeralText, "still-live meeting: ephemeral confirmation")
}

func TestMeetingsPostActionDismiss_FlipsMissed(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID:  "dm-ch",
		RoomID:     "room-1",
		HostUserID: "host-uid",
		PostID:     "post-1",
	}
	stored, _ := json.Marshal(am)
	api.On("KVGet", "meeting_dm-ch").Return(stored, nil)
	api.On("KVGet", mock.MatchedBy(func(k string) bool {
		return strings.HasPrefix(k, "dismiss_")
	})).Return([]byte(nil), nil)
	api.On("KVSetWithOptions", mock.MatchedBy(func(k string) bool {
		return strings.HasPrefix(k, "dismiss_")
	}), mock.Anything, mock.AnythingOfType("model.PluginKVSetOptions")).Return(true, (*model.AppError)(nil))
	api.On("KVDelete", mock.MatchedBy(func(k string) bool {
		return strings.HasPrefix(k, "meeting_") || strings.HasPrefix(k, "dismiss_")
	})).Return(nil)

	h := &Handlers{
		Store:           store.New(api),
		BroadcastFunc:   func(string, map[string]any, *model.WebsocketBroadcast) {},
		IsChannelMember: func(_, _ string) bool { return true },
		ChannelMembersOf: func(string) []string {
			return []string{"host-uid", "alice"}
		},
		PostGetter: func(id string) (*model.Post, error) {
			return &model.Post{Id: id, Props: model.StringInterface{
				"frontend_url":  "https://opentalk.example",
				"host_username": "host-display",
			}}, nil
		},
		PostUpdater: func(*model.Post) error { return nil },
	}

	body, _ := json.Marshal(model.PostActionIntegrationRequest{
		UserId:    "alice",
		ChannelId: "dm-ch",
		Context: map[string]any{
			"channel_id": "dm-ch",
			"room_id":    "room-1",
		},
	})
	req := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/post-action/dismiss", bytes.NewReader(body))
	req.Header.Set("Mattermost-User-ID", "alice")
	rr := httptest.NewRecorder()
	h.MeetingsPostActionDismiss(rr, req)

	require.Equal(t, nethttp.StatusOK, rr.Code)
	var resp model.PostActionIntegrationResponse
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &resp))
	require.NotNil(t, resp.Update, "last decliner: Update with MISSED post")
	assert.Equal(t, "MISSED", resp.Update.GetProp("status"))
}

func TestEndMeetingFor_DeletesEvent(t *testing.T) {
	otSrv, calls := stubOpenTalkServer(t)

	api := &plugintest.API{}
	am := &store.ActiveMeeting{ChannelID: "ch-1", EventID: stubEventID, RoomID: stubRoomID, HostUserID: "host-uid"}
	api.On("KVDelete", "meeting_ch-1").Return(nil)
	api.On("KVDelete", "dismiss_ch-1_"+stubRoomID).Return(nil)

	h := &Handlers{
		Store:       store.New(api),
		OpenTalk:    opentalk.NewClient(otSrv.URL),
		Connections: fakeConnections{token: "host-tok"},
	}

	_, err := h.endMeetingFor(context.Background(), am)
	require.NoError(t, err)
	require.Len(t, *calls, 1)
	assert.Equal(t, nethttp.MethodDelete, (*calls)[0].method)
	assert.Equal(t, "/v1/events/"+stubEventID+"?suppress_email_notification=true", (*calls)[0].uri)
	assert.Equal(t, "Bearer host-tok", (*calls)[0].auth)
}

func TestEndMeetingFor_DeleteEventFailureIsNonFatal(t *testing.T) {
	// Stub OpenTalk server that rejects all DELETE requests.
	otSrv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		if r.Method == nethttp.MethodDelete {
			w.WriteHeader(nethttp.StatusInternalServerError)
			return
		}
		w.WriteHeader(nethttp.StatusNotFound)
	}))
	defer otSrv.Close()

	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID:  "ch-1",
		EventID:    "event-1",
		RoomID:     "room-1",
		HostUserID: "host-uid",
	}
	api.On("KVDelete", "meeting_ch-1").Return(nil)
	api.On("KVDelete", "dismiss_ch-1_room-1").Return(nil)

	var broadcasts []string
	h := &Handlers{
		Store:       store.New(api),
		OpenTalk:    opentalk.NewClient(otSrv.URL),
		Connections: fakeConnections{token: "tok"},
		BroadcastFunc: func(event string, _ map[string]any, _ *model.WebsocketBroadcast) {
			broadcasts = append(broadcasts, event)
		},
	}

	_, err := h.endMeetingFor(context.Background(), am)
	require.NoError(t, err, "DeleteEvent failure must not propagate")
	assert.Contains(t, broadcasts, "meeting_ended")
	api.AssertCalled(t, "KVDelete", "meeting_ch-1")
}

// TestMeetingsJoin_ClearsOwnDismissal_PreventsFalseMissed covers the race
// where a stale dismissal for the joiner (earlier decline, or another device
// auto-declining) survives their join: a later decline by the remaining user
// would complete a false all-declined quorum, flip MISSED and force-end the
// meeting the joiner is still in.
func TestMeetingsJoin_ClearsOwnDismissal_PreventsFalseMissed(t *testing.T) {
	otSrv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == nethttp.MethodPost && strings.HasSuffix(r.URL.Path, "/start") {
			_, _ = w.Write([]byte(`{"token":"` + stubToken + `","roomserver_address":"https://controller.example/"}`))
			return
		}
		w.WriteHeader(nethttp.StatusNotFound)
	}))
	defer otSrv.Close()

	api := &plugintest.API{}
	am := &store.ActiveMeeting{ChannelID: "ch-dm", EventID: "event-1", RoomID: "room-1", HostUserID: "u-host"}
	raw, _ := json.Marshal(am)
	api.On("KVGet", "meeting_ch-dm").Return(raw, nil)

	// First read (during alice's join) sees her stale dismissal; after the join
	// cleared it, bob's decline reads an empty set.
	api.On("KVGet", "dismiss_ch-dm_room-1").Return([]byte(`["alice"]`), nil).Once()
	api.On("KVGet", "dismiss_ch-dm_room-1").Return([]byte(`[]`), nil).Once()

	var dismissWrites [][]byte
	api.On("KVSetWithOptions", "dismiss_ch-dm_room-1",
		mock.AnythingOfType("[]uint8"), mock.AnythingOfType("model.PluginKVSetOptions")).
		Run(func(args mock.Arguments) { dismissWrites = append(dismissWrites, args.Get(1).([]byte)) }).
		Return(true, (*model.AppError)(nil)).
		Times(2)

	var broadcasts []string
	postUpdated := false
	h := &Handlers{
		Store:         store.New(api),
		OpenTalk:      opentalk.NewClient(otSrv.URL),
		RoomserverURL: "wss://rs.example",
		BroadcastFunc: func(event string, _ map[string]any, _ *model.WebsocketBroadcast) {
			broadcasts = append(broadcasts, event)
		},
		IsChannelMember: func(_, _ string) bool { return true },
		ChannelMembersOf: func(string) []string {
			return []string{"u-host", "alice", "bob"}
		},
		PostGetter:  func(id string) (*model.Post, error) { return &model.Post{Id: id}, nil },
		PostUpdater: func(*model.Post) error { postUpdated = true; return nil },
	}

	router := mux.NewRouter()
	router.HandleFunc("/api/v1/meetings/{room_id}/join", h.MeetingsJoin).Methods(nethttp.MethodPost)
	router.HandleFunc("/api/v1/meetings/dismiss", h.MeetingsDismiss).Methods(nethttp.MethodPost)

	joinBody := strings.NewReader(`{"channel_id":"ch-dm","device_secret":"dev"}`)
	joinReq := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/room-1/join", joinBody)
	joinReq.Header.Set("Mattermost-User-ID", "alice")
	joinRR := httptest.NewRecorder()
	router.ServeHTTP(joinRR, joinReq)
	require.Equal(t, nethttp.StatusOK, joinRR.Code, joinRR.Body.String())

	require.Len(t, dismissWrites, 1)
	assert.JSONEq(t, `[]`, string(dismissWrites[0]), "join must clear the joiner's own dismissal")

	dismissBody := strings.NewReader(`{"channel_id":"ch-dm","room_id":"room-1"}`)
	dismissReq := httptest.NewRequest(nethttp.MethodPost, "/api/v1/meetings/dismiss", dismissBody)
	dismissReq.Header.Set("Mattermost-User-ID", "bob")
	dismissRR := httptest.NewRecorder()
	router.ServeHTTP(dismissRR, dismissReq)
	require.Equal(t, nethttp.StatusNoContent, dismissRR.Code, dismissRR.Body.String())

	assert.NotContains(t, broadcasts, "meeting_ended",
		"quorum must not be complete while alice has joined")
	assert.False(t, postUpdated, "meeting post must not flip to MISSED")
	api.AssertNotCalled(t, "KVDelete", mock.Anything)
}

func TestEndMeetingFor_DeletesDismissals(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{ChannelID: "ch-1", RoomID: "room-1", HostUserID: "host-uid"}
	api.On("KVDelete", "meeting_ch-1").Return(nil)
	api.On("KVDelete", "dismiss_ch-1_room-1").Return(nil)

	h := &Handlers{Store: store.New(api)}

	_, err := h.endMeetingFor(context.Background(), am)
	require.NoError(t, err)
	api.AssertCalled(t, "KVDelete", "dismiss_ch-1_room-1")
}

func TestRouter_PostActionRoutesRegistered(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil).Maybe()
	h := &Handlers{Store: store.New(api)}

	router := NewRouter(h)

	for _, path := range []string{
		"/api/v1/meetings/post-action/end",
		"/api/v1/meetings/post-action/dismiss",
	} {
		body, _ := json.Marshal(model.PostActionIntegrationRequest{
			Context: map[string]any{
				"channel_id": "ch-x",
				"room_id":    "room-x",
			},
		})
		req := httptest.NewRequest(nethttp.MethodPost, path, bytes.NewReader(body))
		req.Header.Set("Mattermost-User-ID", "any-uid")
		rr := httptest.NewRecorder()
		router.ServeHTTP(rr, req)
		assert.NotEqual(t, nethttp.StatusNotFound, rr.Code, "route %s must be registered", path)
	}
}
