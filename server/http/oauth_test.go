package http

import (
	"encoding/json"
	"errors"
	"fmt"
	nethttp "net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// stubOIDCClient serves only the discovery document (no /token or /userinfo) —
// enough for tests that need AuthCodeURL only.
func stubOIDCClient(t *testing.T) *oidc.Client {
	t.Helper()
	var srv *httptest.Server
	srv = httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/.well-known/openid-configuration" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                srv.URL,
				"authorization_endpoint":                srv.URL + "/auth",
				"token_endpoint":                        srv.URL + "/token",
				"userinfo_endpoint":                     srv.URL + "/userinfo",
				"jwks_uri":                              srv.URL + "/jwks",
				"id_token_signing_alg_values_supported": []string{"RS256"},
			})
		}
	}))
	t.Cleanup(srv.Close)
	return oidc.NewClient(oidc.Config{
		Issuer:       srv.URL,
		ClientID:     "test-client",
		ClientSecret: "test-secret",
		RedirectURL:  "http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback",
		Scopes:       []string{"openid", "email", "profile", "offline_access"},
	})
}

func TestOAuthStart_RedirectsAndStoresState(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVSetWithExpiry", mock.AnythingOfType("string"), mock.Anything, int64(600)).Return(nil)

	h := testHandlers(&Handlers{
		Store: store.New(api),
		OIDC:  stubOIDCClient(t),
	})

	req := httptest.NewRequest(nethttp.MethodGet, "/oauth/start", nil)
	req.Header.Set("Mattermost-User-ID", "mm-user-1")
	rr := httptest.NewRecorder()
	h.OAuthStart(rr, req)

	require.Equal(t, nethttp.StatusFound, rr.Code)
	location := rr.Header().Get("Location")
	assert.True(t, strings.Contains(location, "/auth"), "redirect to authorization endpoint")
	assert.Contains(t, location, "state=")
	assert.Contains(t, location, "client_id=test-client")
	assert.Contains(t, location, "code_challenge=")
	assert.Contains(t, location, "code_challenge_method=S256")
}

func TestOAuthStart_RejectsMissingUserHeader(t *testing.T) {
	api := &plugintest.API{}
	h := testHandlers(&Handlers{Store: store.New(api), OIDC: stubOIDCClient(t)})
	req := httptest.NewRequest(nethttp.MethodGet, "/oauth/start", nil)
	rr := httptest.NewRecorder()
	h.OAuthStart(rr, req)
	assertPage(t, rr, nethttp.StatusUnauthorized, "signed in to Mattermost")
}

func TestOAuthStart_IdPUnreachableIsServiceUnavailable(t *testing.T) {
	down := httptest.NewServer(nethttp.NotFoundHandler())
	down.Close()
	h := testHandlers(&Handlers{
		Store:   store.New(&plugintest.API{}),
		OIDC:    oidc.NewClient(oidc.Config{Issuer: down.URL, ClientID: "test-client"}),
		LogWarn: func(string, ...any) {},
	})
	req := httptest.NewRequest(nethttp.MethodGet, "/oauth/start", nil)
	req.Header.Set("Mattermost-User-ID", "mm-user-1")
	rr := httptest.NewRecorder()
	h.OAuthStart(rr, req)
	assertPage(t, rr, nethttp.StatusServiceUnavailable, "cannot be reached")
}

type stubIdP struct {
	client        *oidc.Client
	issuer        string
	tokenRequests atomic.Int32
}

// newStubIdP serves discovery, /token and /userinfo, announcing RFC 9207 iss support like Keycloak.
func newStubIdP(t *testing.T) *stubIdP {
	t.Helper()
	idp := &stubIdP{}
	srv := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, r *nethttp.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                idp.issuer,
				"authorization_endpoint":                idp.issuer + "/auth",
				"token_endpoint":                        idp.issuer + "/token",
				"userinfo_endpoint":                     idp.issuer + "/userinfo",
				"jwks_uri":                              idp.issuer + "/jwks",
				"id_token_signing_alg_values_supported": []string{"RS256"},
				"authorization_response_iss_parameter_supported": true,
			})
		case "/token":
			idp.tokenRequests.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "access-jwt", "refresh_token": "refresh-jwt", "token_type": "Bearer", "expires_in": 300,
			})
		case "/userinfo":
			_ = json.NewEncoder(w).Encode(map[string]string{"sub": "kc-sub-1", "email": "alice@example.com"})
		}
	}))
	t.Cleanup(srv.Close)
	idp.issuer = srv.URL
	idp.client = oidc.NewClient(oidc.Config{
		Issuer:       srv.URL,
		ClientID:     "test-client",
		ClientSecret: "test-secret",
		RedirectURL:  "http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback",
		Scopes:       []string{"openid", "email", "profile", "offline_access"},
	})
	return idp
}

type connectCall struct {
	mmUserID string
	tok      *oauth2.Token
	info     *oidc.UserInfo
}

type callbackEnv struct {
	idp      *stubIdP
	h        *Handlers
	consumed *atomic.Int32
	connects []connectCall
	warns    []string
}

// newCallbackEnv has a pending sign-in that mm-user-1 started.
func newCallbackEnv(t *testing.T, connectErr error) *callbackEnv {
	t.Helper()
	env := &callbackEnv{idp: newStubIdP(t), consumed: &atomic.Int32{}}
	api := &plugintest.API{}
	api.On("KVGet", "oauth_state_state-xyz").
		Return([]byte(`{"mm_user_id":"mm-user-1","pkce_verifier":"pkce-verifier-1"}`), (*model.AppError)(nil))
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), (*model.AppError)(nil))
	api.On("KVCompareAndDelete", "oauth_state_state-xyz", mock.Anything).
		Run(func(mock.Arguments) { env.consumed.Add(1) }).Return(true, (*model.AppError)(nil))
	env.h = testHandlers(&Handlers{
		Store: store.New(api),
		OIDC:  env.idp.client,
		Connections: fakeConnections{connect: func(mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error {
			env.connects = append(env.connects, connectCall{mmUserID, tok, info})
			return connectErr
		}},
		LogWarn: func(msg string, args ...any) {
			env.warns = append(env.warns, fmt.Sprint(append([]any{msg}, args...)...))
		},
	})
	return env
}

func (env *callbackEnv) callback(sessionUser, query string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(nethttp.MethodGet, "/oauth/callback?"+query, nil)
	if sessionUser != "" {
		req.Header.Set("Mattermost-User-ID", sessionUser)
	}
	rr := httptest.NewRecorder()
	env.h.OAuthCallback(rr, req)
	return rr
}

func (env *callbackEnv) okQuery() string {
	return "code=auth-code&state=state-xyz&iss=" + url.QueryEscape(env.idp.issuer)
}

func assertPage(t *testing.T, rr *httptest.ResponseRecorder, status int, text string) {
	t.Helper()
	assert.Equal(t, status, rr.Code, rr.Body.String())
	assert.Equal(t, "text/html; charset=utf-8", rr.Header().Get("Content-Type"))
	assert.Empty(t, rr.Header().Get("Location"), "Desktop cancels redirects into Mattermost, so the callback never redirects")
	assert.Contains(t, rr.Body.String(), text)
}

func TestOAuthCallback_ConnectsTheSessionThatStartedTheSignIn(t *testing.T) {
	env := newCallbackEnv(t, nil)

	rr := env.callback("mm-user-1", env.okQuery())

	assertPage(t, rr, nethttp.StatusOK, "Signed in as alice@example.com")
	assert.Contains(t, rr.Body.String(), "window.close()")
	assert.Contains(t, rr.Body.String(), `id="close-button">Close</button>`)
	assert.NotContains(t, rr.Body.String(), "setTimeout")
	require.Len(t, env.connects, 1)
	assert.Equal(t, "mm-user-1", env.connects[0].mmUserID)
	assert.Equal(t, "refresh-jwt", env.connects[0].tok.RefreshToken)
	assert.Equal(t, &oidc.UserInfo{Sub: "kc-sub-1", Email: "alice@example.com"}, env.connects[0].info)
	assert.Equal(t, int32(1), env.consumed.Load())
}

func TestOAuthCallback_RefusesAnotherMattermostSession(t *testing.T) {
	for _, sessionUser := range []string{"", "attacker"} {
		t.Run("session="+sessionUser, func(t *testing.T) {
			env := newCallbackEnv(t, nil)

			rr := env.callback(sessionUser, env.okQuery())

			assertPage(t, rr, nethttp.StatusForbidden, "different Mattermost account")
			assert.Equal(t, int32(1), env.consumed.Load(), "the state is spent, so the link cannot be retried elsewhere")
			assert.Zero(t, env.idp.tokenRequests.Load(), "the victim's code must never be redeemed")
			assert.Empty(t, env.connects)
		})
	}
}

func TestOAuthCallback_ShowsTheIdPsError(t *testing.T) {
	cases := []struct {
		idpError string
		status   int
		text     string
	}{
		{"access_denied", nethttp.StatusBadRequest, "was cancelled"},
		{"invalid_scope", nethttp.StatusBadGateway, "Ask your system administrator"},
	}
	for _, tc := range cases {
		t.Run(tc.idpError, func(t *testing.T) {
			env := newCallbackEnv(t, nil)

			rr := env.callback("mm-user-1", "error="+tc.idpError+"&error_description=details&state=state-xyz&iss="+url.QueryEscape(env.idp.issuer))

			assertPage(t, rr, tc.status, tc.text)
			assert.Equal(t, int32(1), env.consumed.Load())
			assert.Zero(t, env.idp.tokenRequests.Load())
			require.Len(t, env.warns, 1)
			assert.Contains(t, env.warns[0], tc.idpError+": details")
		})
	}
}

func TestOAuthCallback_ChecksTheResponseIssuer(t *testing.T) {
	for name, query := range map[string]string{
		"missing":      "code=auth-code&state=state-xyz",
		"other issuer": "code=auth-code&state=state-xyz&iss=https%3A%2F%2Fevil.example",
	} {
		t.Run(name, func(t *testing.T) {
			env := newCallbackEnv(t, nil)

			rr := env.callback("mm-user-1", query)

			assertPage(t, rr, nethttp.StatusBadGateway, "refused the sign-in")
			assert.Zero(t, env.idp.tokenRequests.Load())
		})
	}
}

func TestOAuthCallback_ConnectFailuresExplainThemselves(t *testing.T) {
	cases := []struct {
		err    error
		status int
		text   string
	}{
		{connection.ErrIdentityMismatch, nethttp.StatusForbidden, "different email address"},
		{fmt.Errorf("%w: audience", connection.ErrTokenRejected), nethttp.StatusBadGateway, "Keycloak settings"},
		{connection.ErrNoRefreshToken, nethttp.StatusBadGateway, "Keycloak settings"},
		{fmt.Errorf("%w: timeout", oidc.ErrUnavailable), nethttp.StatusServiceUnavailable, "cannot be reached"},
		{errors.New("kv write failed"), nethttp.StatusInternalServerError, "could not be saved"},
	}
	for _, tc := range cases {
		t.Run(tc.err.Error(), func(t *testing.T) {
			env := newCallbackEnv(t, tc.err)

			rr := env.callback("mm-user-1", env.okQuery())

			assertPage(t, rr, tc.status, tc.text)
			assert.NotContains(t, rr.Body.String(), tc.err.Error(), "the cause goes to the server log only")
			require.Len(t, env.warns, 1)
			assert.Contains(t, env.warns[0], tc.err.Error())
		})
	}
}

func TestOAuthCallback_IncompleteResponses(t *testing.T) {
	cases := map[string]string{
		"no state":      "code=auth-code",
		"unknown state": "code=auth-code&state=unknown",
	}
	for name, query := range cases {
		t.Run(name, func(t *testing.T) {
			env := newCallbackEnv(t, nil)
			rr := env.callback("mm-user-1", query)
			assertPage(t, rr, nethttp.StatusBadRequest, "/opentalk connect")
			assert.Zero(t, env.idp.tokenRequests.Load())
		})
	}

	t.Run("no code", func(t *testing.T) {
		env := newCallbackEnv(t, nil)
		rr := env.callback("mm-user-1", "state=state-xyz&iss="+url.QueryEscape(env.idp.issuer))
		assertPage(t, rr, nethttp.StatusBadRequest, "incomplete")
	})
}

func TestOAuthCallback_SpeaksTheUsersLanguage(t *testing.T) {
	env := newCallbackEnv(t, nil)
	env.h.LocaleOf = func(string) string { return "de" }

	rr := env.callback("mm-user-1", env.okQuery())

	assertPage(t, rr, nethttp.StatusOK, "Mit OpenTalk verbunden")
	assert.Contains(t, rr.Body.String(), `<html lang="de">`)
	assert.Contains(t, rr.Body.String(), `id="close-button">Schließen</button>`)
}

func TestOAuthCallback_FailurePageLinksBackToTheStartRoute(t *testing.T) {
	env := newCallbackEnv(t, nil)

	rr := env.callback("mm-user-1", "error=access_denied&state=state-xyz&iss="+url.QueryEscape(env.idp.issuer))

	assertPage(t, rr, nethttp.StatusBadRequest, "was cancelled")
	assert.Contains(t, rr.Body.String(), `href="`+testOAuthStartURL+`"`)
	assert.Contains(t, rr.Body.String(), ">Try again</a>")
}
