// Package opentalk is the OpenTalk controller REST client (controller 0.35 and 3.0).
// Callers pass the bearer token per request; an empty token makes an anonymous (guest) call.
package opentalk

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	defaultTimeout = 10 * time.Second
	// openapi.json, the largest response read, is about 160 KiB on 0.35.
	maxResponseBytes = 2 << 20
	maxLoggedBody    = 512
)

// ErrUnexpectedResponse marks a 2xx response whose body does not match the controller contract.
var ErrUnexpectedResponse = errors.New("unexpected OpenTalk controller response")

type Client struct {
	BaseURL string // e.g. "https://controller.opentalk.runforest.run"
	HTTP    *http.Client
}

func NewClient(baseURL string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		HTTP: &http.Client{
			Timeout: defaultTimeout,
			// Go replays a 301 POST as a body-less GET and drops Authorization across hosts; a moved route must surface as an error.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

// APIError is a non-2xx controller response. Error() never contains the raw body, so it is safe for logs.
type APIError struct {
	Method          string
	Path            string
	Status          int
	Code            string
	Message         string
	WWWAuthenticate string
	// Body is truncated and for server logs only; empty means the controller sent no body.
	Body string
}

func (e *APIError) Error() string {
	var b strings.Builder
	fmt.Fprintf(&b, "opentalk %s %s: HTTP %d", e.Method, e.Path, e.Status)
	switch {
	case e.Code != "":
		fmt.Fprintf(&b, " %s: %s", e.Code, e.Message)
	case e.Body == "":
		b.WriteString(" (empty body)")
	default:
		b.WriteString(" (unparsed body)")
	}
	if e.WWWAuthenticate != "" {
		fmt.Fprintf(&b, " (WWW-Authenticate: %s)", e.WWWAuthenticate)
	}
	return b.String()
}

// ErrorKind classifies an APIError by the controller's error conventions (0.35 and 3.0).
type ErrorKind int

const (
	KindOther ErrorKind = iota
	// KindAuthRequired is a 401 without body: no bearer, or the ACL refuses anonymous callers
	// (on /start: room gone, guest access disabled, or the tariff lacks guests_allowed).
	KindAuthRequired
	// KindTokenRejected is a 401 with WWW-Authenticate: the bearer failed introspection (expired,
	// revoked, or the controller client missing from the token audience).
	KindTokenRejected
	KindWrongPassword
	// KindForbidden is a 403 without body: ACL denial, which the controller also answers for resources that do not exist.
	KindForbidden
	KindFeatureDisabled
	KindBanned
	KindNotFound
)

func (e *APIError) Kind() ErrorKind {
	switch e.Status {
	case http.StatusUnauthorized:
		switch {
		case e.Code == "wrong_room_password":
			return KindWrongPassword
		case isBearerChallenge(e.WWWAuthenticate):
			return KindTokenRejected
		case e.Body == "":
			return KindAuthRequired
		}
	case http.StatusForbidden:
		switch {
		case e.Code == "banned":
			return KindBanned
		case e.Code == "feature_disabled":
			return KindFeatureDisabled
		case e.Body == "":
			return KindForbidden
		}
	case http.StatusNotFound:
		return KindNotFound
	}
	return KindOther
}

// isBearerChallenge tells the controller's token rejection apart from a challenge of another
// scheme, such as a reverse proxy's basic auth. Auth schemes are case-insensitive (RFC 9110 11.1).
func isBearerChallenge(header string) bool {
	scheme, _, _ := strings.Cut(strings.TrimSpace(header), " ")
	return strings.EqualFold(scheme, "Bearer")
}

// KindOf returns the ErrorKind of an APIError anywhere in err's chain, KindOther otherwise.
func KindOf(err error) ErrorKind {
	if apiErr, ok := errors.AsType[*APIError](err); ok {
		return apiErr.Kind()
	}
	return KindOther
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (c *Client) do(method, path, token string, body, out any) error {
	return c.doWithContext(context.Background(), method, path, token, body, out)
}

func (c *Client) doWithContext(ctx context.Context, method, path, token string, body, out any) error {
	ctx, cancel := context.WithTimeout(ctx, defaultTimeout)
	defer cancel()
	var reqBody io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return fmt.Errorf("marshal request body: %w", err)
		}
		reqBody = bytes.NewReader(raw)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, reqBody)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("opentalk %s %s: %w", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return fmt.Errorf("opentalk %s %s: read response: %w", method, path, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return newAPIError(method, path, resp, raw)
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("%w: %s %s: %d-byte body: %v", ErrUnexpectedResponse, method, path, len(raw), err)
	}
	return nil
}

func newAPIError(method, path string, resp *http.Response, raw []byte) *APIError {
	apiErr := &APIError{
		Method:          method,
		Path:            path,
		Status:          resp.StatusCode,
		WWWAuthenticate: resp.Header.Get("WWW-Authenticate"),
		Body:            string(raw[:min(len(raw), maxLoggedBody)]),
	}
	// Controller errors are sent as text/json, so the body is parsed regardless of Content-Type.
	var eb errorBody
	if json.Unmarshal(raw, &eb) == nil {
		apiErr.Code = eb.Code
		apiErr.Message = eb.Message
	}
	return apiErr
}
