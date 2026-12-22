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

func TestDialIn_NoActiveMeeting(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
	h := newHandler(api)
	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk dial-in"})
	assert.Contains(t, resp.Text, "no active call")

	h.LocaleOf = func(string) string { return "de" }
	resp, _ = h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk dial-in"})
	assert.Equal(t, "In diesem Kanal läuft kein Anruf.", resp.Text)
}

func TestDialIn_ShowsTheCallInDetails(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{
		ChannelID:    "ch",
		DialInNumber: "+49 30 555 1234",
		DialInID:     "1234567890",
		DialInPIN:    "4242",
		CreatedAt:    time.Now().UTC(),
	}
	api.On("KVGet", mock.AnythingOfType("string")).Return(storedMeeting(t, am), nil)
	h := newHandler(api)
	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk dial-in"})
	assert.Equal(t, "Dial-in: +49 30 555 1234 · Conference ID 1234567890 · PIN 4242", resp.Text)
}

func TestDialIn_WithoutCallInDetails(t *testing.T) {
	api := &plugintest.API{}
	am := &store.ActiveMeeting{ChannelID: "ch", CreatedAt: time.Now()}
	api.On("KVGet", mock.AnythingOfType("string")).Return(storedMeeting(t, am), nil)
	h := newHandler(api)
	resp, _ := h.Execute(&model.CommandArgs{UserId: "u", ChannelId: "ch", Command: "/opentalk dial-in"})
	assert.Equal(t, "This call has no phone dial-in.", resp.Text)
}
