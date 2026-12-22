package opentalk

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestControllerVersion_ReadsOpenAPIInfo(t *testing.T) {
	srv, got := recordingServer(t, http.StatusOK, []byte(`{"openapi":"3.1.0","info":{"title":"OpenTalk Controller Frontend API",
		"description":"Specifies the endpoints and structure of the OpenTalk Controller Frontend API",
		"contact":{"name":"OpenTalk Team","email":"mail@opentalk.eu"},
		"license":{"name":"EUPL-1.2","identifier":"EUPL-1.2"},"version":"0.35.6"},"paths":{}}`))

	version, err := NewClient(srv.URL).ControllerVersion()
	require.NoError(t, err)
	assert.Equal(t, "0.35.6", version)
	assert.Equal(t, "/v1/openapi.json", got.uri)
	assert.Empty(t, got.auth, "the OpenAPI document is public")
}

func TestControllerVersion_DisabledDocument(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusNotFound, nil)

	_, err := NewClient(srv.URL).ControllerVersion()
	assert.Equal(t, KindNotFound, KindOf(err))
}

func TestControllerVersion_RejectsDocumentWithoutVersion(t *testing.T) {
	srv, _ := recordingServer(t, http.StatusOK, []byte(`{"openapi":"3.1.0","info":{}}`))

	_, err := NewClient(srv.URL).ControllerVersion()
	require.ErrorIs(t, err, ErrUnexpectedResponse)
}
