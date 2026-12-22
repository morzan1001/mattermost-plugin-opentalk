package command

import (
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

func (h *Handler) join(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)

	am, resp := h.requireActiveMeeting(args.ChannelId, locale, i18n.Translatable{
		DE: "In diesem Kanal läuft kein Anruf. Mit /opentalk start beginnst du einen.",
		EN: "There is no active call in this channel. Use /opentalk start to begin one.",
	})
	if resp != nil {
		return resp, nil
	}
	h.publishCallJoinRequest(args.UserId, args.ChannelId, am.RoomID, "join")
	return ephemeral(h.openingAnswer(locale, am.RoomID)), nil
}
