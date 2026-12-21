package command

import (
	"errors"
	"fmt"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
)

func TestEnd_RepliesPerOutcome(t *testing.T) {
	cases := []struct {
		name string
		err  error
		text string
	}{
		{"ended", nil, "Meeting ended."},
		{"no meeting", meeting.ErrNoMeeting, "no active meeting"},
		{"not the host", meeting.ErrNotHost, "Only the host"},
		{"store failure", errors.New("pq: connection to db-7.corp refused"), "try again"},
		{"OpenTalk not told", fmt.Errorf("%w: db-7.corp timeout", meeting.ErrEventNotDeleted), "anyone still in the OpenTalk room stays connected"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			api := &plugintest.API{}
			api.On("LogWarn", "[opentalk] /opentalk end failed", "user", "host-u", "channel", "ch", "err", "pq: connection to db-7.corp refused").
				Return().Maybe()
			h := newHandler(api)
			h.Meetings = stubMeetings{endByHost: func(channelID, roomID, userID string) (*model.Post, error) {
				assert.Equal(t, []string{"ch", "", "host-u"}, []string{channelID, roomID, userID})
				return nil, tc.err
			}}

			resp, _ := h.Execute(&model.CommandArgs{UserId: "host-u", ChannelId: "ch", Command: "/opentalk end"})

			assert.Contains(t, resp.Text, tc.text)
			assert.NotContains(t, resp.Text, "db-7.corp")
		})
	}
}
