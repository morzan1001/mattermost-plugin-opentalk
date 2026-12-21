package main

import (
	"context"
	"errors"
	"fmt"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
)

type Configuration struct {
	OpenTalkControllerURL string
	OpenTalkFrontendURL   string
	OpenTalkRoomserverURL string

	OIDCAuthority    string
	OIDCClientID     string
	OIDCClientSecret string
	OIDCScopes       string

	TokenEncryptionKey string

	RequireMatchingEmail bool

	DefaultEnableSIP   bool
	DefaultWaitingRoom bool
}

func (c *Configuration) IsValid() error {
	if c.OpenTalkControllerURL == "" {
		return errors.New("OpenTalkControllerURL must not be empty")
	}
	if c.OpenTalkFrontendURL == "" {
		return errors.New("OpenTalkFrontendURL must not be empty")
	}
	if c.OpenTalkRoomserverURL == "" {
		return errors.New("OpenTalkRoomserverURL must not be empty")
	}
	if c.OIDCAuthority == "" {
		return errors.New("OIDCAuthority must not be empty")
	}
	if c.OIDCClientID == "" {
		return errors.New("OIDCClientID must not be empty")
	}

	// OIDCClientSecret may be empty: public clients have no secret.
	if len(c.TokenEncryptionKey) < 32 {
		return errors.New("TokenEncryptionKey must be at least 32 characters (used to derive a 32-byte AES key)")
	}
	return nil
}

// runtimeConfig is published as one value, so no caller pairs a configuration with clients built from another one.
type runtimeConfig struct {
	cfg      *Configuration
	openTalk *opentalk.Client
	oidc     *oidc.Client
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

	rc := &runtimeConfig{
		cfg:      configuration,
		openTalk: opentalk.NewClient(configuration.OpenTalkControllerURL),
		oidc: oidc.NewClient(oidc.Config{
			Issuer:       configuration.OIDCAuthority,
			ClientID:     configuration.OIDCClientID,
			ClientSecret: configuration.OIDCClientSecret,
			RedirectURL:  fmt.Sprintf("%s/plugins/%s/oauth/callback", p.getSiteURL(), pluginID),
			Scopes:       splitScopes(configuration.OIDCScopes),
		}),
	}
	p.runtime.Store(rc)

	go p.discoverOIDC(rc.oidc)
	go p.logControllerVersion(rc.openTalk)

	return nil
}

// discoverOIDC surfaces an unreachable or misconfigured IdP at configuration time; requests retry discovery on their own.
func (p *Plugin) discoverOIDC(client *oidc.Client) {
	if err := client.Discover(context.Background()); err != nil {
		p.API.LogError("[opentalk] OIDC discovery failed; it is retried when a sign-in or token refresh needs it", "err", err.Error())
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
