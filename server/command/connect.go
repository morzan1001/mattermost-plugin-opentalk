package command

import (
	"errors"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

// connect always offers the sign-in link: a connection that looks fine here can still be dead at
// the IdP, and signing in again replaces it.
func (h *Handler) connect(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.localeOf(args.UserId)
	url := fmt.Sprintf("%s/plugins/%s/oauth/start", h.SiteURL, h.PluginID)

	info, err := h.Connections.Load(args.UserId)
	if err == nil {
		return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Du bist mit OpenTalk als **%s** verbunden. [Neu verbinden](%s) ersetzt diese Verbindung.",
			EN: "You are connected to OpenTalk as **%s**. [Reconnect](%s) to replace this connection.",
		}), info.OpenTalkEmail, url)), nil
	}
	if !errors.Is(err, connection.ErrNotConnected) && !errors.Is(err, connection.ErrReauthRequired) {
		h.API.LogWarn("[opentalk] /opentalk connect: loading the connection failed", "user", args.UserId, "err", err.Error())
	}
	return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "[Klicke hier, um dich mit OpenTalk zu verbinden](%s).",
		EN: "[Click here to connect your account to OpenTalk](%s).",
	}), url)), nil
}
