package reaper

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// fakeMeetings lists meetings and ends those whose current state, by default the listed one, is stale.
type fakeMeetings struct {
	mu      sync.Mutex
	list    []*store.ActiveMeeting
	listErr error
	// current overrides the state EndIfStale decides on, per channel.
	current map[string]*store.ActiveMeeting
	endErr  error
	ended   []string
}

func (f *fakeMeetings) ListActive() ([]*store.ActiveMeeting, error) {
	return f.list, f.listErr
}

func (f *fakeMeetings) EndIfStale(_ context.Context, channelID string, stale func(*store.ActiveMeeting) bool) (*store.ActiveMeeting, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.endErr != nil {
		return nil, f.endErr
	}
	am, ok := f.current[channelID]
	if !ok {
		for _, listed := range f.list {
			if listed.ChannelID == channelID {
				am = listed
			}
		}
	}
	if am == nil || !stale(am) {
		return nil, nil
	}
	f.ended = append(f.ended, channelID)
	return am, nil
}

func leaderAPI() *plugintest.API {
	api := &plugintest.API{}
	api.On("KVGet", leaderKey).Return([]byte(nil), (*model.AppError)(nil))
	api.On("KVSetWithOptions", leaderKey, mock.Anything, mock.AnythingOfType("model.PluginKVSetOptions")).
		Return(true, (*model.AppError)(nil))
	api.On("LogInfo", mock.AnythingOfType("string"), mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).
		Return().Maybe()
	return api
}

func newReaper(api *plugintest.API, m *fakeMeetings) *Reaper {
	return New(api, func() Meetings { return m }, time.Minute, 5*time.Minute)
}

func TestRunOnce_EndsOnlyStaleMeetings(t *testing.T) {
	now := time.Now().UTC()
	m := &fakeMeetings{list: []*store.ActiveMeeting{
		{ChannelID: "fresh", LastHeartbeat: now, HostHeartbeatReceived: true},
		{ChannelID: "stale", LastHeartbeat: now.Add(-10 * time.Minute), HostHeartbeatReceived: true},
		// No heartbeat yet, but younger than the pre-heartbeat grace although older than the staleness.
		{ChannelID: "young", CreatedAt: now.Add(-10 * time.Minute), LastHeartbeat: now.Add(-10 * time.Minute)},
		{ChannelID: "old", CreatedAt: now.Add(-31 * time.Minute)},
		// A fresh heartbeat keeps an old meeting.
		{ChannelID: "long", CreatedAt: now.Add(-2 * time.Hour), LastHeartbeat: now.Add(-time.Minute), HostHeartbeatReceived: true},
	}}

	newReaper(leaderAPI(), m).RunOnce()

	assert.ElementsMatch(t, []string{"stale", "old"}, m.ended)
}

// A heartbeat between the listing and the end must keep the meeting: the decision is taken again on the stored state.
func TestRunOnce_DecidesAgainOnTheStoredState(t *testing.T) {
	now := time.Now().UTC()
	m := &fakeMeetings{
		list:    []*store.ActiveMeeting{{ChannelID: "ch", LastHeartbeat: now.Add(-10 * time.Minute), HostHeartbeatReceived: true}},
		current: map[string]*store.ActiveMeeting{"ch": {ChannelID: "ch", LastHeartbeat: now, HostHeartbeatReceived: true}},
	}

	newReaper(leaderAPI(), m).RunOnce()

	assert.Empty(t, m.ended)
}

// Without a configuration the encryption key is missing, and every record would look like an orphan.
func TestRunOnce_DoesNothingWithoutAConfiguration(t *testing.T) {
	api := &plugintest.API{}

	New(api, func() Meetings { return nil }, time.Minute, 5*time.Minute).RunOnce()

	api.AssertNotCalled(t, "KVGet", mock.Anything)
	api.AssertNotCalled(t, "KVSetWithOptions", mock.Anything, mock.Anything, mock.Anything)
}

// Only the node holding the lease reaps, so one cluster node runs the pass per tick.
func TestRunOnce_NonLeaderDoesNotReap(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", leaderKey).Return([]byte("other-node"), (*model.AppError)(nil))
	m := &fakeMeetings{list: []*store.ActiveMeeting{{ChannelID: "stale", HostHeartbeatReceived: true}}}

	newReaper(api, m).RunOnce()

	assert.Empty(t, m.ended)
}

func TestRunOnce_FailuresAreLogged(t *testing.T) {
	t.Run("listing", func(t *testing.T) {
		api := leaderAPI()
		api.On("LogWarn", "[opentalk] reaper: listing the meetings failed", "err", "kv list failed").Return().Once()

		newReaper(api, &fakeMeetings{listErr: errors.New("kv list failed")}).RunOnce()
		api.AssertExpectations(t)
	})
	t.Run("ending", func(t *testing.T) {
		api := leaderAPI()
		api.On("LogWarn", "[opentalk] reaper: ending a stale meeting failed", "channel_id", "a", "err", "kv down").Return().Once()
		api.On("LogWarn", "[opentalk] reaper: ending a stale meeting failed", "channel_id", "b", "err", "kv down").Return().Once()
		m := &fakeMeetings{
			list:   []*store.ActiveMeeting{{ChannelID: "a", HostHeartbeatReceived: true}, {ChannelID: "b", HostHeartbeatReceived: true}},
			endErr: errors.New("kv down"),
		}

		newReaper(api, m).RunOnce()
		api.AssertExpectations(t)
	})
}

func TestStartStop_Idempotent(t *testing.T) {
	api := leaderAPI()
	r := New(api, func() Meetings { return &fakeMeetings{} }, 50*time.Millisecond, 5*time.Minute)

	assert.NotPanics(t, func() {
		r.Start()
		r.Start()
	})
	time.Sleep(10 * time.Millisecond)
	assert.NotPanics(t, func() {
		r.Stop()
		r.Stop()
	})
}

// TestStartStop_ConcurrentSafe exercises Start/Stop under the race detector.
func TestStartStop_ConcurrentSafe(t *testing.T) {
	api := leaderAPI()
	r := New(api, func() Meetings { return &fakeMeetings{} }, 50*time.Millisecond, 5*time.Minute)

	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			r.Start()
			time.Sleep(5 * time.Millisecond)
			r.Stop()
		})
	}
	wg.Wait()
	require.NotPanics(t, func() { r.Stop() })
}
