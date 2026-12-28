package repository

import (
	"context"
	"fmt"
	"net/url"
)

type AccessGroupResponse struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	StepUpRequired bool    `json:"step_up_required"`
	AppID          *string `json:"app_id"`
	EnvTypeID      *string `json:"env_type_id"`
}

type AccessGroupRepository interface {
	List(ctx context.Context) ([]AccessGroupResponse, error)
	Create(ctx context.Context, payload map[string]any) (AccessGroupResponse, error)
	Get(ctx context.Context, name string) (AccessGroupResponse, error)
	Update(ctx context.Context, name string, payload map[string]any) (AccessGroupResponse, error)
	Delete(ctx context.Context, name string) error
}

type accessGroupRepo struct{}

func NewAccessGroupRepository() AccessGroupRepository {
	return &accessGroupRepo{}
}

func (r *accessGroupRepo) List(ctx context.Context) ([]AccessGroupResponse, error) {
	client := createHTTPClient()
	var result []AccessGroupResponse
	resp, err := client.R().SetContext(ctx).SetResult(&result).Get("/api/machine_vault/access-groups")
	if err != nil {
		return nil, err
	}
	if resp.IsStatusFailure() {
		return nil, fmt.Errorf("list access groups failed: %s", resp.String())
	}
	return result, nil
}

func (r *accessGroupRepo) Create(ctx context.Context, payload map[string]any) (AccessGroupResponse, error) {
	client := createHTTPClient()
	var result AccessGroupResponse
	resp, err := client.R().SetContext(ctx).SetBody(payload).SetResult(&result).Post("/api/machine_vault/access-groups")
	if err != nil {
		return AccessGroupResponse{}, err
	}
	if resp.IsStatusFailure() {
		return AccessGroupResponse{}, fmt.Errorf("create access group failed: %s", resp.String())
	}
	return result, nil
}

func (r *accessGroupRepo) Get(ctx context.Context, name string) (AccessGroupResponse, error) {
	client := createHTTPClient()
	var result AccessGroupResponse
	resp, err := client.R().SetContext(ctx).SetResult(&result).Get(fmt.Sprintf("/api/machine_vault/access-groups/%s", url.PathEscape(name)))
	if err != nil {
		return AccessGroupResponse{}, err
	}
	if resp.IsStatusFailure() {
		return AccessGroupResponse{}, fmt.Errorf("get access group failed: %s", resp.String())
	}
	return result, nil
}

func (r *accessGroupRepo) Update(ctx context.Context, name string, payload map[string]any) (AccessGroupResponse, error) {
	client := createHTTPClient()
	var result AccessGroupResponse
	resp, err := client.R().SetContext(ctx).SetBody(payload).SetResult(&result).Patch(fmt.Sprintf("/api/machine_vault/access-groups/%s", url.PathEscape(name)))
	if err != nil {
		return AccessGroupResponse{}, err
	}
	if resp.IsStatusFailure() {
		return AccessGroupResponse{}, fmt.Errorf("update access group failed: %s", resp.String())
	}
	return result, nil
}

func (r *accessGroupRepo) Delete(ctx context.Context, name string) error {
	client := createHTTPClient()
	resp, err := client.R().SetContext(ctx).Delete(fmt.Sprintf("/api/machine_vault/access-groups/%s", url.PathEscape(name)))
	if err != nil {
		return err
	}
	if resp.IsStatusFailure() {
		return fmt.Errorf("delete access group failed: %s", resp.String())
	}
	return nil
}
