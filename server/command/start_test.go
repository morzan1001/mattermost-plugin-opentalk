package command

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestStart_CreatesMeeting(t *testing.T) {
	api := &plugintest.API{}
	api.On("PublishWebSocketEvent", callJoinRequestEvent,
		map[string]any{"channel_id": "ch-7", "room_id": "room-1", "action": "start"},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool {
			return b.UserId == "u1" && b.ChannelId == "" && b.TeamId == "" && b.ConnectionId == "" && len(b.OmitUsers) == 0
		}),
	).Return()

	var capturedChannel, capturedHost, capturedSecret string
	h := newHandler(api)
	h.Meetings = stubMeetings{create: func(channelID, hostUserID, deviceSecret string) (*meeting.Started, error) {
		capturedChannel, capturedHost, capturedSecret = channelID, hostUserID, deviceSecret
		return &meeting.Started{Meeting: &store.ActiveMeeting{EventID: "event-1", RoomID: "room-1"}}, nil
	}}

	resp, _ := h.Execute(&model.CommandArgs{UserId: "u1", ChannelId: "ch-7", Command: "/opentalk start"})
	assert.Equal(t, "The call is opening in Mattermost. If nothing happens, [open it in the browser](https://opentalk.example/room/room-1) (for example on mobile).", resp.Text)
	assert.Equal(t, "ch-7", capturedChannel)
	assert.Equal(t, "u1", capturedHost)
	assert.Empty(t, capturedSecret, "no client connects from a slash command, so the host is not started")
	api.AssertExpectations(t)
}

func TestStart_ExplainsFailuresWithoutUpstreamDetails(t *testing.T) {
	upstream := &opentalk.APIError{Method: "POST", Path: "/v1/events", Status: http.StatusInternalServerError, Body: "internal host db-7.corp"}
	cases := []struct {
		err  error
		text string
	}{
		{store.ErrMeetingAlreadyActive, "A call is already running in this channel. Use /opentalk join to join it."},
		{meeting.ErrForbidden, "cannot start a call in this channel"},
		{connection.ErrNotConnected, "not connected to OpenTalk"},
		{fmt.Errorf("%w: invalid_grant", connection.ErrReauthRequired), "has expired"},
		{fmt.Errorf("%w: %w", connection.ErrTokenRejected, upstream), "audience mapper"},
		{fmt.Errorf("%w: dial tcp: timeout", oidc.ErrUnavailable), "cannot be reached"},
		{fmt.Errorf("create event: %w", upstream), "check the server log"},
		{fmt.Errorf("create event: %w", &opentalk.APIError{Status: http.StatusForbidden, Code: "feature_disabled", Body: "x"}), "does not allow guests"},
	}
	for _, tc := range cases {
		t.Run(tc.text, func(t *testing.T) {
			api := &plugintest.API{}
			api.On("LogWarn", "[opentalk] /opentalk start failed", "user", "u1", "channel", "ch", "err", tc.err.Error()).Return().Maybe()
			h := newHandler(api)
			h.Meetings = stubMeetings{create: func(string, string, string) (*meeting.Started, error) { return nil, tc.err }}

			resp, _ := h.Execute(&model.CommandArgs{UserId: "u1", ChannelId: "ch", Command: "/opentalk start"})

			assert.Contains(t, resp.Text, tc.text)
			assert.NotContains(t, resp.Text, "db-7.corp")
			assert.NotContains(t, resp.Text, "/v1/events")
		})
	}
}

func TestStart_GermanFailure(t *testing.T) {
	api := &plugintest.API{}
	api.On("LogWarn", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return()
	h := newHandler(api)
	h.LocaleOf = func(string) string { return "de" }
	h.Meetings = stubMeetings{create: func(string, string, string) (*meeting.Started, error) {
		return nil, fmt.Errorf("%w: x", oidc.ErrUnavailable)
	}}

	resp, _ := h.Execute(&model.CommandArgs{UserId: "u1", ChannelId: "ch", Command: "/opentalk start"})
	assert.Contains(t, resp.Text, "nicht erreichbar")
}

func TestStart_GermanReplies(t *testing.T) {
	upstream := &opentalk.APIError{Method: "POST", Path: "/v1/events", Status: http.StatusInternalServerError, Body: "x"}
	cases := []struct {
		name string
		err  error
		text string
	}{
		{"started", nil, "Der Anruf wird in Mattermost geöffnet. Falls nichts passiert, [öffne ihn im Browser](https://opentalk.example/room/room-1) (zum Beispiel auf dem Handy)."},
		{"already running", store.ErrMeetingAlreadyActive, "In diesem Kanal läuft schon ein Anruf. Mit /opentalk join trittst du bei."},
		{"forbidden", meeting.ErrForbidden, "In diesem Kanal kannst du keinen Anruf starten."},
		{"guests not allowed", &opentalk.APIError{Status: http.StatusForbidden, Code: "feature_disabled", Body: "x"}, "Dein OpenTalk-Tarif erlaubt keine Gäste. Anrufe aus Mattermost brauchen aber Gäste. Bitte wende dich an deine Systemadministration."},
		{"reauth", fmt.Errorf("%w: invalid_grant", connection.ErrReauthRequired), "Deine OpenTalk-Verbindung ist abgelaufen. Mit /opentalk connect verbindest du dich erneut."},
		{"failure", upstream, "Der Anruf konnte nicht gestartet werden. Wenn das wieder passiert, bitte deine Systemadministration, das Server-Log zu prüfen."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			api := &plugintest.API{}
			api.On("LogWarn", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
			if tc.err == nil {
				api.On("PublishWebSocketEvent", callJoinRequestEvent, mock.Anything, mock.Anything).Return()
			}
			h := newHandler(api)
			h.LocaleOf = func(string) string { return "de" }
			h.Meetings = stubMeetings{create: func(string, string, string) (*meeting.Started, error) {
				if tc.err != nil {
					return nil, tc.err
				}
				return &meeting.Started{Meeting: &store.ActiveMeeting{EventID: "event-1", RoomID: "room-1"}}, nil
			}}

			resp, _ := h.Execute(&model.CommandArgs{UserId: "u1", ChannelId: "ch", Command: "/opentalk start"})

			assert.Equal(t, tc.text, resp.Text)
		})
	}
}
