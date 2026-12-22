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

	h := newHandler(api)
	h.FrontendURL = "https://opentalk.example"

	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Equal(t, "[Join call](https://opentalk.example/room/room-9)", resp.Text)

	h.LocaleOf = func(string) string { return "de" }
	resp, _ = h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk join"})
	assert.Equal(t, "[Anruf beitreten](https://opentalk.example/room/room-9)", resp.Text)
}
