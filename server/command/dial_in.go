package command

import (
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
)

func (h *Handler) dialIn(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.localeOf(args.UserId)

	am, resp := h.requireActiveMeeting(args.ChannelId, locale, i18n.Translatable{
		DE: "In diesem Channel läuft kein aktives Meeting.",
		EN: "There is no active meeting in this channel.",
	})
	if resp != nil {
		return resp, nil
	}
	if am.DialInNumber == "" {
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Für dieses Meeting gibt es keine Einwahl per Telefon.",
			EN: "This meeting has no phone dial-in.",
		})), nil
	}
	return ephemeral(post.DialInLine(am, locale)), nil
}
