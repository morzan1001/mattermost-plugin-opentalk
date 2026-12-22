package command

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

func TestConnect_HappyPath_ContainsOAuthStartURL(t *testing.T) {
	api := &plugintest.API{}
	// KVGet returns nil → store.ErrNotFound → not connected yet.
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)

	h := newHandler(api)
	resp, appErr := h.Execute(mkArgs("u1", "/opentalk connect"))

	assert.Nil(t, appErr)
	assert.NotNil(t, resp)
	assert.Contains(t, resp.Text, "/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start")
	assert.Contains(t, resp.Text, "http://localhost:8065")
}

func TestConnect_EN_ContainsEnglishText(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)

	h := newHandler(api)
	h.LocaleOf = func(string) string { return "en" }

	resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))
	assert.Contains(t, resp.Text, "Click here to connect")
}

func TestConnect_DE_ContainsGermanText(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)

	h := newHandler(api)
	h.LocaleOf = func(string) string { return "de" }

	resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))
	assert.Contains(t, resp.Text, "Klicke hier")
}

func TestConnect_OffersTheLinkOverAnUnusableConnection(t *testing.T) {
	api := &plugintest.API{}
	stale := encryptedUserInfo(t, &store.UserInfo{MattermostUserID: "u1"})
	api.On("KVGet", store.UserInfoKey("u1")).Return(stale, nil)
	// Encrypted under another key, so Load removes it.
	api.On("KVCompareAndDelete", store.UserInfoKey("u1"), mock.Anything).Return(true, (*model.AppError)(nil))
	api.On("LogInfo", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return()
	api.On("PublishWebSocketEvent", "user_connected_state", mock.Anything, mock.Anything).Return()

	h := newHandler(api)
	h.Connections.(*connection.Manager).EncryptionKey = []byte("a-regenerated-key-a-regenerated-key")
	resp, _ := h.Execute(mkArgs("u1", "/opentalk connect"))

	assert.Contains(t, resp.Text, "Click here to connect")
	assert.Contains(t, resp.Text, "/oauth/start")
	api.AssertExpectations(t)
}

func TestConnect_EmptySiteURL(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)

	h := newHandler(api)
	h.SiteURL = ""

	resp, appErr := h.Execute(mkArgs("u1", "/opentalk connect"))
	assert.Nil(t, appErr)
	assert.NotNil(t, resp)
	// URL fragment is still present even with empty SiteURL.
	assert.Contains(t, resp.Text, "/plugins/")
	assert.Contains(t, resp.Text, "/oauth/start")
}
