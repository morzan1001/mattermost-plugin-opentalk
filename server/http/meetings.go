package http

import (
	"context"
	"encoding/json"
	"errors"
	nethttp "net/http"

	"github.com/gorilla/mux"
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/i18n"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/meeting"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Meetings is the meeting lifecycle, implemented by meeting.Service.
type Meetings interface {
	Create(ctx context.Context, channelID, hostID, deviceSecret string) (*meeting.Started, error)
	Join(ctx context.Context, channelID, roomID, userID, deviceSecret string) (string, error)
	EndByHost(ctx context.Context, channelID, roomID, userID string) (*model.Post, error)
	Dismiss(ctx context.Context, channelID, roomID, userID string, reason meeting.DismissReason) (meeting.Dismissal, *model.Post, error)
	Heartbeat(channelID, roomID, userID string) error
	Card(channelID, postID, userID string) *model.Post
	Active(channelID, userID string) (*meeting.ActiveSnapshot, error)
}

type createMeetingRequest struct {
	ChannelID    string `json:"channel_id"`
	DeviceSecret string `json:"device_secret"`
}

type createMeetingResponse struct {
	RoomID       string `json:"room_id"`
	PostID       string `json:"post_id"`
	WebSocketURL string `json:"websocket_url"`
}

// MeetingsCreate handles POST /api/v1/meetings: it creates a meeting in the channel and starts the
// requesting user as its host.
func (h *Handlers) MeetingsCreate(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}

	var body createMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ChannelID == "" || body.DeviceSecret == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	started, err := h.Meetings.Create(r.Context(), body.ChannelID, mmUserID, body.DeviceSecret)
	switch {
	case errors.Is(err, store.ErrMeetingAlreadyActive):
		writeJSON(w, nethttp.StatusConflict, map[string]any{
			"error":        codeMeetingActive,
			"room_id":      started.Meeting.RoomID,
			"post_id":      started.Meeting.PostID,
			"host_user_id": started.Meeting.HostUserID,
		})
		return
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
		return
	case err != nil:
		h.failOpenTalk(w, "MeetingsCreate", err)
		return
	}

	writeJSON(w, nethttp.StatusOK, createMeetingResponse{
		RoomID:       started.Meeting.RoomID,
		PostID:       started.Meeting.PostID,
		WebSocketURL: started.WebSocketURL,
	})
}

type joinMeetingRequest struct {
	ChannelID    string `json:"channel_id"`
	DeviceSecret string `json:"device_secret"`
}

type joinMeetingResponse struct {
	WebSocketURL string `json:"websocket_url"`
}

// MeetingsJoin handles POST /api/v1/meetings/{room_id}/join.
func (h *Handlers) MeetingsJoin(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	roomID := mux.Vars(r)["room_id"]

	var body joinMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ChannelID == "" || body.DeviceSecret == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	websocketURL, err := h.Meetings.Join(r.Context(), body.ChannelID, roomID, mmUserID, body.DeviceSecret)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
		return
	case errors.Is(err, meeting.ErrNoMeeting):
		writeError(w, nethttp.StatusNotFound, codeNotFound)
		return
	case err != nil:
		h.failOpenTalk(w, "MeetingsJoin", err)
		return
	}

	writeJSON(w, nethttp.StatusOK, joinMeetingResponse{WebSocketURL: websocketURL})
}

type endMeetingRequest struct {
	ChannelID string `json:"channel_id"`
}

// MeetingsEnd handles POST /api/v1/meetings/end: the host ends the channel's meeting for everyone.
// A 502 means the meeting ended in Mattermost but not in OpenTalk, so the host's client dismisses
// everyone in the room itself.
func (h *Handlers) MeetingsEnd(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body endMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ChannelID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	_, err := h.Meetings.EndByHost(r.Context(), body.ChannelID, "", mmUserID)
	switch {
	case errors.Is(err, meeting.ErrNoMeeting):
		writeError(w, nethttp.StatusNotFound, codeNotFound)
	case errors.Is(err, meeting.ErrNotHost), errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case errors.Is(err, meeting.ErrEventNotDeleted):
		writeError(w, nethttp.StatusBadGateway, eventNotDeletedCode(err))
	case err != nil:
		h.internalError(w, "MeetingsEnd", err)
	default:
		w.WriteHeader(nethttp.StatusNoContent)
	}
}

var (
	replyNoLongerActive = i18n.Translatable{DE: "Dieser Anruf ist nicht mehr aktiv.", EN: "This call is no longer active."}
	replyOnlyHostEnds   = i18n.Translatable{DE: "Nur der Gastgeber kann diesen Anruf beenden.", EN: "Only the host can end this call."}
	replyEnded          = i18n.Translatable{DE: "Anruf beendet.", EN: "Call ended."}
	replyEndedHereOnly  = i18n.Translatable{
		DE: "Der Anruf ist in Mattermost beendet, in OpenTalk ist das Beenden aber fehlgeschlagen: Wer noch im OpenTalk-Raum ist, bleibt verbunden.",
		EN: "The call has ended in Mattermost, but ending it in OpenTalk failed: anyone still in the OpenTalk room stays connected.",
	}
	replyYouAreHost = i18n.Translatable{DE: "Du bist der Gastgeber dieses Anrufs.", EN: "You are the host of this call."}
	replyDeclined   = i18n.Translatable{DE: "Anruf abgelehnt.", EN: "Call declined."}
)

// postActionContext returns the channel and room a meeting card's action button names.
func postActionContext(body *model.PostActionIntegrationRequest) (channelID, roomID string) {
	channelID, _ = body.Context["channel_id"].(string)
	roomID, _ = body.Context["room_id"].(string)
	return channelID, roomID
}

// MeetingsPostActionEnd backs the End button on a meeting card.
func (h *Handlers) MeetingsPostActionEnd(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body model.PostActionIntegrationRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}
	channelID, roomID := postActionContext(&body)
	if channelID == "" || roomID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	locale := h.LocaleOf(mmUserID)
	card, err := h.Meetings.EndByHost(r.Context(), channelID, roomID, mmUserID)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case errors.Is(err, meeting.ErrNoMeeting):
		writePostActionResponse(w, h.staleMeetingResponse(channelID, body.PostId, mmUserID, i18n.T(locale, replyNoLongerActive)))
	case errors.Is(err, meeting.ErrNotHost):
		writePostActionResponse(w, &model.PostActionIntegrationResponse{EphemeralText: i18n.T(locale, replyOnlyHostEnds)})
	case errors.Is(err, meeting.ErrEventNotDeleted):
		writePostActionResponse(w, &model.PostActionIntegrationResponse{Update: card, EphemeralText: i18n.T(locale, replyEndedHereOnly)})
	case err != nil:
		h.internalError(w, "MeetingsPostActionEnd", err)
	case card == nil:
		writePostActionResponse(w, &model.PostActionIntegrationResponse{EphemeralText: i18n.T(locale, replyEnded)})
	default:
		writePostActionResponse(w, &model.PostActionIntegrationResponse{Update: card})
	}
}

// MeetingsPostActionDismiss backs the Decline button on a DM or GM meeting card.
func (h *Handlers) MeetingsPostActionDismiss(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body model.PostActionIntegrationRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}
	channelID, roomID := postActionContext(&body)
	if channelID == "" || roomID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	locale := h.LocaleOf(mmUserID)
	outcome, card, err := h.Meetings.Dismiss(r.Context(), channelID, roomID, mmUserID, meeting.DismissDeclined)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsPostActionDismiss", err)
	case outcome == meeting.NothingToDecline:
		writePostActionResponse(w, h.staleMeetingResponse(channelID, body.PostId, mmUserID, i18n.T(locale, replyNoLongerActive)))
	case outcome == meeting.HostDeclined:
		writePostActionResponse(w, &model.PostActionIntegrationResponse{EphemeralText: i18n.T(locale, replyYouAreHost)})
	case card != nil:
		writePostActionResponse(w, &model.PostActionIntegrationResponse{Update: card})
	default:
		writePostActionResponse(w, &model.PostActionIntegrationResponse{EphemeralText: i18n.T(locale, replyDeclined)})
	}
}

func writePostActionResponse(w nethttp.ResponseWriter, resp *model.PostActionIntegrationResponse) {
	writeJSON(w, nethttp.StatusOK, resp)
}

// staleMeetingResponse refreshes the clicked card with its current state when it is a meeting card the user can read.
func (h *Handlers) staleMeetingResponse(channelID, postID, mmUserID, ephemeral string) *model.PostActionIntegrationResponse {
	return &model.PostActionIntegrationResponse{
		EphemeralText: ephemeral,
		Update:        h.Meetings.Card(channelID, postID, mmUserID),
	}
}

type dismissRequest struct {
	ChannelID string `json:"channel_id"`
	RoomID    string `json:"room_id"`

	// Reason is "timeout" when the ring ran out; absent or "declined" means the user declined.
	Reason string `json:"reason"`
}

// MeetingsDismiss records that the requesting user dismissed the incoming call. Once every
// recipient dismissed and nobody answered, the call ends as missed.
func (h *Handlers) MeetingsDismiss(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body dismissRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ChannelID == "" || body.RoomID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	reason := meeting.DismissDeclined
	if body.Reason == string(meeting.DismissTimeout) {
		reason = meeting.DismissTimeout
	}
	_, _, err := h.Meetings.Dismiss(r.Context(), body.ChannelID, body.RoomID, mmUserID, reason)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsDismiss", err)
	default:
		w.WriteHeader(nethttp.StatusNoContent)
	}
}

type heartbeatRequest struct {
	ChannelID string `json:"channel_id"`
	RoomID    string `json:"room_id"`
}

// MeetingsHeartbeat handles POST /api/v1/meetings/heartbeat, which the webapp sends while it is in a meeting.
func (h *Handlers) MeetingsHeartbeat(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	var body heartbeatRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.ChannelID == "" || body.RoomID == "" {
		writeError(w, nethttp.StatusBadRequest, codeBadRequest)
		return
	}

	if err := h.Meetings.Heartbeat(body.ChannelID, body.RoomID, mmUserID); err != nil {
		h.internalError(w, "MeetingsHeartbeat", err)
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}
