package http

import (
	"context"
	"encoding/json"
	"errors"
	nethttp "net/http"
	"time"

	"github.com/gorilla/mux"
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/connection"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/post"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// internalError logs the upstream error verbatim and replies with a generic
// public message. Upstream errors from OIDC/OpenTalk can contain token bodies
// or provider error descriptions; never echo them to the browser.
func (h *Handlers) internalError(w nethttp.ResponseWriter, logTag string, err error, status int, publicMsg string) {
	h.logWarn(logTag, err)
	nethttp.Error(w, publicMsg, status)
}

func (h *Handlers) logWarn(logTag string, err error) {
	if h.LogWarn != nil {
		h.LogWarn("[opentalk] "+logTag, "err", err.Error())
	}
}

// localeOf is a nil-safe wrapper around the LocaleOf dependency.
func (h *Handlers) localeOf(mmUserID string) string {
	if h.LocaleOf == nil {
		return ""
	}
	return h.LocaleOf(mmUserID)
}

type createMeetingRequest struct {
	ChannelID    string `json:"channel_id"`
	DeviceSecret string `json:"device_secret"`
}

type createMeetingResponse struct {
	RoomID            string `json:"room_id"`
	Token             string `json:"token"`
	RoomserverAddress string `json:"roomserver_address"`
	RoomserverURL     string `json:"roomserver_url"`
	PostID            string `json:"post_id,omitempty"`
}

// MeetingsCreate handles POST /api/v1/meetings. Provisions a meeting for the
// requesting user: creates the OpenTalk event and the host's signaling token,
// then persists the ActiveMeeting and creates the bot post.
func (h *Handlers) MeetingsCreate(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}

	var body createMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" || body.DeviceSecret == "" {
		nethttp.Error(w, "channel_id and device_secret are required", nethttp.StatusBadRequest)
		return
	}

	if h.IsChannelMember == nil || !h.IsChannelMember(body.ChannelID, mmUserID) {
		writeError(w, nethttp.StatusForbidden, codeForbidden)
		return
	}

	if h.AcquireChannelLock != nil {
		release := h.AcquireChannelLock(body.ChannelID)
		defer release()
	}

	if existing, lErr := h.Store.LoadActiveMeeting(h.EncryptionKey, body.ChannelID); lErr == nil && existing != nil {
		// Header-button click on a DM where a stale meeting is still in KV
		// (host hung up but didn't end it). Re-ring the other recipients so
		// they get a fresh modal before the webapp auto-joins.
		if h.NotifyMeetingStarted != nil {
			h.NotifyMeetingStarted(existing)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(nethttp.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":        "meeting already active in this channel",
			"room_id":      existing.RoomID,
			"post_id":      existing.PostID,
			"host_user_id": existing.HostUserID,
		})
		return
	}

	hostLocale := h.localeOf(mmUserID)
	guestAccess := opentalk.GuestAccessDirectAccess
	if h.Defaults.WaitingRoom {
		guestAccess = opentalk.GuestAccessWaitingRoom
	}
	var token string
	var event *opentalk.Event
	err := h.Connections.WithAccessToken(r.Context(), mmUserID, func(tok string) error {
		var cErr error
		token = tok
		event, cErr = h.OpenTalk.CreateEvent(tok, opentalk.CreateEventRequest{
			Title: i18n.T(hostLocale, i18n.Translatable{
				DE: "Mattermost-Meeting",
				EN: "Mattermost meeting",
			}),
			GuestAccess: guestAccess,
		})
		return cErr
	})
	if err != nil {
		h.failOpenTalk(w, "MeetingsCreate: CreateEvent", err)
		return
	}

	start, err := h.OpenTalk.StartRoom(token, event.Room.ID, opentalk.StartRequest{
		DeviceSecret: body.DeviceSecret,
	})
	if err != nil {
		h.failOpenTalk(w, "MeetingsCreate: StartRoom", err)
		return
	}

	am := &store.ActiveMeeting{
		ChannelID:     body.ChannelID,
		EventID:       event.ID,
		RoomID:        event.Room.ID,
		HostUserID:    mmUserID,
		CreatedAt:     time.Now().UTC(),
		LastHeartbeat: time.Now().UTC(),
		EnableSIP:     h.Defaults.EnableSIP,
	}
	if err = h.Store.CreateActiveMeetingAtomic(h.EncryptionKey, am); err != nil {
		if errors.Is(err, store.ErrMeetingAlreadyActive) {
			// Cross-node race: another caller created the meeting between our
			// LoadActiveMeeting check and this write. Roll back the orphan event
			// on the OpenTalk controller so it does not zombie.
			if dErr := h.OpenTalk.DeleteEvent(token, event.ID); dErr != nil && h.LogWarn != nil {
				h.LogWarn("[opentalk] rollback DeleteEvent failed", "event", event.ID, "err", dErr.Error())
			}
			// Mirror the pre-check 409 body so the webapp can auto-join the
			// meeting that won the race.
			conflict := map[string]any{"error": "meeting already active in this channel"}
			if winner, lErr := h.Store.LoadActiveMeeting(h.EncryptionKey, body.ChannelID); lErr == nil && winner != nil {
				conflict["room_id"] = winner.RoomID
				conflict["post_id"] = winner.PostID
				conflict["host_user_id"] = winner.HostUserID
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(nethttp.StatusConflict)
			_ = json.NewEncoder(w).Encode(conflict)
			return
		}
		h.internalError(w, "MeetingsCreate: CreateActiveMeetingAtomic", err, nethttp.StatusInternalServerError, "persist meeting failed")
		return
	}

	// Build and post the custom-post via the bot. We persist ActiveMeeting
	// *before* the post so that even if the post call fails we still know
	// about the live room; the reaper will clean it up.
	hostUsername := mmUserID
	if h.HostUsernameOf != nil {
		if n := h.HostUsernameOf(mmUserID); n != "" {
			hostUsername = n
		}
	}
	hostDisplayName := hostUsername
	if h.HostDisplayNameOf != nil {
		if n := h.HostDisplayNameOf(mmUserID); n != "" {
			hostDisplayName = n
		}
	}
	isDM := false
	if h.IsDMChannel != nil {
		isDM = h.IsDMChannel(body.ChannelID)
	}
	botPost := post.BuildMeetingPost(am, h.FrontendURL, hostUsername, hostDisplayName, hostLocale, isDM)
	botPost.UserId = h.BotUserID
	created, err := h.CreatePost(botPost)
	if err != nil {
		h.internalError(w, "MeetingsCreate: CreatePost", err, nethttp.StatusInternalServerError, "post meeting card failed")
		return
	}
	am.PostID = created.Id
	if err := h.Store.SaveActiveMeeting(h.EncryptionKey, am); err != nil {
		h.internalError(w, "MeetingsCreate: SaveActiveMeeting (post_id)", err, nethttp.StatusInternalServerError, "persist meeting failed")
		return
	}

	if h.NotifyMeetingStarted != nil {
		h.NotifyMeetingStarted(am)
	}

	resp := createMeetingResponse{
		RoomID:            event.Room.ID,
		Token:             start.Token,
		RoomserverAddress: start.RoomserverAddress,
		RoomserverURL:     h.RoomserverURL,
		PostID:            created.Id,
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

type joinMeetingRequest struct {
	ChannelID    string `json:"channel_id"`
	DeviceSecret string `json:"device_secret"`
}

type joinMeetingResponse struct {
	Token             string `json:"token"`
	RoomserverAddress string `json:"roomserver_address"`
	RoomserverURL     string `json:"roomserver_url"`
}

// MeetingsJoin handles POST /api/v1/meetings/{room_id}/join. The webapp calls
// this when a participant clicks JOIN on the custom-post.
func (h *Handlers) MeetingsJoin(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	roomID := mux.Vars(r)["room_id"]
	if roomID == "" {
		nethttp.Error(w, "missing room_id", nethttp.StatusBadRequest)
		return
	}

	var body joinMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" || body.DeviceSecret == "" {
		nethttp.Error(w, "channel_id and device_secret are required", nethttp.StatusBadRequest)
		return
	}

	if h.IsChannelMember == nil || !h.IsChannelMember(body.ChannelID, mmUserID) {
		writeError(w, nethttp.StatusForbidden, codeForbidden)
		return
	}

	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, body.ChannelID)
	if err != nil {
		writeError(w, nethttp.StatusNotFound, codeNotFound)
		return
	}
	if am.RoomID != roomID {
		nethttp.Error(w, "room_id does not match active meeting in channel", nethttp.StatusBadRequest)
		return
	}

	var start *opentalk.StartResponse
	startAs := func(token string) error {
		var sErr error
		start, sErr = h.OpenTalk.StartRoom(token, roomID, opentalk.StartRequest{DeviceSecret: body.DeviceSecret})
		return sErr
	}
	// Only the owner's bearer yields a moderator session. Everyone else joins
	// anonymously as a guest: no OpenTalk account needed, and a stale token of
	// theirs cannot turn guest access into a 401.
	if mmUserID == am.HostUserID {
		err = h.Connections.WithAccessToken(r.Context(), mmUserID, startAs)
		if errors.Is(err, connection.ErrNotConnected) {
			err = startAs("")
		}
	} else {
		err = startAs("")
	}
	if err != nil {
		h.failOpenTalk(w, "MeetingsJoin: Start", err)
		return
	}

	// A dismissal recorded for this user earlier (decline, or another device
	// auto-declining) would otherwise complete a false all-declined quorum
	// once they have joined. Not ordered against the Start roundtrip: a
	// decline completing the quorum inside it still flips MISSED.
	if rErr := h.Store.RemoveDismissal(body.ChannelID, roomID, mmUserID); rErr != nil && h.LogWarn != nil {
		h.LogWarn("[opentalk] MeetingsJoin: RemoveDismissal failed", "err", rErr.Error())
	}

	// Stop this user's OTHER sessions from ringing -- and their 30s
	// auto-decline from firing -- now that they have answered on this device.
	// Reuses incoming_call_dismissed purely as a per-user "no longer ringing"
	// clear (UserId-scoped); it records no server-side dismissal, so it cannot
	// flip the meeting to MISSED and kill the call the user just joined.
	if h.BroadcastFunc != nil {
		h.BroadcastFunc("incoming_call_dismissed", map[string]any{
			"channel_id": body.ChannelID,
			"room_id":    roomID,
			"mm_user_id": mmUserID,
		}, &model.WebsocketBroadcast{UserId: mmUserID})
	}

	resp := joinMeetingResponse{
		Token:             start.Token,
		RoomserverAddress: start.RoomserverAddress,
		RoomserverURL:     h.RoomserverURL,
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

type endMeetingRequest struct {
	ChannelID string `json:"channel_id"`
}

// MeetingsEnd is the host-only "end meeting for everyone" endpoint. Looks up
// the ActiveMeeting by channel, verifies the requester is the host, marks the
// custom-post as ENDED, deletes the ActiveMeeting record, and broadcasts a
// meeting_ended ws-event so other clients tear down their session.
func (h *Handlers) MeetingsEnd(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body endMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" {
		nethttp.Error(w, "channel_id required", nethttp.StatusBadRequest)
		return
	}

	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, body.ChannelID)
	if err != nil {
		nethttp.Error(w, "no active meeting in this channel", nethttp.StatusNotFound)
		return
	}
	if am.HostUserID != mmUserID {
		nethttp.Error(w, "only the host can end the meeting", nethttp.StatusForbidden)
		return
	}

	if _, eErr := h.endMeetingFor(r.Context(), am); eErr != nil {
		h.internalError(w, "MeetingsEnd: endMeetingFor", eErr, nethttp.StatusInternalServerError, "end meeting failed")
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}

// endMeetingFor runs the end-meeting side-effects and returns the updated post.
func (h *Handlers) endMeetingFor(ctx context.Context, am *store.ActiveMeeting) (*model.Post, error) {
	// Best-effort: deleting the event closes the room for everyone still in
	// it. Failures don't block the end-flow.
	if am.EventID != "" && h.OpenTalk != nil && h.Connections != nil {
		dErr := h.Connections.WithAccessToken(ctx, am.HostUserID, func(token string) error {
			return h.OpenTalk.DeleteEvent(token, am.EventID)
		})
		if dErr != nil && h.LogWarn != nil {
			h.LogWarn("[opentalk] DeleteEvent failed", "event", am.EventID, "err", dErr.Error())
		}
	}

	var updated *model.Post
	if am.PostID != "" && h.PostGetter != nil && h.PostUpdater != nil {
		if p, getErr := h.PostGetter(am.PostID); getErr == nil && p != nil {
			post.ApplyEndedStatus(p, time.Now().UTC(), h.localeOf(am.HostUserID))
			if uErr := h.PostUpdater(p); uErr == nil {
				updated = p
			}
		}
	}
	if delErr := h.Store.DeleteActiveMeeting(am.ChannelID); delErr != nil {
		return updated, delErr
	}
	_ = h.Store.DeleteDismissals(am.ChannelID, am.RoomID)
	if h.BroadcastFunc != nil {
		h.BroadcastFunc("meeting_ended", map[string]any{
			"channel_id": am.ChannelID,
			"room_id":    am.RoomID,
		}, &model.WebsocketBroadcast{ChannelId: am.ChannelID})
	}
	return updated, nil
}

// MeetingsPostActionEnd backs the End-meeting button on a meeting-post attachment.
// Host-gated; non-host clicks return an EphemeralText, host clicks return an Update.
func (h *Handlers) MeetingsPostActionEnd(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body model.PostActionIntegrationRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	channelID, _ := body.Context["channel_id"].(string)
	if channelID == "" {
		nethttp.Error(w, "channel_id required in context", nethttp.StatusBadRequest)
		return
	}
	if h.IsChannelMember == nil || !h.IsChannelMember(channelID, mmUserID) {
		nethttp.Error(w, "forbidden", nethttp.StatusForbidden)
		return
	}

	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, channelID)
	if err != nil {
		writePostActionResponse(w, h.staleMeetingResponse(body.PostId, "This meeting is no longer active."))
		return
	}
	if am.HostUserID != mmUserID {
		writePostActionResponse(w, &model.PostActionIntegrationResponse{
			EphemeralText: "Only the host can end this meeting.",
		})
		return
	}

	updated, eErr := h.endMeetingFor(r.Context(), am)
	if eErr != nil {
		h.internalError(w, "MeetingsPostActionEnd: endMeetingFor", eErr, nethttp.StatusInternalServerError, "end meeting failed")
		return
	}
	if updated == nil {
		// Post update failed; meeting is ended in KV.
		writePostActionResponse(w, &model.PostActionIntegrationResponse{
			EphemeralText: "Meeting ended.",
		})
		return
	}
	writePostActionResponse(w, &model.PostActionIntegrationResponse{Update: updated})
}

// MeetingsPostActionDismiss backs the Decline button on a DM meeting attachment.
// Returns an Update post when the dismissal flips the meeting to MISSED.
func (h *Handlers) MeetingsPostActionDismiss(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body model.PostActionIntegrationRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	channelID, _ := body.Context["channel_id"].(string)
	roomID, _ := body.Context["room_id"].(string)
	if channelID == "" || roomID == "" {
		nethttp.Error(w, "channel_id and room_id required in context", nethttp.StatusBadRequest)
		return
	}
	if h.IsChannelMember == nil || !h.IsChannelMember(channelID, mmUserID) {
		nethttp.Error(w, "forbidden", nethttp.StatusForbidden)
		return
	}

	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, channelID)
	if err != nil {
		writePostActionResponse(w, h.staleMeetingResponse(body.PostId, "This meeting is no longer active."))
		return
	}
	if am.RoomID != roomID {
		writePostActionResponse(w, h.staleMeetingResponse(body.PostId, "This meeting is no longer active."))
		return
	}
	if mmUserID == am.HostUserID {
		writePostActionResponse(w, &model.PostActionIntegrationResponse{
			EphemeralText: "You are the host of this meeting.",
		})
		return
	}

	updated, dErr := h.dismissFor(am, mmUserID)
	if dErr != nil {
		h.internalError(w, "MeetingsPostActionDismiss: dismissFor", dErr, nethttp.StatusInternalServerError, "save dismissal failed")
		return
	}
	if updated != nil {
		writePostActionResponse(w, &model.PostActionIntegrationResponse{Update: updated})
		return
	}
	writePostActionResponse(w, &model.PostActionIntegrationResponse{
		EphemeralText: "Call declined.",
	})
}

func writePostActionResponse(w nethttp.ResponseWriter, resp *model.PostActionIntegrationResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(nethttp.StatusOK)
	_ = json.NewEncoder(w).Encode(resp)
}

// staleMeetingResponse returns an Update when the post is still fetchable, else only an ephemeral.
func (h *Handlers) staleMeetingResponse(postID, ephemeral string) *model.PostActionIntegrationResponse {
	resp := &model.PostActionIntegrationResponse{EphemeralText: ephemeral}
	if postID != "" && h.PostGetter != nil {
		if p, getErr := h.PostGetter(postID); getErr == nil && p != nil {
			resp.Update = p
		}
	}
	return resp
}

type dismissRequest struct {
	ChannelID string `json:"channel_id"`
	RoomID    string `json:"room_id"`
}

// dismissFor records the dismissal and returns the updated post if the dismissal flipped the meeting to MISSED.
func (h *Handlers) dismissFor(am *store.ActiveMeeting, mmUserID string) (*model.Post, error) {
	dismissedSet, err := h.Store.AddDismissal(am.ChannelID, am.RoomID, mmUserID)
	if err != nil {
		return nil, err
	}
	if h.BroadcastFunc != nil {
		h.BroadcastFunc("incoming_call_dismissed", map[string]any{
			"channel_id": am.ChannelID,
			"room_id":    am.RoomID,
			"mm_user_id": mmUserID,
		}, &model.WebsocketBroadcast{ChannelId: am.ChannelID})
	}
	if h.ChannelMembersOf == nil {
		return nil, nil
	}
	members := h.ChannelMembersOf(am.ChannelID)
	recipients := make([]string, 0, len(members))
	for _, uid := range members {
		if uid != am.HostUserID {
			recipients = append(recipients, uid)
		}
	}
	if len(recipients) == 0 || !allIn(dismissedSet, recipients) {
		return nil, nil
	}

	var updated *model.Post
	if am.PostID != "" && h.PostGetter != nil && h.PostUpdater != nil {
		if pp, ge := h.PostGetter(am.PostID); ge == nil && pp != nil {
			post.ApplyMissedStatus(pp, time.Now().UTC(), h.localeOf(am.HostUserID))
			if uErr := h.PostUpdater(pp); uErr == nil {
				updated = pp
			}
		}
	}
	_ = h.Store.DeleteActiveMeeting(am.ChannelID)
	_ = h.Store.DeleteDismissals(am.ChannelID, am.RoomID)
	if h.BroadcastFunc != nil {
		h.BroadcastFunc("meeting_ended", map[string]any{
			"channel_id": am.ChannelID,
			"room_id":    am.RoomID,
		}, &model.WebsocketBroadcast{ChannelId: am.ChannelID})
	}
	return updated, nil
}

// MeetingsDismiss records that the requesting user declined the incoming call.
// When all non-host channel members have declined, the meeting is automatically
// marked MISSED and meeting_ended is broadcast.
func (h *Handlers) MeetingsDismiss(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body dismissRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" || body.RoomID == "" {
		nethttp.Error(w, "channel_id and room_id required", nethttp.StatusBadRequest)
		return
	}
	if h.IsChannelMember == nil || !h.IsChannelMember(body.ChannelID, mmUserID) {
		nethttp.Error(w, "forbidden", nethttp.StatusForbidden)
		return
	}

	am, err := h.Store.LoadActiveMeeting(h.EncryptionKey, body.ChannelID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			w.WriteHeader(nethttp.StatusNoContent)
			return
		}
		h.internalError(w, "MeetingsDismiss: LoadActiveMeeting", err, nethttp.StatusInternalServerError, "load meeting failed")
		return
	}
	if am.RoomID != body.RoomID {
		w.WriteHeader(nethttp.StatusNoContent)
		return
	}

	if _, eErr := h.dismissFor(am, mmUserID); eErr != nil {
		h.internalError(w, "MeetingsDismiss: dismissFor", eErr, nethttp.StatusInternalServerError, "save dismissal failed")
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}

type heartbeatRequest struct {
	ChannelID string `json:"channel_id"`
}

// MeetingsHeartbeat advances LastHeartbeat while any channel member is in the
// meeting, so a meeting is not reaped just because the host left. Returns 204
// silently on race with meeting-end.
func (h *Handlers) MeetingsHeartbeat(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body heartbeatRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" {
		nethttp.Error(w, "channel_id required", nethttp.StatusBadRequest)
		return
	}

	if h.IsChannelMember == nil || !h.IsChannelMember(body.ChannelID, mmUserID) {
		w.WriteHeader(nethttp.StatusNoContent)
		return
	}

	am, raw, err := h.Store.LoadActiveMeetingRaw(h.EncryptionKey, body.ChannelID)
	if err != nil {
		w.WriteHeader(nethttp.StatusNoContent)
		return
	}

	am.LastHeartbeat = time.Now().UTC()
	am.HostHeartbeatReceived = true
	// Conditional write: if end/dismiss/reaper deleted the record between our
	// load and here, the CAS fails and we must not resurrect it.
	ok, sErr := h.Store.SaveActiveMeetingCAS(h.EncryptionKey, am, raw)
	if sErr != nil {
		h.internalError(w, "MeetingsHeartbeat: SaveActiveMeetingCAS", sErr, nethttp.StatusInternalServerError, "save heartbeat failed")
		return
	}
	_ = ok

	w.WriteHeader(nethttp.StatusNoContent)
}

func allIn(set, want []string) bool {
	if len(want) == 0 {
		return true
	}
	m := make(map[string]bool, len(set))
	for _, s := range set {
		m[s] = true
	}
	for _, w := range want {
		if !m[w] {
			return false
		}
	}
	return true
}
