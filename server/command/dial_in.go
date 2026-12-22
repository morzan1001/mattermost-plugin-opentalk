package command

import (
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
)

func (h *Handler) dialIn(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)

	am, resp := h.requireActiveMeeting(args.ChannelId, locale, i18n.Translatable{
		DE: "In diesem Kanal läuft kein Anruf.",
		EN: "There is no active call in this channel.",
	})
	if resp != nil {
		return resp, nil
	}
	if am.DialInNumber == "" {
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Für diesen Anruf gibt es keine Einwahl per Telefon.",
			EN: "This call has no phone dial-in.",
		})), nil
	}
	return ephemeral(post.DialInLine(am, locale)), nil
}
