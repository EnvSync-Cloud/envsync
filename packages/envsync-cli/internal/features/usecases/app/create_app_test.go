package app

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/services"
)

type fakeAppService struct {
	services.ApplicationService
}

func (fakeAppService) GetAllApps(context.Context) ([]domain.Application, error) { return nil, nil }

func (fakeAppService) CreateApp(_ context.Context, app *domain.Application) (domain.Application, error) {
	return domain.Application{ID: "app-1", Name: app.Name}, nil
}

// fakeEnvTypeService rejects duplicate names the way the API does.
type fakeEnvTypeService struct {
	services.EnvTypeService
	mu      sync.Mutex
	stored  []domain.EnvType
	created []string
}

func (f *fakeEnvTypeService) GetEnvTypesByAppID(context.Context, string) ([]domain.EnvType, error) {
	return slices.Clone(f.stored), nil
}

func (f *fakeEnvTypeService) CreateEnvType(_ context.Context, envType *domain.EnvType) (domain.EnvType, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, existing := range f.stored {
		if existing.Name == envType.Name {
			return domain.EnvType{}, errors.New("Environment name already exists in this project")
		}
	}
	out := *envType
	out.ID = "new-" + envType.Name
	f.stored = append(f.stored, out)
	f.created = append(f.created, envType.Name)
	return out, nil
}

func TestCreateAppDefaultTypes(t *testing.T) {
	for name, tc := range map[string]struct {
		stored        []domain.EnvType
		wantCreated   []string
		wantDevelopID string
	}{
		"API already made Development": {
			stored:        []domain.EnvType{{ID: "api-dev", Name: "Development", IsDefault: true}},
			wantCreated:   []string{"Production", "Staging"},
			wantDevelopID: "api-dev",
		},
		"API made none": {
			wantCreated:   []string{"Development", "Production", "Staging"},
			wantDevelopID: "new-Development",
		},
	} {
		t.Run(name, func(t *testing.T) {
			envs := &fakeEnvTypeService{stored: tc.stored}
			uc := &createAppUseCase{appService: fakeAppService{}, envService: envs}

			got, err := uc.Execute(context.Background(), domain.Application{Name: "payments", EnvTypes: domain.DefaultEnvTypes})
			if err != nil {
				t.Fatalf("create failed: %v", err)
			}

			slices.Sort(envs.created)
			if !slices.Equal(envs.created, tc.wantCreated) {
				t.Fatalf("created = %v, want %v", envs.created, tc.wantCreated)
			}
			ids := map[string]string{}
			for _, envType := range got.EnvTypes {
				ids[envType.Name] = envType.ID
			}
			if len(got.EnvTypes) != 3 || ids["Development"] != tc.wantDevelopID {
				t.Fatalf("reported env types = %+v", got.EnvTypes)
			}
		})
	}
}
