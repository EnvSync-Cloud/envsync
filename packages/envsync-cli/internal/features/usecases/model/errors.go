package model

import "errors"

var (
	ErrProviderRequired = errors.New("provider is required")
	ErrProviderNotFound = errors.New("provider was not found")
	ErrNoProviders      = errors.New("no Model Proxy providers are configured in this organization")
)

type Error struct {
	Code    string
	Message string
	Cause   error
}

func (e *Error) Error() string {
	if e == nil {
		return ""
	}
	if e.Cause != nil {
		return e.Message + ": " + e.Cause.Error()
	}
	return e.Message
}

func (e *Error) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Cause
}

const (
	ErrorCodeValidation = "VALIDATION_ERROR"
	ErrorCodeNotFound   = "NOT_FOUND"
	ErrorCodeService    = "SERVICE_ERROR"
)

func NewValidationError(message string, cause error) *Error {
	return &Error{Code: ErrorCodeValidation, Message: message, Cause: cause}
}

func NewNotFoundError(message string, cause error) *Error {
	return &Error{Code: ErrorCodeNotFound, Message: message, Cause: cause}
}

func NewServiceError(message string, cause error) *Error {
	return &Error{Code: ErrorCodeService, Message: message, Cause: cause}
}
