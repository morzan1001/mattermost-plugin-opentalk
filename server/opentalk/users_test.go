package opentalk

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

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

			me, err := NewClient(srv.URL).GetMe(context.Background(), "tok")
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

	_, err := NewClient(srv.URL).GetMe(context.Background(), "token-without-audience")
	assert.Equal(t, KindTokenRejected, KindOf(err))
	assert.Equal(t, wwwAuthExpired, requireAPIError(t, err).WWWAuthenticate)
}

func TestGetMe_RejectsResponseWithoutID(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"email":"alice@example.test"}`))

	_, err := NewClient(srv.URL).GetMe(context.Background(), "tok")
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}

func TestGetMe_StopsWhenTheContextIsCancelled(t *testing.T) {
	arrived := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		arrived <- struct{}{}
		<-r.Context().Done()
	}))
	t.Cleanup(srv.Close)
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() {
		_, err := NewClient(srv.URL).GetMe(ctx, "tok")
		result <- err
	}()
	<-arrived
	cancel()

	select {
	case err := <-result:
		require.ErrorIs(t, err, context.Canceled)
	case <-time.After(2 * time.Second):
		t.Fatal("GetMe ignored its cancelled context")
	}
}

func TestGetMe_BoundsTheRequestTimeout(t *testing.T) {
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		<-r.Context().Done()
	}))
	t.Cleanup(srv.Close)
	client := NewClient(srv.URL)
	client.HTTP.Timeout = 50 * time.Millisecond
	start := time.Now()

	_, err := client.GetMe(context.Background(), "tok")

	require.Error(t, err)
	assert.Less(t, time.Since(start), 2*time.Second)
	assert.Equal(t, int32(1), requests.Load())
}
