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
			_ = c.revoke(ctx, d, tok.RefreshToken)
		}
		return nil, nil, fmt.Errorf("userinfo: %w", classify(err))
	}
	return tok, info, nil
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

func (c *Client) fetchUserInfo(ctx context.Context, d *discovery, tok *oauth2.Token) (*UserInfo, error) {
	raw, err := d.provider.UserInfo(c.withHTTP(ctx), oauth2.StaticTokenSource(tok))
	if err != nil {
		return nil, err
	}
	var info UserInfo
	if err := raw.Claims(&info); err != nil {
		return nil, err
	}
	return &info, nil
}

func classify(err error) error {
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
