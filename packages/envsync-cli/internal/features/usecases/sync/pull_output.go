package sync

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/EnvSync-Cloud/envsync/packages/envsync-cli/internal/domain"
	"github.com/joho/godotenv"
)

// pullOutputTempPrefix is the filename prefix of the temporary file created in
// the destination directory before an atomic rename.
const pullOutputTempPrefix = ".envsync-pull-"

// preparePullOutput checks the destination and reads it when it already exists.
// It creates nothing. A missing parent, a directory path, or an unreadable
// file fails before any remote value is fetched. Parse errors are not wrapped:
// godotenv quotes the offending line, which can be a secret.
func preparePullOutput(path string) (map[string]string, bool, error) {
	if path == "-" {
		return nil, false, NewValidationError("writing pulled environment to stdout is not supported", "", nil)
	}
	if strings.HasSuffix(path, "/") || strings.HasSuffix(path, string(os.PathSeparator)) {
		return nil, false, NewValidationError(fmt.Sprintf("output path is a directory: %s", path), "", nil)
	}

	dir := filepath.Dir(path)
	if dir == "" {
		dir = "."
	}
	dirInfo, err := os.Stat(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, false, NewFileSystemError(fmt.Sprintf("output directory does not exist: %s", dir), nil)
		}
		return nil, false, NewFileSystemError(fmt.Sprintf("cannot use output directory %s", dir), nil)
	}
	if !dirInfo.IsDir() {
		return nil, false, NewFileSystemError(fmt.Sprintf("output parent is not a directory: %s", dir), nil)
	}

	info, err := os.Stat(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return map[string]string{}, false, nil
		}
		return nil, false, NewFileSystemError(fmt.Sprintf("failed to read %s", path), nil)
	}
	if info.IsDir() {
		return nil, true, NewValidationError(fmt.Sprintf("output path is a directory: %s", path), "", nil)
	}

	parsed, err := godotenv.Read(path)
	if err != nil {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) && pathErr.Err != nil {
			// Syscall text only. A parse error quotes the line, which can be a secret.
			return nil, true, NewFileSystemError(fmt.Sprintf("failed to read %s: %s", path, pathErr.Err.Error()), nil)
		}
		return nil, true, NewFileSystemError(fmt.Sprintf("failed to read %s", path), nil)
	}
	if parsed == nil {
		parsed = map[string]string{}
	}
	return parsed, true, nil
}

// finishPullOutput writes remote to path. Identical parsed values write nothing.
// An existing different file is replaced only when Force is set or the confirmer
// accepts it. The returned diff carries key names only.
func (uc *pullUseCase) finishPullOutput(path string, remote, local map[string]string, exists bool, opts SyncOptions) (SyncResponse, error) {
	if local == nil {
		local = map[string]string{}
	}
	diff := diffOutput(remote, local)
	if len(diff.Added) == 0 && len(diff.Updated) == 0 && len(diff.Deleted) == 0 {
		return outputResponse(diff, len(remote), true), nil
	}
	if exists && !opts.Force {
		if opts.ConfirmOverwrite == nil {
			return SyncResponse{}, refuseOverwrite(path, " without a TTY")
		}
		ok, err := opts.ConfirmOverwrite(path)
		if err != nil {
			// The confirmer error can echo what the user typed. Drop it.
			return SyncResponse{}, NewValidationError(
				fmt.Sprintf("could not confirm overwrite of %s; pass --force to overwrite", path),
				"",
				nil,
			)
		}
		if !ok {
			return SyncResponse{}, refuseOverwrite(path, "")
		}
	}
	if err := writePullOutputAtomic(path, remote, uc.replacePullOutput); err != nil {
		return SyncResponse{}, NewFileSystemError(err.Error(), nil)
	}
	return outputResponse(diff, len(remote), false), nil
}

func refuseOverwrite(path, why string) error {
	return NewValidationError(
		fmt.Sprintf("refusing to overwrite %s%s; pass --force to overwrite", path, why),
		"",
		nil,
	)
}

// diffOutput compares parsed environments and records key names only.
func diffOutput(remote, local map[string]string) SyncResponse {
	added := make([]domain.EnvironmentVariable, 0)
	updated := make([]domain.EnvironmentVariable, 0)
	deleted := make([]domain.EnvironmentVariable, 0)
	seen := make(map[string]struct{}, len(local))
	for key := range local {
		seen[key] = struct{}{}
	}
	for key, remoteVal := range remote {
		localVal, ok := local[key]
		if !ok {
			added = append(added, domain.EnvironmentVariable{Key: key})
		} else if localVal != remoteVal {
			updated = append(updated, domain.EnvironmentVariable{Key: key})
		}
		delete(seen, key)
	}
	for key := range seen {
		deleted = append(deleted, domain.EnvironmentVariable{Key: key})
	}
	return SyncResponse{Added: added, Updated: updated, Deleted: deleted}
}

func outputResponse(diff SyncResponse, count int, upToDate bool) SyncResponse {
	diff.Warnings = nil
	diff.Conflicts = nil
	diff.VariableCount = count
	diff.UpToDate = upToDate
	return diff
}

func (uc *pullUseCase) replacePullOutput(oldPath, newPath string) error {
	if uc.rename != nil {
		return uc.rename(oldPath, newPath)
	}
	return os.Rename(oldPath, newPath)
}

// writePullOutputAtomic writes env to a temporary file in the same directory,
// sets mode 0600, and renames it over path. Any failure removes the temporary
// file and leaves path untouched.
func writePullOutputAtomic(path string, env map[string]string, replace func(oldPath, newPath string) error) error {
	dir := filepath.Dir(path)
	if dir == "" {
		dir = "."
	}
	f, err := os.CreateTemp(dir, pullOutputTempPrefix+"*")
	if err != nil {
		return fmt.Errorf("failed to create a temporary file in %s: %w", dir, err)
	}
	tmp := f.Name()
	replaced := false
	defer func() {
		if !replaced {
			_ = os.Remove(tmp)
		}
	}()
	if err := writePullTemp(f, env); err != nil {
		return err
	}
	if replace == nil {
		replace = os.Rename
	}
	if err := replace(tmp, path); err != nil {
		return fmt.Errorf("failed to replace %s: %w", path, err)
	}
	replaced = true
	return nil
}

func writePullTemp(f *os.File, env map[string]string) (err error) {
	defer func() {
		cerr := f.Close()
		if err == nil && cerr != nil {
			err = errors.New("failed to close the temporary environment file")
		}
	}()
	body, merr := godotenv.Marshal(env)
	if merr != nil {
		return errors.New("failed to encode the environment file")
	}
	if _, werr := io.WriteString(f, body); werr != nil {
		return errors.New("failed to write the temporary environment file")
	}
	if !strings.HasSuffix(body, "\n") {
		if _, werr := io.WriteString(f, "\n"); werr != nil {
			return errors.New("failed to write the temporary environment file")
		}
	}
	if cerr := f.Chmod(0o600); cerr != nil {
		return errors.New("failed to set permissions on the temporary environment file")
	}
	if serr := f.Sync(); serr != nil {
		return errors.New("failed to flush the temporary environment file")
	}
	return nil
}
