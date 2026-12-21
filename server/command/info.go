package command

import (
	"errors"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

func (h *Handler) info(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.localeOf(args.UserId)

	info, err := h.Connections.Load(args.UserId)
	if errors.Is(err, connection.ErrNotConnected) || errors.Is(err, connection.ErrReauthRequired) {
		return ephemeral(i18n.T(locale, notConnected)), nil
	}
	if err != nil {
		h.API.LogWarn("[opentalk] /opentalk info: loading the connection failed", "user", args.UserId, "err", err.Error())
		return ephemeral(i18n.T(locale, tryAgainLater)), nil
	}
	return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "Verbunden als **%s** (OpenTalk-Konto %s, sub: %s) seit %s",
		EN: "Connected as **%s** (OpenTalk account %s, sub: %s) since %s",
	}), info.OpenTalkEmail, info.OpenTalkUserID, info.OpenTalkSub, info.ConnectedAt.Format("2006-01-02 15:04 MST"))), nil
}
