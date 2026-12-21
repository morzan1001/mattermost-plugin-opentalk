package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
)

// ErrMeetingAlreadyActive means the channel already has a meeting; the caller gets that meeting instead.
var ErrMeetingAlreadyActive = errors.New("meeting already active in this channel")

// ActiveMeeting is the state of a channel's running meeting. Every write after the first is a
// compare-and-set, so concurrent joins, declines, heartbeats and ends never overwrite each other.
type ActiveMeeting struct {
	ChannelID     string    `json:"channel_id"`
	EventID       string    `json:"event_id"`
	RoomID        string    `json:"room_id"`
	HostUserID    string    `json:"host_user_id"`
	PostID        string    `json:"post_id"`
	CreatedAt     time.Time `json:"created_at"`
	LastHeartbeat time.Time `json:"last_heartbeat"`
	// RungAt is when the channel was last rung (DM, GM) or shown the toast.
	RungAt time.Time `json:"rung_at"`
	// Joiners are the users other than the host who asked to join. A call someone answered can no longer be missed.
	Joiners []string `json:"joiners,omitempty"`
	// Dismissed are the recipients who declined the call.
	Dismissed []string `json:"dismissed,omitempty"`
	// DialInNumber, DialInID and DialInPIN are the event's call-in details, set only when they are shown.
	DialInNumber string `json:"dial_in_number,omitempty"`
	DialInID     string `json:"dial_in_id,omitempty"`
	DialInPIN    string `json:"dial_in_pin,omitempty"`

	// HostHeartbeatReceived flips to true the first time any participant's
	// webapp reports a heartbeat against this meeting. Until then (e.g. a
	// mobile-only host) the reaper grants a longer initial grace before reaping.
	HostHeartbeatReceived bool `json:"host_heartbeat_received,omitempty"`
}

const meetingKeyPrefix = "meeting_"

func meetingKey(channelID string) string {
	return meetingKeyPrefix + channelID
}

func decodeActiveMeeting(encKey []byte, key string, raw []byte) (*ActiveMeeting, error) {
	plain, err := crypto.Decrypt(encKey, raw, []byte(key))
	if errors.Is(err, crypto.ErrDecrypt) {
		return nil, ErrUndecryptable
	}
	if err != nil {
		return nil, fmt.Errorf("decrypt ActiveMeeting: %w", err)
	}
	var am ActiveMeeting
	if err := json.Unmarshal(plain, &am); err != nil {
		return nil, fmt.Errorf("unmarshal ActiveMeeting: %w", err)
	}
	return &am, nil
}

func encodeActiveMeeting(encKey []byte, am *ActiveMeeting) ([]byte, error) {
	raw, err := json.Marshal(am)
	if err != nil {
		return nil, fmt.Errorf("marshal ActiveMeeting: %w", err)
	}
	return crypto.Encrypt(encKey, raw, []byte(meetingKey(am.ChannelID)))
}

// CreateActiveMeetingAtomic persists am only if no meeting exists for the
// same channel. Returns ErrMeetingAlreadyActive when another node won the
// race. The Mattermost KV CAS guarantees this even across cluster nodes.
func (s *Store) CreateActiveMeetingAtomic(encKey []byte, am *ActiveMeeting) error {
	value, err := encodeActiveMeeting(encKey, am)
	if err != nil {
		return err
	}
	ok, appErr := s.api.KVSetWithOptions(meetingKey(am.ChannelID), value, model.PluginKVSetOptions{
		Atomic:   true,
		OldValue: nil,
	})
	if appErr != nil {
		return appErr
	}
	if !ok {
		return ErrMeetingAlreadyActive
	}
	return nil
}

func (s *Store) LoadActiveMeeting(encKey []byte, channelID string) (*ActiveMeeting, error) {
	am, _, err := s.LoadActiveMeetingRaw(encKey, channelID)
	return am, err
}

// LoadActiveMeetingRaw also returns the stored value as the precondition for the CAS writes. It is
// returned with ErrUndecryptable as well, so the caller can remove that record.
func (s *Store) LoadActiveMeetingRaw(encKey []byte, channelID string) (*ActiveMeeting, []byte, error) {
	key := meetingKey(channelID)
	raw, err := s.Get(key)
	if err != nil {
		return nil, nil, err
	}
	am, err := decodeActiveMeeting(encKey, key, raw)
	if errors.Is(err, ErrUndecryptable) {
		return nil, raw, err
	}
	if err != nil {
		return nil, nil, err
	}
	return am, raw, nil
}

// SaveActiveMeetingCAS writes am only if the stored value still equals prev. It returns false when
// the record changed or was deleted meanwhile, so no write can bring back an ended meeting.
func (s *Store) SaveActiveMeetingCAS(encKey []byte, am *ActiveMeeting, prev []byte) (bool, error) {
	value, err := encodeActiveMeeting(encKey, am)
	if err != nil {
		return false, err
	}
	ok, appErr := s.api.KVSetWithOptions(meetingKey(am.ChannelID), value, model.PluginKVSetOptions{
		Atomic:   true,
		OldValue: prev,
	})
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// DeleteActiveMeetingCAS deletes the channel's meeting only if the stored value still equals prev.
func (s *Store) DeleteActiveMeetingCAS(channelID string, prev []byte) (bool, error) {
	ok, appErr := s.api.KVCompareAndDelete(meetingKey(channelID), prev)
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// ListActiveMeetings returns every meeting record. Records that no longer decrypt, which happens
// after TokenEncryptionKey was regenerated, are removed: nothing could read, end or replace them.
func (s *Store) ListActiveMeetings(encKey []byte) ([]*ActiveMeeting, error) {
	const perPage = 200
	var keys []string
	// All keys are listed before any is deleted, because a delete shifts the pages.
	for page := 0; ; page++ {
		batch, appErr := s.api.KVList(page, perPage)
		if appErr != nil {
			return nil, appErr
		}
		for _, k := range batch {
			if strings.HasPrefix(k, meetingKeyPrefix) {
				keys = append(keys, k)
			}
		}
		if len(batch) < perPage {
			break
		}
	}

	out := make([]*ActiveMeeting, 0, len(keys))
	for _, k := range keys {
		raw, err := s.Get(k)
		if errors.Is(err, ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		am, err := decodeActiveMeeting(encKey, k, raw)
		if errors.Is(err, ErrUndecryptable) {
			if _, appErr := s.api.KVCompareAndDelete(k, raw); appErr != nil {
				return nil, appErr
			}
			s.api.LogWarn("[opentalk] removed a meeting record that no longer decrypts", "key", k)
			continue
		}
		if err != nil {
			return nil, err
		}
		out = append(out, am)
	}
	return out, nil
}
