package command

import (
	"context"
	"encoding/json"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// stubMeetings answers with its funcs.
type stubMeetings struct {
	create    func(channelID, hostID, deviceSecret string) (*meeting.Started, error)
	endByHost func(channelID, roomID, userID string) (*model.Post, error)
}

func (s stubMeetings) Create(_ context.Context, channelID, hostID, deviceSecret string) (*meeting.Started, error) {
	return s.create(channelID, hostID, deviceSecret)
}

func (s stubMeetings) EndByHost(_ context.Context, channelID, roomID, userID string) (*model.Post, error) {
	return s.endByHost(channelID, roomID, userID)
}

// storedMeeting is am as the store writes it.
func storedMeeting(t *testing.T, am *store.ActiveMeeting) []byte {
	t.Helper()
	plain, err := json.Marshal(am)
	require.NoError(t, err)
	raw, err := crypto.Encrypt(encKey, plain, []byte("meeting_"+am.ChannelID))
	require.NoError(t, err)
	return raw
}

var encKey = []byte("0123456789abcdef0123456789abcdef")

const (
	testIssuer   = "https://keycloak.example/realms/opentalk"
	testClientID = "mattermost-plugin-opentalk"
)

func newHandler(api *plugintest.API) *Handler {
	s := store.New(api)
	return &Handler{
		API:   api,
		Store: s,
		Connections: &connection.Manager{
			API: api, Store: s, EncryptionKey: encKey,
			OIDC:        oidc.NewClient(oidc.Config{Issuer: testIssuer, ClientID: testClientID}),
			DeviceFlows: connection.NewDeviceFlows(),
		},
		EncryptionKey: encKey,
		SiteURL:       "http://localhost:8065",
		PluginID:      "com.github.morzan1001.mattermost-plugin-opentalk",
		FrontendURL:   "https://opentalk.example",
		BotUserID:     "bot-user",
		ConnectMethod: connection.ConnectBrowser,
		LocaleOf:      func(string) string { return "" },
	}
}

func mkArgs(userID, command string) *model.CommandArgs {
	return &model.CommandArgs{UserId: userID, Command: command}
}

func TestExecute_FallsBackToHelpForEmpty(t *testing.T) {
	api := &plugintest.API{}
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk"))
	assert.Contains(t, resp.Text, "commands")
}

func TestExecute_UnknownSubcommand(t *testing.T) {
	api := &plugintest.API{}
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk wiggle"))
	assert.Contains(t, resp.Text, "Unknown subcommand")

	h.LocaleOf = func(string) string { return "de" }
	resp, _ = h.Execute(mkArgs("u1", "/opentalk wiggle"))
	assert.Contains(t, resp.Text, "Unbekannter Unterbefehl: wiggle. /opentalk help zeigt die Hilfe.")
}

func TestStatus_IsAnAliasOfInfo(t *testing.T) {
	for _, command := range []string{"/opentalk info", "/opentalk status"} {
		api := &plugintest.API{}
		api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
		h := newHandler(api)
		resp, _ := h.Execute(mkArgs("u1", command))
		assert.Contains(t, resp.Text, "not connected to OpenTalk", command)
		assert.Contains(t, resp.Text, "link your account", command)
	}
}

func TestConnect_ReturnsLinkWhenNotConnected(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))
	assert.Contains(t, resp.Text, "/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start")
}

func TestConnect_NoticesAlreadyConnected(t *testing.T) {
	api := &plugintest.API{}
	info := &store.UserInfo{
		MattermostUserID: "u1", Issuer: testIssuer, ClientID: testClientID, OpenTalkSub: "s", OpenTalkEmail: "a@b",
		AccessToken: "x", RefreshToken: "y",
		AccessExpiry: time.Now().Add(time.Hour), ConnectedAt: time.Now(),
	}
	raw, _ := json.Marshal(info)
	enc, _ := crypto.Encrypt(encKey, raw, []byte(store.UserInfoKey(info.MattermostUserID)))
	api.On("KVGet", mock.AnythingOfType("string")).Return(enc, nil)
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))
	assert.Contains(t, resp.Text, "connected to OpenTalk as **a@b**")
	assert.Contains(t, resp.Text, "[Reconnect](http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start)",
		"a connection that only looks fine must still be replaceable")
}

func TestDisconnect_DeletesAndBroadcasts(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
	api.On("KVSetWithOptions", mock.Anything, mock.Anything, mock.Anything).Return(true, nil)
	api.On("KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything).Return(nil)
	api.On("KVDelete", mock.AnythingOfType("string")).Return(nil)
	api.On("PublishWebSocketEvent", "user_connected_state",
		mock.MatchedBy(func(p map[string]any) bool {
			return p["connected"] == false && p["mm_user_id"] == "u1"
		}),
		mock.AnythingOfType("*model.WebsocketBroadcast"),
	).Return()

	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk disconnect"))
	assert.Contains(t, resp.Text, "removed")
	api.AssertExpectations(t)
}

func TestInfo_NotConnected(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk info"))
	assert.Contains(t, resp.Text, "not connected to OpenTalk")
}

func TestInfo_Connected(t *testing.T) {
	api := &plugintest.API{}
	info := &store.UserInfo{
		MattermostUserID: "u1", Issuer: testIssuer, ClientID: testClientID, OpenTalkSub: "kc-sub", OpenTalkEmail: "alice@example",
		AccessToken: "a", RefreshToken: "r",
		AccessExpiry: time.Now().Add(time.Hour),
		ConnectedAt:  time.Now().Add(-2 * time.Hour),
	}
	raw, _ := json.Marshal(info)
	enc, _ := crypto.Encrypt(encKey, raw, []byte(store.UserInfoKey(info.MattermostUserID)))
	api.On("KVGet", mock.AnythingOfType("string")).Return(enc, nil)
	h := newHandler(api)
	resp, _ := h.Execute(mkArgs("u1", "/opentalk info"))
	assert.Contains(t, resp.Text, "alice@example")
	assert.Contains(t, resp.Text, "kc-sub")
}

func TestAutocomplete_HasAllSubcommands(t *testing.T) {
	data := AutocompleteData("en")
	require.NotNil(t, data)
	require.Len(t, data.SubCommands, 8)
	names := []string{}
	for _, sc := range data.SubCommands {
		names = append(names, sc.Trigger)
	}
	sort.Strings(names)
	assert.Equal(t, "connect,dial-in,disconnect,end,help,info,join,start", strings.Join(names, ","))
}

func TestAutocomplete_UsesCallWordingAndExplainsFallback(t *testing.T) {
	en := AutocompleteData("en")
	for _, sc := range en.SubCommands {
		switch sc.Trigger {
		case "info":
			assert.Contains(t, sc.HelpText, "alias: status")
		case "start", "join":
			assert.Contains(t, sc.HelpText, "Mattermost")
			assert.Contains(t, sc.HelpText, "browser")
			assert.Contains(t, sc.HelpText, "fallback")
		}
		assert.NotContains(t, sc.HelpText, "meeting", sc.Trigger)
		assert.NotContains(t, sc.Trigger, "ring")
	}
	de := AutocompleteData("de")
	for _, sc := range de.SubCommands {
		assert.NotContains(t, sc.HelpText, "Meeting", sc.Trigger)
		assert.NotContains(t, sc.HelpText, "Channel", sc.Trigger)
		switch sc.Trigger {
		case "start":
			assert.Equal(t, "Starte einen OpenTalk-Anruf im aktuellen Kanal (öffnet ihn in Mattermost; Browser-Link als Fallback)", sc.HelpText)
		case "join":
			assert.Equal(t, "Tritt dem aktiven Anruf bei (öffnet ihn in Mattermost; Browser-Link als Fallback)", sc.HelpText)
		}
	}
}
