package command

import (
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestJoin_NoActiveMeeting(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
	h := newHandler(api)
	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Contains(t, resp.Text, "no active call")

	h.LocaleOf = func(string) string { return "de" }
	resp, _ = h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Equal(t, "In diesem Kanal läuft kein Anruf. Mit /opentalk start beginnst du einen.", resp.Text)
}

func TestJoin_PrintsRoomURL(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID: "ch",
		RoomID:    "room-9",
		CreatedAt: time.Now(),
	}
	api.On("KVGet", mock.AnythingOfType("string")).Return(storedMeeting(t, am), nil)
	api.On("PublishWebSocketEvent", callJoinRequestEvent,
		map[string]any{"channel_id": "ch", "room_id": "room-9", "action": "join"},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool {
			return b.UserId == "u" && b.ChannelId == "" && b.TeamId == "" && b.ConnectionId == "" && len(b.OmitUsers) == 0
		}),
	).Return()

	h := newHandler(api)
	h.FrontendURL = "https://opentalk.example"

	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Equal(t, "The call is opening in Mattermost. If nothing happens, [open it in the browser](https://opentalk.example/room/room-9) (for example on mobile).", resp.Text)

	h.LocaleOf = func(string) string { return "de" }
	resp, _ = h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Equal(t, "Der Anruf wird in Mattermost geöffnet. Falls nichts passiert, [öffne ihn im Browser](https://opentalk.example/room/room-9) (zum Beispiel auf dem Handy).", resp.Text)
	api.AssertExpectations(t)
}
