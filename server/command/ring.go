package command

import (
	"fmt"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

// saveFailedResponse reports a persistence failure without broadcasting, so
// the user's tabs never see a state the server did not store.
func saveFailedResponse(locale string, err error) *model.CommandResponse {
	return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "Speichern fehlgeschlagen: %v",
		EN: "Saving failed: %v",
	}), err))
}

// ring handles `/opentalk ring on|off|status` — a slash-command fallback for
// users on Mattermost versions that don't expose registerUserSettings (or
// where the OpenTalk Settings section just isn't visible). The server is the
// source of truth for the preference; the broadcast updates the user's other
// live tabs.
func (h *Handler) ring(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	fields := strings.Fields(args.Command)
	var sub string
	if len(fields) >= 3 {
		sub = strings.ToLower(fields[2])
	}

	locale := h.localeOf(args.UserId)

	switch sub {
	case "on", "an", "true", "1":
		if err := h.Store.SaveRingtone(args.UserId, true); err != nil {
			return saveFailedResponse(locale, err), nil
		}
		if h.Broadcaster != nil {
			h.Broadcaster("ring_setting_changed", map[string]any{
				"mm_user_id": args.UserId,
				"enabled":    true,
			}, &model.WebsocketBroadcast{UserId: args.UserId})
		}
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Klingelton eingeschaltet.",
			EN: "Ringtone enabled.",
		})), nil

	case "off", "aus", "false", "0":
		if err := h.Store.SaveRingtone(args.UserId, false); err != nil {
			return saveFailedResponse(locale, err), nil
		}
		if h.Broadcaster != nil {
			h.Broadcaster("ring_setting_changed", map[string]any{
				"mm_user_id": args.UserId,
				"enabled":    false,
			}, &model.WebsocketBroadcast{UserId: args.UserId})
		}
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Klingelton ausgeschaltet.",
			EN: "Ringtone disabled.",
		})), nil

	case "status", "":
		enabled, err := h.Store.LoadRingtone(args.UserId)
		if err != nil {
			h.API.LogWarn("[opentalk] loading the ringtone setting failed", "user", args.UserId, "err", err.Error())
			return ephemeral(i18n.T(locale, tryAgainLater)), nil
		}
		// Never set means the webapp's default, which rings.
		if enabled != nil && !*enabled {
			return ephemeral(i18n.T(locale, i18n.Translatable{
				DE: "Der Klingelton für eingehende Anrufe ist aus. `/opentalk ring on` schaltet ihn ein.",
				EN: "The ringtone for incoming calls is off. Use `/opentalk ring on` to turn it on.",
			})), nil
		}
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "Der Klingelton für eingehende Anrufe ist an. `/opentalk ring off` schaltet ihn aus.",
			EN: "The ringtone for incoming calls is on. Use `/opentalk ring off` to turn it off.",
		})), nil

	default:
		return ephemeral(i18n.T(locale, i18n.Translatable{
			DE: "`/opentalk ring on|off|status` — schaltet den Klingelton bei eingehenden Anrufen ein/aus.",
			EN: "`/opentalk ring on|off|status` — toggle the ringtone for incoming calls.",
		})), nil
	}
}
