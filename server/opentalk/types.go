package opentalk

// StartRequest is the body of POST /v1/rooms/{id}/start. The controller ignores display names here;
// they are sent in signaling (core:enter_room).
type StartRequest struct {
	// DeviceSecret must be 16..255 bytes; a guest's participant id is derived from it.
	DeviceSecret string `json:"device_secret"`
}

// StartResponse carries a single-use signaling token that expires 30 s after issue.
type StartResponse struct {
	Token string `json:"token"`
	// RoomserverAddress is scheme://host/ of the plugin's own request as the controller saw it, with a trailing slash.
	RoomserverAddress string `json:"roomserver_address"`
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
