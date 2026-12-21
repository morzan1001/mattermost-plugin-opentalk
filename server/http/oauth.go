package http

import (
	"context"
	"fmt"
	nethttp "net/http"

	"github.com/google/uuid"
	"github.com/mattermost/mattermost/server/public/model"
	"golang.org/x/oauth2"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/oidc"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Connections is the users' OpenTalk connections, implemented by connection.Manager.
type Connections interface {
	Load(mmUserID string) (*store.UserInfo, error)
	WithAccessToken(ctx context.Context, mmUserID string, call func(token string) error) error
	CompleteConnect(ctx context.Context, mmUserID string, tok *oauth2.Token, info *oidc.UserInfo) error
}

// Handlers bundles the dependencies that HTTP handlers need.
// Constructed once per ServeHTTP invocation by the Plugin.
type Handlers struct {
	Store         *store.Store
	OIDC          *oidc.Client
	EncryptionKey []byte
	BroadcastFunc func(event string, payload map[string]any, broadcast *model.WebsocketBroadcast)

	Connections   Connections
	OpenTalk      *opentalk.Client
	RoomserverURL string
	Defaults      MeetingDefaults

	BotUserID   string
	FrontendURL string
	CreatePost  func(*model.Post) (*model.Post, error)
	// HostUsernameOf returns the actual MM Username (drives @-mentions).
	HostUsernameOf func(mmUserID string) string
	// HostDisplayNameOf returns the human-readable display name
	// (nickname > first+last > username).
	HostDisplayNameOf func(mmUserID string) string
	// LocaleOf returns the MM locale string for a user. Empty string is
	// treated as English by i18n.T.
	LocaleOf func(mmUserID string) string

	PostGetter  func(postID string) (*model.Post, error)
	PostUpdater func(p *model.Post) error

	ChannelMembersOf func(channelID string) []string

	// IsChannelMember gates access to endpoints that expose channel-private
	// data (join token, dismiss). Returns false on any error so callers fail
	// closed.
	IsChannelMember func(channelID, mmUserID string) bool

	// AcquireChannelLock serialises in-process operations on the same
	// channel; the returned release func must be deferred by the caller.
	AcquireChannelLock func(channelID string) (release func())

	// NotifyMeetingStarted broadcasts the per-channel notification a freshly
	// created (or re-joined) meeting needs: incoming_call + push for DMs,
	// meeting_started for channels. Implemented by the Plugin because the
	// payload needs access to GetUser/GetChannel and the push API.
	NotifyMeetingStarted func(am *store.ActiveMeeting)

	// IsDMChannel returns true if the given channel is a direct or group channel.
	IsDMChannel func(channelID string) bool

	LogWarn func(msg string, args ...any)
}

type MeetingDefaults struct {
	EnableSIP   bool
	WaitingRoom bool
}

// OAuthStart begins the OIDC auth-code flow by issuing a CSRF-state and PKCE
// verifier, persisting both to KV (with 10-min TTL via the OAuthState helper),
// and redirecting the browser to the IdP's authorization endpoint.
func (h *Handlers) OAuthStart(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	locale := h.localeOf(mmUserID)
	if mmUserID == "" {
		pageSignedOut.render(w, locale)
		return
	}
	state := uuid.New().String()
	verifier := oidc.GenerateVerifier()
	authURL, err := h.OIDC.AuthCodeURL(r.Context(), state, verifier)
	if err != nil {
		h.logWarn("OAuthStart: AuthCodeURL", err)
		pageUnavailable.render(w, locale)
		return
	}
	if err := h.Store.SaveOAuthState(state, mmUserID, verifier); err != nil {
		h.logWarn("OAuthStart: SaveOAuthState", err)
		pageNotSaved.render(w, locale)
		return
	}
	nethttp.Redirect(w, r, authURL, nethttp.StatusFound)
}

// OAuthCallback completes the auth-code flow for the Mattermost session that started it.
func (h *Handlers) OAuthCallback(w nethttp.ResponseWriter, r *nethttp.Request) {
	q := r.URL.Query()
	sessionUser := r.Header.Get("Mattermost-User-ID")
	locale := h.localeOf(sessionUser)

	state := q.Get("state")
	if state == "" {
		pageIncomplete.render(w, locale)
		return
	}
	// Consumed before any check, so a refused attempt cannot be replayed.
	st, err := h.Store.ConsumeOAuthState(state)
	if err != nil {
		pageExpired.render(w, locale)
		return
	}
	// The state alone proves only that some user started a flow. Without this check an attacker
	// could send their own authorization link and receive the victim's OpenTalk tokens.
	if sessionUser == "" || sessionUser != st.MattermostUserID {
		h.logWarn("OAuthCallback: completed by another Mattermost session", fmt.Errorf("started by %q, completed by %q", st.MattermostUserID, sessionUser))
		pageOtherAccount.render(w, locale)
		return
	}
	if err = h.OIDC.VerifyResponseIssuer(r.Context(), q.Get("iss")); err != nil {
		h.logWarn("OAuthCallback: issuer check", err)
		pageFor(err).render(w, locale)
		return
	}
	if idpErr := q.Get("error"); idpErr != "" {
		h.logWarn("OAuthCallback: the IdP refused the sign-in", fmt.Errorf("%s: %s", idpErr, q.Get("error_description")))
		if idpErr == "access_denied" {
			pageCancelled.render(w, locale)
		} else {
			pageRejected.render(w, locale)
		}
		return
	}
	code := q.Get("code")
	if code == "" {
		pageIncomplete.render(w, locale)
		return
	}

	tok, info, err := h.OIDC.Exchange(r.Context(), code, st.PKCEVerifier)
	if err != nil {
		h.logWarn("OAuthCallback: code exchange", err)
		pageFor(err).render(w, locale)
		return
	}
	if err = h.Connections.CompleteConnect(r.Context(), st.MattermostUserID, tok, info); err != nil {
		h.logWarn("OAuthCallback: CompleteConnect", err)
		pageFor(err).render(w, locale)
		return
	}
	renderConnected(w, locale, info.Email)
}
