package command

import (
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

// AutocompleteData builds the /opentalk autocomplete tree. Mattermost registers
// autocomplete once and globally (not per user), so the labels are rendered in
// the given locale -- pass the server default locale.
func AutocompleteData(locale string) *model.AutocompleteData {
	t := func(de, en string) string {
		return i18n.T(locale, i18n.Translatable{DE: de, EN: en})
	}
	root := model.NewAutocompleteData(Trigger, "[connect|disconnect|info|start|dial-in|end|join|help]", t("OpenTalk-Plugin-Befehle", "OpenTalk plugin commands"))
	root.AddCommand(model.NewAutocompleteData("connect", "", t("Verbinde dein OpenTalk-Konto", "Link your OpenTalk account")))
	root.AddCommand(model.NewAutocompleteData("disconnect", "", t("Entferne die OpenTalk-Verbindung", "Unlink your OpenTalk account")))
	root.AddCommand(model.NewAutocompleteData("info", "", t("Zeige den aktuellen Verbindungsstatus (Alias: status)", "Show current connection status (alias: status)")))
	root.AddCommand(model.NewAutocompleteData("start", "", t("Starte einen OpenTalk-Anruf im aktuellen Kanal (öffnet ihn in Mattermost; Browser-Link als Fallback)", "Start an OpenTalk call in this channel (opens it in Mattermost; browser link as a fallback)")))
	root.AddCommand(model.NewAutocompleteData("dial-in", "", t("Zeige die Einwahldaten des aktiven Anrufs", "Show the dial-in details for the active call")))
	root.AddCommand(model.NewAutocompleteData("end", "", t("Beende den aktiven Anruf (nur Gastgeber)", "End the active call (host only)")))
	root.AddCommand(model.NewAutocompleteData("join", "", t("Tritt dem aktiven Anruf bei (öffnet ihn in Mattermost; Browser-Link als Fallback)", "Join the active call (opens it in Mattermost; browser link as a fallback)")))
	root.AddCommand(model.NewAutocompleteData("help", "", t("Hilfe zu /opentalk", "Help for /opentalk")))
	return root
}
