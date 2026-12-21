package command

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// connect always offers a new sign-in: a connection that looks fine here can still be dead at the
// IdP, and signing in again replaces it. A device code is the only sign-in that works from the
// mobile app, whose browser has no Mattermost session for the sign-in link.
func (h *Handler) connect(args *model.CommandArgs) (*model.CommandResponse, *model.AppError) {
	locale := h.LocaleOf(args.UserId)
	browserURL := fmt.Sprintf("%s/plugins/%s/oauth/start", h.SiteURL, h.PluginID)

	info, err := h.Connections.Load(args.UserId)
	if err != nil && !errors.Is(err, connection.ErrNotConnected) && !errors.Is(err, connection.ErrReauthRequired) {
		h.API.LogWarn("[opentalk] /opentalk connect: loading the connection failed", "user", args.UserId, "err", err.Error())
	}
	connected := err == nil

	if h.ConnectMethod == connection.ConnectBrowser {
		if connected {
			return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
				DE: "Du bist mit OpenTalk als **%s** verbunden. [Neu verbinden](%s) ersetzt diese Verbindung.",
				EN: "You are connected to OpenTalk as **%s**. [Reconnect](%s) to replace this connection.",
			}), info.OpenTalkEmail, browserURL)), nil
		}
		return ephemeral(fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "[Klicke hier, um dich mit OpenTalk zu verbinden](%s).",
			EN: "[Click here to connect your account to OpenTalk](%s).",
		}), browserURL)), nil
	}

	var intro string
	if connected {
		intro = fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Du bist mit OpenTalk als **%s** verbunden. Eine neue Anmeldung ersetzt diese Verbindung.",
			EN: "You are connected to OpenTalk as **%s**. Signing in again replaces this connection.",
		}), info.OpenTalkEmail) + "\n\n"
	}
	if h.ConnectMethod == connection.ConnectBoth {
		intro += fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "[Melde dich in diesem Browser bei OpenTalk an](%s), oder verbinde dich mit einem Code auf einem beliebigen Gerät, auch auf deinem Handy:",
			EN: "[Sign in to OpenTalk in this browser](%s), or connect with a code on any device, including your phone:",
		}), browserURL) + "\n\n"
	}
	return h.connectWithCode(args, locale, intro)
}

// connectWithCode shows a device code as an ephemeral post, which the outcome of the flow then
// replaces: unlike a command response, the post has an id to update.
func (h *Handler) connectWithCode(args *model.CommandArgs, locale, intro string) (*model.CommandResponse, *model.AppError) {
	var mu sync.Mutex
	var shown *model.Post
	notify := func(outcome connection.DeviceOutcome) {
		// Waits until the code is shown, so an early outcome cannot be lost.
		mu.Lock()
		defer mu.Unlock()
		if shown == nil {
			return
		}
		shown.Message = deviceOutcomeText(locale, outcome)
		h.API.UpdateEphemeralPost(args.UserId, shown)
	}

	mu.Lock()
	defer mu.Unlock()
	flow, err := h.Connections.StartDeviceConnect(context.Background(), args.UserId, notify)
	if err != nil {
		h.API.LogWarn("[opentalk] /opentalk connect: starting a device connect failed", "user", args.UserId, "err", err.Error())
		return ephemeral(intro + i18n.T(locale, deviceStartFailure(err))), nil
	}
	shown = h.API.SendEphemeralPost(args.UserId, &model.Post{
		UserId:    h.BotUserID,
		ChannelId: args.ChannelId,
		RootId:    args.RootId,
		Message:   intro + deviceCodeText(locale, flow),
	})
	return &model.CommandResponse{}, nil
}

func deviceCodeText(locale string, flow *store.DeviceFlow) string {
	link := flow.VerificationURIComplete
	if link == "" {
		link = flow.VerificationURI
	}
	minutes := int(math.Ceil(time.Until(flow.ExpiresAt).Minutes()))
	// Shortened for typing on a phone; browsers assume https for an address without a scheme.
	return fmt.Sprintf(i18n.T(locale, i18n.Translatable{
		DE: "Öffne [%s](%s), melde dich an und bestätige den Code **%s**. Der Code ist %d Minuten gültig.",
		EN: "Open [%s](%s), sign in and confirm the code **%s**. The code is valid for %d minutes.",
	}), strings.TrimPrefix(flow.VerificationURI, "https://"), link, flow.UserCode, minutes)
}

func deviceStartFailure(err error) i18n.Translatable {
	switch {
	case errors.Is(err, connection.ErrDeviceStartTooSoon):
		return i18n.Translatable{
			DE: "Du hast gerade erst einen Code angefordert. Warte ein paar Sekunden und versuche es dann erneut.",
			EN: "You requested a code moments ago. Wait a few seconds, then try again.",
		}
	case errors.Is(err, oidc.ErrDeviceGrantUnavailable):
		return i18n.Translatable{
			DE: "Die Anmeldung mit einem Code ist nicht eingerichtet. Bitte wende dich an deine Systemadministration.",
			EN: "Signing in with a code is not set up. Please contact your system administrator.",
		}
	}
	switch connection.Classify(err) {
	case connection.FailureUnavailable:
		return i18n.Translatable{
			DE: "OpenTalk ist gerade nicht erreichbar. Versuche es in ein paar Minuten noch einmal.",
			EN: "OpenTalk cannot be reached right now. Try again in a few minutes.",
		}
	case connection.FailureRejected:
		return i18n.Translatable{
			DE: "OpenTalk hat die Anfrage abgelehnt. Bitte deine Systemadministration, die OIDC-Einstellungen des OpenTalk-Plugins zu prüfen.",
			EN: "OpenTalk refused the request. Ask your system administrator to check the OpenTalk plugin's OIDC settings.",
		}
	}
	return tryAgainLater
}

func deviceOutcomeText(locale string, outcome connection.DeviceOutcome) string {
	switch outcome.Status {
	case connection.DeviceConnected:
		return fmt.Sprintf(i18n.T(locale, i18n.Translatable{
			DE: "Mit OpenTalk verbunden als **%s**.",
			EN: "Connected to OpenTalk as **%s**.",
		}), outcome.Email)
	case connection.DeviceDenied:
		return i18n.T(locale, i18n.Translatable{
			DE: "Die Anmeldung wurde abgelehnt. Mit /opentalk connect kannst du es erneut versuchen.",
			EN: "The sign-in was declined. Use /opentalk connect to try again.",
		})
	case connection.DeviceExpired:
		return i18n.T(locale, i18n.Translatable{
			DE: "Der Code ist abgelaufen. Mit /opentalk connect bekommst du einen neuen.",
			EN: "The code has expired. Use /opentalk connect to get a new one.",
		})
	case connection.DeviceIdentityMismatch:
		return i18n.T(locale, i18n.Translatable{
			DE: "Dieses OpenTalk-Konto hat eine andere E-Mail-Adresse als dein Mattermost-Konto. Starte /opentalk connect neu und melde dich mit dem Konto deiner Mattermost-E-Mail-Adresse an.",
			EN: "This OpenTalk account has a different email address than your Mattermost account. Run /opentalk connect again and sign in with the account of your Mattermost email address.",
		})
	case connection.DeviceCancelled:
		return i18n.T(locale, i18n.Translatable{
			DE: "Die Anmeldung wurde abgebrochen. Mit /opentalk connect kannst du sie neu starten.",
			EN: "The sign-in was cancelled. Use /opentalk connect to start again.",
		})
	case connection.DeviceReplaced:
		return i18n.T(locale, i18n.Translatable{
			DE: "Dieser Code gilt nicht mehr, weil eine neuere Anmeldung ihn ersetzt hat.",
			EN: "This code is no longer valid because a newer sign-in replaced it.",
		})
	}
	return i18n.T(locale, i18n.Translatable{
		DE: "Die Verbindung mit OpenTalk ist fehlgeschlagen. Versuche es mit /opentalk connect erneut; wenn es wieder fehlschlägt, wende dich an deine Systemadministration.",
		EN: "Connecting to OpenTalk failed. Use /opentalk connect to try again; if it fails again, contact your system administrator.",
	})
}
