package meeting

import (
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const deviceSecret = "dev-secret-0123456789"

var ctx = context.Background()

func TestCreate_RingsADirectCallAndStartsTheHost(t *testing.T) {
	e := newEnv(t)

	started, err := e.svc.Create(ctx, "dm", "host", deviceSecret)
	require.NoError(t, err)

	create := e.ctl.callsTo(http.MethodPost, "/v1/events")
	require.Len(t, create, 1)
	assert.Equal(t, "Bearer tok-host", create[0].auth)
	assert.Equal(t, "direct_access", create[0].body["guest_access"])
	assert.Equal(t, "Mattermost call", create[0].body["title"])
	start := e.ctl.callsTo(http.MethodPost, "/v1/rooms/"+roomID+"/start")
	require.Len(t, start, 1)
	assert.Equal(t, "Bearer tok-host", start[0].auth, "the host starts its own room and so becomes moderator")
	assert.Equal(t, map[string]any{"device_secret": deviceSecret}, start[0].body)
	assert.Equal(t, "wss://controller.example/v1/signaling/"+token, started.WebSocketURL)

	am := e.stored(t, "dm")
	require.NotNil(t, am)
	assert.Equal(t, eventID, am.EventID, "the event id is needed to end the meeting")
	assert.Equal(t, roomID, am.RoomID)
	assert.Equal(t, started.Meeting.PostID, am.PostID, "the record is written once, with the card")
	card := e.api.posts[am.PostID]
	require.NotNil(t, card)
	assert.Equal(t, "bot-uid", card.UserId)
	assert.Equal(t, "custom_opentalk_meeting", card.Type)

	rings := e.api.eventsNamed("incoming_call")
	require.Len(t, rings, 2)
	assert.Equal(t, "dm", rings[0].broadcast.ChannelId)
	assert.True(t, rings[0].broadcast.OmitUsers["host"], "the host must not ring in its own other sessions")
	assert.Equal(t, "bob", rings[1].broadcast.UserId)
	assert.Equal(t, am.PostID, rings[1].payload["post_id"])
	assert.Equal(t, am.RungAt.UnixMilli(), rings[0].payload["rung_at"])
	assert.Equal(t, rings[0].payload["rung_at"], rings[1].payload["rung_at"], "both scopes carry the same ring id")
	require.Len(t, e.api.pushes, 1)
	assert.Equal(t, "bob", e.api.pushes[0].userID)
	assert.Equal(t, "Anruf von Alice Tester", e.api.pushes[0].push.Message, "pushes use the recipient's locale")
}

// The push proxy can be slow, and the host's signaling token expires 30 s after its start.
func TestCreate_ReturnsWithoutWaitingForThePushes(t *testing.T) {
	inLine := inBackground
	inBackground = inGoroutine
	t.Cleanup(func() { inBackground = inLine })
	e := newEnv(t)
	release := make(chan struct{})
	e.api.pushGate = release

	created := make(chan error, 1)
	go func() {
		_, err := e.svc.Create(ctx, "dm", "host", deviceSecret)
		created <- err
	}()
	select {
	case err := <-created:
		require.NoError(t, err)
	case <-time.After(5 * time.Second):
		close(release)
		t.Fatal("Create waited for the push")
	}

	close(release)
	pushed := func() int {
		e.api.mu.Lock()
		defer e.api.mu.Unlock()
		return len(e.api.pushes)
	}
	assert.Eventually(t, func() bool { return pushed() == 1 }, 5*time.Second, time.Millisecond)
}

func TestCreate_ChannelMeetingShowsTheToast(t *testing.T) {
	e := newEnv(t)

	_, err := e.svc.Create(ctx, "town", "host", deviceSecret)
	require.NoError(t, err)

	toast := e.api.eventsNamed("meeting_started")
	require.Len(t, toast, 1)
	assert.Equal(t, "town", toast[0].broadcast.ChannelId)
	assert.True(t, toast[0].broadcast.OmitUsers["host"])
	assert.Empty(t, e.api.eventsNamed("incoming_call"))
	assert.Empty(t, e.api.pushes)
}

func TestCreate_WithoutDeviceSecretLeavesTheHostUnstarted(t *testing.T) {
	e := newEnv(t)

	started, err := e.svc.Create(ctx, "town", "host", "")
	require.NoError(t, err)

	assert.Empty(t, started.WebSocketURL)
	assert.Empty(t, e.ctl.callsTo(http.MethodPost, "/v1/rooms/"+roomID+"/start"))
	assert.NotNil(t, e.stored(t, "town"))
}

func TestCreate_WaitingRoomHoldsGuests(t *testing.T) {
	for _, channelID := range []string{"town", "gm"} {
		t.Run(channelID, func(t *testing.T) {
			e := newEnv(t)
			e.svc.WaitingRoom = true

			_, err := e.svc.Create(ctx, channelID, "host", "")
			require.NoError(t, err)

			assert.Equal(t, "waiting_room", e.ctl.callsTo(http.MethodPost, "/v1/events")[0].body["guest_access"])
		})
	}
}

func TestCreate_WaitingRoomDoesNotHoldTheCalleeOfADirectMessage(t *testing.T) {
	e := newEnv(t)
	e.svc.WaitingRoom = true

	_, err := e.svc.Create(ctx, "dm", "host", "")
	require.NoError(t, err)

	assert.Equal(t, "direct_access", e.ctl.callsTo(http.MethodPost, "/v1/events")[0].body["guest_access"])
}

func TestCreate_DialInDetailsOnlyWhenShown(t *testing.T) {
	for _, show := range []bool{true, false} {
		t.Run(fmt.Sprint("show=", show), func(t *testing.T) {
			e := newEnv(t)
			e.svc.ShowDialInDetails = show
			e.ctl.callIn = `{"tel":"+493012345678","id":"7787582435","password":"4858609251"}`

			_, err := e.svc.Create(ctx, "town", "host", "")
			require.NoError(t, err)

			am := e.stored(t, "town")
			card := e.api.posts[am.PostID]
			if show {
				assert.Equal(t, []string{"+493012345678", "7787582435", "4858609251"}, []string{am.DialInNumber, am.DialInID, am.DialInPIN})
				assert.Equal(t, "7787582435", card.GetProp("dial_in_id"))
			} else {
				assert.Empty(t, am.DialInNumber)
				assert.Nil(t, card.GetProp("dial_in_number"))
			}
		})
	}
}

func TestCreate_DeletesTheEventWhenAnyLaterStepFails(t *testing.T) {
	cases := []struct {
		name  string
		setup func(e *env)
	}{
		{"host start fails", func(e *env) { e.ctl.fail["POST /v1/rooms/"+roomID+"/start"] = http.StatusInternalServerError }},
		{"card cannot be posted", func(e *env) { e.api.failCreatePost = true }},
		{"record cannot be written", func(e *env) {
			e.api.interfere = func() { e.api.failKey = "meeting_dm" }
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			tc.setup(e)

			_, err := e.svc.Create(ctx, "dm", "host", deviceSecret)
			require.Error(t, err)

			deletes := e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID)
			require.Len(t, deletes, 1)
			assert.Equal(t, "/v1/events/"+eventID+"?suppress_email_notification=true", deletes[0].uri)
			assert.Equal(t, "Bearer tok-host", deletes[0].auth)
			e.api.failKey = ""
			assert.Nil(t, e.stored(t, "dm"))
			assert.Empty(t, e.api.posts, "no card may stay behind for a meeting that does not exist")
			assert.Empty(t, e.api.eventsNamed("incoming_call"))
		})
	}
}

// Another node wins the channel between the check and the write: this node's event and card go,
// and the caller gets the winner.
func TestCreate_RaceLoserDeletesItsEventAndCard(t *testing.T) {
	e := newEnv(t)
	winner := &store.ActiveMeeting{ChannelID: "dm", RoomID: "room-winner", PostID: "post-winner", HostUserID: "bob"}
	e.api.interfere = func() { require.NoError(t, e.svc.Store.CreateActiveMeetingAtomic(encKey, winner)) }

	started, err := e.svc.Create(ctx, "dm", "host", deviceSecret)

	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)
	assert.Equal(t, "room-winner", started.Meeting.RoomID)
	assert.Len(t, e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID), 1)
	assert.Empty(t, e.api.posts)
}

// Joining a running meeting through the conflict needs no OpenTalk token, so a dead connection must not block it.
func TestCreate_ReturnsTheRunningMeetingWithoutAToken(t *testing.T) {
	e := newEnv(t)
	running := e.seed(t, "dm", func(am *store.ActiveMeeting) { am.HostUserID = "bob" })
	e.svc.Connections = fakeConnections{errs: map[string]error{"host": connection.ErrReauthRequired}}

	started, err := e.svc.Create(ctx, "dm", "host", deviceSecret)

	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)
	assert.Equal(t, running.PostID, started.Meeting.PostID)
	assert.Zero(t, e.ctl.callCount())
	assert.Empty(t, e.api.eventsNamed("incoming_call"), "only the host rings its call again")
}

func TestCreate_HostRingsAgainOncePerRingAndSkipsWhoAnswered(t *testing.T) {
	e := newEnv(t)
	e.api.members["gm"] = append(e.api.members["gm"], model.ChannelMember{ChannelId: "gm", UserId: "dave"})
	e.api.users["dave"] = &model.User{Id: "dave", Username: "dave"}
	e.seed(t, "gm", func(am *store.ActiveMeeting) {
		am.Joiners = []string{"bob"}
		am.Dismissed = []string{"carol"}
	})

	_, err := e.svc.Create(ctx, "gm", "host", deviceSecret)
	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)

	rings := e.api.eventsNamed("incoming_call")
	require.Len(t, rings, 2)
	assert.Equal(t, map[string]bool{"host": true, "bob": true, "carol": true}, rings[0].broadcast.OmitUsers)
	assert.Equal(t, "dave", rings[1].broadcast.UserId)
	require.Len(t, e.api.pushes, 1)
	assert.Equal(t, "dave", e.api.pushes[0].userID)

	_, err = e.svc.Create(ctx, "gm", "host", deviceSecret)
	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)
	assert.Len(t, e.api.eventsNamed("incoming_call"), 2, "no second ring while the first one still rings")
}

func TestCreate_RingAgainChangesRungAt(t *testing.T) {
	e := newEnv(t)
	seeded := e.seed(t, "dm", nil)

	_, err := e.svc.Create(ctx, "dm", "host", deviceSecret)
	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)

	first := e.api.eventsNamed("incoming_call")
	require.Len(t, first, 2)
	firstRungAt := first[0].payload["rung_at"]
	assert.Equal(t, e.stored(t, "dm").RungAt.UnixMilli(), firstRungAt)
	assert.NotEqual(t, seeded.RungAt.UnixMilli(), firstRungAt)

	am, raw, err := e.svc.Store.LoadActiveMeetingRaw(encKey, "dm")
	require.NoError(t, err)
	am.RungAt = time.Now().UTC().Add(-2 * ringDuration)
	saved, err := e.svc.Store.SaveActiveMeetingCAS(encKey, am, raw)
	require.NoError(t, err)
	require.True(t, saved)
	time.Sleep(2 * time.Millisecond)

	_, err = e.svc.Create(ctx, "dm", "host", deviceSecret)
	require.ErrorIs(t, err, store.ErrMeetingAlreadyActive)

	all := e.api.eventsNamed("incoming_call")
	require.Len(t, all, 4)
	assert.Equal(t, all[0].payload["rung_at"], all[1].payload["rung_at"])
	assert.Equal(t, all[2].payload["rung_at"], all[3].payload["rung_at"])
	secondRungAt := all[2].payload["rung_at"]
	assert.Equal(t, e.stored(t, "dm").RungAt.UnixMilli(), secondRungAt)
	assert.NotEqual(t, firstRungAt, secondRungAt, "a genuine re-ring gets a new ring id")
}

func TestCreate_ReplacesARecordItCannotDecrypt(t *testing.T) {
	e := newEnv(t)
	foreign, err := crypto.Encrypt([]byte("another-key-of-at-least-32-bytes!"), []byte(`{}`), []byte("meeting_town"))
	require.NoError(t, err)
	e.api.kv["meeting_town"] = foreign

	_, err = e.svc.Create(ctx, "town", "host", "")
	require.NoError(t, err)

	assert.Equal(t, roomID, e.stored(t, "town").RoomID)
}

func TestCreate_StopsWhenTheRecordCannotBeRead(t *testing.T) {
	e := newEnv(t)
	e.api.failKey = "meeting_town"

	_, err := e.svc.Create(ctx, "town", "host", "")

	require.Error(t, err)
	assert.NotErrorIs(t, err, store.ErrMeetingAlreadyActive)
	assert.Zero(t, e.ctl.callCount(), "an unreadable record must not be taken for a free channel")
}

func TestCreate_NeedsTheRightToPostInTheChannel(t *testing.T) {
	cases := []struct {
		name  string
		user  string
		setup func(e *env)
	}{
		{"not a member", "carol", func(*env) {}},
		{"moderated channel", "bob", func(e *env) { e.api.cannotPost["bob town"] = true }},
		{"archived channel", "bob", func(e *env) { e.api.channels["town"].DeleteAt = 1 }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			tc.setup(e)

			_, err := e.svc.Create(ctx, "town", tc.user, deviceSecret)

			require.ErrorIs(t, err, ErrForbidden)
			assert.Zero(t, e.ctl.callCount())
			assert.Empty(t, e.api.posts)
			assert.Empty(t, e.api.eventsNamed("meeting_started"))
		})
	}
}

func TestJoin_HostStartsWithItsToken(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)

	websocketURL, err := e.svc.Join(ctx, "dm", roomID, "host", deviceSecret)
	require.NoError(t, err)

	assert.Equal(t, "wss://controller.example/v1/signaling/"+token, websocketURL)
	calls := e.ctl.callsTo(http.MethodPost, "/v1/rooms/"+roomID+"/start")
	require.Len(t, calls, 1)
	assert.Equal(t, "Bearer tok-host", calls[0].auth)
	assert.Empty(t, e.stored(t, "dm").Joiners, "the host is no joiner")
}

func TestJoin_OthersStartAsGuestsAndAreRecorded(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)

	_, err := e.svc.Join(ctx, "dm", roomID, "bob", deviceSecret)
	require.NoError(t, err)

	calls := e.ctl.callsTo(http.MethodPost, "/v1/rooms/"+roomID+"/start")
	require.Len(t, calls, 1)
	assert.Empty(t, calls[0].auth)
	assert.Equal(t, map[string]any{"device_secret": deviceSecret}, calls[0].body, "the display name goes into signaling")
	assert.Equal(t, []string{"bob"}, e.stored(t, "dm").Joiners)
	stop := e.api.eventsNamed("incoming_call_dismissed")
	require.Len(t, stop, 1)
	assert.Equal(t, "bob", stop[0].broadcast.UserId, "only the joiner's own sessions stop ringing")
}

func TestWebsocketURL(t *testing.T) {
	cases := []struct {
		address, override, want string
	}{
		{"https://controller.example/", "", "wss://controller.example/v1/signaling/" + token},
		{"http://localhost:8090/", "", "ws://localhost:8090/v1/signaling/" + token},
		{"https://controller.example", "", "wss://controller.example/v1/signaling/" + token},
		{"http://controller.internal:8090/", "https://opentalk.example/signaling/", "wss://opentalk.example/signaling/v1/signaling/" + token},
		{"http://controller.internal:8090/", "wss://opentalk.example", "wss://opentalk.example/v1/signaling/" + token},
	}
	for _, tc := range cases {
		t.Run(tc.address+" "+tc.override, func(t *testing.T) {
			svc := &Service{SignalingURLOverride: tc.override}
			got, err := svc.websocketURL(&opentalk.StartResponse{Token: token, RoomserverAddress: tc.address})
			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
		})
	}

	_, err := (&Service{}).websocketURL(&opentalk.StartResponse{Token: token, RoomserverAddress: "ftp://controller.example/"})
	require.ErrorIs(t, err, opentalk.ErrUnexpectedResponse)
}

func TestJoin_HostWithoutConnectionIsNotDemotedToGuest(t *testing.T) {
	connectionErrors := []struct {
		name    string
		connErr error
		want    error
	}{
		{"not connected", connection.ErrNotConnected, connection.ErrNotConnected},
		{"reauth required", fmt.Errorf("%w: invalid_grant", connection.ErrReauthRequired), connection.ErrReauthRequired},
	}
	for _, channelID := range []string{"town", "gm", "dm"} {
		for _, tc := range connectionErrors {
			t.Run(channelID+"/"+tc.name, func(t *testing.T) {
				e := newEnv(t)
				e.svc.WaitingRoom = true
				e.seed(t, channelID, nil)
				e.svc.Connections = fakeConnections{errs: map[string]error{"host": tc.connErr}}

				_, err := e.svc.Join(ctx, channelID, roomID, "host", deviceSecret)
				require.ErrorIs(t, err, tc.want)
				assert.Zero(t, e.ctl.callCount(), "a disconnected host must not be started as a guest")
				assert.NotNil(t, e.stored(t, channelID))

				e.svc.Connections = fakeConnections{}
				websocketURL, err := e.svc.Join(ctx, channelID, roomID, "host", deviceSecret)
				require.NoError(t, err)
				assert.Equal(t, "wss://controller.example/v1/signaling/"+token, websocketURL)
				starts := e.ctl.callsTo(http.MethodPost, "/v1/rooms/"+roomID+"/start")
				require.Len(t, starts, 1)
				assert.Equal(t, "Bearer tok-host", starts[0].auth, "after reconnecting the host starts as owner and moderator")
				assert.Equal(t, map[string]any{"device_secret": deviceSecret}, starts[0].body)
				assert.Empty(t, e.stored(t, channelID).Joiners, "the host is never a joiner")
			})
		}
	}
}

func TestJoin_NeedsTheRunningMeeting(t *testing.T) {
	e := newEnv(t)

	_, err := e.svc.Join(ctx, "dm", roomID, "bob", deviceSecret)
	require.ErrorIs(t, err, ErrNoMeeting)

	e.seed(t, "dm", nil)
	_, err = e.svc.Join(ctx, "dm", "another-room", "bob", deviceSecret)
	require.ErrorIs(t, err, ErrNoMeeting)

	_, err = e.svc.Join(ctx, "dm", roomID, "carol", deviceSecret)
	require.ErrorIs(t, err, ErrForbidden)
	assert.Zero(t, e.ctl.callCount())
}

func TestEndByHost_EndsTheMeetingEverywhere(t *testing.T) {
	e := newEnv(t)
	am := e.seed(t, "dm", nil)

	card, err := e.svc.EndByHost(ctx, "dm", "", "host")
	require.NoError(t, err)

	deletes := e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID)
	require.Len(t, deletes, 1, "deleting the event closes the room for everyone in it")
	assert.Equal(t, "Bearer tok-host", deletes[0].auth)
	assert.Nil(t, e.stored(t, "dm"))
	require.NotNil(t, card)
	assert.Equal(t, "ENDED", card.GetProp("status"))
	assert.Equal(t, "ENDED", e.api.posts[am.PostID].GetProp("status"))
	ended := e.api.eventsNamed("meeting_ended")
	require.Len(t, ended, 1)
	assert.Equal(t, "dm", ended[0].broadcast.ChannelId)
	assert.Equal(t, roomID, ended[0].payload["room_id"])
	assert.NotContains(t, ended[0].payload, "outcome", "only a missed call names an outcome")
}

func TestEndByHost_OnlyTheHostEndsOnlyItsMeeting(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)

	_, err := e.svc.EndByHost(ctx, "dm", "", "bob")
	require.ErrorIs(t, err, ErrNotHost)
	_, err = e.svc.EndByHost(ctx, "dm", "an-earlier-room", "host")
	require.ErrorIs(t, err, ErrNoMeeting, "a stale card must not end the meeting that runs now")

	assert.NotNil(t, e.stored(t, "dm"))
	assert.Zero(t, e.ctl.callCount())
}

func TestEndByHost_NonMembersAreForbiddenWithOrWithoutAMeeting(t *testing.T) {
	t.Run("no meeting", func(t *testing.T) {
		e := newEnv(t)

		_, err := e.svc.EndByHost(ctx, "dm", "", "carol")
		require.ErrorIs(t, err, ErrForbidden)
		_, err = e.svc.EndByHost(ctx, "dm", roomID, "carol")
		require.ErrorIs(t, err, ErrForbidden)
		assert.Zero(t, e.ctl.callCount())
	})

	t.Run("running meeting", func(t *testing.T) {
		e := newEnv(t)
		e.seed(t, "dm", nil)

		_, err := e.svc.EndByHost(ctx, "dm", "", "carol")
		require.ErrorIs(t, err, ErrForbidden)
		assert.NotErrorIs(t, err, ErrNoMeeting, "a non-member must not learn whether a meeting exists")

		assert.NotNil(t, e.stored(t, "dm"))
		assert.Zero(t, e.ctl.callCount())
		assert.Empty(t, e.api.eventsNamed("meeting_ended"))
	})

	t.Run("host removed from the channel", func(t *testing.T) {
		e := newEnv(t)
		e.seed(t, "dm", nil)
		e.api.members["dm"] = []model.ChannelMember{{ChannelId: "dm", UserId: "bob"}}

		_, err := e.svc.EndByHost(ctx, "dm", roomID, "host")
		require.ErrorIs(t, err, ErrForbidden)
		assert.NotNil(t, e.stored(t, "dm"))
		assert.Zero(t, e.ctl.callCount())
	})
}

func TestEndByHost_EndsEvenWhenOpenTalkCannotBeTold(t *testing.T) {
	cases := []struct {
		name         string
		notConnected bool
		deleteStatus int
		told         bool
		want         string
	}{
		{name: "host disconnected", notConnected: true, want: "not connected to OpenTalk"},
		{name: "controller error", deleteStatus: http.StatusInternalServerError, want: "deleting the OpenTalk event failed"},
		{name: "event already gone", deleteStatus: http.StatusForbidden, told: true, want: "already deleted"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			e.seed(t, "dm", nil)
			if tc.notConnected {
				e.svc.Connections = fakeConnections{errs: map[string]error{"host": connection.ErrNotConnected}}
			}
			if tc.deleteStatus != 0 {
				e.ctl.fail["DELETE /v1/events/"+eventID] = tc.deleteStatus
			}

			card, err := e.svc.EndByHost(ctx, "dm", roomID, "host")

			if tc.told {
				require.NoError(t, err)
			} else {
				require.ErrorIs(t, err, ErrEventNotDeleted, "the host's client then dismisses everyone itself")
			}
			assert.Equal(t, "ENDED", card.GetProp("status"))
			assert.Nil(t, e.stored(t, "dm"))
			assert.Len(t, e.api.eventsNamed("meeting_ended"), 1)
			logged := e.api.warns
			if tc.told {
				logged = e.api.infos
			}
			assert.Contains(t, fmt.Sprint(logged), tc.want)
		})
	}
}

func TestEndByHost_RetriesAfterAConcurrentWrite(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	e.api.interfere = func() { require.NoError(t, e.svc.Heartbeat("dm", roomID, "host")) }

	_, err := e.svc.EndByHost(ctx, "dm", roomID, "host")
	require.NoError(t, err)

	assert.Nil(t, e.stored(t, "dm"))
	assert.Len(t, e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID), 1)
}

func TestEndIfStale_EndsAtTheLastSignOfLife(t *testing.T) {
	e := newEnv(t)
	lastHeartbeat := time.Now().UTC().Add(-7 * time.Minute).Truncate(time.Second)
	am := e.seed(t, "dm", func(am *store.ActiveMeeting) {
		am.HostHeartbeatReceived = true
		am.LastHeartbeat = lastHeartbeat
	})

	ended, err := e.svc.EndIfStale(ctx, "dm", func(*store.ActiveMeeting) bool { return true })
	require.NoError(t, err)

	require.NotNil(t, ended)
	assert.Nil(t, e.stored(t, "dm"))
	assert.Len(t, e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID), 1, "a reaped meeting must close its OpenTalk room too")
	assert.EqualValues(t, lastHeartbeat.Unix(), e.api.posts[am.PostID].GetProp("ended_at"))
}

// Nobody waits for the reaper or a decline, so an event OpenTalk kept is only logged.
func TestEndIfStaleAndMissed_EndEvenWhenOpenTalkCannotBeTold(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	e.ctl.fail["DELETE /v1/events/"+eventID] = http.StatusInternalServerError

	ended, err := e.svc.EndIfStale(ctx, "dm", func(*store.ActiveMeeting) bool { return true })
	require.NoError(t, err)
	assert.NotNil(t, ended)

	e.seed(t, "dm", nil)
	outcome, card, err := e.svc.Dismiss(ctx, "dm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, Missed, outcome)
	assert.Equal(t, "MISSED", card.GetProp("status"))
	assert.Contains(t, fmt.Sprint(e.api.warns), "deleting the OpenTalk event failed")
}

func TestEndIfStale_KeepsAMeetingThatCameBackToLife(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	stale := func(am *store.ActiveMeeting) bool { return !am.HostHeartbeatReceived }

	ended, err := e.svc.EndIfStale(ctx, "dm", func(*store.ActiveMeeting) bool { return false })
	require.NoError(t, err)
	assert.Nil(t, ended)

	e.api.interfere = func() { require.NoError(t, e.svc.Heartbeat("dm", roomID, "host")) }
	ended, err = e.svc.EndIfStale(ctx, "dm", stale)
	require.NoError(t, err)
	assert.Nil(t, ended, "a heartbeat between the check and the delete keeps the meeting")

	assert.NotNil(t, e.stored(t, "dm"))
	assert.Zero(t, e.ctl.callCount())
}

func TestDismiss_LastRecipientMakesTheCallMissed(t *testing.T) {
	e := newEnv(t)
	am := e.seed(t, "dm", nil)

	outcome, card, err := e.svc.Dismiss(ctx, "dm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)

	assert.Equal(t, Missed, outcome)
	require.NotNil(t, card)
	assert.Equal(t, "MISSED", card.GetProp("status"))
	assert.Equal(t, "MISSED", e.api.posts[am.PostID].GetProp("status"))
	assert.Nil(t, e.stored(t, "dm"))
	assert.Len(t, e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID), 1)
	ended := e.api.eventsNamed("meeting_ended")
	require.Len(t, ended, 1)
	assert.Equal(t, "declined", ended[0].payload["outcome"])
	assert.Equal(t, []string{"bob"}, ended[0].payload["declined_user_ids"])
}

func TestDismiss_AllTimeoutsEndAsNoAnswer(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)

	outcome, card, err := e.svc.Dismiss(ctx, "dm", roomID, "bob", DismissTimeout)
	require.NoError(t, err)

	assert.Equal(t, Missed, outcome)
	require.NotNil(t, card)
	assert.Equal(t, "MISSED", card.GetProp("status"))
	ended := e.api.eventsNamed("meeting_ended")
	require.Len(t, ended, 1)
	assert.Equal(t, "no_answer", ended[0].payload["outcome"])
	assert.NotContains(t, ended[0].payload, "declined_user_ids")
}

// Bots and deactivated members can never decline, so the call is missed once the people did.
func TestDismiss_GroupCallIsMissedOnceEveryPersonDeclined(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "gm", nil)

	outcome, _, err := e.svc.Dismiss(ctx, "gm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, Declined, outcome)
	stored := e.stored(t, "gm")
	assert.Equal(t, []string{"bob"}, stored.Dismissed)
	assert.Equal(t, []string{"bob"}, stored.Declined)

	outcome, _, err = e.svc.Dismiss(ctx, "gm", roomID, "carol", DismissTimeout)
	require.NoError(t, err)
	assert.Equal(t, Missed, outcome)
	assert.Nil(t, e.stored(t, "gm"))
	ended := e.api.eventsNamed("meeting_ended")
	require.Len(t, ended, 1)
	assert.Equal(t, "declined", ended[0].payload["outcome"])
	assert.Equal(t, []string{"bob"}, ended[0].payload["declined_user_ids"], "only whoever declined is named, not who let it ring out")
}

func TestDismiss_LateExplicitDeclineAfterTimeoutIsRecorded(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "gm", nil)

	outcome, _, err := e.svc.Dismiss(ctx, "gm", roomID, "bob", DismissTimeout)
	require.NoError(t, err)
	assert.Equal(t, Declined, outcome)
	stored := e.stored(t, "gm")
	assert.Equal(t, []string{"bob"}, stored.Dismissed)
	assert.Empty(t, stored.Declined)

	outcome, _, err = e.svc.Dismiss(ctx, "gm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, Declined, outcome)
	stored = e.stored(t, "gm")
	assert.Equal(t, []string{"bob"}, stored.Dismissed, "the late decline must not duplicate the dismissal")
	assert.Equal(t, []string{"bob"}, stored.Declined)

	outcome, card, err := e.svc.Dismiss(ctx, "gm", roomID, "carol", DismissTimeout)
	require.NoError(t, err)
	assert.Equal(t, Missed, outcome)
	require.NotNil(t, card)
	assert.Equal(t, "MISSED", card.GetProp("status"))
	ended := e.api.eventsNamed("meeting_ended")
	require.Len(t, ended, 1)
	assert.Equal(t, "declined", ended[0].payload["outcome"])
	assert.Equal(t, []string{"bob"}, ended[0].payload["declined_user_ids"])
}

func TestDismiss_AnsweredCallIsNeverMissed(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	_, err := e.svc.Join(ctx, "dm", roomID, "bob", deviceSecret)
	require.NoError(t, err)

	outcome, card, err := e.svc.Dismiss(ctx, "dm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)

	assert.Equal(t, Declined, outcome)
	assert.Nil(t, card)
	assert.NotNil(t, e.stored(t, "dm"), "declining on another device after answering must not end the call")
	assert.Empty(t, e.api.eventsNamed("meeting_ended"))
}

// A join recorded between the decline's read and its write wins: the call is no longer missed.
func TestDismiss_LosesAgainstAConcurrentJoin(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	e.api.interfere = func() {
		_, err := e.svc.recordJoin("dm", roomID, "bob")
		require.NoError(t, err)
	}

	outcome, _, err := e.svc.Dismiss(ctx, "dm", roomID, "bob", DismissDeclined)
	require.NoError(t, err)

	assert.Equal(t, Declined, outcome)
	assert.NotNil(t, e.stored(t, "dm"))
}

func TestDismiss_OnlyCallsCanBeDeclinedAndOnlyByRecipients(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "town", nil)
	e.seed(t, "dm", nil)

	outcome, _, err := e.svc.Dismiss(ctx, "town", roomID, "bob", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, NothingToDecline, outcome, "a channel meeting does not ring, so it cannot be declined")
	assert.Empty(t, e.stored(t, "town").Dismissed)

	outcome, _, err = e.svc.Dismiss(ctx, "dm", roomID, "host", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, HostDeclined, outcome)

	outcome, _, err = e.svc.Dismiss(ctx, "dm", "an-earlier-room", "bob", DismissDeclined)
	require.NoError(t, err)
	assert.Equal(t, NothingToDecline, outcome)

	_, _, err = e.svc.Dismiss(ctx, "dm", roomID, "carol", DismissDeclined)
	require.ErrorIs(t, err, ErrForbidden)

	assert.Empty(t, e.stored(t, "dm").Dismissed)
}

func TestHeartbeat_HostAndJoinersKeepTheMeetingAlive(t *testing.T) {
	for _, user := range []string{"host", "bob"} {
		t.Run(user, func(t *testing.T) {
			e := newEnv(t)
			before := e.seed(t, "dm", func(am *store.ActiveMeeting) { am.Joiners = []string{"bob"} })

			require.NoError(t, e.svc.Heartbeat("dm", roomID, user))

			after := e.stored(t, "dm")
			assert.True(t, after.HostHeartbeatReceived)
			assert.True(t, after.LastHeartbeat.After(before.LastHeartbeat))
		})
	}
}

// A client that missed the end of an earlier meeting in the channel keeps heartbeating; it must
// not keep the current meeting alive, not even when its user hosts that one too.
func TestHeartbeat_OthersCannotKeepTheMeetingAlive(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "gm", nil)
	raw := e.api.kv["meeting_gm"]

	require.NoError(t, e.svc.Heartbeat("gm", roomID, "bob"))
	require.NoError(t, e.svc.Heartbeat("gm", roomID, "an-outsider"))
	require.NoError(t, e.svc.Heartbeat("gm", "an-earlier-room", "host"))

	assert.Equal(t, raw, e.api.kv["meeting_gm"])
}

func TestHeartbeat_StoreFailureIsReported(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	e.api.interfere = func() { e.api.failKey = "meeting_dm" }

	require.Error(t, e.svc.Heartbeat("dm", roomID, "host"))
}

func TestCard_OnlyMeetingCardsTheUserCanRead(t *testing.T) {
	e := newEnv(t)
	am := e.seed(t, "dm", nil)
	other, appErr := e.api.CreatePost(&model.Post{ChannelId: "dm", UserId: "host", Message: "private"})
	require.Nil(t, appErr)

	assert.NotNil(t, e.svc.Card("dm", am.PostID, "bob"))
	assert.Nil(t, e.svc.Card("dm", other.Id, "bob"), "not a meeting card")
	assert.Nil(t, e.svc.Card("town", am.PostID, "bob"), "not in the named channel")
	assert.Nil(t, e.svc.Card("dm", am.PostID, "carol"), "not readable by the caller")
	assert.Nil(t, e.svc.Card("dm", "no-such-post", "bob"))
}

func TestListActive_RemovesRecordsItCannotDecrypt(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	foreign, err := crypto.Encrypt([]byte("another-key-of-at-least-32-bytes!"), []byte(`{}`), []byte("meeting_gm"))
	require.NoError(t, err)
	e.api.kv["meeting_gm"] = foreign
	e.api.kv["user_info_v2_x"] = []byte("not a meeting")

	list, err := e.svc.ListActive()
	require.NoError(t, err)

	require.Len(t, list, 1)
	assert.Equal(t, "dm", list[0].ChannelID)
	assert.NotContains(t, e.api.kv, "meeting_gm")
	assert.Contains(t, e.api.kv, "user_info_v2_x")
}

func TestCreate_CallPushFollowsTheServersPrivacySetting(t *testing.T) {
	cases := []struct {
		contents string
		message  string
	}{
		{model.FullNotification, "Incoming call from Alice Tester"},
		{model.GenericNotification, "Incoming call"},
		{model.GenericNoChannelNotification, "Incoming call"},
		{model.IdLoadedNotification, "Incoming call"},
	}
	for _, tc := range cases {
		t.Run(tc.contents, func(t *testing.T) {
			e := newEnv(t)
			e.api.users["bob"].Locale = "en"
			e.api.config.EmailSettings.PushNotificationContents = model.NewPointer(tc.contents)

			_, err := e.svc.Create(ctx, "dm", "host", "")
			require.NoError(t, err)

			require.Len(t, e.api.pushes, 1)
			assert.Equal(t, tc.message, e.api.pushes[0].push.Message)
			assert.Empty(t, e.api.pushes[0].push.SenderName)
		})
	}
}

func TestCreate_CallPushFollowsTheRecipientsSettings(t *testing.T) {
	now := model.GetMillis()
	cases := []struct {
		name       string
		userPush   string
		pushStatus string
		channel    model.StringMap
		status     *model.Status
		pushed     bool
	}{
		{name: "defaults, offline", pushed: true},
		{name: "push for mentions", userPush: model.UserNotifyMention, pushed: true},
		{name: "push off", userPush: model.UserNotifyNone},
		{name: "push off for this channel", userPush: model.UserNotifyAll, channel: model.StringMap{model.PushNotifyProp: model.ChannelNotifyNone}},
		{name: "channel muted", channel: model.StringMap{model.MarkUnreadNotifyProp: model.ChannelMarkUnreadMention}},
		{name: "do not disturb", status: &model.Status{Status: model.StatusDnd}},
		{name: "out of office", status: &model.Status{Status: model.StatusOutOfOffice}},
		{name: "online in this channel", status: &model.Status{Status: model.StatusOnline, ActiveChannel: "dm", LastActivityAt: now}},
		{name: "online elsewhere", status: &model.Status{Status: model.StatusOnline, ActiveChannel: "town", LastActivityAt: now}, pushed: true},
		{name: "push when away, online", pushStatus: model.StatusAway, status: &model.Status{Status: model.StatusOnline}},
		{name: "push when away, away", pushStatus: model.StatusAway, status: &model.Status{Status: model.StatusAway}, pushed: true},
		{name: "push when offline, away", pushStatus: model.StatusOffline, status: &model.Status{Status: model.StatusAway}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			e.api.users["bob"].NotifyProps = model.StringMap{model.PushNotifyProp: tc.userPush, model.PushStatusNotifyProp: tc.pushStatus}
			if tc.channel != nil {
				e.api.members["dm"][1].NotifyProps = tc.channel
			}
			if tc.status != nil {
				e.api.statuses["bob"] = tc.status
			}

			_, err := e.svc.Create(ctx, "dm", "host", "")
			require.NoError(t, err)

			assert.Equal(t, tc.pushed, len(e.api.pushes) == 1)
			assert.Len(t, e.api.eventsNamed("incoming_call"), 2, "the ring itself does not depend on push settings")
		})
	}
}

func TestEndByHost_DeletesTheEventEvenWhenTheRequestIsGone(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "dm", nil)
	var deleteCtx context.Context
	e.svc.Connections = ctxConnections{seen: &deleteCtx}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()

	_, err := e.svc.EndByHost(cancelled, "dm", roomID, "host")
	require.NoError(t, err)

	require.NotNil(t, deleteCtx)
	assert.NoError(t, deleteCtx.Err())
	assert.Len(t, e.ctl.callsTo(http.MethodDelete, "/v1/events/"+eventID), 1)
}

// ctxConnections records the context of the last token request.
type ctxConnections struct{ seen *context.Context }

func (c ctxConnections) WithAccessToken(ctx context.Context, mmUserID string, call func(token string) error) error {
	*c.seen = ctx
	return call("tok-" + mmUserID)
}
