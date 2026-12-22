package opentalk

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCreateEvent_SendsAdhocTimeIndependentEvent(t *testing.T) {
	srv, got := recordingServer(t, http.StatusOK, fixture(t, "post_events_0.35.6.json"))

	_, err := NewClient(srv.URL).CreateEvent("host-token", CreateEventRequest{
		Title:       "Mattermost meeting",
		GuestAccess: GuestAccessDirectAccess,
	})
	require.NoError(t, err)
	assert.Equal(t, http.MethodPost, got.method)
	assert.Equal(t, "/v1/events", got.uri)
	assert.Equal(t, []string{"Bearer host-token"}, got.auth)
	assert.Equal(t, "application/json", got.ctype)
	assert.JSONEq(t, `{"title":"Mattermost meeting","description":"","guest_access":"direct_access","is_time_independent":true,"is_adhoc":true,
		"waiting_room":false}`,
		string(got.body), "title and description are required; guest_access must be explicit because the controller defaults to waiting_room")
}

func TestCreateEvent_ParsesEventResponse(t *testing.T) {
	for _, tc := range []struct {
		fixture, eventID, roomID, callInID, callInPassword string
	}{
		{"post_events_0.35.6.json", "fec5750d-fc5d-4ba9-bc4c-9a6b10828c41", "88b75900-ae55-4f1b-aff6-1a0334ea274a", "6657086587", "3219603563"},
		{"post_events_3.0.0.json", "3d1dfb7e-1f8e-4ed6-bcaa-0675831826f6", "37fff1d5-1d0a-4167-bcf6-57173f417234", "4854098870", "5434744812"},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			srv, _ := recordingServer(t, http.StatusOK, fixture(t, tc.fixture))

			ev, err := NewClient(srv.URL).CreateEvent("tok", CreateEventRequest{Title: "t", GuestAccess: GuestAccessWaitingRoom})
			require.NoError(t, err)
			assert.Equal(t, tc.eventID, ev.ID)
			assert.Equal(t, tc.roomID, ev.Room.ID)
			require.NotNil(t, ev.Room.CallIn)
			assert.Equal(t, &CallIn{Tel: "493012345678", ID: tc.callInID, Password: tc.callInPassword}, ev.Room.CallIn)
		})
	}
}

func TestCreateEvent_CallInAbsentWithoutCallInConfig(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"id":"ev-1","title":"t","description":"",
		"room":{"id":"room-1","waiting_room":false,"guest_access":"direct_access","e2e_encryption":false},
		"is_adhoc":true,"is_time_independent":true}`))

	ev, err := NewClient(srv.URL).CreateEvent("tok", CreateEventRequest{Title: "t", GuestAccess: GuestAccessDirectAccess})
	require.NoError(t, err)
	assert.Nil(t, ev.Room.CallIn)
}

func TestCreateEvent_TariffWithoutGuests(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusForbidden,
		[]byte(`{"code":"feature_disabled","message":"The feature \"core::guests_allowed\" is disabled"}`))

	_, err := NewClient(srv.URL).CreateEvent("tok", CreateEventRequest{Title: "t", GuestAccess: GuestAccessDirectAccess})
	assert.Equal(t, KindFeatureDisabled, KindOf(err))
}

func TestCreateEvent_RejectsResponseWithoutIDs(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"id":"ev-1","room":{}}`))

	_, err := NewClient(srv.URL).CreateEvent("tok", CreateEventRequest{Title: "t", GuestAccess: GuestAccessDirectAccess})
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}

func TestDeleteEvent_SuppressesMailAndAccepts204(t *testing.T) {
	srv, got := recordingServer(t, http.StatusNoContent, nil)

	err := NewClient(srv.URL).DeleteEvent("host-token", "fec5750d-fc5d-4ba9-bc4c-9a6b10828c41")
	require.NoError(t, err)
	assert.Equal(t, http.MethodDelete, got.method)
	assert.Equal(t, "/v1/events/fec5750d-fc5d-4ba9-bc4c-9a6b10828c41?suppress_email_notification=true", got.uri)
	assert.Equal(t, []string{"Bearer host-token"}, got.auth)
}

func TestDeleteEvent_EscapesEventID(t *testing.T) {
	srv, got := recordingServer(t, http.StatusNoContent, nil)

	require.NoError(t, NewClient(srv.URL).DeleteEvent("tok", "../rooms/x"))
	assert.Equal(t, "/v1/events/..%2Frooms%2Fx?suppress_email_notification=true", got.uri)
}

// The controller answers an empty 403 both to a non-owner and for an event that is already gone.
func TestDeleteEvent_GoneOrNotOwnerIsEmptyForbidden(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusForbidden, nil)

	err := NewClient(srv.URL).DeleteEvent("tok", "fec5750d-fc5d-4ba9-bc4c-9a6b10828c41")
	assert.Equal(t, KindForbidden, KindOf(err))
}
