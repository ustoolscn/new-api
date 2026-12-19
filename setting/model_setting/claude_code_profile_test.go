package model_setting

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestClaudeCodeClientProfileUpdatesAndEnvOverride(t *testing.T) {
	ResetClaudeCodeClientProfile()
	t.Cleanup(ResetClaudeCodeClientProfile)

	initial := GetClaudeCodeClientProfile()
	require.Equal(t, DefaultClaudeCodeCLIVersion, initial.CLIVersion)
	require.Equal(t, "claude-cli/"+DefaultClaudeCodeCLIVersion+" (external, cli)", initial.UserAgent())
	require.Equal(t, "default", initial.Source)

	// Reject invalid or older versions
	require.False(t, UpdateClaudeCodeCLIVersion("invalid", "official"))
	require.False(t, UpdateClaudeCodeCLIVersion("2.1.100", "official"))
	require.False(t, UpdateClaudeCodeCLIVersion(DefaultClaudeCodeCLIVersion, "official"))
	require.False(t, UpdateClaudeCodeCLIVersion("99.0.0", "official"))

	// Accept newer official version
	require.True(t, UpdateClaudeCodeCLIVersion("2.2.10", "official"))
	updated := GetClaudeCodeClientProfile()
	require.Equal(t, "2.2.10", updated.CLIVersion)
	require.Equal(t, "official", updated.Source)
	require.Equal(t, "claude-cli/2.2.10 (external, cli)", updated.UserAgent())

	// Env override takes precedence over runtime version
	t.Setenv("CLAUDE_CODE_CLI_VERSION", "v2.3.5")
	overridden := GetClaudeCodeClientProfile()
	require.Equal(t, "2.3.5", overridden.CLIVersion)
	require.Equal(t, "env", overridden.Source)
	require.Equal(t, "claude-cli/2.3.5 (external, cli)", overridden.UserAgent())
}
