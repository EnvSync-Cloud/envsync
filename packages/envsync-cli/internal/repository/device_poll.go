package repository

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

var (
	ErrAuthorizationPending = errors.New("authorization_pending")
	ErrSlowDown             = errors.New("slow_down")
	ErrDeviceAccessDenied   = errors.New("access_denied")
	ErrDeviceCodeExpired    = errors.New("expired_token")
)

type deviceTokenError struct {
	Error string `json:"error"`
}

// ParseDeviceTokenStatus maps an RFC 8628 token response to retry or fail.
func ParseDeviceTokenStatus(status int, body []byte) error {
	var parsed deviceTokenError
	_ = json.Unmarshal(body, &parsed)
	switch parsed.Error {
	case "authorization_pending":
		return ErrAuthorizationPending
	case "slow_down":
		return ErrSlowDown
	case "access_denied":
		return ErrDeviceAccessDenied
	case "expired_token":
		return ErrDeviceCodeExpired
	}
	if status == http.StatusOK {
		return nil
	}
	if parsed.Error != "" {
		return fmt.Errorf("device token error: %s", parsed.Error)
	}
	return fmt.Errorf("unexpected status code while fetching login token: %d", status)
}
