package http

import (
	"html"
	nethttp "net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
)

const testOAuthStartURL = "http://localhost:8065/plugins/com.github.morzan1001.mattermost-plugin-opentalk/oauth/start"

func renderPage(t *testing.T, page connectPage, locale string) *httptest.ResponseRecorder {
	t.Helper()
	h := testHandlers(&Handlers{})
	rr := httptest.NewRecorder()
	page.render(rr, locale, h.OAuthStartURL)
	return rr
}

func TestConnectPage_FailurePagesOfferRetryAndClose(t *testing.T) {
	pages := map[string]connectPage{
		"signed out":        pageSignedOut,
		"incomplete":        pageIncomplete,
		"expired":           pageExpired,
		"other account":     pageOtherAccount,
		"cancelled":         pageCancelled,
		"identity mismatch": pageIdentityMismatch,
		"rejected":          pageRejected,
		"unavailable":       pageUnavailable,
		"not configured":    pageNotConfigured,
		"not saved":         pageNotSaved,
	}
	for name, page := range pages {
		t.Run(name, func(t *testing.T) {
			rr := renderPage(t, page, "en")

			body := rr.Body.String()
			assert.Equal(t, page.status, rr.Code)
			assert.Equal(t, "text/html; charset=utf-8", rr.Header().Get("Content-Type"))
			assert.Equal(t, "no-store", rr.Header().Get("Cache-Control"))
			assert.Contains(t, body, `<html lang="en">`)
			assert.Contains(t, body, `<meta name="viewport" content="width=device-width, initial-scale=1">`)
			assert.Contains(t, body, `<meta name="color-scheme" content="light dark">`)
			assert.Contains(t, body, "@media (prefers-color-scheme: dark)")
			assert.Contains(t, body, "<main>")
			assert.Contains(t, body, "</main>")
			assert.Contains(t, body, `<p class="message" role="status" aria-live="polite">`)
			assert.Contains(t, body, `href="`+testOAuthStartURL+`"`)
			assert.Contains(t, body, ">Try again</a>")
			assert.Contains(t, body, `id="close-button">Close</button>`)
			assert.Contains(t, body, `document.getElementById('close-button')`)
			assert.Contains(t, body, "window.close()")
			assert.Contains(t, body, `<code>/opentalk connect</code>`)
			assert.Contains(t, body, html.EscapeString(i18n.T("en", page.message)))
			assert.NotContains(t, body, "setTimeout", "the result page must not close itself on a timer")
		})
	}
}

func TestConnectPage_GermanLabelsAndStructure(t *testing.T) {
	rr := renderPage(t, pageExpired, "de")

	body := rr.Body.String()
	assert.Equal(t, nethttp.StatusBadRequest, rr.Code)
	assert.Contains(t, body, `<html lang="de">`)
	assert.Contains(t, body, "<h1>Verbindung mit OpenTalk fehlgeschlagen</h1>")
	assert.Contains(t, body, ">Erneut versuchen</a>")
	assert.Contains(t, body, `id="close-button">Schließen</button>`)
	assert.Contains(t, body, "Alternativ kannst du in Mattermost <code>/opentalk connect</code> ausführen.")
	assert.Contains(t, body, "Gehe zurück zu Mattermost und klicke erneut auf Verbinden.")
	assert.NotContains(t, body, "setTimeout")
}

func TestConnectPage_ConnectedShowsCloseWithoutRetry(t *testing.T) {
	rr := httptest.NewRecorder()
	renderConnected(rr, "en", "alice@example.com")

	body := rr.Body.String()
	assert.Equal(t, nethttp.StatusOK, rr.Code)
	assert.Contains(t, body, "<h1>Connected to OpenTalk</h1>")
	assert.Contains(t, body, `<p class="message" role="status" aria-live="polite">Signed in as alice@example.com. You can close this window now.</p>`)
	assert.Contains(t, body, `id="close-button">Close</button>`)
	assert.NotContains(t, body, testOAuthStartURL)
	assert.NotContains(t, body, "Try again")
	assert.NotContains(t, body, "/opentalk connect")
	assert.NotContains(t, body, "setTimeout")
}

func TestConnectPage_ConnectedEscapesTheEmail(t *testing.T) {
	rr := httptest.NewRecorder()
	renderConnected(rr, "en", `<script>alert(1)</script>@example.com`)

	body := rr.Body.String()
	assert.NotContains(t, body, "<script>alert(1)</script>")
	assert.Contains(t, body, "&lt;script&gt;alert(1)&lt;/script&gt;@example.com")
}

func TestNotConfigured_OAuthRouteRendersPageWithRetryLink(t *testing.T) {
	rr := httptest.NewRecorder()
	NotConfigured(rr, httptest.NewRequest(nethttp.MethodGet, "/oauth/start", nil), "en", testOAuthStartURL)

	assert.Equal(t, nethttp.StatusServiceUnavailable, rr.Code)
	assert.Equal(t, "text/html; charset=utf-8", rr.Header().Get("Content-Type"))
	assert.Contains(t, rr.Body.String(), "The OpenTalk plugin is not set up yet.")
	assert.Contains(t, rr.Body.String(), `href="`+testOAuthStartURL+`"`)
}
