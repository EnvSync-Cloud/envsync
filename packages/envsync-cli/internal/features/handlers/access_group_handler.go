package handlers

import (
	"context"
	"fmt"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type AccessGroupHandler struct {
	repo      repository.AccessGroupRepository
	formatter *formatters.BaseFormatter
}

func NewAccessGroupHandler() *AccessGroupHandler {
	return &AccessGroupHandler{
		repo:      repository.NewAccessGroupRepository(),
		formatter: formatters.NewBaseFormatter(),
	}
}

func (h *AccessGroupHandler) List(ctx context.Context, cmd *cli.Command) error {
	items, err := h.repo.List(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, items)
	}
	for _, item := range items {
		fmt.Fprintf(cmd.Writer, "%s\t%s\t%t\n", item.Name, item.ID, item.StepUpRequired)
	}
	return nil
}

func (h *AccessGroupHandler) Get(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	item, err := h.repo.Get(ctx, name)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	return h.formatter.FormatJSON(cmd.Writer, item)
}

func (h *AccessGroupHandler) Create(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	payload := map[string]any{
		"name":             name,
		"step_up_required": cmd.Bool("step-up"),
	}
	if appID := strings.TrimSpace(cmd.String("app-id")); appID != "" {
		payload["app_id"] = appID
	}
	if envTypeID := strings.TrimSpace(cmd.String("env-type-id")); envTypeID != "" {
		payload["env_type_id"] = envTypeID
	}
	item, err := h.repo.Create(ctx, payload)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Access group created: "+item.Name)
}

func (h *AccessGroupHandler) Update(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	payload := map[string]any{}
	if cmd.IsSet("step-up") {
		payload["step_up_required"] = cmd.Bool("step-up")
	}
	if appID := strings.TrimSpace(cmd.String("app-id")); appID != "" {
		payload["app_id"] = appID
	}
	if envTypeID := strings.TrimSpace(cmd.String("env-type-id")); envTypeID != "" {
		payload["env_type_id"] = envTypeID
	}
	if len(payload) == 0 {
		return h.formatter.FormatError(cmd.ErrWriter, "provide --step-up, --app-id, or --env-type-id")
	}
	item, err := h.repo.Update(ctx, name, payload)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Access group updated: "+item.Name)
}

func (h *AccessGroupHandler) Delete(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	if err := h.repo.Delete(ctx, name); err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, map[string]string{"name": name, "message": "Access group deleted"})
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Access group deleted: "+name)
}
