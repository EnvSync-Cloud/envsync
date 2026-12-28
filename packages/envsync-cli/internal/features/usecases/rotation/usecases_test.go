package rotation

import (
	"context"
	"errors"
	"testing"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"
)

// mockRotationService implements services.RotationService for testing.
type mockRotationService struct {
	listPoliciesFn       func(ctx context.Context, req *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error)
	getPolicyFn          func(ctx context.Context, id string) (*sdk.RotationPolicyResponse, error)
	createPolicyFn       func(ctx context.Context, req *sdk.CreateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error)
	updatePolicyFn       func(ctx context.Context, id string, req *sdk.UpdateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error)
	deletePolicyFn       func(ctx context.Context, id string) error
	triggerRotationFn    func(ctx context.Context, id string) (*sdk.TriggerRotationResponse, error)
	getRotationStatesFn  func(ctx context.Context, id string) (sdk.RotationStatesResponse, error)
	revokeExpiredCredsFn func(ctx context.Context) (*sdk.RevokeOldCredentialResponse, error)
}

func (m *mockRotationService) ListPolicies(ctx context.Context, req *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
	return m.listPoliciesFn(ctx, req)
}

func (m *mockRotationService) GetPolicy(ctx context.Context, id string) (*sdk.RotationPolicyResponse, error) {
	return m.getPolicyFn(ctx, id)
}

func (m *mockRotationService) CreatePolicy(ctx context.Context, req *sdk.CreateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error) {
	if m.createPolicyFn != nil {
		return m.createPolicyFn(ctx, req)
	}
	return &sdk.RotationPolicyResponse{Id: "pol-new"}, nil
}

func (m *mockRotationService) UpdatePolicy(ctx context.Context, id string, req *sdk.UpdateRotationPolicyRequest) (*sdk.RotationPolicyResponse, error) {
	if m.updatePolicyFn != nil {
		return m.updatePolicyFn(ctx, id, req)
	}
	return &sdk.RotationPolicyResponse{Id: id}, nil
}

func (m *mockRotationService) DeletePolicy(ctx context.Context, id string) error {
	if m.deletePolicyFn != nil {
		return m.deletePolicyFn(ctx, id)
	}
	return nil
}

func (m *mockRotationService) TriggerRotation(ctx context.Context, id string) (*sdk.TriggerRotationResponse, error) {
	return m.triggerRotationFn(ctx, id)
}

func (m *mockRotationService) GetRotationStates(ctx context.Context, id string) (sdk.RotationStatesResponse, error) {
	return m.getRotationStatesFn(ctx, id)
}

func (m *mockRotationService) RevokeExpiredCredentials(ctx context.Context) (*sdk.RevokeOldCredentialResponse, error) {
	return m.revokeExpiredCredsFn(ctx)
}

var errService = errors.New("service error")

// --- ListPoliciesUseCase ---

func TestListPoliciesUseCase_Execute(t *testing.T) {
	expectedPolicies := sdk.RotationPoliciesResponse{
		&sdk.RotationPolicyResponse{Id: "p1", AppId: "a1"},
		&sdk.RotationPolicyResponse{Id: "p2", AppId: "a2"},
	}

	tests := []struct {
		name      string
		mockFn    func(ctx context.Context, req *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error)
		wantErr   bool
		wantCount int
	}{
		{
			name: "success with results",
			mockFn: func(_ context.Context, _ *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
				return expectedPolicies, nil
			},
			wantErr:   false,
			wantCount: 2,
		},
		{
			name: "success with empty list",
			mockFn: func(_ context.Context, _ *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
				return sdk.RotationPoliciesResponse{}, nil
			},
			wantErr:   false,
			wantCount: 0,
		},
		{
			name: "service error",
			mockFn: func(_ context.Context, _ *sdk.GetRotationPoliciesRequest) (sdk.RotationPoliciesResponse, error) {
				return nil, errService
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			uc := &listPoliciesUseCase{
				rotationService: &mockRotationService{
					listPoliciesFn: tt.mockFn,
				},
			}

			resp, err := uc.Execute(context.Background(), &sdk.GetRotationPoliciesRequest{})

			if tt.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				var rotErr *RotationError
				if !errors.As(err, &rotErr) {
					t.Fatalf("expected *RotationError, got %T", err)
				}
				if rotErr.Code != RotationErrorCodeServiceError {
					t.Errorf("expected error code '%s', got '%s'", RotationErrorCodeServiceError, rotErr.Code)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(resp) != tt.wantCount {
				t.Errorf("expected %d policies, got %d", tt.wantCount, len(resp))
			}
		})
	}
}

// --- GetPolicyUseCase ---

func TestGetPolicyUseCase_Execute(t *testing.T) {
	expectedPolicy := &sdk.RotationPolicyResponse{
		Id:    "policy-123",
		AppId: "app-456",
	}

	tests := []struct {
		name        string
		id          string
		mockFn      func(ctx context.Context, id string) (*sdk.RotationPolicyResponse, error)
		wantErr     bool
		wantErrCode string
	}{
		{
			name: "success",
			id:   "policy-123",
			mockFn: func(_ context.Context, id string) (*sdk.RotationPolicyResponse, error) {
				if id != "policy-123" {
					t.Errorf("expected ID 'policy-123', got '%s'", id)
				}
				return expectedPolicy, nil
			},
			wantErr: false,
		},
		{
			name:        "empty ID returns validation error",
			id:          "",
			mockFn:      nil,
			wantErr:     true,
			wantErrCode: RotationErrorCodeValidation,
		},
		{
			name: "service error returns service error",
			id:   "policy-123",
			mockFn: func(_ context.Context, _ string) (*sdk.RotationPolicyResponse, error) {
				return nil, errService
			},
			wantErr:     true,
			wantErrCode: RotationErrorCodeServiceError,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			uc := &getPolicyUseCase{
				rotationService: &mockRotationService{
					getPolicyFn: tt.mockFn,
				},
			}

			resp, err := uc.Execute(context.Background(), tt.id)

			if tt.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				var rotErr *RotationError
				if !errors.As(err, &rotErr) {
					t.Fatalf("expected *RotationError, got %T", err)
				}
				if rotErr.Code != tt.wantErrCode {
					t.Errorf("expected error code '%s', got '%s'", tt.wantErrCode, rotErr.Code)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if resp == nil {
				t.Fatal("expected non-nil response")
			}
			if resp.Id != "policy-123" {
				t.Errorf("expected policy ID 'policy-123', got '%s'", resp.Id)
			}
		})
	}
}

// --- TriggerRotationUseCase ---

func TestTriggerRotationUseCase_Execute(t *testing.T) {
	expectedResp := &sdk.TriggerRotationResponse{
		Message:             "rotation triggered",
		RotationStateId:     "state-123",
		NewCredentialStored: true,
	}

	tests := []struct {
		name        string
		id          string
		mockFn      func(ctx context.Context, id string) (*sdk.TriggerRotationResponse, error)
		wantErr     bool
		wantErrCode string
	}{
		{
			name: "success",
			id:   "policy-123",
			mockFn: func(_ context.Context, id string) (*sdk.TriggerRotationResponse, error) {
				if id != "policy-123" {
					t.Errorf("expected ID 'policy-123', got '%s'", id)
				}
				return expectedResp, nil
			},
			wantErr: false,
		},
		{
			name:        "empty ID returns validation error",
			id:          "",
			mockFn:      nil,
			wantErr:     true,
			wantErrCode: RotationErrorCodeValidation,
		},
		{
			name: "service error returns service error",
			id:   "policy-123",
			mockFn: func(_ context.Context, _ string) (*sdk.TriggerRotationResponse, error) {
				return nil, errService
			},
			wantErr:     true,
			wantErrCode: RotationErrorCodeServiceError,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			uc := &triggerRotationUseCase{
				rotationService: &mockRotationService{
					triggerRotationFn: tt.mockFn,
				},
			}

			resp, err := uc.Execute(context.Background(), tt.id)

			if tt.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				var rotErr *RotationError
				if !errors.As(err, &rotErr) {
					t.Fatalf("expected *RotationError, got %T", err)
				}
				if rotErr.Code != tt.wantErrCode {
					t.Errorf("expected error code '%s', got '%s'", tt.wantErrCode, rotErr.Code)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if resp == nil {
				t.Fatal("expected non-nil response")
			}
			if resp.Message != "rotation triggered" {
				t.Errorf("expected message 'rotation triggered', got '%s'", resp.Message)
			}
		})
	}
}

// --- GetRotationStatesUseCase ---

func TestGetRotationStatesUseCase_Execute(t *testing.T) {
	expectedStates := sdk.RotationStatesResponse{
		&sdk.RotationStateResponse{Id: "s1", RotationPolicyId: "policy-123"},
		&sdk.RotationStateResponse{Id: "s2", RotationPolicyId: "policy-123"},
	}

	tests := []struct {
		name        string
		id          string
		mockFn      func(ctx context.Context, id string) (sdk.RotationStatesResponse, error)
		wantErr     bool
		wantErrCode string
		wantCount   int
	}{
		{
			name: "success with results",
			id:   "policy-123",
			mockFn: func(_ context.Context, id string) (sdk.RotationStatesResponse, error) {
				if id != "policy-123" {
					t.Errorf("expected ID 'policy-123', got '%s'", id)
				}
				return expectedStates, nil
			},
			wantErr:   false,
			wantCount: 2,
		},
		{
			name: "success with empty states",
			id:   "policy-123",
			mockFn: func(_ context.Context, _ string) (sdk.RotationStatesResponse, error) {
				return sdk.RotationStatesResponse{}, nil
			},
			wantErr:   false,
			wantCount: 0,
		},
		{
			name:        "empty ID returns validation error",
			id:          "",
			mockFn:      nil,
			wantErr:     true,
			wantErrCode: RotationErrorCodeValidation,
		},
		{
			name: "service error returns service error",
			id:   "policy-123",
			mockFn: func(_ context.Context, _ string) (sdk.RotationStatesResponse, error) {
				return nil, errService
			},
			wantErr:     true,
			wantErrCode: RotationErrorCodeServiceError,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			uc := &getRotationStatesUseCase{
				rotationService: &mockRotationService{
					getRotationStatesFn: tt.mockFn,
				},
			}

			resp, err := uc.Execute(context.Background(), tt.id)

			if tt.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				var rotErr *RotationError
				if !errors.As(err, &rotErr) {
					t.Fatalf("expected *RotationError, got %T", err)
				}
				if rotErr.Code != tt.wantErrCode {
					t.Errorf("expected error code '%s', got '%s'", tt.wantErrCode, rotErr.Code)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(resp) != tt.wantCount {
				t.Errorf("expected %d states, got %d", tt.wantCount, len(resp))
			}
		})
	}
}

// --- RevokeExpiredCredentialsUseCase ---

func TestRevokeExpiredCredentialsUseCase_Execute(t *testing.T) {
	expectedResp := &sdk.RevokeOldCredentialResponse{
		Message:   "expired credentials revoked",
		RevokedAt: "2025-01-15T10:00:00Z",
	}

	tests := []struct {
		name    string
		mockFn  func(ctx context.Context) (*sdk.RevokeOldCredentialResponse, error)
		wantErr bool
	}{
		{
			name: "success",
			mockFn: func(_ context.Context) (*sdk.RevokeOldCredentialResponse, error) {
				return expectedResp, nil
			},
			wantErr: false,
		},
		{
			name: "service error",
			mockFn: func(_ context.Context) (*sdk.RevokeOldCredentialResponse, error) {
				return nil, errService
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			uc := &revokeExpiredCredentialsUseCase{
				rotationService: &mockRotationService{
					revokeExpiredCredsFn: tt.mockFn,
				},
			}

			resp, err := uc.Execute(context.Background())

			if tt.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				var rotErr *RotationError
				if !errors.As(err, &rotErr) {
					t.Fatalf("expected *RotationError, got %T", err)
				}
				if rotErr.Code != RotationErrorCodeServiceError {
					t.Errorf("expected error code '%s', got '%s'", RotationErrorCodeServiceError, rotErr.Code)
				}
				return
			}

			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if resp == nil {
				t.Fatal("expected non-nil response")
			}
			if resp.Message != "expired credentials revoked" {
				t.Errorf("expected message 'expired credentials revoked', got '%s'", resp.Message)
			}
		})
	}
}

// --- Error type tests ---

func TestRotationError_Error(t *testing.T) {
	tests := []struct {
		name     string
		err      *RotationError
		expected string
	}{
		{
			name: "with cause",
			err: &RotationError{
				Code:    RotationErrorCodeServiceError,
				Message: "operation failed",
				Cause:   errors.New("underlying error"),
			},
			expected: "operation failed: underlying error",
		},
		{
			name: "without cause",
			err: &RotationError{
				Code:    RotationErrorCodeValidation,
				Message: "validation failed",
			},
			expected: "validation failed",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.err.Error() != tt.expected {
				t.Errorf("expected '%s', got '%s'", tt.expected, tt.err.Error())
			}
		})
	}
}

func TestRotationError_Unwrap(t *testing.T) {
	cause := errors.New("root cause")
	rotErr := &RotationError{
		Code:    RotationErrorCodeServiceError,
		Message: "wrapped",
		Cause:   cause,
	}

	if !errors.Is(rotErr, cause) {
		t.Error("expected Unwrap to return the cause error")
	}
}

func TestNewValidationError(t *testing.T) {
	cause := errors.New("bad input")
	err := NewValidationError("validation failed", cause)

	if err.Code != RotationErrorCodeValidation {
		t.Errorf("expected code '%s', got '%s'", RotationErrorCodeValidation, err.Code)
	}
	if err.Message != "validation failed" {
		t.Errorf("expected message 'validation failed', got '%s'", err.Message)
	}
	if !errors.Is(err, cause) {
		t.Error("expected error to wrap the cause")
	}
}

func TestNewNotFoundError(t *testing.T) {
	cause := errors.New("not found")
	err := NewNotFoundError("resource missing", cause)

	if err.Code != RotationErrorCodeNotFound {
		t.Errorf("expected code '%s', got '%s'", RotationErrorCodeNotFound, err.Code)
	}
	if !errors.Is(err, cause) {
		t.Error("expected error to wrap the cause")
	}
}

func TestNewServiceError(t *testing.T) {
	cause := errors.New("internal")
	err := NewServiceError("service down", cause)

	if err.Code != RotationErrorCodeServiceError {
		t.Errorf("expected code '%s', got '%s'", RotationErrorCodeServiceError, err.Code)
	}
	if !errors.Is(err, cause) {
		t.Error("expected error to wrap the cause")
	}
}

func TestCreatePolicyUseCase_Execute(t *testing.T) {
	uc := &createPolicyUseCase{rotationService: &mockRotationService{}}
	if _, err := uc.Execute(context.Background(), &sdk.CreateRotationPolicyRequest{}); err == nil {
		t.Fatal("want validation error")
	}
	got, err := uc.Execute(context.Background(), &sdk.CreateRotationPolicyRequest{
		AppId: "app-1", EnvTypeId: "env-1", VariableKey: "DB_PASSWORD", ScheduleCron: "0 * * * *",
	})
	if err != nil || got == nil || got.Id != "pol-new" {
		t.Fatalf("create: err=%v got=%v", err, got)
	}
}
