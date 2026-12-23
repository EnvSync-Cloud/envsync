package onboard

import "fmt"

const (
	ExitOK             = 0
	ExitFail           = 1
	ExitTimeout        = 2
	ExitDenied         = 3
	ExitSignupDisabled = 4
	ExitNetwork        = 5
)

type Error struct {
	Code     string
	Message  string
	ExitCode int
	Cause    error
}

func (e *Error) Error() string {
	if e.Cause != nil {
		return e.Message + ": " + e.Cause.Error()
	}
	return e.Message
}

func (e *Error) Unwrap() error {
	return e.Cause
}

func fail(code string, exit int, message string, cause error) *Error {
	return &Error{Code: code, Message: message, ExitCode: exit, Cause: cause}
}

func Timeout(message string, cause error) *Error {
	return fail("TIMEOUT", ExitTimeout, message, cause)
}

func Denied(message string, cause error) *Error {
	return fail("DENIED", ExitDenied, message, cause)
}

func SignupDisabled(message string, cause error) *Error {
	return fail("PUBLIC_ORG_SIGNUP_DISABLED", ExitSignupDisabled, message, cause)
}

func Network(message string, cause error) *Error {
	return fail("NETWORK", ExitNetwork, message, cause)
}

func Failed(message string, cause error) *Error {
	return fail("FAILED", ExitFail, message, cause)
}

func (e *Error) Format(s fmt.State, verb rune) {
	fmt.Fprint(s, e.Error())
}
