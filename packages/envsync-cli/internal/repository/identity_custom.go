package repository

import (
	"context"
	"fmt"
)

type MachineIdentityResponse struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Kind          string `json:"kind"`
	Status        string `json:"status"`
	Token         string `json:"token,omitempty"`
	DeviceKeyHint string `json:"device_key_hint,omitempty"`
}

type IdentityRepository interface {
	List(ctx context.Context) ([]MachineIdentityResponse, error)
	Create(ctx context.Context, payload map[string]any) (MachineIdentityResponse, error)
	Rotate(ctx context.Context, id string) (MachineIdentityResponse, error)
	Revoke(ctx context.Context, id string) error
}

type identityRepo struct{}

func NewIdentityRepository() IdentityRepository {
	return &identityRepo{}
}

func (r *identityRepo) List(ctx context.Context) ([]MachineIdentityResponse, error) {
	client := createHTTPClient()
	var result []MachineIdentityResponse
	resp, err := client.R().SetContext(ctx).SetResult(&result).Get("/api/machine_vault/identities")
	if err != nil {
		return nil, err
	}
	if resp.IsStatusFailure() {
		return nil, fmt.Errorf("list identities failed: %s", resp.String())
	}
	return result, nil
}

func (r *identityRepo) Create(ctx context.Context, payload map[string]any) (MachineIdentityResponse, error) {
	client := createHTTPClient()
	var result MachineIdentityResponse
	resp, err := client.R().SetContext(ctx).SetBody(payload).SetResult(&result).Post("/api/machine_vault/identities")
	if err != nil {
		return MachineIdentityResponse{}, err
	}
	if resp.IsStatusFailure() {
		return MachineIdentityResponse{}, fmt.Errorf("create identity failed: %s", resp.String())
	}
	return result, nil
}

func (r *identityRepo) Rotate(ctx context.Context, id string) (MachineIdentityResponse, error) {
	client := createHTTPClient()
	var result MachineIdentityResponse
	resp, err := client.R().SetContext(ctx).SetResult(&result).Post(fmt.Sprintf("/api/machine_vault/identities/%s/rotate", id))
	if err != nil {
		return MachineIdentityResponse{}, err
	}
	if resp.IsStatusFailure() {
		return MachineIdentityResponse{}, fmt.Errorf("rotate identity failed: %s", resp.String())
	}
	return result, nil
}

func (r *identityRepo) Revoke(ctx context.Context, id string) error {
	client := createHTTPClient()
	resp, err := client.R().SetContext(ctx).Post(fmt.Sprintf("/api/machine_vault/identities/%s/revoke", id))
	if err != nil {
		return err
	}
	if resp.IsStatusFailure() {
		return fmt.Errorf("revoke identity failed: %s", resp.String())
	}
	return nil
}
