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

func (p *Plugin) getConfiguration() *Configuration {
	p.configurationLock.RLock()
	defer p.configurationLock.RUnlock()
	if p.configuration == nil {
		return &Configuration{}
	}
	return p.configuration
}

// setConfigurationAndClient publishes the new configuration and the matching
// OpenTalk client under a single lock acquisition so concurrent readers never
// observe a (new config, old client) or (old config, new client) pair.
func (p *Plugin) setConfigurationAndClient(configuration *Configuration, ot *opentalk.Client) {
	p.configurationLock.Lock()
	defer p.configurationLock.Unlock()
	p.configuration = configuration
	p.otClient = ot
}

func (p *Plugin) OnConfigurationChange() error {
	configuration := new(Configuration)

	if err := p.API.LoadPluginConfiguration(configuration); err != nil {
		return fmt.Errorf("failed to load plugin configuration: %w", err)
	}

	if err := configuration.IsValid(); err != nil {
		return fmt.Errorf("invalid plugin configuration: %w", err)
	}

	redirectURL := fmt.Sprintf("%s/plugins/%s/oauth/callback", p.getSiteURL(), pluginID)
	client, err := oidc.NewClient(context.Background(), oidc.Config{
		Issuer:       configuration.OIDCAuthority,
		ClientID:     configuration.OIDCClientID,
		ClientSecret: configuration.OIDCClientSecret,
		RedirectURL:  redirectURL,
		Scopes:       splitScopes(configuration.OIDCScopes),
	})
	if err != nil {
		return fmt.Errorf("oidc client init: %w", err)
	}

	// Publish config, OpenTalk client, and OIDC client only after all of them
	// succeed, so an OIDC failure leaves the prior working state untouched
	// instead of a half-applied (new config, stale/nil oidc) mix.
	ot := opentalk.NewClient(configuration.OpenTalkControllerURL)
	p.setConfigurationAndClient(configuration, ot)
	p.setOIDCClient(client)

	go p.logControllerVersion(ot)

	return nil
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
