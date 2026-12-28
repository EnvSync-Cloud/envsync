package repository

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOnboardRepositoryAgainstHTTPTest(t *testing.T) {
	const pollSecret = "poll-secret"
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/onboard/sessions", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["email"] != "ada@example.com" || body["client"] != "cli" {
			t.Errorf("create body = %#v", body)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"session_id":  "ob_1",
			"poll_secret": pollSecret,
			"user_code":   "WDJB-MJHT",
			"browser_url": "http://localhost:8002/onboard?sid=ob_1",
			"expires_in":  900,
			"interval":    1,
			"cli_login": map[string]any{
				"device_code": "device",
				"client_id":   "envsync-cli",
				"token_url":   "http://localhost/oauth/token",
			},
		})
	})
	mux.HandleFunc("GET /api/onboard/sessions/ob_1", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+pollSecret {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "pending_cli",
			"mcp":    map[string]string{"url": "https://mcp.envsync.cloud", "transport": "streamable-http", "auth": "pending_oauth"},
		})
	})
	mux.HandleFunc("POST /api/onboard/sessions/ob_1/cli-ready", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+pollSecret {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"completed"}`))
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	repo := NewOnboardRepositoryWithBaseURL(server.URL)
	ctx := context.Background()
	created, err := repo.CreateSession(ctx, "ada@example.com", "test")
	if err != nil {
		t.Fatal(err)
	}
	if created.SessionID != "ob_1" || created.PollSecret != pollSecret {
		t.Fatalf("created = %+v", created)
	}

	poll, status, err := repo.PollSession(ctx, created.SessionID, created.PollSecret)
	if err != nil || status != 200 || poll.Status != "pending_cli" {
		t.Fatalf("poll status=%d err=%v body=%+v", status, err, poll)
	}
	if poll.MCP.URL != "https://mcp.envsync.cloud" {
		t.Fatalf("mcp = %+v", poll.MCP)
	}

	if err := repo.MarkCliReady(ctx, created.SessionID, created.PollSecret); err != nil {
		t.Fatal(err)
	}
}
