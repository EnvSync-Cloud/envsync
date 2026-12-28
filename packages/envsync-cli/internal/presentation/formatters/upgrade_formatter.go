package formatters

import (
	"io"
	"strings"
)

type UpgradeFormatter struct {
	*BaseFormatter
}

func NewUpgradeFormatter() *UpgradeFormatter {
	return &UpgradeFormatter{BaseFormatter: NewBaseFormatter()}
}

func (f *UpgradeFormatter) FormatMessage(writer io.Writer, message string) error {
	if message == "" {
		return nil
	}
	if !strings.HasSuffix(message, "\n") {
		message += "\n"
	}
	_, err := writer.Write([]byte(message))
	return err
}
