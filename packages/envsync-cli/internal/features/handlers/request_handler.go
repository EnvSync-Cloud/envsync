package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/urfave/cli/v3"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type RequestHandler struct {
	repo      repository.ChangeRequestRepository
	formatter *formatters.BaseFormatter
}

func NewRequestHandler() *RequestHandler {
	return &RequestHandler{
		repo:      repository.NewChangeRequestRepository(),
		formatter: formatters.NewBaseFormatter(),
	}
}

func (h *RequestHandler) CreateDirect(ctx context.Context, cmd *cli.Command) error {
	payload := map[string]any{
		"app_id":             cmd.String("app-id"),
		"target_env_type_id": cmd.String("target-env-type-id"),
		"title":              cmd.String("title"),
		"message":            cmd.String("message"),
	}
	envs, secrets, err := collectChangeRequestEntries(cmd)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if len(envs) > 0 {
		payload["envs"] = envs
	}
	if len(secrets) > 0 {
		payload["secrets"] = secrets
	}
	result, err := h.repo.CreateDirect(ctx, payload)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Change request created: "+result.ID)
}

func (h *RequestHandler) CreatePromotion(ctx context.Context, cmd *cli.Command) error {
	result, err := h.repo.CreatePromotion(ctx, map[string]any{
		"app_id":             cmd.String("app-id"),
		"source_env_type_id": cmd.String("source-env-type-id"),
		"target_env_type_id": cmd.String("target-env-type-id"),
		"title":              cmd.String("title"),
		"message":            cmd.String("message"),
	})
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Promotion request created: "+result.ID)
}

func (h *RequestHandler) List(ctx context.Context, cmd *cli.Command) error {
	items, err := h.repo.List(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, items)
	}
	for _, item := range items {
		fmt.Fprintf(cmd.Writer, "%s\t%s\t%s\t%s\t%s\n", item.ID, item.RequestKind, item.Status, item.AppID, item.Title)
	}
	return nil
}

func (h *RequestHandler) Get(ctx context.Context, cmd *cli.Command) error {
	item, err := h.repo.Get(ctx, cmd.String("id"))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, fmt.Sprintf("Request %s: %s (%s)", item.ID, item.Title, item.Status))
}

func (h *RequestHandler) Approve(ctx context.Context, cmd *cli.Command) error {
	item, err := h.repo.Approve(ctx, cmd.String("id"))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Change request approved: "+item.ID)
}

func (h *RequestHandler) Reject(ctx context.Context, cmd *cli.Command) error {
	item, err := h.repo.Reject(ctx, cmd.String("id"), cmd.String("reason"))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Change request rejected: "+item.ID)
}

func collectChangeRequestEntries(cmd *cli.Command) (envs []map[string]any, secrets []map[string]any, err error) {
	if path := strings.TrimSpace(cmd.String("from-file")); path != "" {
		raw, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil, nil, fmt.Errorf("failed to read --from-file: %w", readErr)
		}
		var file struct {
			Envs    []map[string]any `json:"envs"`
			Secrets []map[string]any `json:"secrets"`
		}
		if unmarshalErr := json.Unmarshal(raw, &file); unmarshalErr != nil {
			return nil, nil, fmt.Errorf("failed to parse --from-file JSON")
		}
		envs = append(envs, file.Envs...)
		secrets = append(secrets, file.Secrets...)
	}
	for _, pair := range cmd.StringSlice("env") {
		key, value, ok := splitKeyValue(pair)
		if !ok {
			return nil, nil, fmt.Errorf("invalid --env %q: expected KEY=VALUE", pair)
		}
		envs = append(envs, map[string]any{"key": key, "operation": "CREATE", "proposed_value": value})
	}
	for _, pair := range cmd.StringSlice("secret") {
		key, value, ok := splitKeyValue(pair)
		if !ok {
			return nil, nil, fmt.Errorf("invalid --secret entry: expected KEY=VALUE")
		}
		secrets = append(secrets, map[string]any{"key": key, "operation": "CREATE", "proposed_value": value})
	}
	if key := cmd.String("env-key"); key != "" {
		envs = append(envs, map[string]any{
			"key":            key,
			"operation":      cmd.String("env-operation"),
			"proposed_value": cmd.String("env-value"),
		})
	}
	if key := cmd.String("secret-key"); key != "" {
		secrets = append(secrets, map[string]any{
			"key":            key,
			"operation":      cmd.String("secret-operation"),
			"proposed_value": cmd.String("secret-value"),
		})
	}
	return envs, secrets, nil
}

func splitKeyValue(pair string) (string, string, bool) {
	key, value, found := strings.Cut(pair, "=")
	if !found || strings.TrimSpace(key) == "" {
		return "", "", false
	}
	return key, value, true
}

func (h *RequestHandler) Cancel(ctx context.Context, cmd *cli.Command) error {
	item, err := h.repo.Cancel(ctx, cmd.String("id"))
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, item)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "Change request cancelled: "+item.ID)
}
