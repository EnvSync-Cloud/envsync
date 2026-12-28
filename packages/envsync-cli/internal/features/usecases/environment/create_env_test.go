package environment

import (
	"context"
	"testing"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
)

func TestCreateEnvUseCase_RequiresNameAndApp(t *testing.T) {
	uc := &createEnvUseCase{envService: &mockEnvTypeService{}}
	if _, err := uc.Execute(context.Background(), domain.EnvType{AppID: "app-1"}); err == nil {
		t.Fatal("want name validation error")
	}
	if _, err := uc.Execute(context.Background(), domain.EnvType{Name: "staging"}); err == nil {
		t.Fatal("want app id validation error")
	}
}

func TestUpdateEnvUseCase_RequiresIDAndName(t *testing.T) {
	uc := &updateEnvUseCase{envService: &mockEnvTypeService{}}
	if _, err := uc.Execute(context.Background(), domain.EnvType{Name: "staging"}); err == nil {
		t.Fatal("want id validation error")
	}
	if _, err := uc.Execute(context.Background(), domain.EnvType{ID: "env-1"}); err == nil {
		t.Fatal("want name validation error")
	}
}
