package router

import (
	"embed"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

//go:embed testdata/default-dist
var defaultFrontendTestFS embed.FS

func TestSetWebRouterAlwaysServesDefaultFrontend(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	setWebRouterWithBuildPath(engine, ThemeAssets{
		DefaultBuildFS:   defaultFrontendTestFS,
		DefaultIndexPage: []byte("default-index"),
	}, "testdata/default-dist")
	defaultFS := common.EmbedFolder(defaultFrontendTestFS, "testdata/default-dist")
	assert.True(t, defaultFS.Exists("/", "/asset.txt"))

	request := httptest.NewRequest(http.MethodGet, "/console/topup", nil)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, "default-index", recorder.Body.String())

	request = httptest.NewRequest(http.MethodGet, "/asset.txt", nil)
	recorder = httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusOK, recorder.Code)
	asset, err := defaultFrontendTestFS.ReadFile("testdata/default-dist/asset.txt")
	require.NoError(t, err)
	assert.Equal(t, asset, recorder.Body.Bytes())
}

func TestFrontendCacheAcrossDeployments(t *testing.T) {
	engine := gin.New()
	setWebRouterWithBuildPath(engine, ThemeAssets{DefaultBuildFS: defaultFrontendTestFS, DefaultIndexPage: []byte("shell")}, "testdata/default-dist")
	for _, tc := range []struct {
		path   string
		status int
		cache  string
	}{
		{"/?aff=welcome", 200, "no-store"}, {"/pricing", 200, "no-store"},
		{"/asset.txt", 200, "no-cache"},
		{"/static/js/async/123.abcdef1234.js", 404, "no-store"},
		{"/static/css/index.abcdef1234.css?v=2", 404, "no-store"},
	} {
		r := httptest.NewRecorder()
		engine.ServeHTTP(r, httptest.NewRequest(http.MethodGet, tc.path, nil))
		assert.Equal(t, tc.status, r.Code, tc.path)
		assert.Equal(t, tc.cache, r.Header().Get("Cache-Control"), tc.path)
		if tc.status == 404 {
			assert.NotContains(t, r.Body.String(), "shell")
		}
	}
}

func TestFrontendVideoRange(t *testing.T) {
	engine := gin.New()
	setWebRouterWithBuildPath(engine, ThemeAssets{DefaultBuildFS: defaultFrontendTestFS}, "testdata/default-dist")
	path := "/static/media/breach.1234abcd.mp4"
	request := httptest.NewRequest(http.MethodGet, path, nil)
	request.Header.Set("Accept-Encoding", "gzip")
	request.Header.Set("Range", "bytes=2-5")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusPartialContent, recorder.Code)
	assert.Empty(t, recorder.Header().Get("Content-Encoding"))
	assert.Equal(t, "video/mp4", recorder.Header().Get("Content-Type"))
	assert.Equal(t, "bytes 2-5/10", recorder.Header().Get("Content-Range"))
	assert.Equal(t, "public, max-age=31536000, immutable", recorder.Header().Get("Cache-Control"))
	assert.Equal(t, "4", recorder.Header().Get("Content-Length"))
	assert.Equal(t, "2345", recorder.Body.String())
}
