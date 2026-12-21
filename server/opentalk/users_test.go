package opentalk

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetMe_ParsesBothControllerVersions(t *testing.T) {
	for _, tc := range []struct{ fixture, id string }{
		{"users_me_0.35.6.json", "ac382329-2bea-459a-af36-d9196b758281"},
		{"users_me_3.0.0.json", "0794a4c7-921f-4048-a0c6-f43f52faabe8"},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			srv, got := recordingServer(t, http.StatusOK, fixture(t, tc.fixture))

			me, err := NewClient(srv.URL).GetMe("tok")
			require.NoError(t, err)
			assert.Equal(t, &UserProfile{ID: tc.id, Email: "alice@example.test"}, me)
			assert.Equal(t, http.MethodGet, got.method)
			assert.Equal(t, "/v1/users/me", got.uri)
			assert.Equal(t, []string{"Bearer tok"}, got.auth)
		})
	}
}

// Keycloak >= 26.6.2 marks a token without the controller client in aud as inactive,
// which the controller reports as an expired token.
func TestGetMe_TokenRejected(t *testing.T) {
	srv := replyWith(t, controllerReply{
		status: http.StatusUnauthorized, ctype: textJSON, wwwAuth: wwwAuthExpired,
		body: `{"code":"unauthorized","message":"Authentication failed"}`,
	})

	_, err := NewClient(srv.URL).GetMe("token-without-audience")
	assert.Equal(t, KindTokenRejected, KindOf(err))
	assert.Equal(t, wwwAuthExpired, requireAPIError(t, err).WWWAuthenticate)
}

func TestGetMe_RejectsResponseWithoutID(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"email":"alice@example.test"}`))

	_, err := NewClient(srv.URL).GetMe("tok")
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}
