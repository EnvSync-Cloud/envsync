package handlers

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/urfave/cli/v3"
)

func TestConfirmOverwritePromptAndAnswers(t *testing.T) {
	cases := []struct {
		name   string
		answer string
		want   bool
	}{
		{name: "y", answer: "y\n", want: true},
		{name: "Y", answer: "Y\n", want: true},
		{name: "yes", answer: "yes\n", want: true},
		{name: "YES", answer: " YES \n", want: true},
		{name: "empty", answer: "\n", want: false},
		{name: "n", answer: "n\n", want: false},
		{name: "other", answer: "nope\n", want: false},
		{name: "eof yes", answer: "y", want: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var stderr bytes.Buffer
			cmd := &cli.Command{ErrWriter: &stderr}
			ok, err := confirmOverwrite(cmd, strings.NewReader(tc.answer), ".env.staging")
			if err != nil {
				t.Fatalf("confirm: %v", err)
			}
			if ok != tc.want {
				t.Fatalf("accepted = %v, want %v", ok, tc.want)
			}
			if !strings.Contains(stderr.String(), "Overwrite .env.staging? [y/N]") {
				t.Fatalf("prompt = %q", stderr.String())
			}
		})
	}
}

type failReader struct{}

func (failReader) Read([]byte) (int, error) {
	return 0, errors.New("boom")
}

func TestConfirmOverwriteReadError(t *testing.T) {
	cmd := &cli.Command{ErrWriter: io.Discard}
	ok, err := confirmOverwrite(cmd, failReader{}, ".env.staging")
	if err == nil || ok {
		t.Fatalf("ok=%v err=%v, want a read error", ok, err)
	}
}
