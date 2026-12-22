// Package meeting runs the lifecycle of the meetings the plugin creates in OpenTalk: create, join,
// decline, heartbeat and end. The HTTP API, the slash command and the reaper all go through it.
package meeting

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/mattermost/mattermost/server/public/pluginapi/cluster"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var (
	// ErrNoMeeting means the channel has no active meeting, or not the one asked for.
	ErrNoMeeting = errors.New("no such active meeting")
	ErrNotHost   = errors.New("only the host can end the meeting")
	ErrForbidden = errors.New("not allowed in this channel")
	// ErrEventNotDeleted means the meeting ended in Mattermost, but OpenTalk could not be told, so
	// whoever is in the OpenTalk room stays there.
	ErrEventNotDeleted = errors.New("the meeting ended, but its OpenTalk event could not be deleted")

	errContention = errors.New("the meeting record kept changing")
)

const (
	// casAttempts bounds the retries of a compare-and-set that lost against a concurrent write.
	casAttempts = 5
	// ringDuration is how long the webapp rings before it declines on its own; a re-ring waits for it to end.
	ringDuration = 30 * time.Second
)

// Connections is the users' OpenTalk connections, implemented by connection.Manager.
type Connections interface {
	WithAccessToken(ctx context.Context, mmUserID string, call func(token string) error) error
}

type Service struct {
	API           plugin.API
	Store         *store.Store
	EncryptionKey []byte
	OpenTalk      *opentalk.Client
	Connections   Connections
	BotUserID     string
	FrontendURL   string
	// SignalingURLOverride replaces the roomserver address from /start as the browsers' signaling base.
	SignalingURLOverride string
	// WaitingRoom holds guests in the waiting room until a moderator admits them.
	WaitingRoom bool
	// ShowDialInDetails puts the event's call-in number, ID and PIN on the card and into /opentalk dial-in.
	ShowDialInDetails bool
}

// Started is a created meeting. WebSocketURL is where the host's client connects, when the host was started too.
type Started struct {
	Meeting      *store.ActiveMeeting
	WebSocketURL string
}

// Create starts a meeting hosted by hostID, and the host too when a device secret is given. A
// running meeting of the channel comes back with store.ErrMeetingAlreadyActive.
func (s *Service) Create(ctx context.Context, channelID, hostID, deviceSecret string) (*Started, error) {
	if !s.isMember(channelID, hostID) {
		return nil, ErrForbidden
	}
	ch, appErr := s.API.GetChannel(channelID)
	if appErr != nil {
		return nil, fmt.Errorf("load channel: %w", appErr)
	}
	// The bot posts the card for the host, so the host must be allowed to post here.
	if ch.DeleteAt != 0 || !s.API.HasPermissionToChannel(hostID, channelID, model.PermissionCreatePost) {
		return nil, ErrForbidden
	}
	host, appErr := s.API.GetUser(hostID)
	if appErr != nil {
		return nil, fmt.Errorf("load host: %w", appErr)
	}

	// Cluster-wide, so that two nodes never both create an OpenTalk event for one channel.
	lock, err := cluster.NewMutex(s.API, "create_meeting_"+channelID)
	if err != nil {
		return nil, err
	}
	if err = lock.LockWithContext(ctx); err != nil {
		return nil, fmt.Errorf("wait for a concurrent meeting create: %w", err)
	}
	defer lock.Unlock()

	existing, raw, err := s.Store.LoadActiveMeetingRaw(s.EncryptionKey, channelID)
	switch {
	case err == nil:
		if hostID == existing.HostUserID {
			s.ringAgain(ch, host, existing, raw)
		}
		return &Started{Meeting: existing}, store.ErrMeetingAlreadyActive
	case errors.Is(err, store.ErrUndecryptable):
		// Written under an earlier encryption key: nothing can join, end or replace it any more.
		if _, err = s.Store.DeleteActiveMeetingCAS(channelID, raw); err != nil {
			return nil, err
		}
	case !errors.Is(err, store.ErrNotFound):
		return nil, err
	}

	// A ring is a direct invitation to the one person called, so a DM callee never waits for admission.
	guestAccess := opentalk.GuestAccessDirectAccess
	if s.WaitingRoom && ch.Type != model.ChannelTypeDirect {
		guestAccess = opentalk.GuestAccessWaitingRoom
	}
	var event *opentalk.Event
	err = s.Connections.WithAccessToken(ctx, hostID, func(token string) error {
		var cErr error
		event, cErr = s.OpenTalk.CreateEvent(token, opentalk.CreateEventRequest{
			Title:       i18n.T(host.Locale, i18n.Translatable{DE: "Mattermost-Anruf", EN: "Mattermost call"}),
			GuestAccess: guestAccess,
		})
		return cErr
	})
	if err != nil {
		return nil, fmt.Errorf("create event: %w", err)
	}

	started, err := s.provision(ctx, ch, host, event, deviceSecret)
	if err != nil {
		_ = s.deleteEvent(ctx, hostID, event.ID)
	}
	return started, err
}

// provision turns a fresh event into the channel's meeting. On error the caller deletes the event.
func (s *Service) provision(ctx context.Context, ch *model.Channel, host *model.User, event *opentalk.Event, deviceSecret string) (*Started, error) {
	var websocketURL string
	if deviceSecret != "" {
		start, err := s.startWithToken(ctx, host.Id, event.Room.ID, deviceSecret)
		if err != nil {
			return nil, fmt.Errorf("start the host: %w", err)
		}
		if websocketURL, err = s.websocketURL(start); err != nil {
			return nil, err
		}
	}

	now := time.Now().UTC()
	am := &store.ActiveMeeting{
		ChannelID:     ch.Id,
		EventID:       event.ID,
		RoomID:        event.Room.ID,
		HostUserID:    host.Id,
		CreatedAt:     now,
		LastHeartbeat: now,
		RungAt:        now,
	}
	// The controller sends call-in details only when call-in is configured and the tariff allows it.
	if callIn := event.Room.CallIn; callIn != nil && s.ShowDialInDetails {
		am.DialInNumber, am.DialInID, am.DialInPIN = callIn.Tel, callIn.ID, callIn.Password
	}
	card := post.BuildMeetingPost(am, s.FrontendURL, host.Username, displayName(host), host.Locale, isDirect(ch))
	card.UserId = s.BotUserID
	created, appErr := s.API.CreatePost(card)
	if appErr != nil {
		return nil, fmt.Errorf("post the meeting card: %w", appErr)
	}
	am.PostID = created.Id

	// The card is posted first so that the record is written once and complete; joins, declines
	// and heartbeats only ever change it with a compare-and-set.
	if err := s.Store.CreateActiveMeetingAtomic(s.EncryptionKey, am); err != nil {
		s.deletePost(created.Id)
		if !errors.Is(err, store.ErrMeetingAlreadyActive) {
			return nil, fmt.Errorf("persist the meeting: %w", err)
		}
		winner, lErr := s.Store.LoadActiveMeeting(s.EncryptionKey, ch.Id)
		if lErr != nil {
			return nil, fmt.Errorf("load the meeting created meanwhile: %w", lErr)
		}
		return &Started{Meeting: winner}, err
	}

	s.notifyStarted(ch, host, am)
	return &Started{Meeting: am, WebSocketURL: websocketURL}, nil
}

// ringAgain repeats the ring or toast when the host starts the running meeting again, but not
// while the previous ring still goes on.
func (s *Service) ringAgain(ch *model.Channel, host *model.User, am *store.ActiveMeeting, raw []byte) {
	if time.Since(am.RungAt) < ringDuration {
		return
	}
	am.RungAt = time.Now().UTC()
	saved, err := s.Store.SaveActiveMeetingCAS(s.EncryptionKey, am, raw)
	if err != nil {
		s.API.LogWarn("[opentalk] storing the ring time failed", "channel_id", am.ChannelID, "err", err.Error())
		return
	}
	if saved {
		s.notifyStarted(ch, host, am)
	}
}

// Join returns where userID's client connects to roomID. Only the host starts with a token (and
// becomes moderator): guests need no OpenTalk account, and no stale token of theirs gets refused.
func (s *Service) Join(ctx context.Context, channelID, roomID, userID, deviceSecret string) (string, error) {
	if !s.isMember(channelID, userID) {
		return "", ErrForbidden
	}
	am, err := s.recordJoin(channelID, roomID, userID)
	if err != nil {
		return "", err
	}

	var start *opentalk.StartResponse
	guest := opentalk.StartRequest{DeviceSecret: deviceSecret}
	if userID == am.HostUserID {
		start, err = s.startWithToken(ctx, userID, roomID, deviceSecret)
		if errors.Is(err, connection.ErrNotConnected) {
			start, err = s.OpenTalk.StartRoom("", roomID, guest)
		}
	} else {
		start, err = s.OpenTalk.StartRoom("", roomID, guest)
	}
	if err != nil {
		return "", err
	}

	// The user answered on this device, so their other sessions stop ringing and do not decline.
	s.stopRinging(am, userID)
	return s.websocketURL(start)
}

// websocketURL is the signaling URL for a start's single-use token: the roomserver address, or the
// override, turned into ws(s) and extended by v1/signaling/<token>.
func (s *Service) websocketURL(start *opentalk.StartResponse) (string, error) {
	base := start.RoomserverAddress
	if s.SignalingURLOverride != "" {
		base = s.SignalingURLOverride
	}
	u, err := url.Parse(base)
	if err != nil {
		return "", fmt.Errorf("%w: roomserver address: %w", opentalk.ErrUnexpectedResponse, err)
	}
	switch u.Scheme {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	case "ws", "wss":
	default:
		return "", fmt.Errorf("%w: roomserver address %q is not an http(s) URL", opentalk.ErrUnexpectedResponse, base)
	}
	u.Path = strings.TrimSuffix(u.Path, "/") + "/v1/signaling/" + start.Token
	u.RawPath = ""
	return u.String(), nil
}

// recordJoin records that a non-host answered, before the start: a decline meanwhile cannot make the
// call missed. A failed start keeps the record, so such a call cannot become missed either.
func (s *Service) recordJoin(channelID, roomID, userID string) (*store.ActiveMeeting, error) {
	for range casAttempts {
		am, raw, err := s.load(channelID, roomID)
		if err != nil {
			return nil, err
		}
		if userID == am.HostUserID || slices.Contains(am.Joiners, userID) {
			return am, nil
		}
		am.Joiners = append(am.Joiners, userID)
		saved, err := s.Store.SaveActiveMeetingCAS(s.EncryptionKey, am, raw)
		if err != nil {
			return nil, err
		}
		if saved {
			return am, nil
		}
	}
	return nil, errContention
}

func (s *Service) startWithToken(ctx context.Context, userID, roomID, deviceSecret string) (*opentalk.StartResponse, error) {
	var start *opentalk.StartResponse
	err := s.Connections.WithAccessToken(ctx, userID, func(token string) error {
		var sErr error
		start, sErr = s.OpenTalk.StartRoom(token, roomID, opentalk.StartRequest{DeviceSecret: deviceSecret})
		return sErr
	})
	return start, err
}

// EndByHost ends the channel's meeting for everyone. roomID, when set, must name that meeting. With
// ErrEventNotDeleted the meeting has ended in Mattermost and the card is returned all the same.
func (s *Service) EndByHost(ctx context.Context, channelID, roomID, userID string) (*model.Post, error) {
	if !s.isMember(channelID, userID) {
		return nil, ErrForbidden
	}
	for range casAttempts {
		am, raw, err := s.load(channelID, roomID)
		if err != nil {
			return nil, err
		}
		if am.HostUserID != userID {
			return nil, ErrNotHost
		}
		card, ended, err := s.end(ctx, am, raw, false, time.Now().UTC())
		if err != nil || ended {
			return card, err
		}
	}
	return nil, errContention
}

// ListActive returns every running meeting.
func (s *Service) ListActive() ([]*store.ActiveMeeting, error) {
	return s.Store.ListActiveMeetings(s.EncryptionKey)
}

// ActiveSnapshot is the running meeting of a channel as the webapp seeds it after a reload or reconnect.
type ActiveSnapshot struct {
	ChannelID  string `json:"channel_id"`
	RoomID     string `json:"room_id"`
	HostUserID string `json:"host_user_id"`
	HostName   string `json:"host_name"`
	PostID     string `json:"post_id"`
}

// Active returns the channel's running meeting for a member of the channel, or nil when there is none.
func (s *Service) Active(channelID, userID string) (*ActiveSnapshot, error) {
	if !s.isMember(channelID, userID) {
		return nil, ErrForbidden
	}
	am, raw, err := s.Store.LoadActiveMeetingRaw(s.EncryptionKey, channelID)
	if errors.Is(err, store.ErrUndecryptable) {
		// Written under an earlier encryption key: nothing can read, join or end it any more.
		if _, delErr := s.Store.DeleteActiveMeetingCAS(channelID, raw); delErr != nil {
			return nil, delErr
		}
		return nil, nil
	}
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	host, appErr := s.API.GetUser(am.HostUserID)
	if appErr != nil {
		return nil, fmt.Errorf("load host: %w", appErr)
	}
	return &ActiveSnapshot{
		ChannelID:  am.ChannelID,
		RoomID:     am.RoomID,
		HostUserID: am.HostUserID,
		HostName:   displayName(host),
		PostID:     am.PostID,
	}, nil
}

// EndIfStale ends the channel's meeting if stale holds for its stored state, and returns it. The
// card's end time is the last sign of life, not the moment the reaper noticed.
func (s *Service) EndIfStale(ctx context.Context, channelID string, stale func(*store.ActiveMeeting) bool) (*store.ActiveMeeting, error) {
	am, raw, err := s.load(channelID, "")
	if errors.Is(err, ErrNoMeeting) {
		return nil, nil
	}
	if err != nil || !stale(am) {
		return nil, err
	}
	at := am.CreatedAt
	if am.HostHeartbeatReceived {
		at = am.LastHeartbeat
	}
	// A failed event delete is already logged, and nobody waits for the reaper's answer.
	if _, ended, err := s.end(ctx, am, raw, false, at); !ended {
		return nil, err
	}
	return am, nil
}

// Dismissal is what a decline did.
type Dismissal int

const (
	// NothingToDecline: no such meeting, or not a call (only DMs and GMs ring).
	NothingToDecline Dismissal = iota
	// HostDeclined: the host cannot decline their own call.
	HostDeclined
	Declined
	// Missed: the last recipient declined, so the call ended as missed.
	Missed
)

// DismissReason is how a recipient dismissed the incoming call.
type DismissReason string

const (
	// DismissDeclined: the recipient declined the call.
	DismissDeclined DismissReason = "declined"
	// DismissTimeout: the ring ran out without an answer.
	DismissTimeout DismissReason = "timeout"
)

// Dismiss records that userID dismissed the call roomID. Once every recipient dismissed and nobody
// answered, the call ends as missed; the returned card is then the updated meeting card.
func (s *Service) Dismiss(ctx context.Context, channelID, roomID, userID string, reason DismissReason) (Dismissal, *model.Post, error) {
	if !s.isMember(channelID, userID) {
		return NothingToDecline, nil, ErrForbidden
	}
	ch, appErr := s.API.GetChannel(channelID)
	if appErr != nil {
		return NothingToDecline, nil, fmt.Errorf("load channel: %w", appErr)
	}
	if !isDirect(ch) {
		return NothingToDecline, nil, nil
	}
	for range casAttempts {
		am, raw, err := s.load(channelID, roomID)
		if errors.Is(err, ErrNoMeeting) {
			return NothingToDecline, nil, nil
		}
		if err != nil {
			return NothingToDecline, nil, err
		}
		if userID == am.HostUserID {
			return HostDeclined, nil, nil
		}
		alreadyDismissed := slices.Contains(am.Dismissed, userID)
		explicitlyDeclined := reason != DismissTimeout
		if alreadyDismissed && (!explicitlyDeclined || slices.Contains(am.Declined, userID)) {
			s.stopRinging(am, userID)
			return Declined, nil, nil
		}
		if !alreadyDismissed {
			am.Dismissed = append(am.Dismissed, userID)
		}
		if explicitlyDeclined {
			am.Declined = append(am.Declined, userID)
		}

		if s.allDeclined(am) {
			card, ended, endErr := s.end(ctx, am, raw, true, time.Now().UTC())
			if !ended {
				if endErr != nil {
					return NothingToDecline, nil, endErr
				}
				continue
			}
			// Nobody in Mattermost answered and the host's client leaves on meeting_ended; a failed event delete can only leave external guests in the room.
			s.stopRinging(am, userID)
			return Missed, card, nil
		}
		saved, err := s.Store.SaveActiveMeetingCAS(s.EncryptionKey, am, raw)
		if err != nil {
			return NothingToDecline, nil, err
		}
		if saved {
			s.stopRinging(am, userID)
			return Declined, nil, nil
		}
	}
	return NothingToDecline, nil, errContention
}

// allDeclined reports whether every recipient declined and nobody answered. When the recipients
// cannot be listed the call goes on; the reaper ends it if nobody joins.
func (s *Service) allDeclined(am *store.ActiveMeeting) bool {
	if len(am.Joiners) > 0 {
		return false
	}
	recipients, err := s.recipients(am.ChannelID, am.HostUserID)
	if err != nil {
		s.API.LogWarn("[opentalk] listing the call's recipients failed", "channel_id", am.ChannelID, "err", err.Error())
		return false
	}
	if len(recipients) == 0 {
		return false
	}
	for _, r := range recipients {
		if !slices.Contains(am.Dismissed, r.user.Id) {
			return false
		}
	}
	return true
}

func (s *Service) stopRinging(am *store.ActiveMeeting, userID string) {
	s.API.PublishWebSocketEvent("incoming_call_dismissed", map[string]any{
		"channel_id": am.ChannelID,
		"room_id":    am.RoomID,
		"mm_user_id": userID,
	}, &model.WebsocketBroadcast{UserId: userID})
}

// Heartbeat keeps the meeting roomID alive while its host or someone who joined it reports in. A
// client left over from an earlier meeting in the channel names another room and is ignored.
func (s *Service) Heartbeat(channelID, roomID, userID string) error {
	if !s.isMember(channelID, userID) {
		return nil
	}
	am, raw, err := s.load(channelID, roomID)
	if errors.Is(err, ErrNoMeeting) {
		return nil
	}
	if err != nil {
		return err
	}
	if userID != am.HostUserID && !slices.Contains(am.Joiners, userID) {
		return nil
	}
	am.LastHeartbeat = time.Now().UTC()
	am.HostHeartbeatReceived = true
	// Losing against a concurrent write is harmless: the next heartbeat follows within a minute.
	_, err = s.Store.SaveActiveMeetingCAS(s.EncryptionKey, am, raw)
	return err
}

// load returns the channel's meeting and its stored value; roomID, when set, must name that meeting.
func (s *Service) load(channelID, roomID string) (*store.ActiveMeeting, []byte, error) {
	am, raw, err := s.Store.LoadActiveMeetingRaw(s.EncryptionKey, channelID)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrUndecryptable) {
		return nil, nil, ErrNoMeeting
	}
	if err != nil {
		return nil, nil, err
	}
	if roomID != "" && am.RoomID != roomID {
		return nil, nil, ErrNoMeeting
	}
	return am, raw, nil
}

// end claims the meeting by deleting its record, then ends it in OpenTalk and on its card; false
// means the record changed meanwhile. A claimed meeting ends in Mattermost even with ErrEventNotDeleted.
func (s *Service) end(ctx context.Context, am *store.ActiveMeeting, raw []byte, missed bool, at time.Time) (*model.Post, bool, error) {
	deleted, err := s.Store.DeleteActiveMeetingCAS(am.ChannelID, raw)
	if err != nil || !deleted {
		return nil, false, err
	}
	eventErr := s.deleteEvent(ctx, am.HostUserID, am.EventID)
	card := s.markCard(am, missed, at)
	event := map[string]any{
		"channel_id": am.ChannelID,
		"room_id":    am.RoomID,
	}
	if missed {
		if len(am.Declined) > 0 {
			event["outcome"] = "declined"
			event["declined_user_ids"] = am.Declined
		} else {
			event["outcome"] = "no_answer"
		}
	}
	s.API.PublishWebSocketEvent("meeting_ended", event, &model.WebsocketBroadcast{ChannelId: am.ChannelID})
	return card, true, eventErr
}

// deleteEvent closes the OpenTalk room for everyone still in it and deletes the event.
func (s *Service) deleteEvent(ctx context.Context, hostID, eventID string) error {
	// Runs on when the request is cancelled: the plugin has let go of the meeting, so nothing else would delete the event.
	err := s.Connections.WithAccessToken(context.WithoutCancel(ctx), hostID, func(token string) error {
		return s.OpenTalk.DeleteEvent(token, eventID)
	})
	switch {
	case err == nil:
		return nil
	case opentalk.KindOf(err) == opentalk.KindForbidden:
		// The controller answers for a deleted event as for someone else's.
		s.API.LogInfo("[opentalk] the OpenTalk event is already deleted, or the host's OpenTalk account does not own it", "event", eventID)
		return nil
	case errors.Is(err, connection.ErrNotConnected), errors.Is(err, connection.ErrReauthRequired):
		s.API.LogWarn("[opentalk] the host is not connected to OpenTalk, so the OpenTalk meeting stays open until it is ended in OpenTalk",
			"event", eventID, "host", hostID)
	default:
		s.API.LogWarn("[opentalk] deleting the OpenTalk event failed, so the OpenTalk meeting stays open until it is ended in OpenTalk",
			"event", eventID, "err", err.Error())
	}
	return fmt.Errorf("%w: %w", ErrEventNotDeleted, err)
}

// markCard turns the meeting card into its ended or missed form and returns it, or nil if that failed.
func (s *Service) markCard(am *store.ActiveMeeting, missed bool, at time.Time) *model.Post {
	card, appErr := s.API.GetPost(am.PostID)
	if appErr != nil {
		s.API.LogWarn("[opentalk] loading the meeting card failed", "post_id", am.PostID, "err", appErr.Error())
		return nil
	}
	locale := s.localeOf(am.HostUserID)
	if missed {
		post.ApplyMissedStatus(card, at, locale)
	} else {
		post.ApplyEndedStatus(card, at, locale)
	}
	updated, appErr := s.API.UpdatePost(card)
	if appErr != nil {
		s.API.LogWarn("[opentalk] updating the meeting card failed", "post_id", am.PostID, "err", appErr.Error())
		return nil
	}
	return updated
}

// Card returns postID only as a meeting card in channelID that userID can read, so a post action cannot read other posts.
func (s *Service) Card(channelID, postID, userID string) *model.Post {
	card, appErr := s.API.GetPost(postID)
	if appErr != nil || card.ChannelId != channelID || card.Type != post.MeetingPostType || card.UserId != s.BotUserID {
		return nil
	}
	if !s.isMember(channelID, userID) {
		return nil
	}
	return card
}

func (s *Service) deletePost(postID string) {
	if appErr := s.API.DeletePost(postID); appErr != nil {
		s.API.LogWarn("[opentalk] deleting the card of a meeting that was not created failed", "post_id", postID, "err", appErr.Error())
	}
}

// notifyStarted rings the recipients of a DM or GM call, or shows the toast in any other channel.
// Users who answered or declined are not rung again.
func (s *Service) notifyStarted(ch *model.Channel, host *model.User, am *store.ActiveMeeting) {
	hostName := displayName(host)
	payload := map[string]any{
		"channel_id":   am.ChannelID,
		"room_id":      am.RoomID,
		"host_user_id": am.HostUserID,
		"host_name":    hostName,
		"post_id":      am.PostID,
	}
	if !isDirect(ch) {
		s.API.PublishWebSocketEvent("meeting_started", payload, &model.WebsocketBroadcast{
			ChannelId: am.ChannelID,
			OmitUsers: map[string]bool{am.HostUserID: true},
		})
		return
	}

	recipients, err := s.recipients(am.ChannelID, am.HostUserID)
	if err != nil {
		s.API.LogWarn("[opentalk] listing the call's recipients failed, so nobody is rung", "channel_id", am.ChannelID, "err", err.Error())
		return
	}
	omit := map[string]bool{am.HostUserID: true}
	ringing := make([]recipient, 0, len(recipients))
	for _, r := range recipients {
		if slices.Contains(am.Joiners, r.user.Id) || slices.Contains(am.Dismissed, r.user.Id) {
			omit[r.user.Id] = true
			continue
		}
		ringing = append(ringing, r)
	}

	// Same RungAt on both scopes and on duplicate deliveries, so clients can collapse one ring.
	payload["rung_at"] = am.RungAt.UnixMilli()
	// Both scopes, because either alone has cluster and cache cases in which Mattermost drops the event.
	s.API.PublishWebSocketEvent("incoming_call", payload, &model.WebsocketBroadcast{ChannelId: am.ChannelID, OmitUsers: omit})
	ids := make([]string, 0, len(ringing))
	for _, r := range ringing {
		s.API.PublishWebSocketEvent("incoming_call", payload, &model.WebsocketBroadcast{UserId: r.user.Id})
		ids = append(ids, r.user.Id)
	}
	s.API.LogInfo("[opentalk] incoming_call broadcast", "channel_id", am.ChannelID, "room_id", am.RoomID, "recipients", strings.Join(ids, ","))

	// The plugin API waits for the push proxy, and the host's signaling token expires 30 s after its start.
	inBackground(func() { s.pushCall(ch, hostName, ringing) })
}

// inBackground runs work the caller's response must not wait for.
var inBackground = func(work func()) { go work() }

// pushCall applies the push settings and contents privacy itself: the plugin API leaves both to the plugin.
func (s *Service) pushCall(ch *model.Channel, hostName string, ringing []recipient) {
	contents := model.FullNotification
	if cfg := s.API.GetConfig(); cfg != nil && cfg.EmailSettings.PushNotificationContents != nil {
		contents = *cfg.EmailSettings.PushNotificationContents
	}

	for _, r := range ringing {
		if !s.wantsPush(ch, r) {
			continue
		}
		// Only full contents may name the caller; id_loaded keeps every content off the push services.
		message := i18n.T(r.user.Locale, i18n.Translatable{DE: "Eingehender Anruf", EN: "Incoming call"})
		if contents == model.FullNotification {
			message = i18n.T(r.user.Locale, i18n.Translatable{DE: "Anruf von " + hostName, EN: "Incoming call from " + hostName})
		}
		// No PostType: NotificationWillBePushed drops pushes typed as the meeting card.
		push := &model.PushNotification{
			Version:     model.PushMessageV2,
			Type:        model.PushTypeMessage,
			TeamId:      ch.TeamId,
			ChannelId:   ch.Id,
			SenderId:    s.BotUserID,
			ChannelType: ch.Type,
			Message:     message,
		}
		if appErr := s.API.SendPushNotification(push, r.user.Id); appErr != nil {
			s.API.LogWarn("[opentalk] call push failed", "user", r.user.Id, "err", appErr.Error())
		}
	}
}

// wantsPush applies the recipient's push settings the way Mattermost does for a message in a DM or
// GM: a muted channel or push level "none" gets nothing, and the status rules decide the rest.
func (s *Service) wantsPush(ch *model.Channel, r recipient) bool {
	if r.member.NotifyProps[model.MarkUnreadNotifyProp] == model.ChannelMarkUnreadMention {
		return false
	}
	level := r.member.NotifyProps[model.PushNotifyProp]
	if level == "" || level == model.ChannelNotifyDefault {
		level = r.user.NotifyProps[model.PushNotifyProp]
	}
	// Every DM message counts as a mention, and a GM raises "mention" to "all", so only "none" stops the push.
	if level == model.UserNotifyNone {
		return false
	}
	status, appErr := s.API.GetUserStatus(r.user.Id)
	if appErr != nil {
		return true
	}
	return statusAllowsPush(r.user.NotifyProps[model.PushStatusNotifyProp], status, ch.Id)
}

// statusAllowsPush mirrors the server's status rules for pushes: never in Do Not Disturb or Out of
// Office, and otherwise only in the statuses the user picked for "send mobile notifications when".
func statusAllowsPush(pushStatus string, status *model.Status, channelID string) bool {
	switch status.Status {
	case model.StatusDnd, model.StatusOutOfOffice:
		return false
	}
	switch pushStatus {
	case model.StatusAway:
		return status.Status == model.StatusAway || status.Status == model.StatusOffline
	case model.StatusOffline:
		return status.Status == model.StatusOffline
	}
	// "online", the default: push unless the user is looking at this channel right now.
	return status.ActiveChannel != channelID || model.GetMillis()-status.LastActivityAt > model.StatusChannelTimeout
}

type recipient struct {
	user   *model.User
	member model.ChannelMember
}

// recipients are who a call in a DM or GM rings: every member but the host, bots and deactivated users.
func (s *Service) recipients(channelID, hostID string) ([]recipient, error) {
	members, appErr := s.API.GetChannelMembers(channelID, 0, model.ChannelGroupMaxUsers)
	if appErr != nil {
		return nil, appErr
	}
	out := make([]recipient, 0, len(members))
	for _, m := range members {
		if m.UserId == hostID {
			continue
		}
		u, appErr := s.API.GetUser(m.UserId)
		if appErr != nil {
			return nil, appErr
		}
		if u.IsBot || u.DeleteAt != 0 {
			continue
		}
		out = append(out, recipient{user: u, member: m})
	}
	return out, nil
}

func (s *Service) isMember(channelID, userID string) bool {
	_, appErr := s.API.GetChannelMember(channelID, userID)
	return appErr == nil
}

func (s *Service) localeOf(userID string) string {
	u, appErr := s.API.GetUser(userID)
	if appErr != nil {
		return ""
	}
	return u.Locale
}

func isDirect(ch *model.Channel) bool {
	return ch.Type == model.ChannelTypeDirect || ch.Type == model.ChannelTypeGroup
}

// displayName prefers the nickname, then the full name, then the username.
func displayName(u *model.User) string {
	if nick := strings.TrimSpace(u.Nickname); nick != "" {
		return nick
	}
	if full := strings.TrimSpace(u.FirstName + " " + u.LastName); full != "" {
		return full
	}
	return u.Username
}
