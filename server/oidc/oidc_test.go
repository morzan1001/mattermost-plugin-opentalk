package oidc

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type tokenRequest struct {
	form          url.Values
	authorization string
}

// fakeIdP is a minimal OIDC provider. Handlers left nil answer with working defaults.
type fakeIdP struct {
	srv *httptest.Server

	mu             sync.Mutex
	discoveries    int
	tokenRequests  []tokenRequest
	revocations    []tokenRequest
	deviceRequests []tokenRequest

	discovery func(w http.ResponseWriter)
	token     func(w http.ResponseWriter)
	userinfo  func(w http.ResponseWriter)
	device    func(w http.ResponseWriter)
	metadata  map[string]any
}

func newFakeIdP(t *testing.T) *fakeIdP {
	t.Helper()
	f := &fakeIdP{metadata: map[string]any{}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeIdP) serve(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	req := tokenRequest{form: r.PostForm, authorization: r.Header.Get("Authorization")}
	f.mu.Lock()
	defer f.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	switch r.URL.Path {
	case "/.well-known/openid-configuration":
		f.discoveries++
		if f.discovery != nil {
			f.discovery(w)
			return
		}
		doc := map[string]any{
			"issuer":                                f.srv.URL,
			"authorization_endpoint":                f.srv.URL + "/auth",
			"token_endpoint":                        f.srv.URL + "/token",
			"userinfo_endpoint":                     f.srv.URL + "/userinfo",
			"jwks_uri":                              f.srv.URL + "/jwks",
			"revocation_endpoint":                   f.srv.URL + "/revoke",
			"device_authorization_endpoint":         f.srv.URL + "/device",
			"id_token_signing_alg_values_supported": []string{"RS256"},
		}
		maps.Copy(doc, f.metadata)
		_ = json.NewEncoder(w).Encode(doc)
	case "/token":
		f.tokenRequests = append(f.tokenRequests, req)
		if f.token != nil {
			f.token(w)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": "access-jwt", "refresh_token": "refresh-jwt", "token_type": "Bearer", "expires_in": 300,
		})
	case "/userinfo":
		if f.userinfo != nil {
			f.userinfo(w)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"sub": "kc-sub-1", "email": "alice@example.com"})
	case "/revoke":
		f.revocations = append(f.revocations, req)
		w.WriteHeader(http.StatusOK)
	case "/device":
		f.deviceRequests = append(f.deviceRequests, req)
		if f.device != nil {
			f.device(w)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"device_code": "device-code-1", "user_code": "WDJB-MJHT",
			"verification_uri":          f.srv.URL + "/realms/opentalk/device",
			"verification_uri_complete": f.srv.URL + "/realms/opentalk/device?user_code=WDJB-MJHT",
			"expires_in":                600, "interval": 5,
		})
	default:
		http.NotFound(w, r)
	}
}

func (f *fakeIdP) client(secret string) *Client {
	return NewClient(Config{
		Issuer:       f.srv.URL,
		ClientID:     "test-client",
		ClientSecret: secret,
		RedirectURL:  "http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/callback",
		Scopes:       []string{"openid", "email", "profile", "offline_access"},
	})
}

func oauthError(status int, code string) func(w http.ResponseWriter) {
	return func(w http.ResponseWriter) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": code, "error_description": "test"})
	}
}

func TestNewClient_DiscoversOnFirstUse(t *testing.T) {
	idp := newFakeIdP(t)
	c := idp.client("test-secret")
	assert.Equal(t, 0, idp.discoveries, "constructing the client must not reach the IdP")

	authURL, err := c.AuthCodeURL(context.Background(), "state-xyz", GenerateVerifier())
	require.NoError(t, err)
	assert.True(t, strings.HasPrefix(authURL, idp.srv.URL+"/auth"))
	assert.Contains(t, authURL, "client_id=test-client")
	assert.Contains(t, authURL, "state=state-xyz")
	assert.Contains(t, authURL, "scope=openid+email+profile+offline_access")
	assert.Contains(t, authURL, "code_challenge_method=S256")

	_, err = c.AuthCodeURL(context.Background(), "state-2", GenerateVerifier())
	require.NoError(t, err)
	assert.Equal(t, 1, idp.discoveries)
}

func TestDiscovery_FailureIsRetriedAfterTheDelay(t *testing.T) {
	idp := newFakeIdP(t)
	idp.discovery = func(w http.ResponseWriter) { w.WriteHeader(http.StatusServiceUnavailable) }
	c := idp.client("test-secret")

	_, err := c.AuthCodeURL(context.Background(), "s", GenerateVerifier())
	require.ErrorIs(t, err, ErrUnavailable)
	_, err = c.AuthCodeURL(context.Background(), "s", GenerateVerifier())
	require.ErrorIs(t, err, ErrUnavailable)
	assert.Equal(t, 1, idp.discoveries, "a failure is remembered instead of hitting the IdP on every request")

	idp.mu.Lock()
	idp.discovery = nil
	idp.mu.Unlock()
	c.mu.Lock()
	c.retryAt = time.Now()
	c.mu.Unlock()

	_, err = c.AuthCodeURL(context.Background(), "s", GenerateVerifier())
	require.NoError(t, err)
	assert.Equal(t, 2, idp.discoveries)
}

func TestDiscovery_IgnoresTheCallersCancellation(t *testing.T) {
	idp := newFakeIdP(t)
	c := idp.client("test-secret")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	require.NoError(t, c.Discover(ctx))
}

func TestExchange_ConfidentialClientAuthenticatesInHeader(t *testing.T) {
	idp := newFakeIdP(t)
	c := idp.client("test-secret")

	tok, info, err := c.Exchange(context.Background(), "auth-code-xyz", "pkce-verifier-1")
	require.NoError(t, err)
	assert.Equal(t, "access-jwt", tok.AccessToken)
	assert.Equal(t, "refresh-jwt", tok.RefreshToken)
	assert.Equal(t, &UserInfo{Sub: "kc-sub-1", Email: "alice@example.com"}, info)

	require.Len(t, idp.tokenRequests, 1)
	req := idp.tokenRequests[0]
	assert.Equal(t, "pkce-verifier-1", req.form.Get("code_verifier"))
	assert.True(t, strings.HasPrefix(req.authorization, "Basic "))
	assert.Empty(t, req.form.Get("client_secret"))
}

func TestRefresh_PublicClientSendsItsIDInTheForm(t *testing.T) {
	idp := newFakeIdP(t)
	c := idp.client("")

	_, err := c.Refresh(context.Background(), "old-refresh")
	require.NoError(t, err)

	require.Len(t, idp.tokenRequests, 1)
	req := idp.tokenRequests[0]
	assert.Empty(t, req.authorization)
	assert.Equal(t, "test-client", req.form.Get("client_id"))
	assert.Equal(t, "old-refresh", req.form.Get("refresh_token"))
}

func TestRefresh_ClassifiesFailures(t *testing.T) {
	cases := []struct {
		name  string
		token func(w http.ResponseWriter)
		want  error
	}{
		{"dead refresh token", oauthError(http.StatusBadRequest, "invalid_grant"), ErrInvalidGrant},
		{"wrong client secret", oauthError(http.StatusUnauthorized, "unauthorized_client"), ErrRejected},
		{"unknown client", oauthError(http.StatusUnauthorized, "invalid_client"), ErrRejected},
		{"IdP outage", func(w http.ResponseWriter) { w.WriteHeader(http.StatusBadGateway) }, ErrUnavailable},
		{"rate limited", oauthError(http.StatusTooManyRequests, "slow_down"), ErrUnavailable},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			idp := newFakeIdP(t)
			idp.token = tc.token
			c := idp.client("test-secret")

			_, err := c.Refresh(context.Background(), "rt")
			require.ErrorIs(t, err, tc.want)
			assert.Len(t, idp.tokenRequests, 1, "a failed token request must not be resent in the other auth style")
		})
	}
}

func TestRefresh_TimesOut(t *testing.T) {
	idp := newFakeIdP(t)
	release := make(chan struct{})
	idp.token = func(http.ResponseWriter) { <-release }
	t.Cleanup(func() { close(release) })
	c := idp.client("test-secret")
	c.http.Timeout = 50 * time.Millisecond

	start := time.Now()
	_, err := c.Refresh(context.Background(), "rt")
	require.ErrorIs(t, err, ErrUnavailable)
	assert.Less(t, time.Since(start), 5*time.Second)
}

func TestExchange_RevokesTheTokenWhenUserinfoFails(t *testing.T) {
	idp := newFakeIdP(t)
	idp.userinfo = func(w http.ResponseWriter) { w.WriteHeader(http.StatusInternalServerError) }
	c := idp.client("test-secret")

	tok, info, err := c.Exchange(context.Background(), "code", "verifier")
	require.Error(t, err)
	assert.Nil(t, tok)
	assert.Nil(t, info)
	require.Len(t, idp.revocations, 1)
	assert.Equal(t, "refresh-jwt", idp.revocations[0].form.Get("token"))
}

func TestExchange_ClassifiesUserinfoFailuresByHTTPStatus(t *testing.T) {
	cases := []struct {
		status int
		want   error
	}{
		{http.StatusTooManyRequests, ErrUnavailable},
		{http.StatusBadGateway, ErrUnavailable},
		{http.StatusServiceUnavailable, ErrUnavailable},
		{http.StatusUnauthorized, ErrRejected},
		{http.StatusForbidden, ErrRejected},
		{http.StatusBadRequest, ErrRejected},
	}
	for _, tc := range cases {
		t.Run(http.StatusText(tc.status), func(t *testing.T) {
			idp := newFakeIdP(t)
			idp.userinfo = func(w http.ResponseWriter) { w.WriteHeader(tc.status) }
			c := idp.client("test-secret")

			_, _, err := c.Exchange(context.Background(), "code", "verifier")

			require.ErrorIs(t, err, tc.want)
			require.Len(t, idp.revocations, 1, "the token is still revoked")
		})
	}
}

func TestExchange_ClassifiesAnUnreachableUserinfoEndpointAsUnavailable(t *testing.T) {
	dead := httptest.NewServer(http.NotFoundHandler())
	deadURL := dead.URL
	dead.Close()
	idp := newFakeIdP(t)
	idp.metadata["userinfo_endpoint"] = deadURL + "/userinfo"
	c := idp.client("test-secret")

	_, _, err := c.Exchange(context.Background(), "code", "verifier")

	require.ErrorIs(t, err, ErrUnavailable)
	require.Len(t, idp.revocations, 1)
}

func TestExchange_RevocationOutlivesTheRequest(t *testing.T) {
	idp := newFakeIdP(t)
	ctx, cancel := context.WithCancel(context.Background())
	idp.userinfo = func(w http.ResponseWriter) {
		cancel()
		w.WriteHeader(http.StatusServiceUnavailable)
	}
	c := idp.client("test-secret")

	_, _, err := c.Exchange(ctx, "code", "verifier")

	require.Error(t, err)
	require.Len(t, idp.revocations, 1, "cleanup must not depend on the cancelled request context")
	assert.Equal(t, "refresh-jwt", idp.revocations[0].form.Get("token"))
}

func TestRevokeRefreshToken(t *testing.T) {
	t.Run("confidential client", func(t *testing.T) {
		idp := newFakeIdP(t)
		c := idp.client("test-secret")

		require.NoError(t, c.RevokeRefreshToken(context.Background(), "rt-1"))
		require.Len(t, idp.revocations, 1)
		rev := idp.revocations[0]
		assert.Equal(t, "rt-1", rev.form.Get("token"))
		assert.Equal(t, "refresh_token", rev.form.Get("token_type_hint"))
		assert.True(t, strings.HasPrefix(rev.authorization, "Basic "))
	})

	t.Run("public client", func(t *testing.T) {
		idp := newFakeIdP(t)
		c := idp.client("")

		require.NoError(t, c.RevokeRefreshToken(context.Background(), "rt-1"))
		require.Len(t, idp.revocations, 1)
		assert.Equal(t, "test-client", idp.revocations[0].form.Get("client_id"))
		assert.Empty(t, idp.revocations[0].authorization)
	})

	t.Run("no revocation endpoint", func(t *testing.T) {
		idp := newFakeIdP(t)
		idp.metadata["revocation_endpoint"] = ""
		c := idp.client("test-secret")

		assert.Error(t, c.RevokeRefreshToken(context.Background(), "rt-1"))
	})
}

func TestVerifyResponseIssuer(t *testing.T) {
	cases := []struct {
		name      string
		announced bool
		iss       func(issuer string) string
		wantErr   bool
	}{
		{"announced, matching", true, func(i string) string { return i }, false},
		{"announced, missing", true, func(string) string { return "" }, true},
		{"announced, other issuer", true, func(string) string { return "https://evil.example" }, true},
		{"not announced, missing", false, func(string) string { return "" }, false},
		{"not announced, other issuer", false, func(string) string { return "https://evil.example" }, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			idp := newFakeIdP(t)
			idp.metadata["authorization_response_iss_parameter_supported"] = tc.announced
			c := idp.client("test-secret")

			err := c.VerifyResponseIssuer(context.Background(), tc.iss(idp.srv.URL))
			if tc.wantErr {
				assert.ErrorIs(t, err, ErrIssuerMismatch)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}
