package oidc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	coreos "github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const (
	requestTimeout = 10 * time.Second
	// A failed discovery is retried on first use after this delay, not on every request.
	discoveryRetryDelay = 10 * time.Second
	maxErrorBody        = 512
)

var (
	// ErrInvalidGrant means the refresh token or its IdP session is gone; only a new sign-in helps.
	ErrInvalidGrant = errors.New("identity provider: grant no longer valid")
	// ErrRejected means the IdP refused the plugin's request, typically its client configuration.
	ErrRejected = errors.New("identity provider rejected the request")
	// ErrUnavailable means the IdP could not be reached, timed out or failed on its side.
	ErrUnavailable = errors.New("identity provider unavailable")
	// ErrIssuerMismatch means an authorization response names another issuer (RFC 9207 mix-up defence).
	ErrIssuerMismatch = errors.New("authorization response issuer mismatch")
	// ErrDeviceGrantUnavailable means the IdP does not offer the plugin's client the device authorization grant.
	ErrDeviceGrantUnavailable = errors.New("identity provider offers no device authorization grant to this client")
	// ErrDeviceDenied means the user declined the device sign-in.
	ErrDeviceDenied = errors.New("device sign-in denied")
	// ErrDeviceExpired means the device code expired before the user approved it.
	ErrDeviceExpired = errors.New("device code expired")
)

type Config struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	RedirectURL  string
	Scopes       []string
}

// Client discovers the IdP lazily, so an IdP that is down when the configuration loads only
// delays the first sign-in or refresh instead of disabling the plugin.
type Client struct {
	cfg  Config
	http *http.Client

	mu      sync.Mutex
	disc    *discovery
	discErr error
	retryAt time.Time
}

type discovery struct {
	provider      *coreos.Provider
	oauth         *oauth2.Config
	revocationURL string
	requireIss    bool
}

type UserInfo struct {
	Sub   string `json:"sub"`
	Email string `json:"email"`
}

func NewClient(cfg Config) *Client {
	return &Client{cfg: cfg, http: &http.Client{Timeout: requestTimeout}}
}

func (c *Client) Issuer() string   { return c.cfg.Issuer }
func (c *Client) ClientID() string { return c.cfg.ClientID }

// Discover repeats the last failure until discoveryRetryDelay has passed.
func (c *Client) Discover(ctx context.Context) error {
	_, err := c.discovered(ctx)
	return err
}

func (c *Client) discovered(ctx context.Context) (*discovery, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.disc != nil {
		return c.disc, nil
	}
	if time.Now().Before(c.retryAt) {
		return nil, c.discErr
	}
	// The result is shared, so one caller's cancelled request must not fail discovery for everyone.
	d, err := c.discover(context.WithoutCancel(ctx))
	if err != nil {
		c.discErr = fmt.Errorf("%w: discovery: %w", ErrUnavailable, err)
		c.retryAt = time.Now().Add(discoveryRetryDelay)
		return nil, c.discErr
	}
	c.disc = d
	return d, nil
}

func (c *Client) discover(ctx context.Context) (*discovery, error) {
	provider, err := coreos.NewProvider(c.withHTTP(ctx), c.cfg.Issuer)
	if err != nil {
		return nil, err
	}
	var metadata struct {
		RevocationEndpoint string `json:"revocation_endpoint"`
		IssParameter       bool   `json:"authorization_response_iss_parameter_supported"`
	}
	if err := provider.Claims(&metadata); err != nil {
		return nil, err
	}
	endpoint := provider.Endpoint()
	// Left at auto-detect, x/oauth2 resends every failed token request in the other style.
	endpoint.AuthStyle = oauth2.AuthStyleInParams
	if c.cfg.ClientSecret != "" {
		endpoint.AuthStyle = oauth2.AuthStyleInHeader
	}
	return &discovery{
		provider: provider,
		oauth: &oauth2.Config{
			ClientID:     c.cfg.ClientID,
			ClientSecret: c.cfg.ClientSecret,
			RedirectURL:  c.cfg.RedirectURL,
			Endpoint:     endpoint,
			Scopes:       c.cfg.Scopes,
		},
		revocationURL: metadata.RevocationEndpoint,
		requireIss:    metadata.IssParameter,
	}, nil
}

// withHTTP makes x/oauth2 and go-oidc use the bounded client instead of http.DefaultClient.
func (c *Client) withHTTP(ctx context.Context) context.Context {
	return coreos.ClientContext(ctx, c.http)
}

// GenerateVerifier returns a fresh PKCE code verifier for one auth-code flow.
func GenerateVerifier() string {
	return oauth2.GenerateVerifier()
}

func (c *Client) AuthCodeURL(ctx context.Context, state, pkceVerifier string) (string, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return "", err
	}
	return d.oauth.AuthCodeURL(state, oauth2.S256ChallengeOption(pkceVerifier)), nil
}

// VerifyResponseIssuer checks the iss parameter of an authorization response (RFC 9207).
func (c *Client) VerifyResponseIssuer(ctx context.Context, iss string) error {
	d, err := c.discovered(ctx)
	if err != nil {
		return err
	}
	if iss == "" && !d.requireIss {
		return nil
	}
	if iss != c.cfg.Issuer {
		return fmt.Errorf("%w: got %q", ErrIssuerMismatch, iss)
	}
	return nil
}

// Exchange redeems an authorization code. It returns a token only together with its userinfo.
func (c *Client) Exchange(ctx context.Context, code, pkceVerifier string) (*oauth2.Token, *UserInfo, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return nil, nil, err
	}
	tok, err := d.oauth.Exchange(c.withHTTP(ctx), code, oauth2.VerifierOption(pkceVerifier))
	if err != nil {
		return nil, nil, fmt.Errorf("code exchange: %w", classify(err))
	}
	info, err := c.fetchUserInfo(ctx, d, tok)
	if err != nil {
		if tok.RefreshToken != "" {
			_ = c.revoke(context.WithoutCancel(ctx), d, tok.RefreshToken)
		}
		return nil, nil, fmt.Errorf("userinfo: %w", classify(err))
	}
	return tok, info, nil
}

// OffersDeviceGrant reports whether discovery announces a device authorization endpoint.
func (c *Client) OffersDeviceGrant(ctx context.Context) (bool, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return false, err
	}
	return d.oauth.Endpoint.DeviceAuthURL != "", nil
}

// DeviceAuth starts a device authorization grant (RFC 8628) bound to the PKCE verifier.
func (c *Client) DeviceAuth(ctx context.Context, pkceVerifier string) (*oauth2.DeviceAuthResponse, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return nil, err
	}
	if d.oauth.Endpoint.DeviceAuthURL == "" {
		return nil, ErrDeviceGrantUnavailable
	}
	// Keycloak demands PKCE here too when the client requires it for the code flow.
	opts := []oauth2.AuthCodeOption{oauth2.S256ChallengeOption(pkceVerifier)}
	if c.cfg.ClientSecret != "" {
		// x/oauth2 sends no client authentication to the device endpoint.
		opts = append(opts, oauth2.SetAuthURLParam("client_secret", c.cfg.ClientSecret))
	}
	da, err := d.oauth.DeviceAuth(c.withHTTP(ctx), opts...)
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok && re.ErrorCode == "unauthorized_client" && re.Response.StatusCode == http.StatusBadRequest {
		// Keycloak's answer when the grant is switched off for the client; a wrong secret is a 401.
		return nil, fmt.Errorf("%w: %w", ErrDeviceGrantUnavailable, err)
	}
	if err != nil {
		return nil, fmt.Errorf("device authorization: %w", classify(err))
	}
	if err := checkDeviceAuth(da); err != nil {
		return nil, fmt.Errorf("%w: device authorization: %w", ErrRejected, err)
	}
	return da, nil
}

// checkDeviceAuth rejects answers that could not be polled to an end or would put a non-web link in front of the user.
func checkDeviceAuth(da *oauth2.DeviceAuthResponse) error {
	if da.DeviceCode == "" || da.UserCode == "" || da.Expiry.IsZero() {
		return errors.New("the answer lacks device_code, user_code or expires_in")
	}
	type link struct{ field, uri string }
	links := []link{{"verification_uri", da.VerificationURI}}
	if da.VerificationURIComplete != "" {
		links = append(links, link{"verification_uri_complete", da.VerificationURIComplete})
	}
	// Names only the field and scheme: verification_uri_complete carries the user code, which must not reach a log.
	for _, l := range links {
		u, err := url.Parse(l.uri)
		if err != nil {
			return fmt.Errorf("%s is not a URL", l.field)
		}
		if (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			return fmt.Errorf("%s (scheme %q) is not an absolute http(s) URL", l.field, u.Scheme)
		}
	}
	return nil
}

// DeviceToken waits until the user approved the device code and returns the token together with its
// userinfo. Failures to reach the IdP are retried with the same code until it expires.
func (c *Client) DeviceToken(ctx context.Context, da *oauth2.DeviceAuthResponse, pkceVerifier string) (*oauth2.Token, *UserInfo, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return nil, nil, err
	}
	var tok *oauth2.Token
	for {
		// Every call waits one interval before its first poll, which also spaces out the retries.
		tok, err = d.oauth.DeviceAccessToken(c.withHTTP(ctx), da, oauth2.VerifierOption(pkceVerifier))
		if err == nil {
			break
		}
		if err = deviceFailure(ctx, da, err); err != nil {
			return nil, nil, err
		}
	}
	info, err := c.fetchUserInfo(ctx, d, tok)
	if err != nil {
		if tok.RefreshToken != "" {
			_ = c.revoke(context.WithoutCancel(ctx), d, tok.RefreshToken)
		}
		return nil, nil, fmt.Errorf("userinfo: %w", classify(err))
	}
	return tok, info, nil
}

// deviceFailure maps a failed poll to the error that ends the flow, or nil when the next poll may succeed.
func deviceFailure(ctx context.Context, da *oauth2.DeviceAuthResponse, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok {
		switch re.ErrorCode {
		case "access_denied":
			return ErrDeviceDenied
		case "expired_token":
			return ErrDeviceExpired
		}
	}
	// DeviceAccessToken stops at da.Expiry with a plain deadline error.
	if !time.Now().Before(da.Expiry) {
		return ErrDeviceExpired
	}
	classified := classify(err)
	if errors.Is(classified, ErrUnavailable) {
		return nil
	}
	return fmt.Errorf("device token: %w", classified)
}

func (c *Client) Refresh(ctx context.Context, refreshToken string) (*oauth2.Token, error) {
	d, err := c.discovered(ctx)
	if err != nil {
		return nil, err
	}
	tok, err := d.oauth.TokenSource(c.withHTTP(ctx), &oauth2.Token{RefreshToken: refreshToken}).Token()
	if err != nil {
		return nil, fmt.Errorf("refresh: %w", classify(err))
	}
	return tok, nil
}

// RevokeRefreshToken ends the token's IdP session (RFC 7009), for example a Keycloak offline session.
func (c *Client) RevokeRefreshToken(ctx context.Context, refreshToken string) error {
	d, err := c.discovered(ctx)
	if err != nil {
		return err
	}
	return c.revoke(ctx, d, refreshToken)
}

func (c *Client) revoke(ctx context.Context, d *discovery, refreshToken string) error {
	if d.revocationURL == "" {
		return errors.New("revoke: the identity provider announces no revocation_endpoint")
	}
	form := url.Values{"token": {refreshToken}, "token_type_hint": {"refresh_token"}}
	if c.cfg.ClientSecret == "" {
		form.Set("client_id", c.cfg.ClientID)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.revocationURL, strings.NewReader(form.Encode()))
	if err != nil {
		return fmt.Errorf("revoke: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if c.cfg.ClientSecret != "" {
		// RFC 6749 2.3.1 form-encodes both parts before the Basic encoding, as x/oauth2 does.
		req.SetBasicAuth(url.QueryEscape(c.cfg.ClientID), url.QueryEscape(c.cfg.ClientSecret))
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("revoke: %w", classify(err))
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBody))
		return fmt.Errorf("revoke: HTTP %d: %s", resp.StatusCode, body)
	}
	return nil
}

// statusRecorder exposes the HTTP status of go-oidc's userinfo call, whose error is otherwise only the status line.
type statusRecorder struct {
	endpoint string
	next     http.RoundTripper
	mu       sync.Mutex
	status   int
}

func (r *statusRecorder) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := r.next.RoundTrip(req)
	if err == nil && req.URL.String() == r.endpoint {
		r.mu.Lock()
		r.status = resp.StatusCode
		r.mu.Unlock()
	}
	return resp, err
}

func (r *statusRecorder) recorded() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.status
}

type userInfoError struct {
	status int
	err    error
}

func (e *userInfoError) Error() string { return e.err.Error() }
func (e *userInfoError) Unwrap() error { return e.err }

func (c *Client) fetchUserInfo(ctx context.Context, d *discovery, tok *oauth2.Token) (*UserInfo, error) {
	rec := &statusRecorder{endpoint: d.provider.UserInfoEndpoint(), next: c.http.Transport}
	if rec.next == nil {
		rec.next = http.DefaultTransport
	}
	client := *c.http
	client.Transport = rec
	raw, err := d.provider.UserInfo(coreos.ClientContext(ctx, &client), oauth2.StaticTokenSource(tok))
	if err != nil {
		if status := rec.recorded(); status != 0 {
			return nil, &userInfoError{status: status, err: err}
		}
		return nil, err
	}
	var info UserInfo
	if err := raw.Claims(&info); err != nil {
		return nil, err
	}
	return &info, nil
}

func classify(err error) error {
	if uiErr, ok := errors.AsType[*userInfoError](err); ok {
		switch {
		case uiErr.status == http.StatusTooManyRequests || uiErr.status >= http.StatusInternalServerError:
			return fmt.Errorf("%w: %w", ErrUnavailable, err)
		default:
			return fmt.Errorf("%w: %w", ErrRejected, err)
		}
	}
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok {
		status := re.Response.StatusCode
		switch {
		case re.ErrorCode == "invalid_grant":
			return fmt.Errorf("%w: %w", ErrInvalidGrant, err)
		case re.ErrorCode == "temporarily_unavailable", status == http.StatusTooManyRequests, status >= http.StatusInternalServerError:
			return fmt.Errorf("%w: %w", ErrUnavailable, err)
		}
		return fmt.Errorf("%w: %w", ErrRejected, err)
	}
	if _, ok := errors.AsType[*url.Error](err); ok || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	return fmt.Errorf("%w: %w", ErrRejected, err)
}
