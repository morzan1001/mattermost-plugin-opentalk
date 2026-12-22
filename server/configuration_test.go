package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func validConfiguration() *Configuration {
	return &Configuration{
		OpenTalkControllerURL: "https://controller.example",
		OpenTalkFrontendURL:   "https://opentalk.example",
		OIDCAuthority:         "https://keycloak.example/realms/opentalk",
		OIDCClientID:          "mattermost-plugin-opentalk",
		OIDCClientSecret:      "secret",
		OIDCScopes:            "openid email profile offline_access",
		TokenEncryptionKey:    "a-32-byte-encryption-key-padded!",
		ConnectMethod:         "browser",
		RequireMatchingEmail:  true,
	}
}

func TestConfiguration_IsValid(t *testing.T) {
	cases := []struct {
		name   string
		change func(c *Configuration)
		want   string
	}{
		{"empty controller URL", func(c *Configuration) { c.OpenTalkControllerURL = "" }, "OpenTalkControllerURL"},
		{"empty frontend URL", func(c *Configuration) { c.OpenTalkFrontendURL = "" }, "OpenTalkFrontendURL"},
		{"relative signaling override", func(c *Configuration) { c.SignalingURLOverride = "/signaling" }, "SignalingURLOverride"},
		{"signaling override of another scheme", func(c *Configuration) { c.SignalingURLOverride = "ftp://opentalk.example" }, "SignalingURLOverride"},
		{"empty OIDC authority", func(c *Configuration) { c.OIDCAuthority = "" }, "OIDCAuthority"},
		{"empty client ID", func(c *Configuration) { c.OIDCClientID = "" }, "OIDCClientID"},
		{"no openid scope", func(c *Configuration) { c.OIDCScopes = "email profile offline_access" }, `"openid"`},
		{"no offline_access scope", func(c *Configuration) { c.OIDCScopes = "openid email profile" }, `"offline_access"`},
		{"cleared encryption key", func(c *Configuration) { c.TokenEncryptionKey = "" }, "Regenerate"},
		{"short encryption key", func(c *Configuration) { c.TokenEncryptionKey = "tooshort" }, "TokenEncryptionKey"},
		{"unknown connect method", func(c *Configuration) { c.ConnectMethod = "carrier-pigeon" }, "ConnectMethod"},
		{"empty connect method", func(c *Configuration) { c.ConnectMethod = "" }, "ConnectMethod"},
	}
	for _, tc := range cases {
		t.Run("rejects "+tc.name, func(t *testing.T) {
			c := validConfiguration()
			tc.change(c)
			err := c.IsValid()
			require.Error(t, err)
			assert.Contains(t, err.Error(), tc.want)
		})
	}

	t.Run("accepts complete config", func(t *testing.T) {
		assert.NoError(t, validConfiguration().IsValid())
	})

	t.Run("accepts every connect method", func(t *testing.T) {
		for _, method := range []string{"browser", "device", "both"} {
			c := validConfiguration()
			c.ConnectMethod = method
			assert.NoError(t, c.IsValid(), method)
		}
	})

	t.Run("accepts a signaling override", func(t *testing.T) {
		for _, override := range []string{"https://opentalk.example", "wss://opentalk.example/signaling/"} {
			c := validConfiguration()
			c.SignalingURLOverride = override
			assert.NoError(t, c.IsValid(), override)
		}
	})

	t.Run("accepts empty client secret for public clients", func(t *testing.T) {
		c := validConfiguration()
		c.OIDCClientSecret = ""
		assert.NoError(t, c.IsValid())
	})
}

func TestValidateSiteURL(t *testing.T) {
	for _, ok := range []string{"https://chat.example.com", "http://localhost:8065", "https://example.com/mattermost"} {
		assert.NoError(t, validateSiteURL(ok), ok)
	}
	for _, bad := range []string{"", "chat.example.com", "/mattermost", "ftp://chat.example.com"} {
		err := validateSiteURL(bad)
		require.Error(t, err, bad)
		assert.Contains(t, err.Error(), "Site URL")
	}
}

func TestPlugin_OnConfigurationChange(t *testing.T) {
	siteURL := "http://localhost:8065"
	mmConfig := &model.Config{}
	mmConfig.ServiceSettings.SiteURL = &siteURL

	var oidcSrv *httptest.Server
	oidcSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/.well-known/openid-configuration" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                oidcSrv.URL,
				"authorization_endpoint":                oidcSrv.URL + "/auth",
				"token_endpoint":                        oidcSrv.URL + "/token",
				"userinfo_endpoint":                     oidcSrv.URL + "/userinfo",
				"jwks_uri":                              oidcSrv.URL + "/jwks",
				"id_token_signing_alg_values_supported": []string{"RS256"},
			})
			return
		}
	}))
	defer oidcSrv.Close()

	t.Run("rejects invalid configuration", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
			Return(func(dest any) error {
				cfg := dest.(*Configuration)
				cfg.OpenTalkControllerURL = "" // invalid
				return nil
			})

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnConfigurationChange()
		assert.Error(t, err)
	})

	t.Run("stores valid configuration, initializes oidc client and logs the controller version", func(t *testing.T) {
		ctlSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/openapi.json" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"openapi":"3.1.0","info":{"title":"OpenTalk Controller Frontend API","version":"0.35.6"}}`))
		}))
		defer ctlSrv.Close()

		api := &plugintest.API{}
		api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
			Return(func(dest any) error {
				cfg := dest.(*Configuration)
				cfg.OpenTalkControllerURL = ctlSrv.URL
				cfg.OpenTalkFrontendURL = "https://opentalk.example"
				cfg.OIDCAuthority = oidcSrv.URL
				cfg.OIDCClientID = "mattermost-plugin-opentalk"
				cfg.OIDCClientSecret = "secret"
				cfg.OIDCScopes = "openid email profile offline_access"
				cfg.TokenEncryptionKey = "a-32-byte-encryption-key-padded!"
				cfg.ConnectMethod = "browser"
				return nil
			})
		api.On("GetConfig").Return(mmConfig)
		versionLogged := make(chan struct{})
		api.On("LogInfo", "[opentalk] controller version", "version", "0.35.6").
			Run(func(mock.Arguments) { close(versionLogged) }).Return()

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnConfigurationChange()
		assert.NoError(t, err)
		assert.Equal(t, ctlSrv.URL, p.getConfiguration().OpenTalkControllerURL)
		rc := p.runtime.Load()
		require.NotNil(t, rc)
		// Serialises with the background discovery, so it cannot log after the test.
		require.NoError(t, rc.oidc.Discover(context.Background()))
		select {
		case <-versionLogged:
		case <-time.After(5 * time.Second):
			t.Fatal("controller version was not logged")
		}
	})

	t.Run("publishes the configuration while the IdP is unreachable", func(t *testing.T) {
		down := httptest.NewServer(http.NotFoundHandler())
		down.Close()

		api := &plugintest.API{}
		api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
			Return(func(dest any) error {
				cfg := dest.(*Configuration)
				cfg.OpenTalkControllerURL = down.URL
				cfg.OpenTalkFrontendURL = "https://opentalk.example"
				cfg.OIDCAuthority = down.URL
				cfg.OIDCClientID = "mattermost-plugin-opentalk"
				cfg.OIDCScopes = "openid email profile offline_access"
				cfg.TokenEncryptionKey = "a-32-byte-encryption-key-padded!"
				cfg.ConnectMethod = "browser"
				return nil
			})
		api.On("GetConfig").Return(mmConfig)
		discoveryLogged := make(chan struct{})
		api.On("LogError", mock.MatchedBy(func(msg string) bool { return strings.Contains(msg, "OIDC discovery failed") }),
			"err", mock.Anything).Run(func(mock.Arguments) { close(discoveryLogged) }).Return()
		api.On("LogWarn", "[opentalk] controller version check failed", "err", mock.Anything).Return().Maybe()

		p := &Plugin{}
		p.SetAPI(api)

		require.NoError(t, p.OnConfigurationChange())
		require.NotNil(t, p.runtime.Load(), "requests must retry discovery instead of answering 503")
		select {
		case <-discoveryLogged:
		case <-time.After(5 * time.Second):
			t.Fatal("discovery failure was not logged")
		}
	})

	t.Run("rejects a relative Site URL, which would make a relative redirect URI", func(t *testing.T) {
		relative := "/mattermost"
		noSiteURL := &model.Config{}
		noSiteURL.ServiceSettings.SiteURL = &relative
		api := &plugintest.API{}
		api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
			Return(func(dest any) error {
				*dest.(*Configuration) = *validConfiguration()
				return nil
			})
		api.On("GetConfig").Return(noSiteURL)

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnConfigurationChange()
		require.Error(t, err)
		assert.Contains(t, err.Error(), "Site URL")
		assert.Nil(t, p.runtime.Load())
	})

	t.Run("propagates LoadPluginConfiguration error", func(t *testing.T) {
		api := &plugintest.API{}
		api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
			Return(errors.New("load failed"))

		p := &Plugin{}
		p.SetAPI(api)

		err := p.OnConfigurationChange()
		assert.Error(t, err)
		assert.Contains(t, err.Error(), "load failed")
	})
}

func TestPlugin_OnConfigurationChange_CancelsPendingDeviceCodes(t *testing.T) {
	var idp *httptest.Server
	idp = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"issuer":                                idp.URL,
				"authorization_endpoint":                idp.URL + "/auth",
				"token_endpoint":                        idp.URL + "/token",
				"jwks_uri":                              idp.URL + "/jwks",
				"device_authorization_endpoint":         idp.URL + "/device",
				"id_token_signing_alg_values_supported": []string{"RS256"},
			})
		case "/device":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"device_code": "dc", "user_code": "WDJB-MJHT", "verification_uri": idp.URL + "/verify", "expires_in": 60, "interval": 1,
			})
		case "/token":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"authorization_pending"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer idp.Close()

	siteURL := "http://localhost:8065"
	mmConfig := &model.Config{}
	mmConfig.ServiceSettings.SiteURL = &siteURL
	current := validConfiguration()
	current.OpenTalkControllerURL = idp.URL
	current.OIDCAuthority = idp.URL
	current.ConnectMethod = connection.ConnectDevice

	api := &plugintest.API{}
	api.On("LoadPluginConfiguration", mock.AnythingOfType("*main.Configuration")).
		Return(func(dest any) error {
			*dest.(*Configuration) = *current
			return nil
		})
	api.On("GetConfig").Return(mmConfig)
	versionChecked := make(chan struct{}, 1)
	api.On("LogInfo", "[opentalk] controller version not published (OpenAPI document disabled)").
		Run(func(mock.Arguments) { versionChecked <- struct{}{} }).Return()
	api.On("LogInfo", "[opentalk] device connect started", "user", "u1").Return()
	api.On("KVSetWithOptions", mock.Anything, mock.Anything, mock.Anything).Return(true, nil)
	api.On("KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything).Return(nil)
	api.On("KVGet", mock.Anything).Return(nil, nil)
	api.On("KVCompareAndDelete", mock.Anything, mock.Anything).Return(true, nil)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return()

	p := &Plugin{store: store.New(api), deviceFlows: connection.NewDeviceFlows()}
	p.SetAPI(api)
	defer p.deviceFlows.Stop()
	// Waits for the background checks of the new configuration, so none of them logs after the test.
	reload := func() {
		require.NoError(t, p.OnConfigurationChange())
		require.NoError(t, p.runtime.Load().oidc.Discover(context.Background()))
		<-versionChecked
	}
	reload()
	ended := make(chan connection.DeviceOutcome, 1)
	_, err := p.connections(p.runtime.Load()).StartDeviceConnect(context.Background(), "u1", func(o connection.DeviceOutcome) { ended <- o })
	require.NoError(t, err)

	reload()
	select {
	case o := <-ended:
		t.Fatalf("a change of other Mattermost settings ended the device connect: %v", o.Status)
	case <-time.After(300 * time.Millisecond):
	}

	current.TokenEncryptionKey = "another-32-byte-encryption-key-!"
	reload()
	select {
	case o := <-ended:
		assert.Equal(t, connection.DeviceCancelled, o.Status)
	case <-time.After(5 * time.Second):
		t.Fatal("the device connect went on with the old settings")
	}
}
