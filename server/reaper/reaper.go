// Package reaper ends meetings whose clients stopped sending heartbeats. It runs as one goroutine
// per plugin process; a KV lease makes a single node do the work.
package reaper

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"sync"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Meetings is the meeting lifecycle under the current configuration, implemented by meeting.Service.
type Meetings interface {
	ListActive() ([]*store.ActiveMeeting, error)
	EndIfStale(ctx context.Context, channelID string, stale func(*store.ActiveMeeting) bool) (*store.ActiveMeeting, error)
}

const (
	leaderKey = "reaper_leader"
)

type Reaper struct {
	api       plugin.API
	meetings  func() Meetings
	interval  time.Duration
	staleness time.Duration
	leaderTTL time.Duration
	nodeID    []byte
	mu        sync.Mutex
	cancel    context.CancelFunc
}

func newNodeID() []byte {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return []byte(time.Now().UTC().Format(time.RFC3339Nano))
	}
	id := make([]byte, hex.EncodedLen(len(b)))
	hex.Encode(id, b)
	return id
}

// New returns a Reaper that ticks every interval and ends meetings without a heartbeat for
// staleness. meetings is asked on every tick and returns nil while the plugin has no valid
// configuration.
func New(api plugin.API, meetings func() Meetings, interval, staleness time.Duration) *Reaper {
	return &Reaper{
		api:       api,
		meetings:  meetings,
		interval:  interval,
		staleness: staleness,
		leaderTTL: 3 * interval,
		nodeID:    newNodeID(),
	}
}

// Start begins the periodic loop. Idempotent.
func (r *Reaper) Start() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cancel != nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	go r.loop(ctx)
}

// Stop terminates the loop. Idempotent; safe to call on a nil receiver.
func (r *Reaper) Stop() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
}

// RunOnce executes a single reaper tick synchronously; safe to call from tests.
func (r *Reaper) RunOnce() {
	r.tick(context.Background())
}

// acquireOrRenewLeader: best-effort cluster leader election via KV CAS so reaper mutations run once cluster-wide; a non-nil lease owned by another node must bail (passing it as OldValue would CAS-overwrite a live foreign lease).
func (r *Reaper) acquireOrRenewLeader() bool {
	raw, appErr := r.api.KVGet(leaderKey)
	if appErr != nil {
		return false
	}
	if raw != nil && !bytes.Equal(raw, r.nodeID) {
		return false
	}
	opts := model.PluginKVSetOptions{
		Atomic:          true,
		OldValue:        raw,
		ExpireInSeconds: max(int64(r.leaderTTL.Seconds()), 1),
	}
	ok, sErr := r.api.KVSetWithOptions(leaderKey, r.nodeID, opts)
	if sErr != nil {
		return false
	}
	return ok
}

func (r *Reaper) loop(ctx context.Context) {
	t := time.NewTicker(r.interval)
	defer t.Stop()

	// Tick immediately to clean up long-stale entries at deploy time.
	r.tick(ctx)

	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			r.tick(ctx)
		}
	}
}

const preHeartbeatGrace = 30 * time.Minute

// isStale covers both reaping thresholds: the pre-heartbeat grace measured
// from CreatedAt, and staleness measured from the last webapp heartbeat.
func (r *Reaper) isStale(am *store.ActiveMeeting, now time.Time) bool {
	if !am.HostHeartbeatReceived {
		return am.CreatedAt.Before(now.Add(-preHeartbeatGrace))
	}
	return am.LastHeartbeat.Before(now.Add(-r.staleness))
}

func (r *Reaper) tick(ctx context.Context) {
	// Without a configuration there is no encryption key, and every record would look undecryptable.
	meetings := r.meetings()
	if meetings == nil || !r.acquireOrRenewLeader() {
		return
	}
	list, err := meetings.ListActive()
	if err != nil {
		r.api.LogWarn("[opentalk] reaper: listing the meetings failed", "err", err.Error())
		return
	}
	now := time.Now().UTC()
	stale := func(am *store.ActiveMeeting) bool { return r.isStale(am, now) }
	for _, am := range list {
		if !stale(am) {
			continue
		}
		// Decided again on the stored state, so a heartbeat since the listing keeps the meeting.
		ended, err := meetings.EndIfStale(ctx, am.ChannelID, stale)
		if err != nil {
			r.api.LogWarn("[opentalk] reaper: ending a stale meeting failed", "channel_id", am.ChannelID, "err", err.Error())
			continue
		}
		switch {
		case ended == nil:
		case !ended.HostHeartbeatReceived:
			r.api.LogInfo("[opentalk] reaper: ended a meeting past the pre-heartbeat grace",
				"channel_id", ended.ChannelID,
				"room_id", ended.RoomID,
				"created_at", ended.CreatedAt.Format(time.RFC3339),
			)
		default:
			r.api.LogInfo("[opentalk] reaper: ended a stale meeting",
				"channel_id", ended.ChannelID,
				"room_id", ended.RoomID,
				"last_heartbeat", ended.LastHeartbeat.Format(time.RFC3339),
			)
		}
	}
}
