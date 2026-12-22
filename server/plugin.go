package main

import (
	"context"
	"fmt"
	nethttp "net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/command"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	pluginhttp "github.com/morzan1001/mattermost-plugin-opentalk/server/http"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/reaper"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const pluginID = "com.github.morzan1001.mattermost-plugin-opentalk"

const (
	botUsername    = "opentalk-bot"
	botDisplayName = "OpenTalk Bot"
	botDescription = "Posts about OpenTalk calls created from Mattermost."
)

type Plugin struct {
	plugin.MattermostPlugin

	runtime          atomic.Pointer[runtimeConfig]
	configGeneration atomic.Uint64

	botUserID string

	store *store.Store

	reaper *reaper.Reaper

	deviceFlows *connection.DeviceFlows
}

func (p *Plugin) OnActivate() error {
	botID, err := p.API.EnsureBotUser(&model.Bot{
		Username:    botUsername,
		DisplayName: botDisplayName,
		Description: botDescription,
	})
	if err != nil {
		return fmt.Errorf("failed to ensure bot user: %w", err)
	}
	p.botUserID = botID

	p.store = store.New(p.API)
	p.removeLegacyConnections()

	p.reaper = reaper.New(p.API, p.currentMeetings, 60*time.Second, 5*time.Minute)
	p.reaper.Start()
	p.deviceFlows = connection.NewDeviceFlows()

	serverLocale := "en"
	if cfg := p.API.GetConfig(); cfg != nil && cfg.LocalizationSettings.DefaultServerLocale != nil {
		serverLocale = *cfg.LocalizationSettings.DefaultServerLocale
	}
	if err := p.API.RegisterCommand(&model.Command{
		Trigger:          command.Trigger,
		AutoComplete:     true,
		AutoCompleteDesc: i18n.T(serverLocale, i18n.Translatable{DE: "OpenTalk-Plugin-Befehle", EN: "OpenTalk plugin commands"}),
		AutoCompleteHint: "[connect|disconnect|info|start|dial-in|end|join|help]",
		AutocompleteData: command.AutocompleteData(serverLocale),
	}); err != nil {
		return fmt.Errorf("register command: %w", err)
	}

	return nil
}

// removeLegacyConnections deletes the OpenTalk connections of plugin versions before 0.0.8, which
// every user has to replace by connecting again.
func (p *Plugin) removeLegacyConnections() {
	deleted, err := p.store.DeleteLegacyUserInfo()
	if deleted > 0 {
		p.API.LogInfo("[opentalk] removed OpenTalk connections of an earlier plugin version", "count", deleted)
	}
	if err != nil {
		p.API.LogWarn("[opentalk] removing OpenTalk connections of an earlier plugin version failed; it is retried on the next activation",
			"err", err.Error())
	}
}

func (p *Plugin) ExecuteCommand(c *plugin.Context, args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	rc := p.runtime.Load()
	if rc == nil {
		return &model.CommandResponse{
			ResponseType: model.CommandResponseTypeEphemeral,
			Text: i18n.T(p.localeOf(args.UserId), i18n.Translatable{
				DE: "Das OpenTalk-Plugin ist noch nicht eingerichtet. Bitte wende dich an deine Systemadministration.",
				EN: "The OpenTalk plugin is not set up yet. Please contact your system administrator.",
			}),
		}, nil
	}
	cfg := rc.cfg
	h := &command.Handler{
		API:           p.API,
		Store:         p.store,
		Connections:   p.connections(rc),
		EncryptionKey: []byte(cfg.TokenEncryptionKey),
		SiteURL:       p.getSiteURL(),
		PluginID:      pluginID,
		FrontendURL:   cfg.OpenTalkFrontendURL,
		BotUserID:     p.botUserID,
		ConnectMethod: cfg.ConnectMethod,
		Meetings:      p.meetings(rc),
		LocaleOf:      p.localeOf,
	}
	return h.Execute(args)
}

func (p *Plugin) OnDeactivate() error {
	p.reaper.Stop()
	p.deviceFlows.Stop()
	return nil
}

// NotificationWillBePushed drops the standard push for the meeting bot post; the plugin's own
// call push has no PostType (SenderId cannot separate them, the bot authors both).
// A non-nil return counts as a modification, so allowed pushes return nil.
func (p *Plugin) NotificationWillBePushed(push *model.PushNotification, mmUserID string) (*model.PushNotification, string) {
	if push != nil && push.PostType == post.MeetingPostType {
		return nil, "opentalk plugin owns this notification"
	}
	return nil, ""
}

// UserHasBeenDeactivated ends the deactivated user's OpenTalk connection, so a
// live offline token neither lingers in the KV store nor at the IdP.
func (p *Plugin) UserHasBeenDeactivated(_ *plugin.Context, user *model.User) {
	if user == nil {
		return
	}
	rc := p.runtime.Load()
	if rc == nil {
		// Without a configuration nothing can be revoked, but the tokens still must go.
		if err := p.store.DeleteUserInfo(user.Id); err != nil {
			p.API.LogWarn("[opentalk] UserHasBeenDeactivated: DeleteUserInfo failed", "user", user.Id, "err", err.Error())
		}
		return
	}
	if err := p.connections(rc).Disconnect(context.Background(), user.Id); err != nil {
		p.API.LogWarn("[opentalk] UserHasBeenDeactivated: Disconnect failed", "user", user.Id, "err", err.Error())
	}
}

func (p *Plugin) connections(rc *runtimeConfig) *connection.Manager {
	generation := rc.generation
	return &connection.Manager{
		API:                  p.API,
		Store:                p.store,
		EncryptionKey:        []byte(rc.cfg.TokenEncryptionKey),
		OIDC:                 rc.oidc,
		OpenTalk:             rc.openTalk,
		RequireMatchingEmail: rc.cfg.RequireMatchingEmail,
		DeviceFlows:          p.deviceFlows,
		ConfigChanged: func() bool {
			current := p.runtime.Load()
			return current == nil || current.generation != generation
		},
	}
}

func (p *Plugin) meetings(rc *runtimeConfig) *meeting.Service {
	return &meeting.Service{
		API:                  p.API,
		Store:                p.store,
		EncryptionKey:        []byte(rc.cfg.TokenEncryptionKey),
		OpenTalk:             rc.openTalk,
		Connections:          p.connections(rc),
		BotUserID:            p.botUserID,
		FrontendURL:          rc.cfg.OpenTalkFrontendURL,
		SignalingURLOverride: rc.cfg.SignalingURLOverride,
		WaitingRoom:          rc.cfg.DefaultWaitingRoom,
		ShowDialInDetails:    rc.cfg.ShowDialInDetails,
	}
}

// currentMeetings is nil while no valid configuration is published, which pauses the reaper.
func (p *Plugin) currentMeetings() reaper.Meetings {
	rc := p.runtime.Load()
	if rc == nil {
		return nil
	}
	return p.meetings(rc)
}

func (p *Plugin) getSiteURL() string {
	cfg := p.API.GetConfig()
	if cfg != nil && cfg.ServiceSettings.SiteURL != nil {
		return *cfg.ServiceSettings.SiteURL
	}
	return ""
}

func splitScopes(s string) []string {
	return strings.Fields(s)
}

// ServeHTTP routes plugin HTTP requests through the gorilla/mux-Router in
// server/http. Returns 503 while no valid configuration has been loaded.
func (p *Plugin) ServeHTTP(c *plugin.Context, w nethttp.ResponseWriter, r *nethttp.Request) {
	oauthStartURL := strings.TrimRight(p.getSiteURL(), "/") + "/plugins/" + pluginID + "/oauth/start"
	rc := p.runtime.Load()
	if rc == nil || p.store == nil {
		pluginhttp.NotConfigured(w, r, p.localeOf(r.Header.Get("Mattermost-User-ID")), oauthStartURL)
		return
	}

	handlers := &pluginhttp.Handlers{
		Store:         p.store,
		OIDC:          rc.oidc,
		OAuthStartURL: oauthStartURL,
		Connections:   p.connections(rc),
		Meetings:      p.meetings(rc),
		ConnectMethod: rc.cfg.ConnectMethod,
		LocaleOf:      p.localeOf,
		LogWarn: func(msg string, args ...any) {
			p.API.LogWarn(msg, args...)
		},
	}
	pluginhttp.NewRouter(handlers).ServeHTTP(w, r)
}

// localeOf returns the user's MM locale for i18n lookups. Empty string
// (the default) yields English in i18n.T.
func (p *Plugin) localeOf(mmUserID string) string {
	if mmUserID == "" {
		return ""
	}
	u, err := p.API.GetUser(mmUserID)
	if err != nil || u == nil {
		return ""
	}
	return u.Locale
}
