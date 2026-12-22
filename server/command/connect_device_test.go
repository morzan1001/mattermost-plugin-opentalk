package command

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// deviceConnections is a user without a connection whose device connects start with start.
type deviceConnections struct {
	Connections
	start func(notify func(connection.DeviceOutcome)) (*store.DeviceFlow, error)
}

func (d deviceConnections) Load(string) (*store.UserInfo, error) {
	return nil, connection.ErrNotConnected
}

func (d deviceConnections) StartDeviceConnect(_ context.Context, _ string, notify func(connection.DeviceOutcome)) (*store.DeviceFlow, error) {
	return d.start(notify)
}

func pendingFlow() *store.DeviceFlow {
	return &store.DeviceFlow{
		UserCode:                "WDJB-MJHT",
		VerificationURI:         "https://kc.example/realms/opentalk/device",
		VerificationURIComplete: "https://kc.example/realms/opentalk/device?user_code=WDJB-MJHT",
		ExpiresAt:               time.Now().Add(10 * time.Minute),
		Interval:                5,
	}
}

func deviceHandler(api *plugintest.API, method string, start func(notify func(connection.DeviceOutcome)) (*store.DeviceFlow, error)) *Handler {
	h := newHandler(api)
	h.ConnectMethod = method
	h.Connections = deviceConnections{start: start}
	return h
}

func TestConnect_DeviceCodeIsAPostItsOutcomeReplaces(t *testing.T) {
	api := &plugintest.API{}
	var shown *model.Post
	api.On("SendEphemeralPost", "u1", mock.AnythingOfType("*model.Post")).Return(func(_ string, p *model.Post) *model.Post {
		shown = p
		p.Id = "ephemeral-1"
		return p
	})
	var notify func(connection.DeviceOutcome)
	h := deviceHandler(api, connection.ConnectDevice, func(n func(connection.DeviceOutcome)) (*store.DeviceFlow, error) {
		notify = n
		return pendingFlow(), nil
	})
	args := mkArgs("u1", "/opentalk connect")
	args.ChannelId, args.RootId = "dm-1", "thread-1"

	resp, appErr := h.Execute(args)

	require.Nil(t, appErr)
	assert.Empty(t, resp.Text, "the code goes out as a post that can be updated, not as the command response")
	require.NotNil(t, shown)
	assert.Equal(t, "bot-user", shown.UserId)
	assert.Equal(t, "dm-1", shown.ChannelId)
	assert.Equal(t, "thread-1", shown.RootId)
	assert.Equal(t, "Open [kc.example/realms/opentalk/device](https://kc.example/realms/opentalk/device?user_code=WDJB-MJHT), "+
		"sign in and confirm the code **WDJB-MJHT**. The code is valid for 10 minutes.", shown.Message)
	assert.NotContains(t, shown.Message, "/oauth/start", "device only offers no browser sign-in")

	api.On("UpdateEphemeralPost", "u1", mock.MatchedBy(func(p *model.Post) bool {
		return p.Id == "ephemeral-1" && p.Message == "Connected to OpenTalk as **alice@example.com**."
	})).Return(&model.Post{}).Once()
	notify(connection.DeviceOutcome{Status: connection.DeviceConnected, Email: "alice@example.com"})
	api.AssertExpectations(t)
}

func TestConnect_BothOffersTheBrowserAndACode(t *testing.T) {
	api := &plugintest.API{}
	var shown *model.Post
	api.On("SendEphemeralPost", "u1", mock.Anything).Return(func(_ string, p *model.Post) *model.Post { shown = p; return p })
	h := deviceHandler(api, connection.ConnectBoth, func(func(connection.DeviceOutcome)) (*store.DeviceFlow, error) {
		return pendingFlow(), nil
	})

	_, _ = h.Execute(mkArgs("u1", "/opentalk connect"))

	require.NotNil(t, shown)
	assert.Contains(t, shown.Message, "[Sign in to OpenTalk in this browser](http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start)")
	assert.Contains(t, shown.Message, "**WDJB-MJHT**")
}

func TestConnect_DeviceStartFailures(t *testing.T) {
	cases := []struct {
		name   string
		method string
		err    error
		want   []string
	}{
		{"too soon", connection.ConnectDevice, connection.ErrDeviceStartTooSoon, []string{"Wait a few seconds"}},
		{"IdP down, browser still offered", connection.ConnectBoth, fmt.Errorf("%w: dial tcp", oidc.ErrUnavailable), []string{"/oauth/start", "cannot be reached"}},
		{"grant switched off", connection.ConnectDevice, oidc.ErrDeviceGrantUnavailable, []string{"not set up"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			api := &plugintest.API{}
			api.On("LogWarn", mock.Anything, "user", "u1", "err", mock.Anything).Return()
			h := deviceHandler(api, tc.method, func(func(connection.DeviceOutcome)) (*store.DeviceFlow, error) { return nil, tc.err })

			resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))

			for _, want := range tc.want {
				assert.Contains(t, resp.Text, want)
			}
			api.AssertNotCalled(t, "SendEphemeralPost", mock.Anything, mock.Anything)
		})
	}
}

func TestDeviceOutcomeText_NamesEveryEnding(t *testing.T) {
	statuses := []connection.DeviceStatus{
		connection.DeviceConnected, connection.DeviceDenied, connection.DeviceExpired, connection.DeviceFailed,
		connection.DeviceIdentityMismatch, connection.DeviceCancelled, connection.DeviceReplaced,
	}
	for _, locale := range []string{"en", "de"} {
		seen := map[string]connection.DeviceStatus{}
		for _, s := range statuses {
			text := deviceOutcomeText(locale, connection.DeviceOutcome{Status: s, Email: "a@b"})
			if other, dup := seen[text]; dup {
				t.Errorf("%s: %s and %s read the same: %q", locale, s, other, text)
			}
			seen[text] = s
		}
	}
	assert.Contains(t, deviceOutcomeText("de", connection.DeviceOutcome{Status: connection.DeviceDenied}), "abgelehnt")
}
