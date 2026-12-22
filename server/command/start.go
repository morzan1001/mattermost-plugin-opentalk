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
		DE: "Anruf gestartet (Raum %s).",
		EN: "Call started (room %s).",
	}), started.Meeting.RoomID)), nil
}

// startFailure explains a failed start without the upstream error, which goes to the server log.
func startFailure(err error) i18n.Translatable {
	switch {
	case errors.Is(err, store.ErrMeetingAlreadyActive):
		return i18n.Translatable{
			DE: "In diesem Kanal läuft schon ein Anruf. Mit /opentalk join trittst du bei.",
			EN: "A meeting is already running in this channel. Use /opentalk join to join it.",
		}
	case errors.Is(err, meeting.ErrForbidden):
		return i18n.Translatable{
			DE: "In diesem Kanal kannst du keinen Anruf starten.",
			EN: "You cannot start a call in this channel.",
		}
	case errors.Is(err, connection.ErrNotConnected):
		return notConnected
	case opentalk.KindOf(err) == opentalk.KindFeatureDisabled:
		return i18n.Translatable{
			DE: "Dein OpenTalk-Tarif erlaubt keine Gäste. Anrufe aus Mattermost brauchen aber Gäste. Bitte wende dich an deine Systemadministration.",
			EN: "Your OpenTalk tariff does not allow guests, but calls from Mattermost need guests. Please contact your system administrator.",
		}
	}
	switch connection.Classify(err) {
	case connection.FailureReauth:
		return i18n.Translatable{
			DE: "Deine OpenTalk-Verbindung ist abgelaufen. Mit /opentalk connect verbindest du dich erneut.",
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
		DE: "Der Anruf konnte nicht gestartet werden. Wenn das wieder passiert, bitte deine Systemadministration, das Server-Log zu prüfen.",
		EN: "The call could not be started. If this happens again, ask your system administrator to check the server log.",
	}
}
