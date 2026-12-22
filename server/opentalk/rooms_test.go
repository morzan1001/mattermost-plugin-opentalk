package opentalk

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStartRoom_ParsesBothControllerVersions(t *testing.T) {
	for _, tc := range []struct{ fixture, token string }{
		{"start_0.35.6.json", "c6517dbd-34e7-41b6-b42f-97007806df1d"},
		{"start_3.0.0.json", "c0ca35eb-cf2c-47d2-a1c5-b376d4c82fa5"},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			srv, _ := recordingServer(t, http.StatusOK, fixture(t, tc.fixture))

			out, err := NewClient(srv.URL).StartRoom("tok", "room-1", StartRequest{DeviceSecret: "kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"})
			require.NoError(t, err)
			assert.Equal(t, &StartResponse{Token: tc.token, RoomserverAddress: "http://localhost:8090/"}, out)
		})
	}
}

func TestStartRoom_HostSendsBearer(t *testing.T) {
	srv, got := recordingServer(t, http.StatusOK, fixture(t, "start_0.35.6.json"))

	_, err := NewClient(srv.URL).StartRoom("host-token", "88b75900-ae55-4f1b-aff6-1a0334ea274a",
		StartRequest{DeviceSecret: "kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"})
	require.NoError(t, err)
	assert.Equal(t, http.MethodPost, got.method)
	assert.Equal(t, "/v1/rooms/88b75900-ae55-4f1b-aff6-1a0334ea274a/start", got.uri)
	assert.Equal(t, []string{"Bearer host-token"}, got.auth)
	assert.JSONEq(t, `{"device_secret":"kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"}`, string(got.body))
}

func TestStartRoom_GuestSendsNoAuthorization(t *testing.T) {
	srv, got := recordingServer(t, http.StatusOK, fixture(t, "start_0.35.6.json"))

	_, err := NewClient(srv.URL).StartRoom("", "room-1", StartRequest{DeviceSecret: "xgfdohRcSi605nCy73Nr5lxSUuO3bWJY"})
	require.NoError(t, err)
	assert.Empty(t, got.auth)
}

// A controller <= 0.33 answered {ticket, resumption}; decoding that must fail instead of yielding an empty token.
func TestStartRoom_RejectsLegacyTicketResponse(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"ticket":"room-1#abc123","resumption":"res-456"}`))

	_, err := NewClient(srv.URL).StartRoom("tok", "room-1", StartRequest{DeviceSecret: "kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"})
	require.ErrorIs(t, err, ErrUnexpectedResponse)
	assert.NotContains(t, err.Error(), "res-456")
}

func TestStartRoom_RejectsATokenThatIsNoUUID(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"token":"../../v1/users/me","roomserver_address":"http://localhost:8090/"}`))

	_, err := NewClient(srv.URL).StartRoom("tok", "room-1", StartRequest{DeviceSecret: "kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"})
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}

func TestStartRoom_ErrorClasses(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   ErrorKind
	}{
		{"anonymous, guests not allowed or room gone", http.StatusUnauthorized, "", KindAuthRequired},
		{"bearer, neither owner nor allowed guest", http.StatusForbidden, "", KindForbidden},
		{
			"password room", http.StatusUnauthorized,
			`{"code":"wrong_room_password","message":"The provided password does not match the room password"}`, KindWrongPassword,
		},
		{"banned", http.StatusForbidden, `{"code":"banned","message":"User is banned from this room"}`, KindBanned},
		{"live guest access off", http.StatusNotFound, `{"code":"not_found","message":"A requested resource could not be found"}`, KindNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv, _ := recordingServer(t, tc.status, []byte(tc.body))

			_, err := NewClient(srv.URL).StartRoom("", "room-1", StartRequest{DeviceSecret: "kcc37YvMYaky6KN6pyASWcMP6QnLUf1q"})
			assert.Equal(t, tc.want, KindOf(err))
		})
	}
}
