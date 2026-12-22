package command

import (
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

func (h *Handler) help(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)
	return ephemeral(buildHelp(locale)), nil
}

func buildHelp(locale string) string {
	return i18n.T(locale, i18n.Translatable{
		DE: `**OpenTalk-Plugin – Befehle**
- ` + "`/opentalk connect`" + ` — verbinde dein Mattermost-Konto mit OpenTalk
- ` + "`/opentalk disconnect`" + ` — entferne die Verbindung
- ` + "`/opentalk info`" + ` (oder ` + "`/opentalk status`" + `) — zeige den aktuellen Verbindungsstatus
- ` + "`/opentalk start`" + ` — starte einen Anruf in diesem Kanal
- ` + "`/opentalk join`" + ` — tritt einem laufenden Anruf bei (öffnet den Browser-Link als Fallback, auch auf dem Handy)
- ` + "`/opentalk end`" + ` — beende den Anruf (nur Gastgeber)
- ` + "`/opentalk dial-in`" + ` — zeigt die SIP-Einwahldaten
- ` + "`/opentalk help`" + ` — diese Hilfe

**Auf dem Handy**
Auf der Mattermost-Mobil-App öffnet der Beitritt den OpenTalk-Web-Client im System-Browser. Aktionen wie *Anruf beenden* oder *Ablehnen* sind als Schaltflächen im Anruf-Post verfügbar; Slash-Befehle funktionieren wie auf dem Desktop.`,
		EN: `**OpenTalk plugin – commands**
- ` + "`/opentalk connect`" + ` — link your Mattermost account to OpenTalk
- ` + "`/opentalk disconnect`" + ` — remove the link
- ` + "`/opentalk info`" + ` (or ` + "`/opentalk status`" + `) — show the current connection status
- ` + "`/opentalk start`" + ` — start a call in this channel
- ` + "`/opentalk join`" + ` — join an active call (opens the browser link as a fallback, also on mobile)
- ` + "`/opentalk end`" + ` — end the call (host only)
- ` + "`/opentalk dial-in`" + ` — show the SIP dial-in details
- ` + "`/opentalk help`" + ` — this help

**On mobile**
On the Mattermost mobile app, joining a call opens the OpenTalk web client in your system browser. Actions like *End call* and *Decline* are available as buttons on the call post; slash commands work the same as on desktop.`,
	})
}
