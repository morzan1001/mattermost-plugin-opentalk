package opentalk

import "time"

// Room represents the OpenTalk-Controller's room resource as returned by
// GET/POST /v1/rooms. Note: the API returns "id", not "room_id".
type Room struct {
	ID          string    `json:"id"`
	CreatedBy   User      `json:"created_by"`
	CreatedAt   time.Time `json:"created_at"`
	Password    *string   `json:"password,omitempty"`
	WaitingRoom bool      `json:"waiting_room"`
	GuestAccess string    `json:"guest_access,omitempty"`
}

type User struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	Title       string `json:"title,omitempty"`
	FirstName   string `json:"firstname"`
	LastName    string `json:"lastname"`
	DisplayName string `json:"display_name"`
	AvatarURL   string `json:"avatar_url,omitempty"`
}

// CreateRoomRequest mirrors PostRoomsRequestBody from the controller's
// OpenAPI. All fields are optional.
type CreateRoomRequest struct {
	EnableSIP     bool    `json:"enable_sip"`
	WaitingRoom   bool    `json:"waiting_room"`
	E2EEncryption bool    `json:"e2e_encryption"`
	Password      *string `json:"password,omitempty"`
}

// Invite is returned by POST /v1/rooms/{id}/invites.
type Invite struct {
	InviteCode string     `json:"invite_code"`
	RoomID     string     `json:"room_id"`
	Active     bool       `json:"active"`
	CreatedAt  time.Time  `json:"created"`
	UpdatedAt  time.Time  `json:"updated"`
	Expiration *time.Time `json:"expiration,omitempty"`
}

type CreateInviteRequest struct {
	Expiration *time.Time `json:"expiration,omitempty"`
}

// StartRequest is the body for POST /v1/rooms/{id}/start (registered users).
type StartRequest struct {
	DeviceSecret string `json:"device_secret"`
	DisplayName  string `json:"display_name,omitempty"`
	Resumption   string `json:"resumption,omitempty"`
}

// StartInvitedRequest is the body for POST /v1/rooms/{id}/start_invited.
type StartInvitedRequest struct {
	InviteCode   string `json:"invite_code"`
	DeviceSecret string `json:"device_secret"`
	DisplayName  string `json:"display_name"`
	Password     string `json:"password,omitempty"`
	Resumption   string `json:"resumption,omitempty"`
}

// The controller returns {ticket, resumption}; the webapp builds the WS-URL from a configured base.
type StartResponse struct {
	Ticket     string `json:"ticket"`
	Resumption string `json:"resumption"`
}

// GuestAccess decides whether callers that are neither owner nor invitee (every Mattermost user but the host) get in.
type GuestAccess string

const (
	GuestAccessWaitingRoom  GuestAccess = "waiting_room"
	GuestAccessDirectAccess GuestAccess = "direct_access"
)

// CreateEventRequest holds the caller-chosen fields of POST /v1/events; CreateEvent fixes the event kind.
type CreateEventRequest struct {
	Title       string      `json:"title"`
	Description string      `json:"description"`
	GuestAccess GuestAccess `json:"guest_access"`
}

type Event struct {
	ID   string    `json:"id"`
	Room EventRoom `json:"room"`
}

type EventRoom struct {
	ID     string  `json:"id"`
	CallIn *CallIn `json:"call_in,omitempty"`
}

// CallIn is sent only when the controller has [call_in] configured and the room allows call-in.
type CallIn struct {
	Tel      string `json:"tel"`
	ID       string `json:"id"`
	Password string `json:"password"`
}

// UserProfile decodes only the fields of GET /v1/users/me whose shape is the same on 0.35 and 3.0.
type UserProfile struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}
