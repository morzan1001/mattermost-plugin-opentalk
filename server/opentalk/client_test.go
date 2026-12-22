package opentalk

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Fixture bodies and headers are verbatim controller 0.35.6 responses.
const (
	wwwAuthExpired = `Bearer error="invalid_token", error_description="The provided access token expired"`
	textJSON       = "text/json; charset=utf-8"
)

type controllerReply struct {
	status  int
	ctype   string
	wwwAuth string
	body    string
}

func replyWith(t *testing.T, reply controllerReply) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if reply.ctype != "" {
			w.Header().Set("Content-Type", reply.ctype)
		}
		if reply.wwwAuth != "" {
			w.Header().Set("WWW-Authenticate", reply.wwwAuth)
		}
		w.WriteHeader(reply.status)
		_, _ = w.Write([]byte(reply.body))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func requireAPIError(t *testing.T, err error) *APIError {
	t.Helper()
	var apiErr *APIError
	require.ErrorAs(t, err, &apiErr)
	return apiErr
}

func TestNewClient_TrimsTrailingSlashes(t *testing.T) {
	c := NewClient("https://controller.example/")
	assert.Equal(t, "https://controller.example", c.BaseURL)
}

func TestNewClient_DefaultTimeout(t *testing.T) {
	c := NewClient("https://controller.example")
	assert.Equal(t, 10*time.Second, c.HTTP.Timeout)
}

func TestDo_GetWithBearer(t *testing.T) {
	var receivedAuth, receivedAccept string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedAuth = r.Header.Get("Authorization")
		receivedAccept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"hello": "world"})
	}))
	defer srv.Close()

	var out map[string]string
	err := NewClient(srv.URL).do(http.MethodGet, "/v1/echo", "tok-xyz", nil, &out)
	require.NoError(t, err)
	assert.Equal(t, "world", out["hello"])
	assert.Equal(t, "Bearer tok-xyz", receivedAuth)
	assert.Equal(t, "application/json", receivedAccept)
}

func TestDo_PostSendsJSON(t *testing.T) {
	var receivedType string
	var receivedBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedType = r.Header.Get("Content-Type")
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&receivedBody))
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	err := NewClient(srv.URL).do(http.MethodPost, "/v1/anything", "tok", map[string]any{"k": "v"}, nil)
	require.NoError(t, err)
	assert.Equal(t, "application/json", receivedType, "the controller answers 400 invalid_content_type otherwise")
	assert.Equal(t, "v", receivedBody["k"])
}

func TestDo_EmptyTokenSendsNoAuthorization(t *testing.T) {
	var sawAuth bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, sawAuth = r.Header["Authorization"]
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	err := NewClient(srv.URL).do(http.MethodPost, "/v1/anonymous", "", map[string]string{"k": "v"}, nil)
	require.NoError(t, err)
	assert.False(t, sawAuth, "a guest call must carry no Authorization header at all")
}

func TestDo_ParsesErrorBodyServedAsTextJSON(t *testing.T) {
	srv := replyWith(t, controllerReply{
		status: http.StatusNotFound, ctype: textJSON,
		body: `{"code":"not_found","message":"A requested resource could not be found"}`,
	})

	err := NewClient(srv.URL).do(http.MethodGet, "/v1/signaling/00000000-0000-0000-0000-000000000000", "", nil, nil)
	apiErr := requireAPIError(t, err)
	assert.Equal(t, http.StatusNotFound, apiErr.Status)
	assert.Equal(t, "not_found", apiErr.Code)
	assert.Equal(t, "A requested resource could not be found", apiErr.Message)
	assert.Equal(t, http.MethodGet, apiErr.Method)
	assert.Equal(t, "/v1/signaling/00000000-0000-0000-0000-000000000000", apiErr.Path)
}

func TestDo_KeepsWWWAuthenticate(t *testing.T) {
	srv := replyWith(t, controllerReply{
		status: http.StatusUnauthorized, ctype: textJSON, wwwAuth: wwwAuthExpired,
		body: `{"code":"unauthorized","message":"Authentication failed"}`,
	})

	err := NewClient(srv.URL).do(http.MethodGet, "/v1/users/me", "stale", nil, nil)
	apiErr := requireAPIError(t, err)
	assert.Equal(t, wwwAuthExpired, apiErr.WWWAuthenticate)
	assert.Contains(t, err.Error(), "The provided access token expired", "the reason must reach the server log")
}

func TestDo_DoesNotFollowRedirects(t *testing.T) {
	followed := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/start_invited") {
			w.Header().Set("Location", "/v1/rooms/room-1/start")
			w.WriteHeader(http.StatusPermanentRedirect)
			return
		}
		followed = true
		_, _ = w.Write([]byte(`{"token":"t","roomserver_address":"https://controller.example/"}`))
	}))
	defer srv.Close()

	err := NewClient(srv.URL).do(http.MethodPost, "/v1/rooms/room-1/start_invited", "", map[string]string{}, nil)
	apiErr := requireAPIError(t, err)
	assert.Equal(t, http.StatusPermanentRedirect, apiErr.Status)
	assert.False(t, followed)
}

func TestDo_ErrorStringOmitsBody(t *testing.T) {
	const secret = "0123456789abcdef-secret"
	srv := replyWith(t, controllerReply{
		status: http.StatusBadGateway, ctype: "text/html",
		body: "<html>upstream " + secret + "</html>",
	})

	err := NewClient(srv.URL).do(http.MethodGet, "/v1/users/me", "tok", nil, nil)
	apiErr := requireAPIError(t, err)
	assert.NotContains(t, err.Error(), secret)
	assert.NotContains(t, err.Error(), srv.URL, "internal controller URLs stay out of error strings")
	assert.Contains(t, err.Error(), "HTTP 502")
	assert.Contains(t, apiErr.Body, secret, "the body stays available for server-side logging")
}

func TestDo_TruncatesLoggedBody(t *testing.T) {
	srv := replyWith(t, controllerReply{status: http.StatusInternalServerError, body: strings.Repeat("x", 4096)})

	err := NewClient(srv.URL).do(http.MethodGet, "/v1/users/me", "tok", nil, nil)
	assert.Len(t, requireAPIError(t, err).Body, maxLoggedBody)
}

func TestDo_DecodeFailureOmitsBody(t *testing.T) {
	srv := replyWith(t, controllerReply{status: http.StatusOK, ctype: "application/json", body: `{"token":"live-token"`})

	var out map[string]string
	err := NewClient(srv.URL).do(http.MethodPost, "/v1/rooms/r/start", "tok", map[string]string{}, &out)
	require.ErrorIs(t, err, ErrUnexpectedResponse)
	assert.NotContains(t, err.Error(), "live-token")
}

func TestDo_EmptySuccessBodyIsUnexpectedWhenDecoding(t *testing.T) {
	srv := replyWith(t, controllerReply{status: http.StatusNoContent})

	var out map[string]string
	err := NewClient(srv.URL).do(http.MethodPost, "/v1/events", "tok", map[string]string{}, &out)
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}

func TestAPIError_Kind(t *testing.T) {
	cases := []struct {
		name  string
		reply controllerReply
		want  ErrorKind
	}{
		{"401 empty: anonymous /start on a room closed to guests", controllerReply{status: 401}, KindAuthRequired},
		{"401 unauthorized: bearer failed introspection", controllerReply{
			status: 401, ctype: textJSON, wwwAuth: wwwAuthExpired,
			body: `{"code":"unauthorized","message":"Authentication failed"}`,
		}, KindTokenRejected},
		{"401 revoked_token: back-channel logout", controllerReply{
			status: 401, ctype: textJSON, wwwAuth: wwwAuthExpired,
			body: `{"code":"revoked_token","message":"token has been revoked by sub logout"}`,
		}, KindTokenRejected},
		{"401 bearer challenge in lower case", controllerReply{
			status: 401, ctype: textJSON, wwwAuth: `bearer error="invalid_token"`,
			body: `{"code":"unauthorized","message":"Authentication failed"}`,
		}, KindTokenRejected},
		{"401 basic challenge: a reverse proxy, not the controller", controllerReply{
			status: 401, wwwAuth: `Basic realm="intranet"`, body: "<html>401 Authorization Required</html>",
		}, KindOther},
		{"401 wrong_room_password: guest path", controllerReply{
			status: 401, ctype: textJSON,
			body: `{"code":"wrong_room_password","message":"The provided password does not match the room password"}`,
		}, KindWrongPassword},
		{"403 empty: ACL denial or missing resource", controllerReply{status: 403}, KindForbidden},
		{"403 feature_disabled: tariff without guests", controllerReply{
			status: 403, ctype: textJSON,
			body: `{"code":"feature_disabled","message":"The feature \"core::guests_allowed\" is disabled"}`,
		}, KindFeatureDisabled},
		{"403 banned", controllerReply{
			status: 403, ctype: textJSON,
			body: `{"code":"banned","message":"User is banned from this room"}`,
		}, KindBanned},
		{"404 not_found", controllerReply{
			status: 404, ctype: textJSON,
			body: `{"code":"not_found","message":"A requested resource could not be found"}`,
		}, KindNotFound},
		{"409 conflict", controllerReply{
			status: 409, ctype: textJSON,
			body: `{"code":"conflict","message":"Unable to delete room with id 88b75900-ae55-4f1b-aff6-1a0334ea274a due to conflicting event"}`,
		}, KindOther},
		{"400 invalid_json", controllerReply{
			status: 400, ctype: textJSON,
			body: `{"code":"invalid_json","message":"Json deserialize error: device secret has an invalid length of 5, it must be between 16 and 255 at line 1 column 24"}`,
		}, KindOther},
		{"410 empty: removed invite API", controllerReply{status: 410}, KindOther},
		{"500 internal_server_error", controllerReply{
			status: 500, ctype: textJSON,
			body: `{"code":"internal_server_error","message":"Failed to refresh idle timeout"}`,
		}, KindOther},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := replyWith(t, tc.reply)
			err := NewClient(srv.URL).do(http.MethodPost, "/v1/rooms/r/start", "", map[string]string{}, nil)
			assert.Equal(t, tc.want, requireAPIError(t, err).Kind())
			assert.Equal(t, tc.want, KindOf(fmt.Errorf("wrapped: %w", err)))
		})
	}
}

func TestKindOf_NonAPIErrorIsOther(t *testing.T) {
	assert.Equal(t, KindOther, KindOf(errors.New("dial tcp: connection refused")))
	assert.Equal(t, KindOther, KindOf(nil))
}

func TestDo_TransportErrorIsNotAPIError(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()

	err := NewClient(url).do(http.MethodGet, "/v1/users/me", "tok", nil, nil)
	require.Error(t, err)
	var apiErr *APIError
	assert.False(t, errors.As(err, &apiErr))
}
