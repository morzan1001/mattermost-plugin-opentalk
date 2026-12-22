package connection

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestClassify(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want Failure
	}{
		{"not connected", ErrNotConnected, FailureReauth},
		{"dead connection", fmt.Errorf("%w: %w", ErrReauthRequired, oidc.ErrInvalidGrant), FailureReauth},
		{"audience problem", fmt.Errorf("%w: x", ErrTokenRejected), FailureTokenRejected},
		{"IdP down", fmt.Errorf("refresh: %w: x", oidc.ErrUnavailable), FailureUnavailable},
		{"wrong client secret", fmt.Errorf("refresh: %w: x", oidc.ErrRejected), FailureRejected},
		{"no offline access", ErrNoRefreshToken, FailureRejected},
		{"controller behind a failing proxy", &opentalk.APIError{Status: http.StatusGatewayTimeout}, FailureUnavailable},
		{"controller refuses", &opentalk.APIError{Status: http.StatusForbidden, Code: "feature_disabled"}, FailureRejected},
		{"controller unreachable", fmt.Errorf("opentalk POST /v1/events: %w", &url.Error{Op: "Post", Err: errors.New("refused")}), FailureUnavailable},
		{"controller answers garbage", fmt.Errorf("%w: x", opentalk.ErrUnexpectedResponse), FailureRejected},
		{"KV failure", errors.New("kv down"), FailureOther},
		{"plugin-internal store error", store.ErrUndecryptable, FailureOther},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, Classify(tc.err))
		})
	}
}
