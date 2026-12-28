package formatters

// RenderedError reports a failure whose message a formatter has already
// displayed to the user. Handlers return it instead of nil so the command
// exits non-zero and the failure reaches the CLI observability layer (root
// span status, failure logs). main treats it as already displayed and must
// not print the message again.
type RenderedError struct {
	msg  string
	code int
}

// NewRenderedError wraps an already-displayed failure message.
func NewRenderedError(message string) RenderedError {
	return RenderedError{msg: message, code: 1}
}

func NewRenderedExit(message string, code int) RenderedError {
	if code == 0 {
		code = 1
	}
	return RenderedError{msg: message, code: code}
}

func (e RenderedError) Error() string { return e.msg }

// ProcessExit is the process status main should use. Named away from
// ExitCode so urfave/cli does not treat this as OsExiter.
func (e RenderedError) ProcessExit() int {
	if e.code == 0 {
		return 1
	}
	return e.code
}
