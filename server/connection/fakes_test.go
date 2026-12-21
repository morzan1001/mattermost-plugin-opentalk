package connection

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var encKey = []byte("0123456789abcdef0123456789abcdef")

type wsEvent struct {
	event   string
	payload map[string]any
	userID  string
}

// fakeAPI keeps the plugin KV in memory with the server's compare-and-set semantics, so the
// cluster mutex and the CAS writes behave as they do against Mattermost. Unused API methods panic.
type fakeAPI struct {
	plugin.API

	mu     sync.Mutex
	kv     map[string][]byte
	events []wsEvent
	errors []string
	warns  []string
	users  map[string]*model.User
	// failSet makes plain and atomic writes to this key fail.
	failSet string
}

func newFakeAPI() *fakeAPI {
	return &fakeAPI{kv: map[string][]byte{}, users: map[string]*model.User{}}
}

func (f *fakeAPI) KVGet(key string) ([]byte, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.kv[key], nil
}

func (f *fakeAPI) KVSetWithExpiry(key string, value []byte, _ int64) *model.AppError {
	return f.KVSet(key, value)
}

func (f *fakeAPI) KVSet(key string, value []byte) *model.AppError {
	f.mu.Lock()
	defer f.mu.Unlock()
	if key == f.failSet {
		return model.NewAppError("KVSet", "test.kv_failure", nil, "", http.StatusInternalServerError)
	}
	f.kv[key] = value
	return nil
}

func (f *fakeAPI) KVSetWithOptions(key string, value []byte, opts model.PluginKVSetOptions) (bool, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if key == f.failSet {
		return false, model.NewAppError("KVSetWithOptions", "test.kv_failure", nil, "", http.StatusInternalServerError)
	}
	current, exists := f.kv[key]
	if opts.Atomic && (exists != (opts.OldValue != nil) || !bytes.Equal(current, opts.OldValue)) {
		return false, nil
	}
	if value == nil {
		delete(f.kv, key)
	} else {
		f.kv[key] = value
	}
	return true, nil
}

func (f *fakeAPI) KVCompareAndDelete(key string, oldValue []byte) (bool, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if current, ok := f.kv[key]; !ok || !bytes.Equal(current, oldValue) {
		return false, nil
	}
	delete(f.kv, key)
	return true, nil
}

func (f *fakeAPI) KVDelete(key string) *model.AppError {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.kv, key)
	return nil
}

func (f *fakeAPI) PublishWebSocketEvent(event string, payload map[string]any, b *model.WebsocketBroadcast) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.events = append(f.events, wsEvent{event: event, payload: payload, userID: b.UserId})
}

func (f *fakeAPI) GetUser(userID string) (*model.User, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if u, ok := f.users[userID]; ok {
		return u, nil
	}
	return nil, model.NewAppError("GetUser", "test.not_found", nil, "", http.StatusNotFound)
}

func (f *fakeAPI) LogInfo(string, ...any) {}

func (f *fakeAPI) LogWarn(msg string, kv ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.warns = append(f.warns, fmt.Sprint(append([]any{msg}, kv...)...))
}

func (f *fakeAPI) LogError(msg string, kv ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.errors = append(f.errors, fmt.Sprint(append([]any{msg}, kv...)...))
}

func (f *fakeAPI) has(key string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.kv[key]
	return ok
}

func (f *fakeAPI) connectedEvents() []wsEvent {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []wsEvent
	for _, e := range f.events {
		if e.event == connectedStateEvent {
			out = append(out, e)
		}
	}
	return out
}

// fakeIdP serves discovery, the token endpoint and the revocation endpoint.
type fakeIdP struct {
	srv *httptest.Server

	mu          sync.Mutex
	refreshes   []string
	revocations []string
	token       func(w http.ResponseWriter, refreshToken string)
	revokeCode  int
}

func newFakeIdP(t *testing.T) *fakeIdP {
	t.Helper()
	f := &fakeIdP{revokeCode: http.StatusOK}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                f.srv.URL,
				"authorization_endpoint":                f.srv.URL + "/auth",
				"token_endpoint":                        f.srv.URL + "/token",
				"userinfo_endpoint":                     f.srv.URL + "/userinfo",
				"jwks_uri":                              f.srv.URL + "/jwks",
				"revocation_endpoint":                   f.srv.URL + "/revoke",
				"id_token_signing_alg_values_supported": []string{"RS256"},
			})
		case "/token":
			rt := r.PostForm.Get("refresh_token")
			f.mu.Lock()
			f.refreshes = append(f.refreshes, rt)
			handler := f.token
			f.mu.Unlock()
			if handler == nil {
				t.Errorf("unexpected refresh with %q", rt)
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			handler(w, rt)
		case "/revoke":
			f.mu.Lock()
			f.revocations = append(f.revocations, r.PostForm.Get("token"))
			code := f.revokeCode
			f.mu.Unlock()
			w.WriteHeader(code)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeIdP) client() *oidc.Client {
	return oidc.NewClient(oidc.Config{Issuer: f.srv.URL, ClientID: "mattermost-plugin-opentalk", ClientSecret: "secret"})
}

func issue(access, refresh string) func(w http.ResponseWriter, _ string) {
	return func(w http.ResponseWriter, _ string) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": access, "refresh_token": refresh, "token_type": "Bearer", "expires_in": 300,
		})
	}
}

func oauthError(status int, code string) func(w http.ResponseWriter, _ string) {
	return func(w http.ResponseWriter, _ string) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": code, "error_description": "test"})
	}
}

func (f *fakeIdP) refreshCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.refreshes)
}

// fakeController answers GET /v1/users/me; by default with the profile of the 0.35 fixture.
type fakeController struct {
	srv *httptest.Server

	mu      sync.Mutex
	bearers []string
	status  int
	header  http.Header
	body    string
}

func newFakeController(t *testing.T) *fakeController {
	t.Helper()
	f := &fakeController{
		status: http.StatusOK,
		header: http.Header{},
		body:   `{"id":"ac382329-2bea-459a-af36-d9196b758281","email":"alice@example.com","display_name":"Alice"}`,
	}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if r.URL.Path != "/v1/users/me" {
			http.NotFound(w, r)
			return
		}
		f.bearers = append(f.bearers, r.Header.Get("Authorization"))
		maps.Copy(w.Header(), f.header)
		w.Header().Set("Content-Type", "text/json; charset=utf-8")
		w.WriteHeader(f.status)
		_, _ = w.Write([]byte(f.body))
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func newManager(api *fakeAPI, idp *fakeIdP) *Manager {
	return &Manager{API: api, Store: store.New(api), EncryptionKey: encKey, OIDC: idp.client()}
}

func newConnectingManager(t *testing.T, api *fakeAPI, idp *fakeIdP, ctl *fakeController) *Manager {
	t.Helper()
	m := newManager(api, idp)
	m.OpenTalk = opentalk.NewClient(ctl.srv.URL)
	m.RequireMatchingEmail = true
	api.users[user] = &model.User{Id: user, Email: "Alice@Example.com"}
	return m
}

// seed stores a connection issued by idp whose access token expires after ttl.
func seed(t *testing.T, m *Manager, mmUserID, access, refresh string, ttl time.Duration) {
	t.Helper()
	require.NoError(t, m.Store.SaveUserInfo(m.EncryptionKey, &store.UserInfo{
		MattermostUserID: mmUserID,
		Issuer:           m.OIDC.Issuer(),
		ClientID:         m.OIDC.ClientID(),
		OpenTalkSub:      "kc-sub",
		OpenTalkEmail:    "alice@example.com",
		AccessToken:      access,
		RefreshToken:     refresh,
		AccessExpiry:     time.Now().Add(ttl),
		ConnectedAt:      time.Now(),
	}))
}

func stored(t *testing.T, m *Manager, mmUserID string) *store.UserInfo {
	t.Helper()
	info, _, err := m.Store.LoadUserInfo(m.EncryptionKey, mmUserID)
	require.NoError(t, err)
	return info
}
