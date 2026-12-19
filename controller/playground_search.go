package controller

import (
	"context"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

type PlaygroundWebSearchRequest struct {
	Query      string `json:"query"`
	MaxResults int    `json:"max_results,omitempty"`
}

type PlaygroundWebSearchItem struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet"`
	Domain  string `json:"domain"`
}

var (
	ddgResultLinkRe    = regexp.MustCompile(`(?is)<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>`)
	ddgResultSnippetRe = regexp.MustCompile(`(?is)<(?:a|div|span)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>`)
	htmlTagStripRe     = regexp.MustCompile(`(?is)<[^>]+>`)
	whitespaceCollapse = regexp.MustCompile(`\s+`)
)

// PlaygroundWebSearch provides a built-in web search skill endpoint for the web
// chat workspace so any chat model supporting function calling can search the web.
// When PLAYGROUND_SEARCH_ENDPOINT is set (e.g. a SearXNG instance), it queries
// that JSON endpoint first; otherwise it falls back to public DuckDuckGo HTML
// and Wikipedia OpenSearch via the SSRF-protected HTTP client.
func PlaygroundWebSearch(c *gin.Context) {
	if c.GetBool("use_access_token") {
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"message": "暂不支持使用 access token",
		})
		return
	}

	var req PlaygroundWebSearchRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "invalid search request",
		})
		return
	}

	query := strings.TrimSpace(req.Query)
	if query == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "query is required",
		})
		return
	}
	if len([]rune(query)) > 400 {
		query = string([]rune(query)[:400])
	}

	maxResults := req.MaxResults
	if maxResults <= 0 {
		maxResults = 5
	}
	if maxResults > 8 {
		maxResults = 8
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), 12*time.Second)
	defer cancel()

	provider, results, lastErr := executePlaygroundWebSearch(ctx, query, maxResults)
	if len(results) == 0 && lastErr != nil {
		c.JSON(http.StatusBadGateway, gin.H{
			"success": false,
			"message": fmt.Sprintf("web search failed: %s", lastErr.Error()),
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"query":    query,
			"provider": provider,
			"results":  results,
		},
	})
}

func executePlaygroundWebSearch(ctx context.Context, query string, maxResults int) (string, []PlaygroundWebSearchItem, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return "", nil, fmt.Errorf("query is required")
	}
	if len([]rune(query)) > 400 {
		query = string([]rune(query)[:400])
	}
	if maxResults <= 0 {
		maxResults = 5
	}
	if maxResults > 8 {
		maxResults = 8
	}

	provider := "duckduckgo"
	var results []PlaygroundWebSearchItem
	var lastErr error

	if customEndpoint := strings.TrimSpace(os.Getenv("PLAYGROUND_SEARCH_ENDPOINT")); customEndpoint != "" {
		provider = "custom"
		results, lastErr = searchViaSearXNG(ctx, customEndpoint, query, maxResults)
	}

	if len(results) == 0 {
		ddgItems, err := searchViaDuckDuckGoHTML(ctx, query, maxResults)
		if err == nil && len(ddgItems) > 0 {
			provider = "duckduckgo"
			results = ddgItems
		} else if err != nil {
			lastErr = err
		}
	}

	if len(results) == 0 {
		wikiItems, err := searchViaWikipediaOpenSearch(ctx, query, maxResults)
		if err == nil && len(wikiItems) > 0 {
			provider = "wikipedia"
			results = wikiItems
		} else if err != nil && lastErr == nil {
			lastErr = err
		}
	}

	return provider, results, lastErr
}

func searchViaSearXNG(ctx context.Context, endpoint, query string, limit int) ([]PlaygroundWebSearchItem, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("q", query)
	if q.Get("format") == "" {
		q.Set("format", "json")
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; NewAPI-ChatSearch/1.0)")

	resp, err := service.GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("search endpoint status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	var payload struct {
		Results []struct {
			Title   string `json:"title"`
			URL     string `json:"url"`
			Content string `json:"content"`
			Snippet string `json:"snippet"`
		} `json:"results"`
	}
	if err := common.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	out := make([]PlaygroundWebSearchItem, 0, limit)
	seen := make(map[string]struct{}, limit)
	for _, r := range payload.Results {
		item, ok := normalizeSearchItem(r.Title, r.URL, firstNonEmpty(r.Content, r.Snippet))
		if !ok {
			continue
		}
		if _, dup := seen[item.URL]; dup {
			continue
		}
		seen[item.URL] = struct{}{}
		out = append(out, item)
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

func searchViaDuckDuckGoHTML(ctx context.Context, query string, limit int) ([]PlaygroundWebSearchItem, error) {
	searchURL := "https://html.duckduckgo.com/html/?q=" + url.QueryEscape(query)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, searchURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")

	resp, err := service.GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("duckduckgo status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	return parseDuckDuckGoHTMLResults(string(body), limit), nil
}

func parseDuckDuckGoHTMLResults(htmlText string, limit int) []PlaygroundWebSearchItem {
	linkMatches := ddgResultLinkRe.FindAllStringSubmatchIndex(htmlText, -1)
	if len(linkMatches) == 0 {
		return nil
	}
	out := make([]PlaygroundWebSearchItem, 0, limit)
	seen := make(map[string]struct{}, limit)

	for i, loc := range linkMatches {
		rawHref := html.UnescapeString(htmlText[loc[2]:loc[3]])
		rawTitle := cleanHTMLSnippet(htmlText[loc[4]:loc[5]])
		resolvedURL := unwrapDuckDuckGoURL(rawHref)

		blockEnd := len(htmlText)
		if i+1 < len(linkMatches) {
			blockEnd = linkMatches[i+1][0]
		}
		block := htmlText[loc[1]:blockEnd]
		snippet := ""
		if sm := ddgResultSnippetRe.FindStringSubmatch(block); len(sm) >= 2 {
			snippet = cleanHTMLSnippet(sm[1])
		}

		item, ok := normalizeSearchItem(rawTitle, resolvedURL, snippet)
		if !ok {
			continue
		}
		if _, dup := seen[item.URL]; dup {
			continue
		}
		seen[item.URL] = struct{}{}
		out = append(out, item)
		if len(out) >= limit {
			break
		}
	}
	return out
}

func searchViaWikipediaOpenSearch(ctx context.Context, query string, limit int) ([]PlaygroundWebSearchItem, error) {
	lang := "en"
	for _, r := range query {
		if r >= 0x4E00 && r <= 0x9FFF {
			lang = "zh"
			break
		}
	}
	endpoint := fmt.Sprintf("https://%s.wikipedia.org/w/api.php?action=opensearch&search=%s&limit=%d&namespace=0&format=json",
		lang, url.QueryEscape(query), limit)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "NewAPI-ChatSearch/1.0")

	resp, err := service.GetSSRFProtectedHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("wikipedia status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var tuple []any
	if err := common.Unmarshal(body, &tuple); err != nil || len(tuple) < 4 {
		return nil, fmt.Errorf("invalid wikipedia opensearch response")
	}
	titles, _ := tuple[1].([]any)
	descs, _ := tuple[2].([]any)
	links, _ := tuple[3].([]any)

	out := make([]PlaygroundWebSearchItem, 0, limit)
	for i := 0; i < len(titles) && i < len(links) && len(out) < limit; i++ {
		title, _ := titles[i].(string)
		link, _ := links[i].(string)
		desc := ""
		if i < len(descs) {
			desc, _ = descs[i].(string)
		}
		if item, ok := normalizeSearchItem(title, link, desc); ok {
			out = append(out, item)
		}
	}
	return out, nil
}

func unwrapDuckDuckGoURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "//") {
		trimmed = "https:" + trimmed
	}
	if u, err := url.Parse(trimmed); err == nil {
		if uddg := strings.TrimSpace(u.Query().Get("uddg")); uddg != "" {
			return uddg
		}
	}
	return trimmed
}

func cleanHTMLSnippet(raw string) string {
	stripped := htmlTagStripRe.ReplaceAllString(raw, " ")
	unescaped := html.UnescapeString(stripped)
	return strings.TrimSpace(whitespaceCollapse.ReplaceAllString(unescaped, " "))
}

func normalizeSearchItem(title, rawURL, snippet string) (PlaygroundWebSearchItem, bool) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return PlaygroundWebSearchItem{}, false
	}
	cleanTitle := strings.TrimSpace(title)
	if cleanTitle == "" {
		cleanTitle = u.Host
	}
	cleanSnippet := strings.TrimSpace(snippet)
	if len([]rune(cleanSnippet)) > 260 {
		cleanSnippet = string([]rune(cleanSnippet)[:260]) + "…"
	}
	return PlaygroundWebSearchItem{
		Title:   cleanTitle,
		URL:     u.String(),
		Snippet: cleanSnippet,
		Domain:  strings.TrimPrefix(strings.ToLower(u.Hostname()), "www."),
	}, true
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
