package main

import (
	nethttp "net/http"
	"net/http/httptest"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestPlugin_OnActivate(t *testing.T) {
	t.Run("ensures opentalk-bot user", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("EnsureBotUser", mock.MatchedBy(func(b *model.Bot) bool {
			return b.Username == botUsername && b.DisplayName == botDisplayName &&
				b.Description == "Posts about OpenTalk calls created from Mattermost."
		})).Return("bot-user-id", nil)
		api.On("GetConfig").Return(&model.Config{})
		api.On("RegisterCommand", mock.MatchedBy(func(cmd *model.Command) bool {
			return cmd.Trigger == "opentalk" &&
				cmd.AutoCompleteDesc == "OpenTalk plugin commands" &&
				cmd.AutoCompleteHint == "[connect|disconnect|info|start|dial-in|end|join|help]"
		})).Return(nil)
		api.On("KVList", 0, 200).Return([]string{"user_info_0123456789abcdef", store.UserInfoKey("u1")}, nil)
		api.On("KVDelete", "user_info_0123456789abcdef").Return(nil).Once()
		api.On("LogInfo", "[opentalk] removed OpenTalk connections of an earlier plugin version", "count", 1).Return().Once()

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnActivate()
		assert.NoError(t, err)
		assert.Equal(t, "bot-user-id", p.botUserID)
		api.AssertExpectations(t)

		// Stop the reaper so its goroutine doesn't outlive the test.
		_ = p.OnDeactivate()
	})

	t.Run("localizes the command description and autocomplete", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("EnsureBotUser", mock.Anything).Return("bot-user-id", nil)
		german := "de"
		api.On("GetConfig").Return(&model.Config{
			LocalizationSettings: model.LocalizationSettings{DefaultServerLocale: &german},
		})
		var registered *model.Command
		api.On("RegisterCommand", mock.Anything).Run(func(args mock.Arguments) {
			registered = args.Get(0).(*model.Command)
		}).Return(nil)
		api.On("KVList", 0, 200).Return([]string{}, nil)

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnActivate()
		assert.NoError(t, err)
		require.NotNil(t, registered)
		assert.Equal(t, "OpenTalk-Plugin-Befehle", registered.AutoCompleteDesc)
		assert.Equal(t, "OpenTalk-Plugin-Befehle", registered.AutocompleteData.HelpText)
		assert.NotContains(t, registered.AutoCompleteHint, "ring")
		api.AssertExpectations(t)

		_ = p.OnDeactivate()
	})

	t.Run("propagates EnsureBotUser error", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("EnsureBotUser", mock.MatchedBy(func(b *model.Bot) bool {
			return b.Username == botUsername
		})).Return("", &model.AppError{Message: "bot ensure failed"})

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnActivate()
		assert.Error(t, err)
		assert.Contains(t, err.Error(), "bot ensure failed")
	})
}

// Without a configuration there is no encryption key, so the reaper must not see any meetings.
func TestPlugin_ReaperWaitsForAConfiguration(t *testing.T) {
	p := &Plugin{}
	assert.Nil(t, p.currentMeetings())

	p.runtime.Store(&runtimeConfig{cfg: &Configuration{TokenEncryptionKey: "0123456789abcdef0123456789abcdef"}})
	assert.NotNil(t, p.currentMeetings())
}

func newUnconfiguredPlugin() *Plugin {
	api := &plugintest.API{}
	api.On("GetConfig").Return(&model.Config{})
	p := &Plugin{}
	p.SetAPI(api)
	return p
}

func TestPlugin_ConnectionManagersDetectAConfigurationChange(t *testing.T) {
	p := &Plugin{store: store.New(&plugintest.API{})}
	cfg := &Configuration{TokenEncryptionKey: "0123456789abcdef0123456789abcdef"}
	first := &runtimeConfig{cfg: cfg, generation: 1}
	p.runtime.Store(first)
	m := p.connections(first)
	assert.False(t, m.ConfigChanged())

	second := &runtimeConfig{cfg: cfg, generation: 2}
	p.runtime.Store(second)
	assert.True(t, m.ConfigChanged())
	assert.False(t, p.connections(second).ConfigChanged())
}

func TestPlugin_ServeHTTPWithoutAConfigurationAnswersWithACode(t *testing.T) {
	p := newUnconfiguredPlugin()
	rr := httptest.NewRecorder()

	p.ServeHTTP(nil, rr, httptest.NewRequest(nethttp.MethodGet, "/api/v1/me", nil))

	assert.Equal(t, nethttp.StatusServiceUnavailable, rr.Code)
	assert.JSONEq(t, `{"error":"not_configured"}`, rr.Body.String())
}

// The OAuth routes open in a browser tab, where a JSON body would be all the user sees.
func TestPlugin_ServeHTTPWithoutAConfigurationShowsAPageOnTheOAuthRoutes(t *testing.T) {
	for _, path := range []string{"/oauth/start", "/oauth/callback?state=s&code=c"} {
		t.Run(path, func(t *testing.T) {
			p := newUnconfiguredPlugin()
			rr := httptest.NewRecorder()

			p.ServeHTTP(nil, rr, httptest.NewRequest(nethttp.MethodGet, path, nil))

			assert.Equal(t, nethttp.StatusServiceUnavailable, rr.Code)
			assert.Equal(t, "text/html; charset=utf-8", rr.Header().Get("Content-Type"))
			assert.Contains(t, rr.Body.String(), "The OpenTalk plugin is not set up yet.")
			assert.Contains(t, rr.Body.String(), `href="/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start"`)
		})
	}
}

func TestPlugin_OnDeactivate(t *testing.T) {
	t.Run("returns nil", func(t *testing.T) {
		p := &Plugin{deviceFlows: connection.NewDeviceFlows()}
		err := p.OnDeactivate()
		assert.NoError(t, err)
	})
}

func TestPlugin_NotificationWillBePushed(t *testing.T) {
	// The bare mock fails the test on any API call, so the hook must decide on the push alone.
	newPlugin := func() *Plugin {
		p := &Plugin{}
		p.SetAPI(&plugintest.API{})
		return p
	}

	t.Run("rejects the standard push for the meeting post", func(t *testing.T) {
		push := &model.PushNotification{PostId: "post-1", PostType: post.MeetingPostType, SenderId: "bot-user-id"}
		replacement, reason := newPlugin().NotificationWillBePushed(push, "user-1")
		assert.Nil(t, replacement)
		assert.NotEmpty(t, reason)
	})

	t.Run("allows pushes for other posts unmodified", func(t *testing.T) {
		push := &model.PushNotification{PostId: "post-2", PostType: model.PostTypeDefault}
		replacement, reason := newPlugin().NotificationWillBePushed(push, "user-1")
		assert.Nil(t, replacement)
		assert.Empty(t, reason)
	})

	t.Run("allows the plugin's own call push unmodified", func(t *testing.T) {
		push := &model.PushNotification{ChannelId: "channel-1", SenderId: "bot-user-id", Message: "Incoming call from Alice"}
		replacement, reason := newPlugin().NotificationWillBePushed(push, "user-1")
		assert.Nil(t, replacement)
		assert.Empty(t, reason)
	})
}

func TestPlugin_UserHasBeenDeactivated(t *testing.T) {
	deactivated := &model.User{Id: "u1"}

	t.Run("ends the connection", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("KVGet", store.UserInfoKey("u1")).Return([]byte(nil), (*model.AppError)(nil))
		api.On("KVGet", store.DeviceFlowKey("u1")).Return([]byte(nil), (*model.AppError)(nil))
		api.On("KVSetWithOptions", mock.Anything, mock.Anything, mock.Anything).Return(true, (*model.AppError)(nil))
		api.On("KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything).Return((*model.AppError)(nil))
		api.On("KVDelete", store.UserInfoKey("u1")).Return((*model.AppError)(nil))
		api.On("PublishWebSocketEvent", "user_connected_state", map[string]any{"mm_user_id": "u1", "connected": false},
			&model.WebsocketBroadcast{UserId: "u1"}).Return()
		p := &Plugin{store: store.New(api), deviceFlows: connection.NewDeviceFlows()}
		p.SetAPI(api)
		p.runtime.Store(&runtimeConfig{
			cfg:  &Configuration{TokenEncryptionKey: "0123456789abcdef0123456789abcdef"},
			oidc: oidc.NewClient(oidc.Config{Issuer: "https://keycloak.example/realms/opentalk", ClientID: "c"}),
		})

		p.UserHasBeenDeactivated(nil, deactivated)
		api.AssertExpectations(t)
	})

	t.Run("removes the tokens while the plugin is not configured", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("KVDelete", store.UserInfoKey("u1")).Return((*model.AppError)(nil))
		p := &Plugin{store: store.New(api)}
		p.SetAPI(api)

		p.UserHasBeenDeactivated(nil, deactivated)
		api.AssertExpectations(t)
	})
}
