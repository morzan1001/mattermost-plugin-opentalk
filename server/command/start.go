package command

import (
	"context"
	"errors"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func (h *Handler) start(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)

	started, err := h.Meetings.Create(context.Background(), args.ChannelId, args.UserId, "")
	if err != nil {
		if !errors.Is(err, store.ErrMeetingAlreadyActive) {
			h.API.LogWarn("[opentalk] /opentalk start failed", "user", args.UserId, "channel", args.ChannelId, "err", err.Error())
		}
		return ephemeral(i18n.T(locale, startFailure(err))), nil
	}
	return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "Meeting gestartet (Raum %s).",
		EN: "Meeting started (room %s).",
	}), started.Meeting.RoomID)), nil
}

// startFailure explains a failed start without the upstream error, which goes to the server log.
func startFailure(err error) i18n.Translatable {
	switch {
	case errors.Is(err, store.ErrMeetingAlreadyActive):
		return i18n.Translatable{
			DE: "In diesem Channel läuft schon ein Meeting. /opentalk join zum Beitreten.",
			EN: "A meeting is already running in this channel. Use /opentalk join to join it.",
		}
	case errors.Is(err, meeting.ErrForbidden):
		return i18n.Translatable{
			DE: "In diesem Channel kannst du kein Meeting starten.",
			EN: "You cannot start a meeting in this channel.",
		}
	case errors.Is(err, connection.ErrNotConnected):
		return notConnected
	case opentalk.KindOf(err) == opentalk.KindFeatureDisabled:
		return i18n.Translatable{
			DE: "Dein OpenTalk-Tarif erlaubt keine Gäste, Meetings aus Mattermost brauchen sie aber. Bitte wende dich an deine Systemadministration.",
			EN: "Your OpenTalk tariff does not allow guests, which meetings from Mattermost need. Please contact your system administrator.",
		}
	}
	switch connection.Classify(err) {
	case connection.FailureReauth:
		return i18n.Translatable{
			DE: "Deine OpenTalk-Verbindung ist abgelaufen. /opentalk connect zum erneuten Verbinden.",
			EN: "Your OpenTalk connection has expired. Use /opentalk connect to connect again.",
		}
	case connection.FailureTokenRejected:
		return i18n.Translatable{
			DE: "OpenTalk hat deine Anmeldung abgelehnt. Bitte deine Systemadministration, den Keycloak-Client des Plugins zu prüfen (Audience-Mapper für den OpenTalk-Controller).",
			EN: "OpenTalk rejected your sign-in. Ask your system administrator to check the plugin's Keycloak client (audience mapper for the OpenTalk controller).",
		}
	case connection.FailureUnavailable:
		return i18n.Translatable{
			DE: "OpenTalk ist gerade nicht erreichbar. Versuche es in ein paar Minuten noch einmal.",
			EN: "OpenTalk cannot be reached right now. Try again in a few minutes.",
		}
	}
	return i18n.Translatable{
		DE: "Das Meeting konnte nicht erstellt werden. Wenn das wieder passiert, bitte deine Systemadministration, das Server-Log zu prüfen.",
		EN: "The meeting could not be created. If this happens again, ask your system administrator to check the server log.",
	}
}
