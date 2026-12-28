package handlers

import (
	"context"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type apiKeyAPI interface {
	List(ctx context.Context) (sdk.ApiKeysResponse, error)
	Create(ctx context.Context, req *sdk.CreateApiKeyRequest) (*sdk.CreateApiKeyResponse, error)
	Revoke(ctx context.Context, id string) error
}

type liveApiKeyAPI struct{}

func (liveApiKeyAPI) List(ctx context.Context) (sdk.ApiKeysResponse, error) {
	return repository.GetManagementClient().ApiKeys.GetAllApiKeys(ctx)
}

func (liveApiKeyAPI) Create(ctx context.Context, req *sdk.CreateApiKeyRequest) (*sdk.CreateApiKeyResponse, error) {
	return repository.GetManagementClient().ApiKeys.CreateApiKey(ctx, req)
}

func (liveApiKeyAPI) Revoke(ctx context.Context, id string) error {
	_, err := repository.GetManagementClient().ApiKeys.DeleteApiKey(ctx, id)
	return err
}

type ApiKeyHandler struct {
	api       apiKeyAPI
	formatter *formatters.BaseFormatter
}

func NewApiKeyHandler() *ApiKeyHandler {
	return &ApiKeyHandler{api: liveApiKeyAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *ApiKeyHandler) List(ctx context.Context, cmd *cli.Command) error {
	keys, err := h.api.List(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, keys)
	}
	for _, key := range keys {
		hint := ""
		if key.KeyHint != nil {
			hint = *key.KeyHint
		}
		_, _ = cmd.Writer.Write([]byte(key.Id + "\t" + key.Description + "\t" + hint + "\n"))
	}
	return nil
}

func (h *ApiKeyHandler) Create(ctx context.Context, cmd *cli.Command) error {
	name := cmd.String("name")
	if name == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "name is required")
	}
	req := &sdk.CreateApiKeyRequest{Name: name}
	if desc := cmd.String("description"); desc != "" {
		req.Description = &desc
	}
	created, err := h.api.Create(ctx, req)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, created)
	}
	return h.formatter.FormatSuccess(cmd.Writer, "API key created: "+created.Id+"\nKey: "+created.Key)
}

func (h *ApiKeyHandler) Revoke(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	if err := h.api.Revoke(ctx, id); err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, map[string]string{"id": id, "message": "API key revoked"})
	}
	return h.formatter.FormatSuccess(cmd.Writer, "API key revoked: "+id)
}
