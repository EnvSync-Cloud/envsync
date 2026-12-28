package handlers

import (
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type IdentityHandler struct {
	repo      repository.IdentityRepository
	formatter *formatters.BaseFormatter
}

func NewIdentityHandler() *IdentityHandler {
	return &IdentityHandler{
		repo:      repository.NewIdentityRepository(),
		formatter: formatters.NewBaseFormatter(),
	}
}

func (h *IdentityHandler) List(ctx context.Context, cmd *cli.Command) error {
	items, err := h.repo.List(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		safe := make([]repository.MachineIdentityResponse, 0, len(items))
		for _, item := range items {
			item.Token = ""
			safe = append(safe, item)
		}
		return h.formatter.FormatJSON(cmd.Writer, safe)
	}
	for _, item := range items {
		fmt.Fprintf(cmd.Writer, "%s\t%s\t%s\t%s\n", item.ID, item.Name, item.Kind, item.Status)
	}
	return nil
}

func (h *IdentityHandler) Create(ctx context.Context, cmd *cli.Command) error {
	name := strings.TrimSpace(cmd.String("name"))
	kind := strings.TrimSpace(cmd.String("kind"))
	keyPath := strings.TrimSpace(cmd.String("device-key-file"))
	if name == "" || kind == "" || keyPath == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name, kind, and device-key-file are required")
	}
	if kind != "agent" && kind != "ci" {
		return h.formatter.FormatError(cmd.ErrWriter, "kind must be agent or ci")
	}
	deviceKey, err := os.ReadFile(keyPath)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, "failed to read device-key-file")
	}
	payload := map[string]any{
		"name":       name,
		"kind":       kind,
		"device_key": string(deviceKey),
	}
	if cmd.IsSet("lifetime-seconds") {
		payload["lifetime_seconds"] = int(cmd.Int("lifetime-seconds"))
	}
	created, err := h.repo.Create(ctx, payload)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, created)
	}
	msg := "Machine identity created: " + created.ID
	if created.Token != "" {
		msg += "\nToken: " + created.Token + "\nStore this token now; it is not shown again."
	}
	return h.formatter.FormatSuccess(cmd.Writer, msg)
}

func (h *IdentityHandler) Rotate(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	rotated, err := h.repo.Rotate(ctx, id)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, rotated)
	}
	msg := "Machine identity rotated: " + rotated.ID
	if rotated.Token != "" {
		msg += "\nToken: " + rotated.Token + "\nStore this token now; it is not shown again."
	}
	return h.formatter.FormatSuccess(cmd.Writer, msg)
}

func (h *IdentityHandler) Revoke(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	if err := h.repo.Revoke(ctx, id); err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, map[string]string{"id": id, "message": "Machine identity revoked"})
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Machine identity revoked: "+id)
}
