package sync

// conflictWarning names the key whose local and remote values differ.
// The line never includes either value.
func conflictWarning(key string) string {
	return "Conflict for key '" + key + "'"
}
