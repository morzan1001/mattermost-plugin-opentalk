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
- ` + "`/opentalk start`" + ` — starte einen Anruf in diesem Kanal und öffne ihn in Mattermost
- ` + "`/opentalk join`" + ` — tritt einem laufenden Anruf bei (öffnet ihn in Mattermost; Browser-Link als Fallback, auch auf dem Handy)
- ` + "`/opentalk end`" + ` — beende den Anruf (nur Gastgeber)
- ` + "`/opentalk dial-in`" + ` — zeigt die SIP-Einwahldaten
- ` + "`/opentalk help`" + ` — diese Hilfe

**Auf dem Handy**
Auf der Mattermost-Mobil-App öffnet der Browser-Link aus der Antwort den OpenTalk-Web-Client im System-Browser. Der Anruf-Post hat eine Schaltfläche *Anruf beenden* (nur der Gastgeber kann den Anruf beenden) und in Direkt- und Gruppenunterhaltungen zusätzlich *Ablehnen*; Slash-Befehle funktionieren wie auf dem Desktop.`,
		EN: `**OpenTalk plugin – commands**
- ` + "`/opentalk connect`" + ` — link your Mattermost account to OpenTalk
- ` + "`/opentalk disconnect`" + ` — remove the link
- ` + "`/opentalk info`" + ` (or ` + "`/opentalk status`" + `) — show the current connection status
- ` + "`/opentalk start`" + ` — start a call in this channel and open it in Mattermost
- ` + "`/opentalk join`" + ` — join an active call (opens it in Mattermost; browser link as a fallback, also on mobile)
- ` + "`/opentalk end`" + ` — end the call (host only)
- ` + "`/opentalk dial-in`" + ` — show the SIP dial-in details
- ` + "`/opentalk help`" + ` — this help

**On mobile**
On the Mattermost mobile app, the browser link in the answer opens the OpenTalk web client in your system browser. The call post has an *End call* button (only the host can end the call) and, in direct and group message calls, a *Decline* button; slash commands work the same as on desktop.`,
	})
}
