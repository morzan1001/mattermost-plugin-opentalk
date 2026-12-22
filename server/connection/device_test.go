package connection

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func newDeviceManager(t *testing.T) (*Manager, *fakeAPI, *fakeIdP) {
	t.Helper()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newConnectingManager(t, api, idp, newFakeController(t))
	t.Cleanup(m.DeviceFlows.Stop)
	return m, api, idp
}

// answers answers the device polls with the given handlers in turn, the last one repeatedly.
func answers(handlers ...func(w http.ResponseWriter)) func(w http.ResponseWriter) {
	n := 0
	return func(w http.ResponseWriter) {
		h := handlers[min(n, len(handlers)-1)]
		n++
		h(w)
	}
}

func pollError(code string) func(w http.ResponseWriter) {
	return func(w http.ResponseWriter) {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
	}
}

func approved(w http.ResponseWriter) {
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": "device-at", "refresh_token": "device-rt", "token_type": "Bearer", "expires_in": 300,
	})
}

func dropConnection(w http.ResponseWriter) {
	if conn, _, err := w.(http.Hijacker).Hijack(); err == nil {
		_ = conn.Close()
	}
}

func outcomes() (func(DeviceOutcome), <-chan DeviceOutcome) {
	ch := make(chan DeviceOutcome, 4)
	return func(o DeviceOutcome) { ch <- o }, ch
}

func awaitOutcome(t *testing.T, ch <-chan DeviceOutcome) DeviceOutcome {
	t.Helper()
	select {
	case o := <-ch:
		return o
	case <-time.After(20 * time.Second):
		t.Fatal("the device connect did not end")
		return DeviceOutcome{}
	}
}

// allowRestart lifts the restart limit, which the fake KV keeps forever.
func allowRestart(api *fakeAPI) {
	api.mu.Lock()
	defer api.mu.Unlock()
	for k := range api.kv {
		if strings.HasPrefix(k, "device_flow_limit_") {
			delete(api.kv, k)
		}
	}
}

func deviceStates(api *fakeAPI) []string {
	var out []string
	for _, e := range api.eventsNamed(deviceStateEvent) {
		out = append(out, e.payload["status"].(string))
	}
	return out
}

func TestDeviceConnect_ConnectsOnceApproved(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = answers(pollError("authorization_pending"), approved)
	notify, ended := outcomes()

	flow, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	assert.Equal(t, "WDJB-MJHT", flow.UserCode)
	assert.Equal(t, idp.srv.URL+"/realms/opentalk/device?user_code=WDJB-MJHT", flow.VerificationURIComplete)
	assert.WithinDuration(t, time.Now().Add(time.Minute), flow.ExpiresAt, 5*time.Second)
	pending, err := m.PendingDeviceConnect(user)
	require.NoError(t, err)
	assert.Equal(t, flow, pending)

	assert.Equal(t, DeviceOutcome{Status: DeviceConnected, Email: "alice@example.com"}, awaitOutcome(t, ended))
	info := stored(t, m, user)
	assert.Equal(t, "device-rt", info.RefreshToken)
	assert.Equal(t, "ac382329-2bea-459a-af36-d9196b758281", info.OpenTalkUserID)
	assert.False(t, api.has(store.DeviceFlowKey(user)), "a finished flow is no longer pending")
	events := api.connectedEvents()
	require.Len(t, events, 1)
	assert.Equal(t, true, events[0].payload["connected"])
	assert.Empty(t, deviceStates(api), "a success is announced as user_connected_state only")

	polls := idp.polls()
	require.Len(t, polls, 2)
	assert.Equal(t, oauth2.S256ChallengeFromVerifier(polls[0].Get("code_verifier")), idp.deviceForms[0].Get("code_challenge"),
		"the polls prove the PKCE verifier the device request was bound to")
}

func TestDeviceConnect_ReportsHowItEnded(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name    string
		poll    func(w http.ResponseWriter)
		email   string
		want    DeviceStatus
		revoked bool
	}{
		{name: "declined", poll: pollError("access_denied"), want: DeviceDenied},
		{name: "expired", poll: pollError("expired_token"), want: DeviceExpired},
		{name: "refused by the IdP", poll: pollError("invalid_grant"), want: DeviceFailed},
		{name: "another person's account", poll: approved, email: "mallory@example.com", want: DeviceIdentityMismatch, revoked: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			m, api, idp := newDeviceManager(t)
			idp.deviceToken = tc.poll
			if tc.email != "" {
				idp.userinfoEmail = tc.email
			}
			notify, ended := outcomes()

			_, err := m.StartDeviceConnect(context.Background(), user, notify)
			require.NoError(t, err)

			assert.Equal(t, tc.want, awaitOutcome(t, ended).Status)
			assert.Equal(t, []string{string(tc.want)}, deviceStates(api))
			assert.False(t, api.has(store.DeviceFlowKey(user)))
			assert.False(t, api.has(store.UserInfoKey(user)))
			if tc.revoked {
				assert.Equal(t, []string{"device-rt"}, idp.revoked(), "tokens the plugin refuses must not stay alive at the IdP")
			}
		})
	}
}

func TestDeviceConnect_SurvivesSlowDownAndOutages(t *testing.T) {
	t.Parallel()
	m, _, idp := newDeviceManager(t)
	idp.deviceToken = answers(pollError("slow_down"), dropConnection, approved)
	notify, ended := outcomes()

	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	assert.Equal(t, DeviceConnected, awaitOutcome(t, ended).Status)
	assert.Len(t, idp.polls(), 3)
}

func TestDeviceConnect_Cancel(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	require.NoError(t, m.CancelDeviceConnect(user))

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.Equal(t, []string{"cancelled"}, deviceStates(api), "the user's other tabs close their code")
	_, err = m.PendingDeviceConnect(user)
	assert.ErrorIs(t, err, store.ErrNotFound)
	polled := len(idp.polls())
	time.Sleep(1500 * time.Millisecond)
	assert.Len(t, idp.polls(), polled, "a cancelled flow stops polling")

	require.NoError(t, m.CancelDeviceConnect(user))
	assert.Len(t, deviceStates(api), 1, "cancelling nothing tells nobody")
}

func TestDeviceConnect_ACancelTooLateToStopTheConnectReportsNothing(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	t.Cleanup(m.DeviceFlows.Stop)
	idp.deviceToken = approved
	release, entered := holdController(t, ctl)
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	// The poller has its token and waits for the controller while the flow stays visible.
	<-entered
	assert.True(t, api.has(store.DeviceFlowKey(user)), "a completing flow is still the user's pending one")
	require.NoError(t, m.CancelDeviceConnect(user))
	assert.True(t, api.has(store.DeviceFlowKey(user)), "a late cancel leaves the completing flow alone")
	release()

	assert.Equal(t, DeviceConnected, awaitOutcome(t, ended).Status)
	assert.Empty(t, deviceStates(api), "a connect that went through was not cancelled")
}

func holdController(t *testing.T, ctl *fakeController) (release func(), entered chan struct{}) {
	t.Helper()
	hold := make(chan struct{})
	var once sync.Once
	release = func() { once.Do(func() { close(hold) }) }
	entered = make(chan struct{}, 1)
	ctl.mu.Lock()
	ctl.hold = hold
	ctl.entered = entered
	ctl.mu.Unlock()
	t.Cleanup(release)
	return release, entered
}

func waitEntered(t *testing.T, entered <-chan struct{}) {
	t.Helper()
	select {
	case <-entered:
	case <-time.After(10 * time.Second):
		t.Fatal("the controller check did not start")
	}
}

func TestDeviceConnect_CancelAllAbortsACompletingFlow(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	t.Cleanup(m.DeviceFlows.Stop)
	idp.deviceToken = approved
	release, entered := holdController(t, ctl)
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	waitEntered(t, entered)

	m.DeviceFlows.CancelAll()
	release()

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"device-rt"}, idp.revoked())
	assert.False(t, api.has(store.DeviceFlowKey(user)))
	assert.Equal(t, []string{"cancelled"}, deviceStates(api))
	assert.Empty(t, api.connectedEvents())
}

func TestDeviceConnect_DisconnectAbortsACompletingFlow(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	t.Cleanup(m.DeviceFlows.Stop)
	idp.deviceToken = approved
	release, entered := holdController(t, ctl)
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	waitEntered(t, entered)

	require.NoError(t, m.Disconnect(context.Background(), user))
	release()

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"device-rt"}, idp.revoked())
	assert.False(t, api.has(store.DeviceFlowKey(user)))
	assert.Equal(t, []string{"cancelled"}, deviceStates(api))
	events := api.connectedEvents()
	require.Len(t, events, 1)
	assert.Equal(t, false, events[0].payload["connected"])
}

func TestDeviceConnect_NewStartReplacesACompletingFlow(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	t.Cleanup(m.DeviceFlows.Stop)
	idp.deviceToken = approved
	release, entered := holdController(t, ctl)
	notifyFirst, firstEnded := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notifyFirst)
	require.NoError(t, err)
	waitEntered(t, entered)

	allowRestart(api)
	idp.mu.Lock()
	idp.device = deviceCode("KDTR-XWQP", idp.srv.URL)
	idp.deviceToken = pollError("authorization_pending")
	idp.mu.Unlock()
	second, err := m.StartDeviceConnect(context.Background(), user, nil)
	require.NoError(t, err)
	release()

	assert.Equal(t, DeviceReplaced, awaitOutcome(t, firstEnded).Status)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"device-rt"}, idp.revoked())
	pending, err := m.PendingDeviceConnect(user)
	require.NoError(t, err)
	assert.Equal(t, second, pending)
	assert.Equal(t, []string{"replaced"}, deviceStates(api))
}

func TestDeviceConnect_SettingsChangeAbortsACompletingFlow(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	t.Cleanup(m.DeviceFlows.Stop)
	var changed atomic.Bool
	m.ConfigChanged = changed.Load
	idp.deviceToken = approved
	release, entered := holdController(t, ctl)
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	waitEntered(t, entered)

	changed.Store(true)
	release()

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"device-rt"}, idp.revoked())
	assert.False(t, api.has(store.DeviceFlowKey(user)))
	assert.Equal(t, []string{"cancelled"}, deviceStates(api))
	assert.Empty(t, api.connectedEvents())
}

func TestDeviceConnect_NewStartReplacesThePendingOne(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")
	notifyFirst, firstEnded := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notifyFirst)
	require.NoError(t, err)

	_, err = m.StartDeviceConnect(context.Background(), user, nil)
	require.ErrorIs(t, err, ErrDeviceStartTooSoon)
	pending, err := m.PendingDeviceConnect(user)
	require.NoError(t, err)
	assert.Equal(t, "WDJB-MJHT", pending.UserCode, "a refused restart keeps the running code")

	allowRestart(api)
	idp.device = deviceCode("KDTR-XWQP", idp.srv.URL)
	second, err := m.StartDeviceConnect(context.Background(), user, nil)
	require.NoError(t, err)

	assert.Equal(t, DeviceReplaced, awaitOutcome(t, firstEnded).Status)
	pending, err = m.PendingDeviceConnect(user)
	require.NoError(t, err)
	assert.Equal(t, second, pending)
	assert.Equal(t, []string{"replaced"}, deviceStates(api), "surfaces that show the old code fetch the new one")
}

func TestDeviceConnect_AFirstStartReplacesNothing(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")

	_, err := m.StartDeviceConnect(context.Background(), user, nil)
	require.NoError(t, err)

	assert.Empty(t, deviceStates(api))
}

func TestDeviceConnect_AFlowReplacedOnAnotherNodeCannotConnect(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = approved
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	_, err = m.Store.SaveDeviceFlow(encKey, user, &store.DeviceFlow{UserCode: "OTHER-NODE", ExpiresAt: time.Now().Add(time.Minute)}, time.Minute)
	require.NoError(t, err)

	assert.Equal(t, DeviceReplaced, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"device-rt"}, idp.revoked())
	pending, err := m.PendingDeviceConnect(user)
	require.NoError(t, err)
	assert.Equal(t, "OTHER-NODE", pending.UserCode, "the other node's flow is left alone")
}

func TestDeviceConnect_StopEndsEveryFlow(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	m.DeviceFlows.Stop()

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.DeviceFlowKey(user)), "no code may look pending once nobody polls for it")
	allowRestart(api)
	_, err = m.StartDeviceConnect(context.Background(), user, nil)
	assert.Error(t, err)
	assert.False(t, api.has(store.DeviceFlowKey(user)))
}

func TestDeviceConnect_CancelAllEndsEveryFlowAndAllowsNewOnes(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	m.DeviceFlows.CancelAll()

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status)
	assert.False(t, api.has(store.DeviceFlowKey(user)))
	assert.Equal(t, []string{"cancelled"}, deviceStates(api), "an open dialog must learn that its code is dead")
	allowRestart(api)
	_, err = m.StartDeviceConnect(context.Background(), user, nil)
	assert.NoError(t, err)
}

func TestDisconnect_CancelsAPendingDeviceConnect(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = pollError("authorization_pending")
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)

	require.NoError(t, m.Disconnect(context.Background(), user))

	assert.Equal(t, DeviceCancelled, awaitOutcome(t, ended).Status, "a code approved after a disconnect must not connect again")
	assert.Equal(t, []string{"cancelled"}, deviceStates(api))
}

func TestDisconnect_DeviceFlowCleanupErrorDoesNotBlockRemoval(t *testing.T) {
	t.Parallel()
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newManager(api, idp)
	t.Cleanup(m.DeviceFlows.Stop)
	seed(t, m, user, "at", "offline-rt", time.Hour)
	api.failGet = store.DeviceFlowKey(user)

	require.NoError(t, m.Disconnect(context.Background(), user))

	assert.Equal(t, []string{"offline-rt"}, idp.revoked())
	assert.False(t, api.has(store.UserInfoKey(user)))
	events := api.connectedEvents()
	require.Len(t, events, 1)
	assert.Equal(t, false, events[0].payload["connected"])
	require.Len(t, api.warns, 1)
	assert.Contains(t, api.warns[0], "device connect")
}

func TestStartDeviceConnect_WithoutTheGrant(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.noDeviceGrant = true

	_, err := m.StartDeviceConnect(context.Background(), user, nil)
	require.ErrorIs(t, err, oidc.ErrDeviceGrantUnavailable)
	assert.False(t, api.has(store.DeviceFlowKey(user)))
	require.Len(t, api.errors, 1)
	assert.Contains(t, api.errors[0], "Device Authorization Grant")

	_, err = m.StartDeviceConnect(context.Background(), user, nil)
	assert.ErrorIs(t, err, oidc.ErrDeviceGrantUnavailable, "a retry must name the cause again, not the restart limit")
}

func TestPendingDeviceConnect_AnExpiredCodeIsNotPending(t *testing.T) {
	m, _, _ := newDeviceManager(t)
	_, err := m.Store.SaveDeviceFlow(encKey, user, &store.DeviceFlow{UserCode: "OLD", ExpiresAt: time.Now().Add(-time.Second)}, time.Minute)
	require.NoError(t, err)

	_, err = m.PendingDeviceConnect(user)
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestDeviceConnect_NeverLogsCodesOrTokens(t *testing.T) {
	t.Parallel()
	m, api, idp := newDeviceManager(t)
	idp.deviceToken = answers(pollError("authorization_pending"), approved)
	notify, ended := outcomes()
	_, err := m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	require.Equal(t, DeviceConnected, awaitOutcome(t, ended).Status)

	allowRestart(api)
	idp.deviceToken = pollError("invalid_grant")
	_, err = m.StartDeviceConnect(context.Background(), user, notify)
	require.NoError(t, err)
	require.Equal(t, DeviceFailed, awaitOutcome(t, ended).Status)

	secrets := []string{"WDJB-MJHT", "device-code-WDJB-MJHT", "device-at", "device-rt"}
	for _, poll := range idp.polls() {
		secrets = append(secrets, poll.Get("code_verifier"))
	}
	logs := api.logs()
	require.NotEmpty(t, logs)
	for _, line := range logs {
		for _, secret := range secrets {
			assert.NotContains(t, line, secret)
		}
	}
	for _, e := range slices.Concat(api.connectedEvents(), api.eventsNamed(deviceStateEvent)) {
		for _, secret := range secrets {
			assert.NotContains(t, fmt.Sprint(e.payload), secret)
		}
	}
}
