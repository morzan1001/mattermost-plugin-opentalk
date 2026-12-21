package opentalk

import (
	"fmt"
	"net/http"
	"net/url"
)

// CreateEvent creates an ad-hoc, time-independent event. Unlike a bare room, an event room
// can be joined from the OpenTalk web UI, and the response carries its call-in details.
func (c *Client) CreateEvent(token string, req CreateEventRequest) (*Event, error) {
	body := struct {
		CreateEventRequest
		// Required, but may be empty.
		Description       string `json:"description"`
		IsTimeIndependent bool   `json:"is_time_independent"`
		// Ad-hoc events send no creation mails.
		IsAdhoc bool `json:"is_adhoc"`
		// Always false: true would hold back invitees too, while guest_access already decides for guests.
		WaitingRoom bool `json:"waiting_room"`
	}{CreateEventRequest: req, IsTimeIndependent: true, IsAdhoc: true}

	var ev Event
	if err := c.do(http.MethodPost, "/v1/events", token, body, &ev); err != nil {
		return nil, err
	}
	if ev.ID == "" || ev.Room.ID == "" {
		return nil, fmt.Errorf("%w: POST /v1/events: missing event or room id", ErrUnexpectedResponse)
	}
	return &ev, nil
}

// DeleteEvent closes the running room for every participant, then deletes the event and its room.
func (c *Client) DeleteEvent(token, eventID string) error {
	// Without the flag the controller mails the creator a cancellation notice.
	path := "/v1/events/" + url.PathEscape(eventID) + "?suppress_email_notification=true"
	return c.do(http.MethodDelete, path, token, nil, nil)
}
