package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/crypto"
)

// DeviceFlow is a pending device-code connect as the user sees it. The device code itself stays in
// the memory of the node that polls for it.
type DeviceFlow struct {
	UserCode                string    `json:"user_code"`
	VerificationURI         string    `json:"verification_uri"`
	VerificationURIComplete string    `json:"verification_uri_complete,omitempty"`
	ExpiresAt               time.Time `json:"expires_at"`
	Interval                int64     `json:"interval"`
}

func DeviceFlowKey(mmUserID string) string {
	return hashKey("device_flow_", mmUserID)
}

func deviceFlowLimitKey(mmUserID string) string {
	return hashKey("device_flow_limit_", mmUserID)
}

// SaveDeviceFlow replaces the user's flow for ttl and returns the stored value, the precondition for
// DeleteDeviceFlowCAS.
func (s *Store) SaveDeviceFlow(encKey []byte, mmUserID string, flow *DeviceFlow, ttl time.Duration) ([]byte, error) {
	raw, err := json.Marshal(flow)
	if err != nil {
		return nil, fmt.Errorf("marshal DeviceFlow: %w", err)
	}
	key := DeviceFlowKey(mmUserID)
	encrypted, err := crypto.Encrypt(encKey, raw, []byte(key))
	if err != nil {
		return nil, fmt.Errorf("encrypt DeviceFlow: %w", err)
	}
	if err := s.Set(key, encrypted, expirySeconds(ttl)); err != nil {
		return nil, err
	}
	return encrypted, nil
}

func (s *Store) LoadDeviceFlow(encKey []byte, mmUserID string) (*DeviceFlow, error) {
	key := DeviceFlowKey(mmUserID)
	encrypted, err := s.Get(key)
	if err != nil {
		return nil, err
	}
	raw, err := crypto.Decrypt(encKey, encrypted, []byte(key))
	if errors.Is(err, crypto.ErrDecrypt) {
		return nil, ErrUndecryptable
	}
	if err != nil {
		return nil, fmt.Errorf("decrypt DeviceFlow: %w", err)
	}
	var flow DeviceFlow
	if err := json.Unmarshal(raw, &flow); err != nil {
		return nil, fmt.Errorf("unmarshal DeviceFlow: %w", err)
	}
	return &flow, nil
}

// DeleteDeviceFlowCAS removes the flow only while it is still the one stored as prev, so a flow that
// was replaced or cancelled cannot complete.
func (s *Store) DeleteDeviceFlowCAS(mmUserID string, prev []byte) (bool, error) {
	ok, appErr := s.api.KVCompareAndDelete(DeviceFlowKey(mmUserID), prev)
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// DeleteDeviceFlow removes whatever flow the user has and reports whether there was one.
func (s *Store) DeleteDeviceFlow(mmUserID string) (bool, error) {
	current, err := s.Get(DeviceFlowKey(mmUserID))
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return s.DeleteDeviceFlowCAS(mmUserID, current)
}

// ClaimDeviceFlowStart reserves a start for the user, cluster-wide; it is false while an earlier claim
// of the last window holds.
func (s *Store) ClaimDeviceFlowStart(mmUserID string, window time.Duration) (bool, error) {
	ok, appErr := s.api.KVSetWithOptions(deviceFlowLimitKey(mmUserID), []byte{1}, model.PluginKVSetOptions{
		Atomic:          true,
		OldValue:        nil,
		ExpireInSeconds: expirySeconds(window),
	})
	if appErr != nil {
		return false, appErr
	}
	return ok, nil
}

// ReleaseDeviceFlowStart gives a claim back whose start produced no code.
func (s *Store) ReleaseDeviceFlowStart(mmUserID string) error {
	return s.Delete(deviceFlowLimitKey(mmUserID))
}

func expirySeconds(d time.Duration) int64 {
	return int64(math.Ceil(d.Seconds()))
}
