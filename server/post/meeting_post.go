// Package post builds and mutates the custom meeting-post and its Slack attachment.
// The webapp registers a custom React component for MeetingPostType; clients without
// such a renderer (mattermost-mobile) fall through to the attachment.
package post

import (
	"fmt"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// MeetingPostType is the Post.Type value the webapp registers a renderer for.
const MeetingPostType = "custom_opentalk_meeting"

// formatRelativeAge returns a short locale-aware "X ago" string for the given
// past time. Granularities: "just now" (< 60s), "Nm" (< 1h), "Nh" (< 24h),
// "Nd" (>= 24h). Negative or zero durations are clamped to "just now".
func formatRelativeAge(then time.Time, locale string) string {
	d := time.Since(then)
	if d < time.Minute {
		return i18n.T(locale, i18n.Translatable{
			DE: "gerade eben",
			EN: "just now",
		})
	}
	if d < time.Hour {
		mins := int(d / time.Minute)
		return i18n.T(locale, i18n.Translatable{
			DE: fmt.Sprintf("vor %d Min", mins),
			EN: fmt.Sprintf("%d min ago", mins),
		})
	}
	if d < 24*time.Hour {
		hrs := int(d / time.Hour)
		return i18n.T(locale, i18n.Translatable{
			DE: fmt.Sprintf("vor %d Std", hrs),
			EN: fmt.Sprintf("%d h ago", hrs),
		})
	}
	days := int(d / (24 * time.Hour))
	return i18n.T(locale, i18n.Translatable{
		DE: fmt.Sprintf("vor %d Tagen", days),
		EN: fmt.Sprintf("%d d ago", days),
	})
}

// formatDuration returns a short locale-neutral duration like "5m" or "1h 23m"
// from a positive seconds count.
func formatDuration(durationSeconds int64) string {
	if durationSeconds <= 0 {
		return ""
	}
	h := durationSeconds / 3600
	m := (durationSeconds % 3600) / 60
	if h > 0 {
		return fmt.Sprintf("%dh %dm", h, m)
	}
	if m > 0 {
		return fmt.Sprintf("%dm", m)
	}
	return fmt.Sprintf("%ds", durationSeconds)
}

// PostActionPathEnd / PostActionPathDismiss are the relative plugin URLs the
// attachment action buttons POST to.
const (
	PostActionPathEnd     = "/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/post-action/end"
	PostActionPathDismiss = "/plugins/com.github.morzan1001.mattermost-plugin-opentalk/api/v1/meetings/post-action/dismiss"
)

// BuildMeetingPost returns the initial bot post for a freshly-created meeting.
// hostUsername is the actual MM username (drives @-mentions in the webapp);
// hostDisplayName is the human-readable name (shown in attachments and missed-call text).
// isDM controls whether the Decline action button is included on the attachment.
func BuildMeetingPost(am *store.ActiveMeeting, frontendURL, hostUsername, hostDisplayName, locale string, isDM bool) *model.Post {
	msg := i18n.T(locale, i18n.Translatable{
		DE: "OpenTalk-Meeting",
		EN: "OpenTalk meeting",
	})

	props := model.StringInterface{
		"room_id":           am.RoomID,
		"host_user_id":      am.HostUserID,
		"host_username":     hostUsername,
		"host_display_name": hostDisplayName,
		"frontend_url":      frontendURL,
		"status":            "STARTED",
		"started_at":        am.CreatedAt.Unix(),
	}
	if am.DialInNumber != "" {
		props["dial_in_number"] = am.DialInNumber
		props["dial_in_id"] = am.DialInID
		props["dial_in_pin"] = am.DialInPIN
	}
	props["attachments"] = buildStartedAttachment(am, frontendURL, hostDisplayName, locale, isDM)

	return &model.Post{
		ChannelId: am.ChannelID,
		Message:   msg,
		Type:      MeetingPostType,
		Props:     props,
	}
}

// DialInLine is how to dial into the meeting: the number, then the conference ID and the PIN.
func DialInLine(am *store.ActiveMeeting, locale string) string {
	return i18n.T(locale, i18n.Translatable{
		DE: fmt.Sprintf("Einwahl: %s · Konferenz-ID %s · PIN %s", am.DialInNumber, am.DialInID, am.DialInPIN),
		EN: fmt.Sprintf("Dial-in: %s · conference ID %s · PIN %s", am.DialInNumber, am.DialInID, am.DialInPIN),
	})
}

// buildStartedAttachment returns the Slack-style card for the initial meeting post.
// hostDisplayName is used here because attachments are visual fallbacks (mattermost-mobile).
func buildStartedAttachment(am *store.ActiveMeeting, frontendURL, hostDisplayName, locale string, isDM bool) []*model.MessageAttachment {
	roomURL := fmt.Sprintf("%s/room/%s", frontendURL, am.RoomID)
	startedAt := am.CreatedAt

	title := i18n.T(locale, i18n.Translatable{
		DE: "OpenTalk-Meeting",
		EN: "OpenTalk meeting",
	})

	hostLine := fmt.Sprintf("Host: %s", hostDisplayName)
	startedLine := i18n.T(locale, i18n.Translatable{
		DE: "Gestartet " + formatRelativeAge(startedAt, locale),
		EN: "Started " + formatRelativeAge(startedAt, locale),
	})
	joinLine := i18n.T(locale, i18n.Translatable{
		DE: fmt.Sprintf("**[Meeting beitreten](%s)**", roomURL),
		EN: fmt.Sprintf("**[Join meeting](%s)**", roomURL),
	})

	body := hostLine + "\n" + startedLine
	if am.DialInNumber != "" {
		body += "\n" + DialInLine(am, locale)
	}
	// Extra blank line after the join link so the action buttons below are
	// visually separated and harder to mis-tap on mobile.
	body += "\n\n" + joinLine + "\n"

	endLabel := i18n.T(locale, i18n.Translatable{
		DE: "Meeting beenden",
		EN: "End meeting",
	})

	// Slack-attachment actions are not per-viewer. Every channel member sees
	// the End and Decline buttons; non-host taps are rejected server-side
	// with an ephemeral text by the post-action handlers.
	actions := []*model.PostAction{{
		Id:    "end",
		Name:  endLabel,
		Type:  model.PostActionTypeButton,
		Style: "danger",
		Integration: &model.PostActionIntegration{
			URL: PostActionPathEnd,
			Context: map[string]any{
				"channel_id": am.ChannelID,
				"room_id":    am.RoomID,
			},
		},
	}}
	if isDM {
		declineLabel := i18n.T(locale, i18n.Translatable{
			DE: "Ablehnen",
			EN: "Decline",
		})
		actions = append(actions, &model.PostAction{
			Id:   "dismiss",
			Name: declineLabel,
			Type: model.PostActionTypeButton,
			Integration: &model.PostActionIntegration{
				URL: PostActionPathDismiss,
				Context: map[string]any{
					"channel_id": am.ChannelID,
					"room_id":    am.RoomID,
				},
			},
		})
	}

	return []*model.MessageAttachment{{
		Title:   title,
		Text:    body,
		Color:   "#00B59C",
		Actions: actions,
	}}
}

// ApplyEndedStatus mutates an existing meeting-post in place to mark the meeting
// as ended. locale is the host locale (matching the started card); pass "" for English.
func ApplyEndedStatus(p *model.Post, endedAt time.Time, locale string) {
	startedAtRaw := p.GetProp("started_at")
	var duration int64
	switch v := startedAtRaw.(type) {
	case int64:
		duration = endedAt.Unix() - v
	case float64:
		duration = endedAt.Unix() - int64(v)
	}
	p.AddProp("status", "ENDED")
	p.AddProp("ended_at", endedAt.Unix())
	p.AddProp("duration_seconds", duration)

	rebuildAttachmentForStatus(p, "ENDED", endedAt, duration, locale)
}

// ApplyMissedStatus mutates the post in place to reflect a "missed" custom-
// post-status (DM call where all recipients declined or timed out).
func ApplyMissedStatus(p *model.Post, when time.Time, locale string) {
	if p.Props == nil {
		p.Props = model.StringInterface{}
	}
	p.AddProp("status", "MISSED")
	p.AddProp("ended_at", when.Unix())

	rebuildAttachmentForStatus(p, "MISSED", when, 0, locale)
}

func rebuildAttachmentForStatus(p *model.Post, status string, when time.Time, durationSeconds int64, locale string) {
	hostName, _ := p.GetProp("host_display_name").(string)
	if hostName == "" {
		hostName, _ = p.GetProp("host_username").(string)
	}

	if status == "ENDED" {
		text := i18n.T(locale, i18n.Translatable{
			DE: "Beendet " + formatRelativeAge(when, locale) + ".",
			EN: "Ended " + formatRelativeAge(when, locale) + ".",
		})
		if durationSeconds > 0 {
			text = i18n.T(locale, i18n.Translatable{
				DE: fmt.Sprintf("Beendet %s, Dauer %s.", formatRelativeAge(when, locale), formatDuration(durationSeconds)),
				EN: fmt.Sprintf("Ended %s, duration %s.", formatRelativeAge(when, locale), formatDuration(durationSeconds)),
			})
		}
		p.AddProp("attachments", []*model.MessageAttachment{{
			Title: i18n.T(locale, i18n.Translatable{DE: "OpenTalk-Meeting (beendet)", EN: "OpenTalk meeting (ended)"}),
			Text:  text,
			Color: "#9e9e9e",
		}})
		return
	}

	p.AddProp("attachments", []*model.MessageAttachment{{
		Title: i18n.T(locale, i18n.Translatable{DE: "OpenTalk-Meeting (verpasst)", EN: "OpenTalk meeting (missed)"}),
		Text:  i18n.T(locale, i18n.Translatable{DE: fmt.Sprintf("Verpasster Anruf von %s.", hostName), EN: fmt.Sprintf("Missed call from %s.", hostName)}),
		Color: "#9e9e9e",
	}})
}
