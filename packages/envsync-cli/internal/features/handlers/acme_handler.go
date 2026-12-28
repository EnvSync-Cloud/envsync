package handlers

import (
	"context"
	"fmt"

	"github.com/urfave/cli/v3"

	sdk "github.com/EnvSync-Cloud/envsync/sdks/envsync-go-sdk/sdk"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/formatters"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/repository"
)

type acmeAPI interface {
	ListEab(ctx context.Context) (sdk.AcmeEabListResponse, error)
	CreateEab(ctx context.Context) (*sdk.AcmeEabCreatedResponse, error)
	ListCertificates(ctx context.Context) (sdk.AcmeCertificateListResponse, error)
	RevokeCertificate(ctx context.Context, id string, req *sdk.RevokeAcmeCertificateRequest) (*sdk.RevokeAcmeCertificateResponse, error)
}

type liveAcmeAPI struct{}

func (liveAcmeAPI) ListEab(ctx context.Context) (sdk.AcmeEabListResponse, error) {
	return repository.GetManagementClient().Acme.ListAcmeEab(ctx)
}

func (liveAcmeAPI) CreateEab(ctx context.Context) (*sdk.AcmeEabCreatedResponse, error) {
	return repository.GetManagementClient().Acme.CreateAcmeEab(ctx)
}

func (liveAcmeAPI) ListCertificates(ctx context.Context) (sdk.AcmeCertificateListResponse, error) {
	return repository.GetManagementClient().Acme.ListAcmeCertificates(ctx)
}

func (liveAcmeAPI) RevokeCertificate(ctx context.Context, id string, req *sdk.RevokeAcmeCertificateRequest) (*sdk.RevokeAcmeCertificateResponse, error) {
	return repository.GetManagementClient().Acme.RevokeAcmeCertificate(ctx, id, req)
}

type AcmeHandler struct {
	api       acmeAPI
	formatter *formatters.BaseFormatter
}

func NewAcmeHandler() *AcmeHandler {
	return &AcmeHandler{api: liveAcmeAPI{}, formatter: formatters.NewBaseFormatter()}
}

func (h *AcmeHandler) ListEab(ctx context.Context, cmd *cli.Command) error {
	keys, err := h.api.ListEab(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, keys)
	}
	for _, key := range keys {
		if key == nil {
			continue
		}
		_, _ = cmd.Writer.Write([]byte(key.Id + "\t" + key.Kid + "\n"))
	}
	return nil
}

func (h *AcmeHandler) CreateEab(ctx context.Context, cmd *cli.Command) error {
	created, err := h.api.CreateEab(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, created)
	}
	return h.formatter.FormatSuccess(
		cmd.Writer,
		"ACME EAB created. Copy hmac_key now; EnvSync does not display it again.\nkid: "+created.Kid+"\nhmac_key: "+created.HmacKey,
	)
}

func (h *AcmeHandler) ListCertificates(ctx context.Context, cmd *cli.Command) error {
	certs, err := h.api.ListCertificates(ctx)
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, certs)
	}
	for _, cert := range certs {
		if cert == nil {
			continue
		}
		serial := cert.Id
		if cert.SerialHex != nil && *cert.SerialHex != "" {
			serial = *cert.SerialHex
		}
		_, _ = cmd.Writer.Write([]byte(cert.Id + "\t" + serial + "\t" + cert.Status + "\n"))
	}
	return nil
}

func (h *AcmeHandler) RevokeCertificate(ctx context.Context, cmd *cli.Command) error {
	id := cmd.String("id")
	if id == "" {
		return h.formatter.FormatError(cmd.ErrWriter, "id is required")
	}
	reason := cmd.Int("reason")
	result, err := h.api.RevokeCertificate(ctx, id, &sdk.RevokeAcmeCertificateRequest{Reason: &reason})
	if err != nil {
		return h.formatter.FormatError(cmd.ErrWriter, err.Error())
	}
	if cmd.Bool("json") {
		return h.formatter.FormatJSON(cmd.Writer, result)
	}
	return h.formatter.FormatSuccess(cmd.Writer, fmt.Sprintf("ACME certificate revoked: %s", result.Id))
}
