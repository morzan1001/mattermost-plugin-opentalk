// Package command implements the /opentalk slash-command and its subcommands.
package command

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const (
	Trigger = "opentalk"

	callJoinRequestEvent = "call_join_request"
)

// Connections is the users' OpenTalk connections, implemented by connection.Manager.
type Connections interface {
	Load(mmUserID string) (*store.UserInfo, error)
	Disconnect(ctx context.Context, mmUserID string) error
	StartDeviceConnect(ctx context.Context, mmUserID string, notify func(connection.DeviceOutcome)) (*store.DeviceFlow, error)
}

// Meetings is the meeting lifecycle, implemented by meeting.Service.
type Meetings interface {
	Create(ctx context.Context, channelID, hostID, deviceSecret string) (*meeting.Started, error)
	EndByHost(ctx context.Context, channelID, roomID, userID string) (*model.Post, error)
}

// Handler bundles the dependencies needed by /opentalk subcommands.
type Handler struct {
	API           plugin.API
	Store         *store.Store
	Connections   Connections
	EncryptionKey []byte
	SiteURL       string
	PluginID      string
	FrontendURL   string
	BotUserID     string
	// ConnectMethod is the ConnectMethod setting: browser, device or both.
	ConnectMethod string

	Meetings Meetings

	// LocaleOf returns the MM locale string for a given user ID. Empty string
	// is treated as English by i18n.T.
	LocaleOf func(mmUserID string) string
}

// Execute dispatches the slash-command to the right subcommand.
func (h *Handler) Execute(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	fields := strings.Fields(args.Command)
	if len(fields) < 2 {
		return h.help(args)
	}
	sub := strings.ToLower(fields[1])
	switch sub {
	case "connect":
		return h.connect(args)
	case "disconnect":
		return h.disconnect(args)
	case "info", "status":
		return h.info(args)
	case "start":
		return h.start(args)
	case "dial-in":
		return h.dialIn(args)
	case "end":
		return h.end(args)
	case "join":
		return h.join(args)
	case "help":
		return h.help(args)
	default:
		locale := h.LocaleOf(args.UserId)
		return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Unbekannter Unterbefehl: %s. /opentalk help zeigt die Hilfe.",
			EN: "Unknown subcommand: %s. Use /opentalk help for help.",
		}), sub)), nil
	}
}

var (
	notConnected = i18n.Translatable{
		DE: "Du bist nicht mit OpenTalk verbunden. Mit /opentalk connect verbindest du dein Konto.",
		EN: "You are not connected to OpenTalk. Use /opentalk connect to link your account.",
	}
	tryAgainLater = i18n.Translatable{
		DE: "Das hat gerade nicht geklappt. Versuche es bitte noch einmal.",
		EN: "That did not work right now. Please try again.",
	}
)

func ephemeral(msg string) *model.CommandResponse {
	return &model.CommandResponse{
		ResponseType: model.CommandResponseTypeEphemeral,
		Text:         msg,
	}
}

// publishCallJoinRequest asks one of the user's open tabs to join through the in-app path;
// no signaling URL goes along because it is single-use and must come from the claiming tab.
func (h *Handler) publishCallJoinRequest(userID, channelID, roomID, action string) {
	h.API.PublishWebSocketEvent(callJoinRequestEvent, map[string]any{
		"channel_id": channelID,
		"room_id":    roomID,
		"action":     action,
	}, &model.WebsocketBroadcast{UserId: userID})
}

// openingAnswer carries the browser link for mobile apps and browsers with no open tab.
func (h *Handler) openingAnswer(locale, roomID string) string {
	url := fmt.Sprintf("%s/room/%s", h.FrontendURL, roomID)
	return fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "Der Anruf wird in Mattermost geöffnet. Falls nichts passiert, [öffne ihn im Browser](%s) (zum Beispiel auf dem Handy).",
		EN: "The call is opening in Mattermost. If nothing happens, [open it in the browser](%s) (for example on mobile).",
	}), url)
}

// requireActiveMeeting loads the channel's active meeting, or returns an ephemeral
// response (no meeting, or lookup failed) for the caller to send back. notFound lets
// each subcommand phrase the "no meeting" case in its own words.
func (h *Handler) requireActiveMeeting(channelID, locale string, notFound i18n.Translatable) (*store.ActiveMeeting, *model.CommandResponse) {
	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, channelID)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUndecryptable) {
		return nil, ephemeral(i18n.T(locale, notFound))
	}
	if err != nil {
		h.API.LogWarn("[opentalk] loading the channel's meeting failed", "channel", channelID, "err", err.Error())
		return nil, ephemeral(i18n.T(locale, tryAgainLater))
	}
	return am, nil
}
