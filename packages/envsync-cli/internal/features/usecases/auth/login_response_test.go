package auth

import (
	"errors"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

func TestSavedLoginResponseReportsApprovalWait(t *testing.T) {
	response, ok := savedLoginResponse(repository.ErrDeviceApprovalPending)
	if !ok || response == nil {
		t.Fatal("expected a login response")
	}
	if !response.Success {
		t.Fatal("pending approval is not a completed sign-in")
	}
	if response.Message != "Signed in. This device is waiting for approval." {
		t.Fatalf("message = %q", response.Message)
	}
}

func TestSavedLoginResponseKeepsTheActiveMessage(t *testing.T) {
	response, ok := savedLoginResponse(nil)
	if !ok || response == nil || !response.Success {
		t.Fatal("expected the active login response")
	}
	if response.Message != "Login successful! You are now authenticated." {
		t.Fatalf("message = %q", response.Message)
	}
}

func TestSavedLoginResponsePassesOtherSaveErrors(t *testing.T) {
	if _, ok := savedLoginResponse(errors.New("failed to save refresh/access token")); ok {
		t.Fatal("a save failure was reported as a completed login")
	}
}
