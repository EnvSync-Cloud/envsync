package formatters

import (
	"fmt"
	"io"
)

type OnboardFormatter struct {
	*BaseFormatter
}

func NewOnboardFormatter() *OnboardFormatter {
	return &OnboardFormatter{BaseFormatter: NewBaseFormatter()}
}

func (f *OnboardFormatter) FormatErrorExit(writer io.Writer, message string, code int) error {
	if _, err := writer.Write([]byte(fmt.Sprintf("%s\n", message))); err != nil {
		return err
	}
	return NewRenderedExit(message, code)
}
