package opentalk

import (
	"fmt"
	"net/http"
	"net/url"
)

// StartRoom obtains a signaling token. With the owner's token the caller joins as moderator;
// with an empty token it joins as a guest, which the room's guest_access must allow.
func (c *Client) StartRoom(token, roomID string, req StartRequest) (*StartResponse, error) {
	var out StartResponse
	path := "/v1/rooms/" + url.PathEscape(roomID) + "/start"
	if err := c.do(http.MethodPost, path, token, req, &out); err != nil {
		return nil, err
	}
	if out.Token == "" || out.RoomserverAddress == "" {
		return nil, fmt.Errorf("%w: POST /v1/rooms/{id}/start: missing token or roomserver_address", ErrUnexpectedResponse)
	}
	return &out, nil
}
