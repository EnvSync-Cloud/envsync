package repository

import (
	"errors"
	"testing"
)

func TestParseDeviceTokenStatus(t *testing.T) {
	if err := ParseDeviceTokenStatus(400, []byte(`{"error":"authorization_pending"}`)); !errors.Is(err, ErrAuthorizationPending) {
		t.Fatalf("pending: %v", err)
	}
	if err := ParseDeviceTokenStatus(400, []byte(`{"error":"slow_down"}`)); !errors.Is(err, ErrSlowDown) {
		t.Fatalf("slow_down: %v", err)
	}
	if err := ParseDeviceTokenStatus(400, []byte(`{"error":"access_denied"}`)); !errors.Is(err, ErrDeviceAccessDenied) {
		t.Fatalf("denied: %v", err)
	}
	if err := ParseDeviceTokenStatus(400, []byte(`{"error":"expired_token"}`)); !errors.Is(err, ErrDeviceCodeExpired) {
		t.Fatalf("expired: %v", err)
	}
	if err := ParseDeviceTokenStatus(200, []byte(`{"access_token":"x"}`)); err != nil {
		t.Fatalf("ok: %v", err)
	}
}
