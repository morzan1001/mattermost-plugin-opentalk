package opentalk

import (
	"context"
	"fmt"
	"net/http"
)

// GetMe returns the token owner's profile. It is the cheapest call that makes the controller
// introspect the token, so it doubles as a token check.
func (c *Client) GetMe(ctx context.Context, token string) (*UserProfile, error) {
	var me UserProfile
	if err := c.doWithContext(ctx, http.MethodGet, "/v1/users/me", token, nil, &me); err != nil {
		return nil, err
	}
	if me.ID == "" {
		return nil, fmt.Errorf("%w: GET /v1/users/me: missing id", ErrUnexpectedResponse)
	}
	return &me, nil
}
