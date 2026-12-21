package opentalk

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fixture returns a response body captured verbatim from a live controller; the file name carries its version.
func fixture(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", name))
	require.NoError(t, err)
	return raw
}

type capturedRequest struct {
	method string
	uri    string
	auth   []string
	ctype  string
	body   []byte
}

// recordingServer answers every request with status and body and records the last request.
func recordingServer(t *testing.T, status int, body []byte) (*httptest.Server, *capturedRequest) {
	t.Helper()
	got := &capturedRequest{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.method = r.Method
		got.uri = r.URL.RequestURI()
		got.auth = r.Header.Values("Authorization")
		got.ctype = r.Header.Get("Content-Type")
		raw, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		got.body = raw
		switch {
		case status >= 400:
			w.Header().Set("Content-Type", textJSON)
		case len(body) > 0:
			w.Header().Set("Content-Type", "application/json")
		}
		w.WriteHeader(status)
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return srv, got
}
