package connection

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Connect methods an administrator can offer (the ConnectMethod setting).
const (
	ConnectBrowser = "browser"
	ConnectDevice  = "device"
	ConnectBoth    = "both"
)

// ErrDeviceStartTooSoon refuses a restart within deviceRestartWindow, which bounds the device requests a user can make the plugin send.
var ErrDeviceStartTooSoon = errors.New("a device connect was started moments ago")

const (
	deviceRestartWindow = 10 * time.Second
	deviceStateEvent    = "device_connect_state"
	// RFC 8628 3.2: a client without an interval from the IdP polls every 5 seconds.
	defaultDeviceInterval = 5
)

// DeviceStatus is how a device-code connect ended.
type DeviceStatus string

const (
	DeviceConnected        DeviceStatus = "connected"
	DeviceDenied           DeviceStatus = "denied"
	DeviceExpired          DeviceStatus = "expired"
	DeviceFailed           DeviceStatus = "failed"
	DeviceIdentityMismatch DeviceStatus = "identity_mismatch"
	DeviceCancelled        DeviceStatus = "cancelled"
	// DeviceReplaced: the flow is no longer the user's current one, usually because a newer start took over.
	DeviceReplaced DeviceStatus = "replaced"
)

type DeviceOutcome struct {
	Status DeviceStatus
	// Email is the connected OpenTalk account, for DeviceConnected.
	Email string
}

var (
	errDeviceReplaced  = errors.New("device connect replaced")
	errDeviceCancelled = errors.New("device connect cancelled")
	errDeviceStopped   = errors.New("plugin stopped")
	errDeviceOutdated  = errors.New("plugin settings changed")
)

// DeviceFlows runs the device-code connects started on this node, at most one per user. It lives as
// long as the plugin; other nodes only see a flow's KV record.
type DeviceFlows struct {
	ctx  context.Context
	stop context.CancelCauseFunc
	wg   sync.WaitGroup

	mu      sync.Mutex
	pending map[string]*deviceFlow
}

type deviceFlow struct {
	cancel context.CancelCauseFunc
}

func NewDeviceFlows() *DeviceFlows {
	ctx, stop := context.WithCancelCause(context.Background())
	return &DeviceFlows{ctx: ctx, stop: stop, pending: map[string]*deviceFlow{}}
}

// Stop ends every flow and waits until each has cleaned up.
func (f *DeviceFlows) Stop() {
	f.mu.Lock()
	f.stop(errDeviceStopped)
	f.mu.Unlock()
	f.wg.Wait()
}

// CancelAll ends every flow: each polls and connects with the settings it started with.
func (f *DeviceFlows) CancelAll() {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, flow := range f.pending {
		flow.cancel(errDeviceOutdated)
	}
	clear(f.pending)
}

// run starts poll for the user's new flow. poll calls settle once a cancel can no longer stop its
// outcome, so a late cancel neither finds the flow nor reports it as cancelled.
func (f *DeviceFlows) run(mmUserID string, poll func(ctx context.Context, settle func())) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.ctx.Err() != nil {
		return errDeviceStopped
	}
	if previous := f.pending[mmUserID]; previous != nil {
		previous.cancel(errDeviceReplaced)
	}
	ctx, cancel := context.WithCancelCause(f.ctx)
	flow := &deviceFlow{cancel: cancel}
	f.pending[mmUserID] = flow
	settle := func() { f.release(mmUserID, flow) }
	f.wg.Go(func() {
		defer settle()
		poll(ctx, settle)
	})
	return nil
}

func (f *DeviceFlows) release(mmUserID string, flow *deviceFlow) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.pending[mmUserID] == flow {
		delete(f.pending, mmUserID)
	}
	flow.cancel(nil)
}

func (f *DeviceFlows) cancel(mmUserID string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	flow := f.pending[mmUserID]
	if flow == nil {
		return false
	}
	delete(f.pending, mmUserID)
	flow.cancel(errDeviceCancelled)
	return true
}

// StartDeviceConnect asks the IdP for a device code (RFC 8628) and polls for the user's approval in the
// background, replacing a pending device connect of the user. notify, if set, learns how it ended.
func (m *Manager) StartDeviceConnect(ctx context.Context, mmUserID string, notify func(DeviceOutcome)) (*store.DeviceFlow, error) {
	claimed, err := m.Store.ClaimDeviceFlowStart(mmUserID, deviceRestartWindow)
	if err != nil {
		return nil, err
	}
	if !claimed {
		return nil, ErrDeviceStartTooSoon
	}

	verifier := oidc.GenerateVerifier()
	da, err := m.OIDC.DeviceAuth(ctx, verifier)
	if errors.Is(err, oidc.ErrDeviceGrantUnavailable) {
		m.API.LogError("[opentalk] the IdP does not offer the device authorization grant to the plugin's client; enable "+
			"OAuth 2.0 Device Authorization Grant on the Keycloak client or set Connect method to Browser sign-in", "err", err.Error())
	}
	if err != nil {
		if rErr := m.Store.ReleaseDeviceFlowStart(mmUserID); rErr != nil {
			m.API.LogWarn("[opentalk] releasing a device connect claim failed", "user", mmUserID, "err", rErr.Error())
		}
		return nil, err
	}
	interval := da.Interval
	if interval <= 0 {
		interval = defaultDeviceInterval
	}
	_, pendingErr := m.PendingDeviceConnect(mmUserID)
	replaces := pendingErr == nil
	flow := &store.DeviceFlow{
		UserCode:                da.UserCode,
		VerificationURI:         da.VerificationURI,
		VerificationURIComplete: da.VerificationURIComplete,
		ExpiresAt:               da.Expiry.UTC(),
		Interval:                interval,
	}
	// Outlives the code by a poll, so the poller's last answer still finds its record.
	ttl := time.Until(da.Expiry) + time.Duration(interval)*time.Second + 10*time.Second
	record, err := m.Store.SaveDeviceFlow(m.EncryptionKey, mmUserID, flow, ttl)
	if err != nil {
		return nil, err
	}
	if notify == nil {
		notify = func(DeviceOutcome) {}
	}
	err = m.DeviceFlows.run(mmUserID, func(ctx context.Context, settle func()) {
		m.pollDevice(ctx, settle, mmUserID, da, verifier, record, notify)
	})
	if err != nil {
		_, _ = m.Store.DeleteDeviceFlowCAS(mmUserID, record)
		return nil, err
	}
	m.API.LogInfo("[opentalk] device connect started", "user", mmUserID)
	if replaces {
		// The surfaces that show the old code fetch the new one.
		m.broadcastDeviceState(mmUserID, DeviceReplaced)
	}
	return flow, nil
}

func (m *Manager) pollDevice(ctx context.Context, settle func(), mmUserID string, da *oauth2.DeviceAuthResponse, verifier string, record []byte, notify func(DeviceOutcome)) {
	tok, info, err := m.OIDC.DeviceToken(ctx, da, verifier)
	if err != nil && ctx.Err() != nil {
		m.endCancelledDevice(ctx, mmUserID, record, notify)
		return
	}
	// A cancel from here on comes too late to stop the outcome, which takes only a moment.
	ctx = context.WithoutCancel(ctx)
	settle()

	// Only the flow that is still the user's current one may connect or report.
	current, dErr := m.Store.DeleteDeviceFlowCAS(mmUserID, record)
	if dErr != nil {
		m.API.LogWarn("[opentalk] finishing a device connect failed", "user", mmUserID, "err", dErr.Error())
		if tok != nil {
			m.revokeUnstored(ctx, mmUserID, tok)
		}
		m.broadcastDeviceState(mmUserID, DeviceFailed)
		notify(DeviceOutcome{Status: DeviceFailed})
		return
	}
	if !current {
		// Replaced or cancelled, possibly through another node; that start or cancel has told the user.
		if tok != nil {
			m.revokeUnstored(ctx, mmUserID, tok)
		}
		notify(DeviceOutcome{Status: DeviceReplaced})
		return
	}

	outcome := m.deviceOutcome(ctx, mmUserID, tok, info, err)
	if outcome.Status != DeviceConnected {
		// A success is announced by CompleteConnect as user_connected_state.
		m.broadcastDeviceState(mmUserID, outcome.Status)
	}
	notify(outcome)
}

func (m *Manager) deviceOutcome(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo, err error) DeviceOutcome {
	switch {
	case errors.Is(err, oidc.ErrDeviceDenied):
		return DeviceOutcome{Status: DeviceDenied}
	case errors.Is(err, oidc.ErrDeviceExpired):
		return DeviceOutcome{Status: DeviceExpired}
	case err != nil:
		m.API.LogWarn("[opentalk] device connect failed at the IdP", "user", mmUserID, "err", err.Error())
		return DeviceOutcome{Status: DeviceFailed}
	}
	err = m.CompleteConnect(ctx, mmUserID, tok, info)
	if errors.Is(err, ErrIdentityMismatch) {
		return DeviceOutcome{Status: DeviceIdentityMismatch}
	}
	if err != nil {
		m.API.LogWarn("[opentalk] device connect could not be completed", "user", mmUserID, "err", err.Error())
		return DeviceOutcome{Status: DeviceFailed}
	}
	return DeviceOutcome{Status: DeviceConnected, Email: info.Email}
}

func (m *Manager) endCancelledDevice(ctx context.Context, mmUserID string, record []byte, notify func(DeviceOutcome)) {
	switch cause := context.Cause(ctx); {
	case errors.Is(cause, errDeviceReplaced):
		notify(DeviceOutcome{Status: DeviceReplaced})
	case errors.Is(cause, errDeviceStopped):
		// Nobody polls for it any more, so it must not look pending.
		if _, err := m.Store.DeleteDeviceFlowCAS(mmUserID, record); err != nil {
			m.API.LogWarn("[opentalk] removing a device connect on deactivation failed", "user", mmUserID, "err", err.Error())
		}
		notify(DeviceOutcome{Status: DeviceCancelled})
	case errors.Is(cause, errDeviceOutdated):
		current, err := m.Store.DeleteDeviceFlowCAS(mmUserID, record)
		if err != nil {
			m.API.LogWarn("[opentalk] removing a device connect after a settings change failed", "user", mmUserID, "err", err.Error())
		}
		if current {
			m.broadcastDeviceState(mmUserID, DeviceCancelled)
		}
		notify(DeviceOutcome{Status: DeviceCancelled})
	default:
		notify(DeviceOutcome{Status: DeviceCancelled})
	}
}

// PendingDeviceConnect returns the user's running device connect, or store.ErrNotFound.
func (m *Manager) PendingDeviceConnect(mmUserID string) (*store.DeviceFlow, error) {
	flow, err := m.Store.LoadDeviceFlow(m.EncryptionKey, mmUserID)
	if errors.Is(err, store.ErrUndecryptable) || (err == nil && !time.Now().Before(flow.ExpiresAt)) {
		return nil, store.ErrNotFound
	}
	return flow, err
}

// CancelDeviceConnect ends the user's device connect: a poller on this node stops at once, one on
// another node can no longer complete it.
func (m *Manager) CancelDeviceConnect(mmUserID string) error {
	local := m.DeviceFlows.cancel(mmUserID)
	stored, err := m.Store.DeleteDeviceFlow(mmUserID)
	if err != nil {
		return err
	}
	if local || stored {
		m.broadcastDeviceState(mmUserID, DeviceCancelled)
	}
	return nil
}

func (m *Manager) broadcastDeviceState(mmUserID string, status DeviceStatus) {
	m.API.PublishWebSocketEvent(deviceStateEvent, map[string]any{"mm_user_id": mmUserID, "status": string(status)},
		&model.WebsocketBroadcast{UserId: mmUserID})
}
