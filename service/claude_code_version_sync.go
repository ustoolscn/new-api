package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/model_setting"
)

const (
	claudeCodeOfficialLatestURL = "https://downloads.claude.ai/claude-code-releases/latest"
	claudeCodeNpmLatestURL      = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest"
	claudeCodeVersionSyncFreq   = 6 * time.Hour
)

// StartClaudeCodeVersionSyncTask periodically fetches the latest official
// Claude Code CLI version on every instance (primary: downloads.claude.ai,
// fallback: npm registry) and updates the in-memory mimicry version directly.
func StartClaudeCodeVersionSyncTask() {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("CLAUDE_CODE_VERSION_SYNC_DISABLED")), "true") {
		return
	}
	go func() {
		syncClaudeCodeVersionOnce()

		ticker := time.NewTicker(claudeCodeVersionSyncFreq)
		defer ticker.Stop()
		for range ticker.C {
			syncClaudeCodeVersionOnce()
		}
	}()
}

func syncClaudeCodeVersionOnce() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	ver, source, err := fetchLatestClaudeCodeVersion(ctx, claudeCodeOfficialLatestURL, claudeCodeNpmLatestURL)
	if err != nil {
		common.SysLog(fmt.Sprintf("claude code version sync skipped: %v", err))
		return
	}
	if model_setting.UpdateClaudeCodeCLIVersion(ver, source) {
		common.SysLog(fmt.Sprintf("claude code mimic version updated to v%s (source=%s)", ver, source))
	}
}

func fetchLatestClaudeCodeVersion(ctx context.Context, officialURL, npmURL string) (string, string, error) {
	if officialURL != "" {
		if ver, err := fetchPlainVersion(ctx, officialURL); err == nil {
			return ver, "official", nil
		}
	}
	if npmURL != "" {
		ver, err := fetchNpmVersion(ctx, npmURL)
		if err == nil {
			return ver, "npm", nil
		}
		return "", "", err
	}
	return "", "", fmt.Errorf("no claude code version endpoint configured")
}

func fetchPlainVersion(ctx context.Context, endpoint string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("unexpected status %d from %s", resp.StatusCode, endpoint)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if err != nil {
		return "", err
	}
	ver := strings.TrimSpace(string(body))
	if ver == "" {
		return "", fmt.Errorf("empty version from %s", endpoint)
	}
	return ver, nil
}

func fetchNpmVersion(ctx context.Context, endpoint string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("unexpected status %d from %s", resp.StatusCode, endpoint)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var payload struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return "", err
	}
	ver := strings.TrimSpace(payload.Version)
	if ver == "" {
		return "", fmt.Errorf("empty version in npm registry response")
	}
	return ver, nil
}
