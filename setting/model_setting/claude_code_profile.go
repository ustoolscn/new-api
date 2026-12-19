package model_setting

import (
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	DefaultClaudeCodeCLIVersion      = "2.1.353"
	DefaultClaudeCodeApp             = "cli"
	DefaultClaudeCodeAnthropicVer    = "2023-06-01"
	DefaultClaudeCodeBrowserAccess   = "true"
	DefaultClaudeCodeStainlessLang   = "js"
	DefaultClaudeCodeStainlessPkgVer = "0.128.0"
	DefaultClaudeCodeStainlessOS     = "Linux"
	DefaultClaudeCodeStainlessArch   = "x64"
	DefaultClaudeCodeStainlessRT     = "node"
	DefaultClaudeCodeStainlessRTVer  = "v24.3.0"
	DefaultClaudeCodeStainlessRetry  = "0"
	DefaultClaudeCodeStainlessTO     = "600"
)

var defaultClaudeCodeCoreBetas = []string{
	"claude-code-20250219",
	"interleaved-thinking-2025-05-14",
	"fine-grained-tool-streaming-2025-05-14",
}

var (
	ccSemverExpr   = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)$`)
	ccProfileState atomic.Pointer[ClaudeCodeClientProfile]
	ccProfileMu    sync.Mutex
)

// ClaudeCodeClientProfile holds the active Claude Code CLI fingerprint used
// when mimicking official Claude Code clients. Its CLIVersion is kept current
// by fetching the latest official release version periodically.
type ClaudeCodeClientProfile struct {
	CLIVersion              string   `json:"cli_version"`
	App                     string   `json:"app"`
	AnthropicVersion        string   `json:"anthropic_version"`
	AnthropicBetas          []string `json:"anthropic_betas"`
	DirectBrowserAccess     string   `json:"direct_browser_access"`
	StainlessLang           string   `json:"stainless_lang"`
	StainlessPackageVersion string   `json:"stainless_package_version"`
	StainlessOS             string   `json:"stainless_os"`
	StainlessArch           string   `json:"stainless_arch"`
	StainlessRuntime        string   `json:"stainless_runtime"`
	StainlessRuntimeVersion string   `json:"stainless_runtime_version"`
	StainlessRetryCount     string   `json:"stainless_retry_count"`
	StainlessTimeout        string   `json:"stainless_timeout"`
	Source                  string   `json:"source"` // default | official | npm | env
	UpdatedAt               int64    `json:"updated_at,omitempty"`
}

func defaultClaudeCodeClientProfile() ClaudeCodeClientProfile {
	return ClaudeCodeClientProfile{
		CLIVersion:              DefaultClaudeCodeCLIVersion,
		App:                     DefaultClaudeCodeApp,
		AnthropicVersion:        DefaultClaudeCodeAnthropicVer,
		AnthropicBetas:          append([]string(nil), defaultClaudeCodeCoreBetas...),
		DirectBrowserAccess:     DefaultClaudeCodeBrowserAccess,
		StainlessLang:           DefaultClaudeCodeStainlessLang,
		StainlessPackageVersion: DefaultClaudeCodeStainlessPkgVer,
		StainlessOS:             DefaultClaudeCodeStainlessOS,
		StainlessArch:           DefaultClaudeCodeStainlessArch,
		StainlessRuntime:        DefaultClaudeCodeStainlessRT,
		StainlessRuntimeVersion: DefaultClaudeCodeStainlessRTVer,
		StainlessRetryCount:     DefaultClaudeCodeStainlessRetry,
		StainlessTimeout:        DefaultClaudeCodeStainlessTO,
		Source:                  "default",
	}
}

func init() {
	def := defaultClaudeCodeClientProfile()
	ccProfileState.Store(&def)
}

func (p ClaudeCodeClientProfile) clone() ClaudeCodeClientProfile {
	cp := p
	if len(p.AnthropicBetas) > 0 {
		cp.AnthropicBetas = append([]string(nil), p.AnthropicBetas...)
	}
	return cp
}

// UserAgent returns the Claude Code CLI User-Agent string.
func (p ClaudeCodeClientProfile) UserAgent() string {
	ver := strings.TrimSpace(p.CLIVersion)
	if ver == "" {
		ver = DefaultClaudeCodeCLIVersion
	}
	return "claude-cli/" + ver + " (external, cli)"
}

// StainlessHeaders returns the ordered list of X-Stainless-* header pairs.
func (p ClaudeCodeClientProfile) StainlessHeaders() [][2]string {
	return [][2]string{
		{"X-Stainless-Lang", p.StainlessLang},
		{"X-Stainless-Package-Version", p.StainlessPackageVersion},
		{"X-Stainless-OS", p.StainlessOS},
		{"X-Stainless-Arch", p.StainlessArch},
		{"X-Stainless-Runtime", p.StainlessRuntime},
		{"X-Stainless-Runtime-Version", p.StainlessRuntimeVersion},
		{"X-Stainless-Retry-Count", p.StainlessRetryCount},
		{"X-Stainless-Timeout", p.StainlessTimeout},
	}
}

// GetClaudeCodeClientProfile returns the active Claude Code fingerprint.
// Lock-free on the hot path.
func GetClaudeCodeClientProfile() ClaudeCodeClientProfile {
	cur := ccProfileState.Load()
	var out ClaudeCodeClientProfile
	if cur == nil {
		out = defaultClaudeCodeClientProfile()
	} else {
		out = cur.clone()
	}
	if envVer := strings.TrimPrefix(strings.TrimSpace(os.Getenv("CLAUDE_CODE_CLI_VERSION")), "v"); envVer != "" {
		if isSaneClaudeCodeSemver(envVer) {
			out.CLIVersion = envVer
			out.Source = "env"
		}
	}
	return out
}

// ResetClaudeCodeClientProfile resets the in-memory profile to defaults (for tests).
func ResetClaudeCodeClientProfile() {
	ccProfileMu.Lock()
	defer ccProfileMu.Unlock()
	def := defaultClaudeCodeClientProfile()
	ccProfileState.Store(&def)
}

// UpdateClaudeCodeCLIVersion advances the active CLI version in memory when a
// newer valid semver release is fetched from the official release endpoint or npm.
func UpdateClaudeCodeCLIVersion(version, source string) bool {
	ver := strings.TrimPrefix(strings.TrimSpace(version), "v")
	if !isSaneClaudeCodeSemver(ver) {
		return false
	}
	ccProfileMu.Lock()
	defer ccProfileMu.Unlock()

	cur := ccProfileState.Load()
	var base ClaudeCodeClientProfile
	if cur == nil {
		base = defaultClaudeCodeClientProfile()
	} else {
		base = cur.clone()
	}
	if compareSemver3(ver, base.CLIVersion) <= 0 {
		return false
	}
	base.CLIVersion = ver
	if strings.TrimSpace(source) != "" {
		base.Source = strings.TrimSpace(source)
	}
	base.UpdatedAt = time.Now().Unix()
	ccProfileState.Store(&base)
	return true
}

func parseSemver3(raw string) ([3]int, bool) {
	m := ccSemverExpr.FindStringSubmatch(strings.TrimSpace(raw))
	if len(m) != 4 {
		return [3]int{}, false
	}
	maj, err1 := strconv.Atoi(m[1])
	min, err2 := strconv.Atoi(m[2])
	pat, err3 := strconv.Atoi(m[3])
	if err1 != nil || err2 != nil || err3 != nil {
		return [3]int{}, false
	}
	return [3]int{maj, min, pat}, true
}

func compareSemver3(a, b string) int {
	pa, oka := parseSemver3(a)
	pb, okb := parseSemver3(b)
	if !oka && !okb {
		return 0
	}
	if !oka {
		return -1
	}
	if !okb {
		return 1
	}
	for i := 0; i < 3; i++ {
		if pa[i] < pb[i] {
			return -1
		}
		if pa[i] > pb[i] {
			return 1
		}
	}
	return 0
}

func isSaneClaudeCodeSemver(ver string) bool {
	p, ok := parseSemver3(ver)
	if !ok {
		return false
	}
	return p[0] >= 1 && p[0] <= 20 && p[1] >= 0 && p[1] < 1000 && p[2] >= 0 && p[2] < 10000
}
