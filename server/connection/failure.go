package connection

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
)

// Failure is what a failed OpenTalk call means for the person who sees it.
type Failure int

const (
	FailureOther Failure = iota
	// FailureReauth: the user has to connect to OpenTalk again.
	FailureReauth
	// FailureTokenRejected: an administrator has to fix the Keycloak client (controller audience, issuer).
	FailureTokenRejected
	// FailureUnavailable: the IdP or the controller is down; trying again later can work.
	FailureUnavailable
	// FailureRejected: the IdP or the controller refused the request; an administrator has to look.
	FailureRejected
)

func Classify(err error) Failure {
	switch {
	case errors.Is(err, ErrNotConnected), errors.Is(err, ErrReauthRequired), errors.Is(err, oidc.ErrInvalidGrant):
		return FailureReauth
	case errors.Is(err, ErrTokenRejected):
		return FailureTokenRejected
	case errors.Is(err, oidc.ErrUnavailable):
		return FailureUnavailable
	case errors.Is(err, oidc.ErrRejected), errors.Is(err, oidc.ErrIssuerMismatch), errors.Is(err, ErrNoRefreshToken),
		errors.Is(err, ErrIdentityMismatch), errors.Is(err, opentalk.ErrUnexpectedResponse):
		return FailureRejected
	}
	if apiErr, ok := errors.AsType[*opentalk.APIError](err); ok {
		switch apiErr.Status {
		case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
			return FailureUnavailable
		}
		return FailureRejected
	}
	if _, ok := errors.AsType[*url.Error](err); ok {
		return FailureUnavailable
	}
	return FailureOther
}
