// Package command implements the /opentalk slash-command and its subcommands.
package command

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const Trigger = "opentalk"

// Connections is the users' OpenTalk connections, implemented by connection.Manager.
type Connections interface {
	Load(mmUserID string) (*store.UserInfo, error)
	WithAccessToken(ctx context.Context, mmUserID string, call func(token string) error) error
	Disconnect(ctx context.Context, mmUserID string) error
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

	Meetings Meetings

	Broadcaster func(event string, payload map[string]any, broadcast *model.WebsocketBroadcast)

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
	case "info":
		return h.info(args)
	case "start":
		return h.start(args)
	case "dial-in":
		return h.dialIn(args)
	case "end":
		return h.end(args)
	case "join":
		return h.join(args)
	case "ring":
		return h.ring(args)
	case "help":
		return h.help(args)
	default:
		locale := h.localeOf(args.UserId)
		return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Unbekannter Subcommand: %s. /opentalk help für Hilfe.",
			EN: "Unknown subcommand: %s. Use /opentalk help for help.",
		}), sub)), nil
	}
}

// localeOf is a nil-safe wrapper around h.LocaleOf. Returns "" (→ English)
// when LocaleOf is not wired or the user ID is empty.
func (h *Handler) localeOf(mmUserID string) string {
	if h.LocaleOf == nil || mmUserID == "" {
		return ""
	}
	return h.LocaleOf(mmUserID)
}

var (
	notConnected = i18n.Translatable{
		DE: "Du bist nicht mit OpenTalk verbunden. /opentalk connect zum Starten.",
		EN: "You are not connected to OpenTalk. Use /opentalk connect to get started.",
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
