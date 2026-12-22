package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest/mock"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var meEncKey = []byte("0123456789abcdef0123456789abcdef")

const (
	testIssuer   = "https://keycloak.example/realms/opentalk"
	testClientID = "mattermost-plugin-opentalk"
)

func meHandlers(api *plugintest.API) *Handlers {
	s := store.New(api)
	return testHandlers(&Handlers{
		Store: s,
		Connections: &connection.Manager{
			API: api, Store: s, EncryptionKey: meEncKey,
			OIDC: oidc.NewClient(oidc.Config{Issuer: testIssuer, ClientID: testClientID}),
		},
		ConnectMethod: connection.ConnectBoth,
	})
}

// encryptedUserInfoForMe stores info as a connection issued by the test IdP.
func encryptedUserInfoForMe(t *testing.T, info *store.UserInfo) []byte {
	t.Helper()
	if info.Issuer == "" {
		info.Issuer, info.ClientID = testIssuer, testClientID
	}
	raw, err := json.Marshal(info)
	require.NoError(t, err)
	enc, err := crypto.Encrypt(meEncKey, raw, []byte(store.UserInfoKey(info.MattermostUserID)))
	require.NoError(t, err)
	return enc
}

func TestMe_ReportsConnected(t *testing.T) {
	api := &plugintest.API{}
	enc := encryptedUserInfoForMe(t, &store.UserInfo{
		MattermostUserID: "u1",
		OpenTalkEmail:    "alice@example.com",
		OpenTalkSub:      "kc-sub-1",
		AccessToken:      "x",
		RefreshToken:     "y",
		AccessExpiry:     time.Now().Add(time.Hour),
	})
	api.On("KVGet", mock.AnythingOfType("string")).Return(enc, nil)

	h := meHandlers(api)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Mattermost-User-ID", "u1")
	rr := httptest.NewRecorder()
	h.Me(rr, req)

	require.Equal(t, http.StatusOK, rr.Code)
	var resp meResponse
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&resp))
	assert.True(t, resp.Connected)
	assert.Equal(t, "alice@example.com", resp.Email)
	assert.Equal(t, "kc-sub-1", resp.Sub)
	assert.NotContains(t, rr.Body.String(), "ringtone")
}

func TestMe_ReportsDisconnectedWhenNoUserInfo(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", mock.AnythingOfType("string")).Return([]byte(nil), nil)

	h := meHandlers(api)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Mattermost-User-ID", "u-absent")
	rr := httptest.NewRecorder()
	h.Me(rr, req)

	require.Equal(t, http.StatusOK, rr.Code)
	var resp meResponse
	require.NoError(t, json.NewDecoder(rr.Body).Decode(&resp))
	assert.False(t, resp.Connected)
	assert.Empty(t, resp.Email)
	assert.Equal(t, "both", resp.ConnectMethod, "the webapp offers the connect UI the administrator chose")
}

func TestMe_DropsAConnectionOfAnotherIdP(t *testing.T) {
	api := &plugintest.API{}
	enc := encryptedUserInfoForMe(t, &store.UserInfo{
		MattermostUserID: "u1", Issuer: "https://old-keycloak.example/realms/opentalk", ClientID: testClientID,
	})
	api.On("KVGet", store.UserInfoKey("u1")).Return(enc, nil)
	api.On("KVCompareAndDelete", store.UserInfoKey("u1"), enc).Return(true, (*model.AppError)(nil))
	api.On("LogInfo", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return()
	api.On("PublishWebSocketEvent", "user_connected_state", map[string]any{"mm_user_id": "u1", "connected": false},
		&model.WebsocketBroadcast{UserId: "u1"}).Return()

	h := meHandlers(api)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Mattermost-User-ID", "u1")
	rr := httptest.NewRecorder()
	h.Me(rr, req)

	require.Equal(t, http.StatusOK, rr.Code)
	assert.JSONEq(t, `{"connected":false,"connect_method":"both"}`, rr.Body.String())
	api.AssertExpectations(t)
}

func TestMe_StoreFailureIsACode(t *testing.T) {
	api := &plugintest.API{}
	api.On("KVGet", store.UserInfoKey("u1")).Return([]byte(nil), &model.AppError{Message: "pq: connection to db-7.corp refused"})

	h := meHandlers(api)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Mattermost-User-ID", "u1")
	rr := httptest.NewRecorder()
	h.Me(rr, req)

	assert.Equal(t, http.StatusInternalServerError, rr.Code)
	assert.JSONEq(t, `{"error":"internal_error"}`, rr.Body.String())
}

func TestMe_RejectsMissingUserHeader(t *testing.T) {
	h := testHandlers(&Handlers{})
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	rr := httptest.NewRecorder()
	h.Me(rr, req)
	assert.Equal(t, http.StatusUnauthorized, rr.Code)
}
