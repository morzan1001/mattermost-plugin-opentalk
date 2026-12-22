package connection

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

const user = "mm-user-1"

func tokenRejected() error {
	return &opentalk.APIError{
		Method: "POST", Path: "/v1/events", Status: http.StatusUnauthorized, Code: "unauthorized",
		WWWAuthenticate: `Bearer error="invalid_token", error_description="The provided access token expired"`,
		Body:            `{"code":"unauthorized","message":"Authentication failed"}`,
	}
}

func TestLoad_NotConnected(t *testing.T) {
	m := newManager(newFakeAPI(), newFakeIdP(t))
	_, err := m.Load(user)
	assert.ErrorIs(t, err, ErrNotConnected)
}

func TestLoad_DropsRecordsItCannotUse(t *testing.T) {
	cases := map[string]func(t *testing.T, m *Manager){
		"issued by another IdP": func(t *testing.T, m *Manager) {
			require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
				MattermostUserID: user, Issuer: "https://old-keycloak.example/realms/opentalk", ClientID: m.OIDC.ClientID(),
			}))
		},
		"issued to another client": func(t *testing.T, m *Manager) {
			require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
				MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: "old-client",
			}))
		},
		"encrypted with a regenerated key": func(t *testing.T, m *Manager) {
			require.NoError(t, m.Store.SaveUserInfo([]byte("the-previous-key-the-previous-key"), &store.UserInfo{
				MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: m.OIDC.ClientID(),
			}))
		},
	}
	for name, setup := range cases {
		t.Run(name, func(t *testing.T) {
			api := newFakeAPI()
			m := newManager(api, newFakeIdP(t))
			setup(t, m)

			_, err := m.Load(user)
			require.ErrorIs(t, err, ErrReauthRequired)
			assert.False(t, api.has(store.UserInfoKey(user)))
			events := api.connectedEvents()
			require.Len(t, events, 1)
			assert.Equal(t, false, events[0].payload["connected"])
			assert.Equal(t, user, events[0].userID)
		})
	}
}

func TestAccessToken_ValidTokenNeedsNoRefresh(t *testing.T) {
	api := newFakeAPI()
	m := newManager(api, newFakeIdP(t))
	seed(t, m, user, "cached", "rt", 5*time.Minute)

	var got string
	require.NoError(t, m.WithAccessToken(context.Background(), user, func(tok string) error { got = tok; return nil }))
	assert.Equal(t, "cached", got)
	assert.False(t, api.has("mutex_"+store.UserInfoKey(user)))
}

func TestAccessToken_RefreshStoresTheRotatedToken(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	idp.token = issue("fresh", "rotated-rt")
	m := newManager(api, idp)
	seed(t, m, user, "expired", "rt-1", 10*time.Second)

	var got string
	require.NoError(t, m.WithAccessToken(context.Background(), user, func(tok string) error { got = tok; return nil }))

	assert.Equal(t, "fresh", got)
	assert.Equal(t, []string{"rt-1"}, idp.refreshes)
	info := stored(t, m, user)
	assert.Equal(t, "fresh", info.AccessToken)
	assert.Equal(t, "rotated-rt", info.RefreshToken)
	assert.True(t, info.AccessExpiry.After(time.Now().Add(time.Minute)))
	assert.False(t, api.has("mutex_"+store.UserInfoKey(user)), "the refresh lock must be released")
}

func TestAccessToken_DeadRefreshTokenRequiresReauth(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	idp.token = oauthError(http.StatusBadRequest, "invalid_grant")
	m := newManager(api, idp)
	seed(t, m, user, "expired", "dead-rt", -time.Minute)

	err := m.WithAccessToken(context.Background(), user, func(string) error { t.Fatal("must not be called"); return nil })

	require.ErrorIs(t, err, ErrReauthRequired)
	assert.ErrorIs(t, err, oidc.ErrInvalidGrant)
	assert.False(t, api.has(store.UserInfoKey(user)))
	events := api.connectedEvents()
	require.Len(t, events, 1)
	assert.Equal(t, map[string]any{"mm_user_id": user, "connected": false}, events[0].payload)
}

func TestAccessToken_IdPFailuresKeepTheConnection(t *testing.T) {
	cases := []struct {
		name     string
		response func(w http.ResponseWriter, _ string)
		want     error
		adminLog bool
	}{
		{"wrong client secret", oauthError(http.StatusUnauthorized, "unauthorized_client"), oidc.ErrRejected, true},
		{"IdP outage", func(w http.ResponseWriter, _ string) { w.WriteHeader(http.StatusServiceUnavailable) }, oidc.ErrUnavailable, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			api := newFakeAPI()
			idp := newFakeIdP(t)
			idp.token = tc.response
			m := newManager(api, idp)
			seed(t, m, user, "expired", "rt", -time.Minute)

			err := m.WithAccessToken(context.Background(), user, func(string) error { return nil })

			require.ErrorIs(t, err, tc.want)
			assert.NotErrorIs(t, err, ErrReauthRequired)
			assert.Equal(t, "rt", stored(t, m, user).RefreshToken)
			assert.Empty(t, api.connectedEvents())
			assert.Equal(t, tc.adminLog, len(api.errors) == 1, api.errors)
		})
	}
}

func TestAccessToken_FailedSaveAfterRotationIsAnError(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	idp.token = issue("fresh", "rotated-rt")
	m := newManager(api, idp)
	seed(t, m, user, "expired", "rt-1", -time.Minute)
	api.failSet = store.UserInfoKey(user)

	err := m.WithAccessToken(context.Background(), user, func(string) error { t.Fatal("must not be called"); return nil })

	require.Error(t, err)
	require.Len(t, api.errors, 1)
	assert.Contains(t, api.errors[0], "refresh_token_rotated")
	assert.Contains(t, api.errors[0], user)
	assert.Equal(t, []string{"rotated-rt"}, idp.revoked(), "the rotated token must not stay alive when it could not be stored")
}

// A request cancelled while the IdP rotates the refresh token must not lose the rotated one.
func TestAccessToken_RefreshOutlivesTheRequest(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newManager(api, idp)
	seed(t, m, user, "expired", "rt-1", -time.Minute)
	ctx, cancel := context.WithCancel(context.Background())
	idp.token = func(w http.ResponseWriter, rt string) {
		cancel()
		issue("fresh", "rotated-rt")(w, rt)
	}

	require.NoError(t, m.WithAccessToken(ctx, user, func(string) error { return nil }))

	assert.Equal(t, "rotated-rt", stored(t, m, user).RefreshToken)
}

func TestAccessToken_DisconnectDuringRefreshIsNotUndone(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newManager(api, idp)
	seed(t, m, user, "expired", "rt-1", -time.Minute)
	idp.token = func(w http.ResponseWriter, rt string) {
		require.NoError(t, m.Store.DeleteUserInfo(user))
		issue("fresh", "rotated-rt")(w, rt)
	}

	err := m.WithAccessToken(context.Background(), user, func(string) error { t.Fatal("must not be called"); return nil })

	require.ErrorIs(t, err, ErrNotConnected)
	assert.False(t, api.has(store.UserInfoKey(user)), "the refreshed tokens must not bring the record back")
	assert.Equal(t, []string{"rotated-rt"}, idp.revoked())
}

func TestAccessToken_WaitsForAnotherNodesRefresh(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newManager(api, idp)
	seed(t, m, user, "expired", "rt-1", -time.Minute)
	lockKey := "mutex_" + store.UserInfoKey(user)
	api.kv[lockKey] = []byte{1}

	refreshedElsewhere := &store.UserInfo{
		MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: m.OIDC.ClientID(),
		AccessToken: "refreshed-elsewhere", RefreshToken: "rt-2", AccessExpiry: time.Now().Add(5 * time.Minute),
	}
	go func() {
		time.Sleep(200 * time.Millisecond)
		assert.NoError(t, m.Store.SaveUserInfo(encKey, refreshedElsewhere))
		assert.Nil(t, api.KVDelete(lockKey))
	}()

	var got string
	require.NoError(t, m.WithAccessToken(context.Background(), user, func(tok string) error { got = tok; return nil }))
	assert.Equal(t, "refreshed-elsewhere", got)
	assert.Zero(t, idp.refreshCount(), "the token another node refreshed is reused, not refreshed again")
}

func TestWithAccessToken_RetriesOnceWithAFreshToken(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	idp.token = issue("fresh", "rt-2")
	m := newManager(api, idp)
	seed(t, m, user, "revoked-before-expiry", "rt-1", 5*time.Minute)

	var calls []string
	err := m.WithAccessToken(context.Background(), user, func(tok string) error {
		calls = append(calls, tok)
		if tok == "revoked-before-expiry" {
			return tokenRejected()
		}
		return nil
	})

	require.NoError(t, err)
	assert.Equal(t, []string{"revoked-before-expiry", "fresh"}, calls)
	assert.Equal(t, "fresh", stored(t, m, user).AccessToken)
}

func TestWithAccessToken_FreshTokenStillRejected(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	idp.token = issue("fresh", "rt-2")
	m := newManager(api, idp)
	seed(t, m, user, "cached", "rt-1", 5*time.Minute)

	calls := 0
	err := m.WithAccessToken(context.Background(), user, func(string) error { calls++; return tokenRejected() })

	require.ErrorIs(t, err, ErrTokenRejected)
	assert.Equal(t, 2, calls)
	assert.Equal(t, 1, idp.refreshCount())
	require.Len(t, api.errors, 1)
	assert.Contains(t, api.errors[0], "audience")
	assert.True(t, api.has(store.UserInfoKey(user)), "an audience problem is not fixed by reconnecting")
}

func TestWithAccessToken_OtherControllerErrorsAreNotRetried(t *testing.T) {
	m := newManager(newFakeAPI(), newFakeIdP(t))
	seed(t, m, user, "cached", "rt", 5*time.Minute)
	forbidden := &opentalk.APIError{Status: http.StatusForbidden}

	calls := 0
	err := m.WithAccessToken(context.Background(), user, func(string) error { calls++; return forbidden })

	assert.Equal(t, forbidden, err)
	assert.Equal(t, 1, calls)
}

func signIn(refresh string) *oauth2.Token {
	return (&oauth2.Token{AccessToken: "fresh-at", RefreshToken: refresh, Expiry: time.Now().Add(5 * time.Minute)}).
		WithExtra(map[string]any{"scope": "openid email profile offline_access"})
}

var alice = &oidc.UserInfo{Sub: "kc-sub", Email: "alice@example.com"}

func TestCompleteConnect_StoresTheConnectionForThisClient(t *testing.T) {
	api := newFakeAPI()
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, newFakeIdP(t), ctl)
	seed(t, m, user, "old", "old-rt", time.Hour)

	require.NoError(t, m.CompleteConnect(context.Background(), user, signIn("rt"), alice))

	info := stored(t, m, user)
	assert.Equal(t, m.OIDC.Issuer(), info.Issuer)
	assert.Equal(t, m.OIDC.ClientID(), info.ClientID)
	assert.Equal(t, "ac382329-2bea-459a-af36-d9196b758281", info.OpenTalkUserID)
	assert.Equal(t, "rt", info.RefreshToken, "a new connect replaces the earlier one")
	assert.Equal(t, []string{"Bearer fresh-at"}, ctl.bearers, "the controller must accept the token before it is stored")
	events := api.connectedEvents()
	require.Len(t, events, 1)
	assert.Equal(t, map[string]any{"mm_user_id": user, "connected": true, "email": "alice@example.com"}, events[0].payload)
}

func TestCompleteConnect_RefusesAndRevokes(t *testing.T) {
	cases := []struct {
		name  string
		setup func(m *Manager, api *fakeAPI, ctl *fakeController)
		want  error
	}{
		{"another person's OpenTalk account", func(_ *Manager, api *fakeAPI, _ *fakeController) {
			api.users[user].Email = "bob@example.com"
		}, ErrIdentityMismatch},
		{"controller rejects the token", func(_ *Manager, _ *fakeAPI, ctl *fakeController) {
			ctl.status = http.StatusUnauthorized
			ctl.header.Set("WWW-Authenticate", `Bearer error="invalid_token", error_description="The provided access token expired"`)
			ctl.body = `{"code":"unauthorized","message":"Authentication failed"}`
		}, ErrTokenRejected},
		{"controller unreachable", func(m *Manager, _ *fakeAPI, ctl *fakeController) {
			ctl.srv.Close()
		}, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			api := newFakeAPI()
			idp := newFakeIdP(t)
			ctl := newFakeController(t)
			m := newConnectingManager(t, api, idp, ctl)
			tc.setup(m, api, ctl)

			err := m.CompleteConnect(context.Background(), user, signIn("unwanted-rt"), alice)

			require.Error(t, err)
			if tc.want != nil {
				assert.ErrorIs(t, err, tc.want)
			}
			assert.False(t, api.has(store.UserInfoKey(user)))
			assert.Equal(t, []string{"unwanted-rt"}, idp.revocations, "an unstored token must not keep its IdP session")
			assert.Empty(t, api.connectedEvents())
		})
	}
}

func TestCompleteConnect_RevokesWhenTheConnectionCannotBeStored(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newConnectingManager(t, api, idp, newFakeController(t))
	api.failSet = store.UserInfoKey(user)

	require.Error(t, m.CompleteConnect(context.Background(), user, signIn("unstored-rt"), alice))

	assert.Equal(t, []string{"unstored-rt"}, idp.revocations)
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_EmailCheckCanBeTurnedOff(t *testing.T) {
	api := newFakeAPI()
	m := newConnectingManager(t, api, newFakeIdP(t), newFakeController(t))
	m.RequireMatchingEmail = false
	api.users[user].Email = "someone-else@example.com"

	require.NoError(t, m.CompleteConnect(context.Background(), user, signIn("rt"), alice))
	assert.True(t, api.has(store.UserInfoKey(user)))
}

func TestCompleteConnect_RequiresARefreshToken(t *testing.T) {
	api := newFakeAPI()
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, newFakeIdP(t), ctl)

	err := m.CompleteConnect(context.Background(), user, signIn(""), alice)

	require.ErrorIs(t, err, ErrNoRefreshToken)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Empty(t, ctl.bearers)
	require.Len(t, api.errors, 1)
	assert.Contains(t, api.errors[0], "offline_access")
}

func TestCompleteConnect_WarnsWithoutOfflineAccess(t *testing.T) {
	api := newFakeAPI()
	m := newConnectingManager(t, api, newFakeIdP(t), newFakeController(t))
	tok := signIn("session-bound-rt").WithExtra(map[string]any{"scope": "openid email profile"})

	require.NoError(t, m.CompleteConnect(context.Background(), user, tok, alice))
	require.Len(t, api.warns, 1)
	assert.Contains(t, api.warns[0], "offline_access")
}

func TestAccessToken_SaveConflictRevokesTheRotatedTokenUnlessStored(t *testing.T) {
	t.Run("another token is stored", func(t *testing.T) {
		api := newFakeAPI()
		idp := newFakeIdP(t)
		m := newManager(api, idp)
		seed(t, m, user, "expired", "rt-1", -time.Minute)
		idp.token = func(w http.ResponseWriter, rt string) {
			require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
				MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: m.OIDC.ClientID(),
				AccessToken: "other-at", RefreshToken: "other-rt", AccessExpiry: time.Now().Add(5 * time.Minute),
			}))
			issue("fresh", "rotated-rt")(w, rt)
		}

		var got string
		require.NoError(t, m.WithAccessToken(context.Background(), user, func(tok string) error { got = tok; return nil }))

		assert.Equal(t, "other-at", got)
		assert.Equal(t, []string{"rotated-rt"}, idp.revoked())
		assert.Equal(t, "other-rt", stored(t, m, user).RefreshToken)
	})

	t.Run("the same token is stored", func(t *testing.T) {
		api := newFakeAPI()
		idp := newFakeIdP(t)
		m := newManager(api, idp)
		seed(t, m, user, "expired", "rt-1", -time.Minute)
		idp.token = func(w http.ResponseWriter, rt string) {
			require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
				MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: m.OIDC.ClientID(),
				AccessToken: "fresh", RefreshToken: "rotated-rt", AccessExpiry: time.Now().Add(5 * time.Minute),
			}))
			issue("fresh", "rotated-rt")(w, rt)
		}

		var got string
		require.NoError(t, m.WithAccessToken(context.Background(), user, func(tok string) error { got = tok; return nil }))

		assert.Equal(t, "fresh", got)
		assert.Empty(t, idp.revoked(), "a token that is stored after all must not be revoked")
	})
}

func TestDisconnect_WaitsForTheConnectionLock(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newManager(api, idp)
	seed(t, m, user, "at", "offline-rt", time.Hour)
	lockKey := "mutex_" + store.UserInfoKey(user)
	api.kv[lockKey] = []byte{1}

	done := make(chan error, 1)
	go func() { done <- m.Disconnect(context.Background(), user) }()
	select {
	case err := <-done:
		t.Fatalf("disconnect ignored another node's connection lock: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	assert.True(t, api.has(store.UserInfoKey(user)))
	assert.Nil(t, api.KVDelete(lockKey))

	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("disconnect did not proceed after the lock was released")
	}
	assert.Equal(t, []string{"offline-rt"}, idp.revoked())
	assert.False(t, api.has(store.UserInfoKey(user)))
}

func TestCompleteConnect_RejectsDeactivatedUserWithoutEmailCheck(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	m.RequireMatchingEmail = false
	api.users[user].DeleteAt = 123

	err := m.CompleteConnect(context.Background(), user, signIn("rt"), alice)

	require.ErrorIs(t, err, ErrUserDeactivated)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"rt"}, idp.revoked())
	assert.Empty(t, ctl.bearers)
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_RejectsDeactivationDuringControllerCheck(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	release, entered := holdController(t, ctl)
	result := make(chan error, 1)
	go func() { result <- m.CompleteConnect(context.Background(), user, signIn("rt"), alice) }()
	waitEntered(t, entered)

	api.mu.Lock()
	api.users[user].DeleteAt = 99
	api.mu.Unlock()
	release()

	require.ErrorIs(t, <-result, ErrUserDeactivated)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"rt"}, idp.revoked())
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_RefusesWhenDisconnectedDuringControllerCheck(t *testing.T) {
	for _, seeded := range []bool{false, true} {
		name := "no earlier connection"
		if seeded {
			name = "earlier connection exists"
		}
		t.Run(name, func(t *testing.T) {
			api := newFakeAPI()
			idp := newFakeIdP(t)
			ctl := newFakeController(t)
			m := newConnectingManager(t, api, idp, ctl)
			if seeded {
				seed(t, m, user, "old", "old-rt", time.Hour)
			}
			release, entered := holdController(t, ctl)
			result := make(chan error, 1)
			go func() { result <- m.CompleteConnect(context.Background(), user, signIn("new-rt"), alice) }()
			waitEntered(t, entered)

			require.NoError(t, m.Disconnect(context.Background(), user))
			release()

			require.ErrorIs(t, <-result, ErrConnectSuperseded)
			assert.False(t, api.has(store.UserInfoKey(user)))
			assert.Contains(t, idp.revoked(), "new-rt")
			events := api.connectedEvents()
			require.Len(t, events, 1)
			assert.Equal(t, false, events[0].payload["connected"])
		})
	}
}

func TestCompleteConnect_RefusesWhenAnotherConnectStoredDuringCheck(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	release, entered := holdController(t, ctl)
	result := make(chan error, 1)
	go func() { result <- m.CompleteConnect(context.Background(), user, signIn("new-rt"), alice) }()
	waitEntered(t, entered)

	require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
		MattermostUserID: user, Issuer: m.OIDC.Issuer(), ClientID: m.OIDC.ClientID(),
		AccessToken: "other-at", RefreshToken: "other-rt", AccessExpiry: time.Now().Add(time.Hour),
	}))
	release()

	require.ErrorIs(t, <-result, ErrConnectSuperseded)
	assert.Equal(t, []string{"new-rt"}, idp.revoked())
	assert.Equal(t, "other-rt", stored(t, m, user).RefreshToken)
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_RefusesAConfigurationChangeDuringCheck(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	var changed atomic.Bool
	m.ConfigChanged = changed.Load
	release, entered := holdController(t, ctl)
	result := make(chan error, 1)
	go func() { result <- m.CompleteConnect(context.Background(), user, signIn("rt"), alice) }()
	waitEntered(t, entered)

	changed.Store(true)
	release()

	require.ErrorIs(t, <-result, errConfigChanged)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"rt"}, idp.revoked())
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_ContextCancelAbortsAndRevokes(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	_, entered := holdController(t, ctl)
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { result <- m.CompleteConnect(ctx, user, signIn("rt"), alice) }()
	waitEntered(t, entered)

	cancel()

	require.ErrorIs(t, <-result, context.Canceled)
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Equal(t, []string{"rt"}, idp.revoked())
	assert.Empty(t, api.connectedEvents())
}

func TestCompleteConnect_WaitsForTheConnectionLock(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	m := newConnectingManager(t, api, idp, newFakeController(t))
	lockKey := "mutex_" + store.UserInfoKey(user)
	api.kv[lockKey] = []byte{1}

	done := make(chan error, 1)
	go func() { done <- m.CompleteConnect(context.Background(), user, signIn("rt"), alice) }()
	select {
	case err := <-done:
		t.Fatalf("connect ignored another node's connection lock: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	assert.False(t, api.has(store.UserInfoKey(user)))
	assert.Nil(t, api.KVDelete(lockKey))

	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(10 * time.Second):
		t.Fatal("connect did not proceed after the lock was released")
	}
	assert.True(t, api.has(store.UserInfoKey(user)))
}

func TestDisconnect(t *testing.T) {
	t.Run("revokes the refresh token and removes the connection", func(t *testing.T) {
		api := newFakeAPI()
		idp := newFakeIdP(t)
		m := newManager(api, idp)
		seed(t, m, user, "at", "offline-rt", time.Hour)

		require.NoError(t, m.Disconnect(context.Background(), user))

		assert.Equal(t, []string{"offline-rt"}, idp.revocations)
		assert.False(t, api.has(store.UserInfoKey(user)))
		events := api.connectedEvents()
		require.Len(t, events, 1)
		assert.Equal(t, false, events[0].payload["connected"])
	})

	t.Run("never sends tokens of another IdP to the current one", func(t *testing.T) {
		api := newFakeAPI()
		idp := newFakeIdP(t)
		m := newManager(api, idp)
		require.NoError(t, m.Store.SaveUserInfo(encKey, &store.UserInfo{
			MattermostUserID: user, Issuer: "https://old.example", ClientID: m.OIDC.ClientID(), RefreshToken: "foreign-rt",
		}))

		require.NoError(t, m.Disconnect(context.Background(), user))

		assert.Empty(t, idp.revocations)
		assert.False(t, api.has(store.UserInfoKey(user)))
	})

	t.Run("a failed revocation still removes the connection", func(t *testing.T) {
		api := newFakeAPI()
		idp := newFakeIdP(t)
		idp.revokeCode = http.StatusServiceUnavailable
		m := newManager(api, idp)
		seed(t, m, user, "at", "offline-rt", time.Hour)

		require.NoError(t, m.Disconnect(context.Background(), user))

		assert.False(t, api.has(store.UserInfoKey(user)))
		require.Len(t, api.warns, 1)
		assert.True(t, strings.Contains(api.warns[0], "revoking"))
	})
}

func TestCompleteConnect_RefusedWithCancelledContextStillRevokes(t *testing.T) {
	api := newFakeAPI()
	idp := newFakeIdP(t)
	ctl := newFakeController(t)
	m := newConnectingManager(t, api, idp, ctl)
	api.users[user].Email = "bob@example.com"
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	err := m.CompleteConnect(ctx, user, signIn("rt"), alice)

	require.ErrorIs(t, err, ErrIdentityMismatch)
	assert.Equal(t, []string{"rt"}, idp.revoked())
	assert.False(t, api.has(store.UserInfoKey(user)))
}
