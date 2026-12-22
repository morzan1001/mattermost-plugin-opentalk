package command

import (
	"context"
	"errors"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
)

func (h *Handler) end(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)

	_, err := h.Meetings.EndByHost(context.Background(), args.ChannelId, "", args.UserId)
	switch {
	case errors.Is(err, meeting.ErrNoMeeting):
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "In diesem Kanal läuft kein Anruf.",
			EN: "There is no active call in this channel.",
		})), nil
	case errors.Is(err, meeting.ErrNotHost), errors.Is(err, meeting.ErrForbidden):
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Nur der Gastgeber darf den Anruf beenden.",
			EN: "Only the host can end the call.",
		})), nil
	case errors.Is(err, meeting.ErrEventNotDeleted):
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Der Anruf ist in Mattermost beendet, in OpenTalk ist das Beenden aber fehlgeschlagen: Wer noch im OpenTalk-Raum ist, bleibt verbunden.",
			EN: "The call has ended in Mattermost, but ending it in OpenTalk failed: anyone still in the OpenTalk room stays connected.",
		})), nil
	case err != nil:
		h.API.LogWarn("[opentalk] /opentalk end failed", "user", args.UserId, "channel", args.ChannelId, "err", err.Error())
		return ephemeral(i18n.T(locale, tryAgainLater)), nil
	}
	return ephemeral(i18n.T(locale, i18n.Translatable{
		DE: "Anruf beendet.",
		EN: "Call ended.",
	})), nil
}
