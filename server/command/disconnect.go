package command

import (
	"context"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

func (h *Handler) disconnect(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.localeOf(args.UserId)

	if err := h.Connections.Disconnect(context.Background(), args.UserId); err != nil {
		h.API.LogWarn("[opentalk] /opentalk disconnect failed", "user", args.UserId, "err", err.Error())
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Die Verbindung konnte nicht entfernt werden. Versuche es bitte noch einmal.",
			EN: "Failed to remove the connection. Please try again.",
		})), nil
	}
	return ephemeral(i18n.T(locale, i18n.Translatable{
		DE: "Verbindung mit OpenTalk entfernt.",
		EN: "Connection to OpenTalk removed.",
	})), nil
}
