package oidc

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const deviceGrantType = "urn:ietf:params:oauth:grant-type:device_code"

func TestDeviceAuth_ConfidentialClient(t *testing.T) {
	idp := newFakeIdP(t)
	c := idp.client("test-secret")
	verifier := GenerateVerifier()

	da, err := c.DeviceAuth(context.Background(), verifier)
	require.NoError(t, err)
	assert.Equal(t, "device-code-1", da.DeviceCode)
	assert.Equal(t, "WDJB-MJHT", da.UserCode)
	assert.WithinDuration(t, time.Now().Add(10*time.Minute), da.Expiry, 5*time.Second)

	require.Len(t, idp.deviceRequests, 1)
	form := idp.deviceRequests[0].form
	assert.Equal(t, "test-client", form.Get("client_id"))
	assert.Equal(t, "test-secret", form.Get("client_secret"), "Keycloak answers 401 to a confidential client without its secret")
	assert.Equal(t, "openid email profile offline_access", form.Get("scope"), "offline_access on this request decides the token type")
	assert.Equal(t, oauth2.S256ChallengeFromVerifier(verifier), form.Get("code_challenge"))
	assert.Equal(t, "S256", form.Get("code_challenge_method"))
}

func TestDeviceAuth_PublicClientSendsNoSecret(t *testing.T) {
	idp := newFakeIdP(t)

	_, err := idp.client("").DeviceAuth(context.Background(), GenerateVerifier())
	require.NoError(t, err)
	require.Len(t, idp.deviceRequests, 1)
	assert.False(t, idp.deviceRequests[0].form.Has("client_secret"))
}

func TestDeviceAuth_Failures(t *testing.T) {
	answer := func(status int, body map[string]any) func(w http.ResponseWriter) {
		return func(w http.ResponseWriter) {
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(body)
		}
	}
	complete := func(override map[string]any) map[string]any {
		body := map[string]any{
			"device_code": "dc", "user_code": "UC", "verification_uri": "https://kc.example/device",
			"expires_in": 600, "interval": 5,
		}
		maps.Copy(body, override)
		return body
	}
	cases := []struct {
		name   string
		device func(w http.ResponseWriter)
		noURL  bool
		want   error
	}{
		{name: "no device endpoint", noURL: true, want: ErrDeviceGrantUnavailable},
		{name: "grant disabled for the client", device: oauthError(http.StatusBadRequest, "unauthorized_client"), want: ErrDeviceGrantUnavailable},
		{name: "wrong client secret", device: oauthError(http.StatusUnauthorized, "unauthorized_client"), want: ErrRejected},
		{name: "PKCE refused", device: oauthError(http.StatusBadRequest, "invalid_request"), want: ErrRejected},
		{name: "IdP outage", device: func(w http.ResponseWriter) { w.WriteHeader(http.StatusBadGateway) }, want: ErrUnavailable},
		{name: "no expiry", device: answer(http.StatusOK, complete(map[string]any{"expires_in": 0})), want: ErrRejected},
		{name: "no user code", device: answer(http.StatusOK, complete(map[string]any{"user_code": ""})), want: ErrRejected},
		{name: "script link", device: answer(http.StatusOK, complete(map[string]any{"verification_uri_complete": "javascript:alert(1)"})), want: ErrRejected},
		{name: "relative link", device: answer(http.StatusOK, complete(map[string]any{"verification_uri": "/device"})), want: ErrRejected},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			idp := newFakeIdP(t)
			idp.device = tc.device
			if tc.noURL {
				idp.metadata["device_authorization_endpoint"] = ""
			}

			_, err := idp.client("test-secret").DeviceAuth(context.Background(), GenerateVerifier())
			assert.ErrorIs(t, err, tc.want)
		})
	}
}

func TestDeviceAuth_RejectedLinkKeepsTheUserCodeOutOfTheError(t *testing.T) {
	for name, complete := range map[string]string{
		"wrong scheme": "ftp://kc.example/device?user_code=WDJB-MJHT",
		"unparsable":   "https://kc example/device?user_code=WDJB-MJHT",
	} {
		t.Run(name, func(t *testing.T) {
			idp := newFakeIdP(t)
			idp.device = func(w http.ResponseWriter) {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"device_code": "dc", "user_code": "WDJB-MJHT", "verification_uri": "https://kc.example/device",
					"verification_uri_complete": complete, "expires_in": 600, "interval": 5,
				})
			}

			_, err := idp.client("test-secret").DeviceAuth(context.Background(), GenerateVerifier())
			require.ErrorIs(t, err, ErrRejected)
			assert.Contains(t, err.Error(), "verification_uri_complete")
			assert.NotContains(t, err.Error(), "WDJB-MJHT")
		})
	}
}

func TestOffersDeviceGrant(t *testing.T) {
	idp := newFakeIdP(t)
	offers, err := idp.client("s").OffersDeviceGrant(context.Background())
	require.NoError(t, err)
	assert.True(t, offers)

	idp = newFakeIdP(t)
	idp.metadata["device_authorization_endpoint"] = ""
	offers, err = idp.client("s").OffersDeviceGrant(context.Background())
	require.NoError(t, err)
	assert.False(t, offers)
}

// tokenAnswers answers the token endpoint with the given handlers in turn, the last one repeatedly.
func tokenAnswers(answers ...func(w http.ResponseWriter)) func(w http.ResponseWriter) {
	n := 0
	return func(w http.ResponseWriter) {
		answer := answers[min(n, len(answers)-1)]
		n++
		answer(w)
	}
}

func issued(w http.ResponseWriter) {
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": "access-jwt", "refresh_token": "refresh-jwt", "token_type": "Bearer", "expires_in": 300,
	})
}

func dropConnection(w http.ResponseWriter) {
	conn, _, err := w.(http.Hijacker).Hijack()
	if err == nil {
		_ = conn.Close()
	}
}

func pollable(expiresIn time.Duration) *oauth2.DeviceAuthResponse {
	return &oauth2.DeviceAuthResponse{DeviceCode: "device-code-1", UserCode: "WDJB-MJHT", Expiry: time.Now().Add(expiresIn), Interval: 1}
}

func TestDeviceToken_PollsOncePerIntervalUntilApproved(t *testing.T) {
	t.Parallel()
	idp := newFakeIdP(t)
	idp.token = tokenAnswers(oauthError(http.StatusBadRequest, "authorization_pending"), issued)
	c := idp.client("test-secret")

	start := time.Now()
	tok, info, err := c.DeviceToken(context.Background(), pollable(time.Minute), "pkce-verifier-1")
	require.NoError(t, err)
	assert.Equal(t, "refresh-jwt", tok.RefreshToken)
	assert.Equal(t, &UserInfo{Sub: "kc-sub-1", Email: "alice@example.com"}, info)
	assert.GreaterOrEqual(t, time.Since(start), 2*time.Second, "one poll per interval, the first after one interval")

	require.Len(t, idp.tokenRequests, 2, "a pending answer must not be resent in the other auth style, or Keycloak slows the flow down")
	for _, req := range idp.tokenRequests {
		assert.Equal(t, deviceGrantType, req.form.Get("grant_type"))
		assert.Equal(t, "device-code-1", req.form.Get("device_code"))
		assert.Equal(t, "pkce-verifier-1", req.form.Get("code_verifier"))
		assert.True(t, strings.HasPrefix(req.authorization, "Basic "))
	}
}

func TestDeviceToken_SlowsDownWhenAsked(t *testing.T) {
	t.Parallel()
	idp := newFakeIdP(t)
	idp.token = tokenAnswers(oauthError(http.StatusBadRequest, "slow_down"), issued)

	start := time.Now()
	_, _, err := idp.client("test-secret").DeviceToken(context.Background(), pollable(time.Minute), "v")
	require.NoError(t, err)
	assert.GreaterOrEqual(t, time.Since(start), 7*time.Second, "slow_down adds 5 s to the interval")
	assert.Len(t, idp.tokenRequests, 2)
}

func TestDeviceToken_RetriesTransientFailures(t *testing.T) {
	t.Parallel()
	for name, failure := range map[string]func(w http.ResponseWriter){
		"connection dropped":  dropConnection,
		"IdP restarting":      func(w http.ResponseWriter) { w.WriteHeader(http.StatusServiceUnavailable) },
		"temporarily refused": oauthError(http.StatusBadRequest, "temporarily_unavailable"),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			idp := newFakeIdP(t)
			idp.token = tokenAnswers(failure, issued)

			tok, _, err := idp.client("test-secret").DeviceToken(context.Background(), pollable(time.Minute), "v")
			require.NoError(t, err)
			assert.Equal(t, "access-jwt", tok.AccessToken)
			assert.Len(t, idp.tokenRequests, 2, "the same device code is polled again")
		})
	}
}

func TestDeviceToken_Outcomes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name      string
		token     func(w http.ResponseWriter)
		expiresIn time.Duration
		want      error
	}{
		{"denied", oauthError(http.StatusBadRequest, "access_denied"), time.Minute, ErrDeviceDenied},
		{"expired at the IdP", oauthError(http.StatusBadRequest, "expired_token"), time.Minute, ErrDeviceExpired},
		{"expired while pending", oauthError(http.StatusBadRequest, "authorization_pending"), 1500 * time.Millisecond, ErrDeviceExpired},
		{"PKCE mismatch", oauthError(http.StatusBadRequest, "invalid_grant"), time.Minute, ErrInvalidGrant},
		{"client refused", oauthError(http.StatusUnauthorized, "invalid_client"), time.Minute, ErrRejected},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			idp := newFakeIdP(t)
			idp.token = tc.token

			tok, info, err := idp.client("test-secret").DeviceToken(context.Background(), pollable(tc.expiresIn), "v")
			assert.ErrorIs(t, err, tc.want)
			assert.Nil(t, tok)
			assert.Nil(t, info)
		})
	}
}

func TestDeviceToken_StopsWhenCancelled(t *testing.T) {
	t.Parallel()
	idp := newFakeIdP(t)
	idp.token = oauthError(http.StatusBadRequest, "authorization_pending")
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(200*time.Millisecond, cancel)

	start := time.Now()
	_, _, err := idp.client("test-secret").DeviceToken(ctx, pollable(time.Minute), "v")
	assert.ErrorIs(t, err, context.Canceled)
	assert.Less(t, time.Since(start), 2*time.Second)
}

func TestDeviceToken_RevokesTheTokenWhenUserinfoFails(t *testing.T) {
	t.Parallel()
	idp := newFakeIdP(t)
	idp.token = issued
	idp.userinfo = func(w http.ResponseWriter) { w.WriteHeader(http.StatusInternalServerError) }

	_, _, err := idp.client("test-secret").DeviceToken(context.Background(), pollable(time.Minute), "v")
	require.Error(t, err)
	require.Len(t, idp.revocations, 1)
	assert.Equal(t, "refresh-jwt", idp.revocations[0].form.Get("token"))
}
