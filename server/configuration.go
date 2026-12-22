package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
)

type Configuration struct {
	OpenTalkControllerURL string
	OpenTalkFrontendURL   string
	// SignalingURLOverride is optional; browsers then open signaling there instead of the controller's roomserver address.
	SignalingURLOverride string

	OIDCAuthority    string
	OIDCClientID     string
	OIDCClientSecret string
	OIDCScopes       string

	TokenEncryptionKey string

	// ConnectMethod is browser, device or both: how users link their OpenTalk account.
	ConnectMethod        string
	RequireMatchingEmail bool

	ShowDialInDetails  bool
	DefaultWaitingRoom bool
}

func (c *Configuration) IsValid() error {
	if c.OpenTalkControllerURL == "" {
		return errors.New("OpenTalkControllerURL must not be empty")
	}
	if c.OpenTalkFrontendURL == "" {
		return errors.New("OpenTalkFrontendURL must not be empty")
	}
	if c.SignalingURLOverride != "" {
		u, err := url.Parse(c.SignalingURLOverride)
		if err != nil || !slices.Contains([]string{"https", "http", "wss", "ws"}, u.Scheme) || u.Host == "" {
			return fmt.Errorf("SignalingURLOverride %q is not an absolute http(s) or ws(s) URL", c.SignalingURLOverride)
		}
	}
	if c.OIDCAuthority == "" {
		return errors.New("OIDCAuthority must not be empty")
	}
	if c.OIDCClientID == "" {
		return errors.New("OIDCClientID must not be empty")
	}
	// Without openid there is no userinfo; without offline_access the refresh token dies with the user's IdP session.
	scopes := splitScopes(c.OIDCScopes)
	for _, required := range []string{"openid", "offline_access"} {
		if !slices.Contains(scopes, required) {
			return fmt.Errorf("OIDCScopes must include %q", required)
		}
	}

	// OIDCClientSecret may be empty: public clients have no secret.
	if len(c.TokenEncryptionKey) < 32 {
		return errors.New("TokenEncryptionKey must be at least 32 characters; use Regenerate in the System Console")
	}
	if !slices.Contains([]string{connection.ConnectBrowser, connection.ConnectDevice, connection.ConnectBoth}, c.ConnectMethod) {
		return fmt.Errorf("ConnectMethod must be browser, device or both, not %q", c.ConnectMethod)
	}
	return nil
}

// validateSiteURL guards the OAuth redirect URI, which is built from SiteURL and must be absolute.
func validateSiteURL(siteURL string) error {
	u, err := url.Parse(siteURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return fmt.Errorf("the Mattermost Site URL %q is not an absolute http(s) URL; set it under Environment > Web Server", siteURL)
	}
	return nil
}

// runtimeConfig is published as one value, so no caller pairs a configuration with clients built from another one.
type runtimeConfig struct {
	cfg        *Configuration
	openTalk   *opentalk.Client
	oidc       *oidc.Client
	generation uint64
}

func (p *Plugin) getConfiguration() *Configuration {
	if rc := p.runtime.Load(); rc != nil {
		return rc.cfg
	}
	return &Configuration{}
}

func (p *Plugin) OnConfigurationChange() error {
	configuration := new(Configuration)

	if err := p.API.LoadPluginConfiguration(configuration); err != nil {
		return fmt.Errorf("failed to load plugin configuration: %w", err)
	}

	if err := configuration.IsValid(); err != nil {
		return fmt.Errorf("invalid plugin configuration: %w", err)
	}
	siteURL := strings.TrimRight(p.getSiteURL(), "/")
	if err := validateSiteURL(siteURL); err != nil {
		return fmt.Errorf("invalid plugin configuration: %w", err)
	}

	previous := p.runtime.Load()
	changed := previous == nil || *previous.cfg != *configuration
	var generation uint64
	if previous != nil && !changed {
		generation = previous.generation
	} else {
		generation = p.configGeneration.Add(1)
	}
	rc := &runtimeConfig{
		cfg:      configuration,
		openTalk: opentalk.NewClient(configuration.OpenTalkControllerURL),
		oidc: oidc.NewClient(oidc.Config{
			Issuer:       configuration.OIDCAuthority,
			ClientID:     configuration.OIDCClientID,
			ClientSecret: configuration.OIDCClientSecret,
			RedirectURL:  fmt.Sprintf("%s/plugins/%s/oauth/callback", siteURL, pluginID),
			Scopes:       splitScopes(configuration.OIDCScopes),
		}),
		generation: generation,
	}
	p.runtime.Swap(rc)
	if previous != nil && changed {
		p.deviceFlows.CancelAll()
	}

	go p.discoverOIDC(rc.oidc, configuration.ConnectMethod)
	go p.logControllerVersion(rc.openTalk)

	return nil
}

// discoverOIDC surfaces an unreachable or misconfigured IdP at configuration time; requests retry discovery on their own.
func (p *Plugin) discoverOIDC(client *oidc.Client, connectMethod string) {
	ctx := context.Background()
	if err := client.Discover(ctx); err != nil {
		p.API.LogError("[opentalk] OIDC discovery failed; it is retried when a sign-in or token refresh needs it", "err", err.Error())
		return
	}
	// Discovery succeeded above, so this cannot fail.
	if offers, _ := client.OffersDeviceGrant(ctx); !offers && connectMethod != connection.ConnectBrowser {
		p.API.LogError("[opentalk] Connect method offers a device code, but the IdP announces no device_authorization_endpoint")
	}
}

// logControllerVersion is diagnostics only: behaviour never branches on the controller version.
func (p *Plugin) logControllerVersion(ot *opentalk.Client) {
	version, err := ot.ControllerVersion()
	switch {
	case err == nil:
		p.API.LogInfo("[opentalk] controller version", "version", version)
	case opentalk.KindOf(err) == opentalk.KindNotFound:
		p.API.LogInfo("[opentalk] controller version not published (OpenAPI document disabled)")
	default:
		p.API.LogWarn("[opentalk] controller version check failed", "err", err.Error())
	}
}
