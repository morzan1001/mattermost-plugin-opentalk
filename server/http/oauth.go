package http

import (
	"context"
	"fmt"
	nethttp "net/http"

	"github.com/google/uuid"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Connections is the users' OpenTalk connections, implemented by connection.Manager.
type Connections interface {
	Load(mmUserID string) (*store.UserInfo, error)
	CompleteConnect(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error
	StartDeviceConnect(ctx context.Context, mmUserID string, notify func(connection.DeviceOutcome)) (*store.DeviceFlow, error)
	PendingDeviceConnect(mmUserID string) (*store.DeviceFlow, error)
	CancelDeviceConnect(mmUserID string) error
}

// Handlers bundles the dependencies that HTTP handlers need.
// Constructed once per ServeHTTP invocation by the Plugin.
type Handlers struct {
	Store *store.Store
	OIDC  *oidc.Client

	Connections Connections
	Meetings    Meetings
	// OAuthStartURL is the absolute URL of the plugin's OAuth start route for the retry link on result pages.
	OAuthStartURL string
	// ConnectMethod is the ConnectMethod setting: browser, device or both.
	ConnectMethod string

	// LocaleOf returns the MM locale string for a user. Empty string is
	// treated as English by i18n.T.
	LocaleOf func(mmUserID string) string

	LogWarn func(msg string, args ...any)
}

// OAuthStart begins the OIDC auth-code flow by issuing a CSRF-state and PKCE
// verifier, persisting both to KV (with 10-min TTL via the OAuthState helper),
// and redirecting the browser to the IdP's authorization endpoint.
func (h *Handlers) OAuthStart(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	locale := h.LocaleOf(mmUserID)
	if mmUserID == "" {
		pageSignedOut.render(w, locale, h.OAuthStartURL)
		return
	}
	state := uuid.New().String()
	verifier := oidc.GenerateVerifier()
	authURL, err := h.OIDC.AuthCodeURL(r.Context(), state, verifier)
	if err != nil {
		h.logWarn("OAuthStart: AuthCodeURL", err)
		pageUnavailable.render(w, locale, h.OAuthStartURL)
		return
	}
	if err := h.Store.SaveOAuthState(state, mmUserID, verifier); err != nil {
		h.logWarn("OAuthStart: SaveOAuthState", err)
		pageNotSaved.render(w, locale, h.OAuthStartURL)
		return
	}
	nethttp.Redirect(w, r, authURL, nethttp.StatusFound)
}

// OAuthCallback completes the auth-code flow for the Mattermost session that started it.
func (h *Handlers) OAuthCallback(w nethttp.ResponseWriter, r *nethttp.Request) {
	q := r.URL.Query()
	sessionUser := r.Header.Get("Mattermost-User-ID")
	locale := h.LocaleOf(sessionUser)

	state := q.Get("state")
	if state == "" {
		pageIncomplete.render(w, locale, h.OAuthStartURL)
		return
	}
	// Consumed before any check, so a refused attempt cannot be replayed.
	st, err := h.Store.ConsumeOAuthState(state)
	if err != nil {
		pageExpired.render(w, locale, h.OAuthStartURL)
		return
	}
	// The state alone proves only that some user started a flow. Without this check an attacker
	// could send their own authorization link and receive the victim's OpenTalk tokens.
	if sessionUser == "" || sessionUser != st.MattermostUserID {
		h.logWarn("OAuthCallback: completed by another Mattermost session", fmt.Errorf("started by %q, completed by %q", st.MattermostUserID, sessionUser))
		pageOtherAccount.render(w, locale, h.OAuthStartURL)
		return
	}
	if err = h.OIDC.VerifyResponseIssuer(r.Context(), q.Get("iss")); err != nil {
		h.logWarn("OAuthCallback: issuer check", err)
		pageFor(err).render(w, locale, h.OAuthStartURL)
		return
	}
	if idpErr := q.Get("error"); idpErr != "" {
		h.logWarn("OAuthCallback: the IdP refused the sign-in", fmt.Errorf("%s: %s", idpErr, q.Get("error_description")))
		if idpErr == "access_denied" {
			pageCancelled.render(w, locale, h.OAuthStartURL)
		} else {
			pageRejected.render(w, locale, h.OAuthStartURL)
		}
		return
	}
	code := q.Get("code")
	if code == "" {
		pageIncomplete.render(w, locale, h.OAuthStartURL)
		return
	}

	tok, info, err := h.OIDC.Exchange(r.Context(), code, st.PKCEVerifier)
	if err != nil {
		h.logWarn("OAuthCallback: code exchange", err)
		pageFor(err).render(w, locale, h.OAuthStartURL)
		return
	}
	if err = h.Connections.CompleteConnect(r.Context(), st.MattermostUserID, tok, info); err != nil {
		h.logWarn("OAuthCallback: CompleteConnect", err)
		pageFor(err).render(w, locale, h.OAuthStartURL)
		return
	}
	renderConnected(w, locale, info.Email)
}
