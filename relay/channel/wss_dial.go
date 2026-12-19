package channel

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	common2 "github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"golang.org/x/net/proxy"
)

const (
	DefaultResponsesWebSocketBetaHeader = "responses_websockets=2026-02-06"
	responsesWSDialHandshakeTimeout     = 30 * time.Second
)

// ToWebSocketURL converts an HTTP(S) URL into its WS(S) counterpart without
// mutating caller state.
func ToWebSocketURL(rawURL string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return "", err
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
		u.Scheme = "wss"
	case "http":
		u.Scheme = "ws"
	case "wss", "ws":
	default:
		return "", fmt.Errorf("unsupported websocket URL scheme %q", u.Scheme)
	}
	return u.String(), nil
}

func newWebSocketDialer(proxyURL string) (*websocket.Dialer, error) {
	dialer := &websocket.Dialer{
		Proxy:             http.ProxyFromEnvironment,
		HandshakeTimeout:  responsesWSDialHandshakeTimeout,
		EnableCompression: true,
	}
	if common2.TLSInsecureSkipVerify {
		dialer.TLSClientConfig = common2.InsecureTLSConfig.Clone()
	}

	proxyURL = strings.TrimSpace(proxyURL)
	if proxyURL == "" {
		return dialer, nil
	}
	parsedURL, err := url.Parse(proxyURL)
	if err != nil {
		return nil, fmt.Errorf("invalid channel proxy url: %w", err)
	}
	switch strings.ToLower(parsedURL.Scheme) {
	case "http", "https":
		dialer.Proxy = http.ProxyURL(parsedURL)
	case "socks5", "socks5h":
		var auth *proxy.Auth
		if parsedURL.User != nil {
			auth = &proxy.Auth{User: parsedURL.User.Username()}
			if password, ok := parsedURL.User.Password(); ok {
				auth.Password = password
			}
		}
		socksDialer, err := proxy.SOCKS5("tcp", parsedURL.Host, auth, proxy.Direct)
		if err != nil {
			return nil, fmt.Errorf("create socks5 dialer failed: %w", err)
		}
		dialer.Proxy = nil
		dialer.NetDialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			return socksDialer.Dial(network, addr)
		}
	default:
		return nil, fmt.Errorf("unsupported proxy scheme %q for websocket", parsedURL.Scheme)
	}
	return dialer, nil
}

// DoResponsesWssRequest dials an upstream OpenAI/Codex/Azure Responses WebSocket
// endpoint using channel settings (proxy, TLS, header overrides) and returns
// the HTTP handshake response when available so callers can distinguish
// unsupported-WS handshakes from transient upstream errors.
func DoResponsesWssRequest(a Adaptor, c *gin.Context, info *common.RelayInfo) (*websocket.Conn, *http.Response, error) {
	if a == nil || info == nil {
		return nil, nil, fmt.Errorf("adaptor and relay info are required")
	}
	// Preserve info.ChannelBaseUrl so a fallback to HTTP bridge uses the original HTTP(S) URL.
	origBaseURL := info.ChannelBaseUrl
	fullRequestURL, err := a.GetRequestURL(info)
	info.ChannelBaseUrl = origBaseURL
	if err != nil {
		return nil, nil, fmt.Errorf("get request url failed: %w", err)
	}
	wsURL, err := ToWebSocketURL(fullRequestURL)
	if err != nil {
		return nil, nil, fmt.Errorf("build websocket url failed: %w", err)
	}

	targetHeader := http.Header{}
	if err := a.SetupRequestHeader(c, &targetHeader, info); err != nil {
		return nil, nil, fmt.Errorf("setup request header failed: %w", err)
	}
	passthroughHeaders, explicitHeaders, err := processHeaderOverrideSplit(info, c)
	if err != nil {
		return nil, nil, err
	}
	for key, value := range passthroughHeaders {
		targetHeader.Set(key, value)
	}
	for key, value := range explicitHeaders {
		targetHeader.Set(key, value)
	}

	// Remove HTTP body/negotiation headers that are invalid or unwanted on a GET Upgrade handshake.
	targetHeader.Del("Content-Type")
	targetHeader.Del("Content-Length")
	targetHeader.Del("Transfer-Encoding")
	targetHeader.Del("Accept")

	// Preserve client OpenAI-Beta and Codex session/turn-state headers when present.
	if c != nil && c.Request != nil {
		for _, hdr := range []string{"OpenAI-Beta", "Session_id", "X-Client-Request-Id", "X-Codex-Turn-State", "User-Agent"} {
			if val := strings.TrimSpace(c.Request.Header.Get(hdr)); val != "" && targetHeader.Get(hdr) == "" {
				targetHeader.Set(hdr, val)
			}
		}
	}
	if strings.TrimSpace(targetHeader.Get("OpenAI-Beta")) == "" {
		targetHeader.Set("OpenAI-Beta", DefaultResponsesWebSocketBetaHeader)
	} else if info.ChannelType == appconstant.ChannelTypeCodex && strings.EqualFold(strings.TrimSpace(targetHeader.Get("OpenAI-Beta")), "responses=experimental") {
		// Upgrade Codex default HTTP beta header to Responses WebSocket header when client didn't specify one.
		if c == nil || c.Request == nil || strings.TrimSpace(c.Request.Header.Get("OpenAI-Beta")) == "" {
			targetHeader.Set("OpenAI-Beta", DefaultResponsesWebSocketBetaHeader)
		}
	}

	dialer, err := newWebSocketDialer(info.ChannelSetting.Proxy)
	if err != nil {
		return nil, nil, err
	}

	ctx := context.Background()
	if c != nil && c.Request != nil {
		ctx = c.Request.Context()
	}
	conn, resp, err := dialer.DialContext(ctx, wsURL, targetHeader)
	if err != nil {
		return nil, resp, fmt.Errorf("dial failed to %s: %w", common.SanitizeURLForLog(wsURL), err)
	}
	return conn, resp, nil
}
