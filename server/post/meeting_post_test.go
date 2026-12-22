package post

import (
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestBuildMeetingPost_Initial(t *testing.T) {
	am := &store.ActiveMeeting{
		ChannelID:    "ch-1",
		RoomID:       "room-1",
		HostUserID:   "host-uid",
		CreatedAt:    time.Date(2026, 5, 5, 18, 0, 0, 0, time.UTC),
		DialInNumber: "+49 30 555 1234",
		DialInID:     "1234567890",
		DialInPIN:    "4242",
	}

	post := BuildMeetingPost(am, "https://opentalk.example", "alice", "Alice Tester", "", false)
	assert.Equal(t, MeetingPostType, post.Type)
	assert.Equal(t, "ch-1", post.ChannelId)
	assert.Equal(t, "OpenTalk call", post.Message)
	assert.Equal(t, "room-1", post.GetProp("room_id"))
	assert.Equal(t, "host-uid", post.GetProp("host_user_id"))
	assert.Equal(t, "alice", post.GetProp("host_username"))
	assert.Equal(t, "Alice Tester", post.GetProp("host_display_name"))
	assert.Equal(t, "https://opentalk.example", post.GetProp("frontend_url"))
	assert.Equal(t, "+49 30 555 1234", post.GetProp("dial_in_number"))
	assert.Equal(t, "1234567890", post.GetProp("dial_in_id"))
	assert.Equal(t, "4242", post.GetProp("dial_in_pin"))
	assert.Equal(t, "STARTED", post.GetProp("status"))
}

func TestBuildMeetingPost_LocaleDE(t *testing.T) {
	am := &store.ActiveMeeting{
		ChannelID: "ch-1",
		RoomID:    "r",
	}
	postDE := BuildMeetingPost(am, "https://o.example", "u", "Alice", "de", false)
	assert.Equal(t, "OpenTalk-Anruf", postDE.Message)
	attDE := postDE.Attachments()[0]
	assert.Equal(t, "OpenTalk-Anruf", attDE.Title)
	assert.Contains(t, attDE.Text, "Gastgeber: Alice")
	assert.Contains(t, attDE.Text, "**[Anruf beitreten](https://o.example/room/r)**")
	assert.Equal(t, "Anruf beenden", attDE.Actions[0].Name)

	postEN := BuildMeetingPost(am, "https://o.example", "u", "Alice", "en", false)
	assert.Equal(t, "OpenTalk call", postEN.Message)
	attEN := postEN.Attachments()[0]
	assert.Equal(t, "OpenTalk call", attEN.Title)
	assert.Contains(t, attEN.Text, "Host: Alice")
	assert.Contains(t, attEN.Text, "**[Join call](https://o.example/room/r)**")
	assert.Equal(t, "End call", attEN.Actions[0].Name)

	ApplyEndedStatus(postDE, time.Now(), "de")
	assert.Equal(t, "OpenTalk-Anruf (beendet)", postDE.Attachments()[0].Title)
	ApplyMissedStatus(postDE, time.Now(), "de")
	assert.Equal(t, "OpenTalk-Anruf (verpasst)", postDE.Attachments()[0].Title)
}

func TestBuildMeetingPost_WithoutDialInHasNoDialInProps(t *testing.T) {
	am := &store.ActiveMeeting{ChannelID: "ch-1", RoomID: "r"}
	post := BuildMeetingPost(am, "https://o.example", "u", "u", "", false)
	assert.Nil(t, post.GetProp("dial_in_number"))
	assert.Nil(t, post.GetProp("dial_in_id"))
	assert.Nil(t, post.GetProp("dial_in_pin"))
	assert.NotContains(t, post.Attachments()[0].Text, "Dial-in")
}

// Attachment text is stored once and shown as is on mobile, so it must not say "just now".
func TestMeetingCardTextHasNoRelativeTimes(t *testing.T) {
	started := time.Now().Add(-35 * time.Minute)
	p := BuildMeetingPost(&store.ActiveMeeting{ChannelID: "ch-1", RoomID: "r", CreatedAt: started},
		"https://o.example", "u", "Alice", "en", true)
	assert.Equal(t, "Host: Alice\n\n**[Join call](https://o.example/room/r)**\n", p.Attachments()[0].Text)

	ApplyEndedStatus(p, started.Add(35*time.Minute), "en")
	assert.Equal(t, "Started by Alice\nCall ended · Duration 35m", p.Attachments()[0].Text)

	p = BuildMeetingPost(&store.ActiveMeeting{ChannelID: "ch-1", RoomID: "r", CreatedAt: started},
		"https://o.example", "u", "Alice", "de", true)
	ApplyEndedStatus(p, started, "de")
	assert.Equal(t, "Gestartet von Alice\nAnruf beendet", p.Attachments()[0].Text)

	ApplyMissedStatus(p, started, "de")
	assert.Equal(t, "Gestartet von Alice\nVerpasster Anruf · niemand ist beigetreten", p.Attachments()[0].Text)

	p = BuildMeetingPost(&store.ActiveMeeting{ChannelID: "ch-1", RoomID: "r", CreatedAt: started},
		"https://o.example", "u", "Alice", "en", true)
	ApplyMissedStatus(p, started, "en")
	assert.Equal(t, "Started by Alice\nMissed call · nobody joined", p.Attachments()[0].Text)
}

func TestApplyEndedStatus_UpdatesProps(t *testing.T) {
	p := BuildMeetingPost(&store.ActiveMeeting{
		ChannelID: "ch-1",
		RoomID:    "r",
		CreatedAt: time.Now().Add(-15 * time.Minute),
	}, "https://o.example", "u", "u", "", false)

	ApplyEndedStatus(p, time.Now(), "en")
	assert.Equal(t, "ENDED", p.GetProp("status"))
	assert.NotNil(t, p.GetProp("ended_at"))
	assert.NotNil(t, p.GetProp("duration_seconds"))
}

func TestApplyMissedStatus_SetsStatus(t *testing.T) {
	p := BuildMeetingPost(&store.ActiveMeeting{
		ChannelID: "ch-1",
		RoomID:    "r",
	}, "https://o.example", "u", "u", "", false)
	now := time.Now()
	ApplyMissedStatus(p, now, "en")
	assert.Equal(t, "MISSED", p.GetProp("status"))
	assert.Equal(t, now.Unix(), p.GetProp("ended_at"))
}

// TestBuildMeetingPost_AttachmentSTARTED_Channel verifies that a non-DM
// meeting post carries one Slack attachment with the join markdown link,
// an "End call" action button, and NO "Decline" action.
func TestBuildMeetingPost_AttachmentSTARTED_Channel(t *testing.T) {
	am := &store.ActiveMeeting{
		ChannelID:    "ch-1",
		RoomID:       "room-1",
		HostUserID:   "host-uid",
		CreatedAt:    time.Date(2026, 5, 5, 18, 0, 0, 0, time.UTC),
		DialInNumber: "+49 30 555 1234",
		DialInID:     "1234567890",
		DialInPIN:    "4242",
	}

	post := BuildMeetingPost(am, "https://opentalk.example", "alice", "Alice Tester", "en", false)
	rawAtt := post.GetProp("attachments")
	require.NotNil(t, rawAtt, "post.props.attachments must be populated")

	atts, ok := rawAtt.([]*model.MessageAttachment)
	require.True(t, ok, "attachments must be []*model.MessageAttachment, got %T", rawAtt)
	require.Len(t, atts, 1)

	att := atts[0]
	assert.Equal(t, "#00B59C", att.Color)
	assert.NotEmpty(t, att.Title)
	assert.Contains(t, att.Text, "https://opentalk.example/room/room-1",
		"attachment text must include the join URL as a markdown link")
	assert.Contains(t, att.Text, "[", "join URL must be wrapped in markdown link syntax")
	assert.Contains(t, att.Text, "Dial-in: +49 30 555 1234 · Conference ID 1234567890 · PIN 4242",
		"mobile shows only the attachment, so it needs everything to dial in")

	require.Len(t, att.Actions, 1, "channel post: only End meeting button, no Decline")
	endAction := att.Actions[0]
	assert.Equal(t, "end", endAction.Id)
	assert.Equal(t, "button", endAction.Type)
	assert.NotNil(t, endAction.Integration)
	assert.Contains(t, endAction.Integration.URL, "/api/v1/meetings/post-action/end",
		"End button must point at the post-action endpoint")
	assert.Equal(t, "ch-1", endAction.Integration.Context["channel_id"])
}

func TestBuildMeetingPost_AttachmentSTARTED_DM(t *testing.T) {
	am := &store.ActiveMeeting{
		ChannelID:  "ch-dm",
		RoomID:     "room-dm",
		HostUserID: "host-uid",
	}

	post := BuildMeetingPost(am, "https://opentalk.example", "alice", "Alice Tester", "en", true)
	rawAtt := post.GetProp("attachments")
	atts, ok := rawAtt.([]*model.MessageAttachment)
	require.True(t, ok)
	require.Len(t, atts, 1)

	att := atts[0]
	require.Len(t, att.Actions, 2, "DM post: End + Decline")
	assert.Equal(t, "end", att.Actions[0].Id)
	assert.Equal(t, "dismiss", att.Actions[1].Id)
	assert.Contains(t, att.Actions[1].Integration.URL, "/api/v1/meetings/post-action/dismiss")
}
