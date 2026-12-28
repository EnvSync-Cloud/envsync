package formatters

import (
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/presentation/style"
)

// PullOutputSummary is the masked result of pull --output. It carries the
// destination, the variable count, and added, changed, and removed key names.
// It never carries variable values.
type PullOutputSummary struct {
	Path          string
	VariableCount int
	UpToDate      bool
	Added         []string
	Changed       []string
	Removed       []string
}

type SyncFormatter struct {
	*BaseFormatter
}

func NewSyncFormatter() *SyncFormatter {
	base := NewBaseFormatter()
	return &SyncFormatter{
		BaseFormatter: base,
	}
}

func (f *SyncFormatter) FormatVariableDetails(added, updated, deleted int) {
	if added == 0 && updated == 0 && deleted == 0 {
		fmt.Println(style.SuccessStyle.Render("✓ No changes detected during sync."))
		return
	}

	s := strings.Builder{}
	if added > 0 {
		s.WriteString("Added: ")
		s.WriteString(strconv.Itoa(added))
		s.WriteString(" ")
	}
	if updated > 0 {
		s.WriteString("Updated: ")
		s.WriteString(strconv.Itoa(updated))
		s.WriteString(" ")
	}
	if deleted > 0 {
		s.WriteString("Deleted: ")
		s.WriteString(strconv.Itoa(deleted))
		s.WriteString(" ")
	}

	fmt.Println(style.SuccessStyle.Render("✓ " + s.String() + "variables · "))
}

// FormatPullOutput writes the masked pull --output summary. The text names the
// file, the variable count, and key names only.
func (f *SyncFormatter) FormatPullOutput(w io.Writer, summary PullOutputSummary) error {
	if w == nil {
		w = io.Discard
	}
	count := formatVariableCount(summary.VariableCount)
	if summary.UpToDate {
		_, err := fmt.Fprintf(w, "%s is already up to date (%s)\n", summary.Path, count)
		return err
	}
	if _, err := fmt.Fprintf(w, "Wrote %s (%s)\n", summary.Path, count); err != nil {
		return err
	}
	if err := writePullKeyLine(w, "Added", summary.Added); err != nil {
		return err
	}
	if err := writePullKeyLine(w, "Changed", summary.Changed); err != nil {
		return err
	}
	return writePullKeyLine(w, "Removed", summary.Removed)
}

func formatVariableCount(n int) string {
	if n == 1 {
		return "1 variable"
	}
	return fmt.Sprintf("%d variables", n)
}

func writePullKeyLine(w io.Writer, label string, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	names := append([]string(nil), keys...)
	sort.Strings(names)
	_, err := fmt.Fprintf(w, "%s (%d): %s\n", label, len(names), strings.Join(names, ", "))
	return err
}
