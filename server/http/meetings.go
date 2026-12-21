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
	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

// Meetings is the meeting lifecycle, implemented by meeting.Service.
type Meetings interface {
	Create(ctx context.Context, channelID, hostID, deviceSecret string) (*meeting.Started, error)
	Join(ctx context.Context, channelID, roomID, userID, deviceSecret string) (*opentalk.StartResponse, error)
	EndByHost(ctx context.Context, channelID, roomID, userID string) (*model.Post, error)
	Dismiss(ctx context.Context, channelID, roomID, userID string) (meeting.Dismissal, *model.Post, error)
	Heartbeat(channelID, userID string) error
	Card(channelID, postID, userID string) *model.Post
}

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

// MeetingsCreate handles POST /api/v1/meetings: it creates a meeting in the channel and starts the
// requesting user as its host.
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

	started, err := h.Meetings.Create(r.Context(), body.ChannelID, mmUserID, body.DeviceSecret)
	switch {
	case errors.Is(err, store.ErrMeetingAlreadyActive):
		writeJSON(w, nethttp.StatusConflict, map[string]any{
			"error":        "meeting already active in this channel",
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
		RoomID:            started.Meeting.RoomID,
		Token:             started.Start.Token,
		RoomserverAddress: started.Start.RoomserverAddress,
		RoomserverURL:     h.RoomserverURL,
		PostID:            started.Meeting.PostID,
	})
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

// MeetingsJoin handles POST /api/v1/meetings/{room_id}/join.
func (h *Handlers) MeetingsJoin(w nethttp.ResponseWriter, r *nethttp.Request) {
	mmUserID := r.Header.Get("Mattermost-User-ID")
	if mmUserID == "" {
		writeError(w, nethttp.StatusUnauthorized, codeUnauthorized)
		return
	}
	roomID := mux.Vars(r)["room_id"]

	var body joinMeetingRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	if body.ChannelID == "" || body.DeviceSecret == "" {
		nethttp.Error(w, "channel_id and device_secret are required", nethttp.StatusBadRequest)
		return
	}

	start, err := h.Meetings.Join(r.Context(), body.ChannelID, roomID, mmUserID, body.DeviceSecret)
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

	writeJSON(w, nethttp.StatusOK, joinMeetingResponse{
		Token:             start.Token,
		RoomserverAddress: start.RoomserverAddress,
		RoomserverURL:     h.RoomserverURL,
	})
}

type endMeetingRequest struct {
	ChannelID string `json:"channel_id"`
}

// MeetingsEnd handles POST /api/v1/meetings/end: the host ends the channel's meeting for everyone.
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

	_, err := h.Meetings.EndByHost(r.Context(), body.ChannelID, "", mmUserID)
	switch {
	case errors.Is(err, meeting.ErrNoMeeting):
		writeError(w, nethttp.StatusNotFound, codeNotFound)
	case errors.Is(err, meeting.ErrNotHost):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsEnd", err, nethttp.StatusInternalServerError, "end meeting failed")
	default:
		w.WriteHeader(nethttp.StatusNoContent)
	}
}

var (
	replyNoLongerActive = i18n.Translatable{DE: "Dieses Meeting ist nicht mehr aktiv.", EN: "This meeting is no longer active."}
	replyOnlyHostEnds   = i18n.Translatable{DE: "Nur der Host kann dieses Meeting beenden.", EN: "Only the host can end this meeting."}
	replyEnded          = i18n.Translatable{DE: "Meeting beendet.", EN: "Meeting ended."}
	replyYouAreHost     = i18n.Translatable{DE: "Du bist der Host dieses Meetings.", EN: "You are the host of this meeting."}
	replyDeclined       = i18n.Translatable{DE: "Anruf abgelehnt.", EN: "Call declined."}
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
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	channelID, roomID := postActionContext(&body)
	if channelID == "" || roomID == "" {
		nethttp.Error(w, "channel_id and room_id required in context", nethttp.StatusBadRequest)
		return
	}

	locale := h.localeOf(mmUserID)
	card, err := h.Meetings.EndByHost(r.Context(), channelID, roomID, mmUserID)
	switch {
	case errors.Is(err, meeting.ErrNoMeeting):
		writePostActionResponse(w, h.staleMeetingResponse(channelID, body.PostId, mmUserID, i18n.T(locale, replyNoLongerActive)))
	case errors.Is(err, meeting.ErrNotHost):
		writePostActionResponse(w, &model.PostActionIntegrationResponse{EphemeralText: i18n.T(locale, replyOnlyHostEnds)})
	case err != nil:
		h.internalError(w, "MeetingsPostActionEnd", err, nethttp.StatusInternalServerError, "end meeting failed")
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
		nethttp.Error(w, "bad request: "+err.Error(), nethttp.StatusBadRequest)
		return
	}
	channelID, roomID := postActionContext(&body)
	if channelID == "" || roomID == "" {
		nethttp.Error(w, "channel_id and room_id required in context", nethttp.StatusBadRequest)
		return
	}

	locale := h.localeOf(mmUserID)
	outcome, card, err := h.Meetings.Dismiss(r.Context(), channelID, roomID, mmUserID)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsPostActionDismiss", err, nethttp.StatusInternalServerError, "save dismissal failed")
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
}

// MeetingsDismiss records that the requesting user declined the incoming call. Once every
// recipient declined and nobody answered, the call ends as missed.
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

	_, _, err := h.Meetings.Dismiss(r.Context(), body.ChannelID, body.RoomID, mmUserID)
	switch {
	case errors.Is(err, meeting.ErrForbidden):
		writeError(w, nethttp.StatusForbidden, codeForbidden)
	case err != nil:
		h.internalError(w, "MeetingsDismiss", err, nethttp.StatusInternalServerError, "save dismissal failed")
	default:
		w.WriteHeader(nethttp.StatusNoContent)
	}
}

type heartbeatRequest struct {
	ChannelID string `json:"channel_id"`
}

// MeetingsHeartbeat handles POST /api/v1/meetings/heartbeat, which the webapp sends while it is in a meeting.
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

	if err := h.Meetings.Heartbeat(body.ChannelID, mmUserID); err != nil {
		h.internalError(w, "MeetingsHeartbeat", err, nethttp.StatusInternalServerError, "save heartbeat failed")
		return
	}
	w.WriteHeader(nethttp.StatusNoContent)
}
