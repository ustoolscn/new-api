package router

import (
	"embed"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-contrib/gzip"
	"github.com/gin-contrib/static"
	"github.com/gin-gonic/gin"
)

// ThemeAssets holds the embedded default frontend assets.
type ThemeAssets struct {
	DefaultBuildFS   embed.FS
	DefaultIndexPage []byte
}

func SetWebRouter(router *gin.Engine, assets ThemeAssets) {
	setWebRouterWithBuildPath(router, assets, "web/default/dist")
}

func setWebRouterWithBuildPath(router *gin.Engine, assets ThemeAssets, buildPath string) {
	defaultFS := common.EmbedFolder(assets.DefaultBuildFS, buildPath)

	compress := gzip.Gzip(gzip.DefaultCompression)
	router.Use(func(c *gin.Context) {
		// The browser seeks by byte offset. Recompressing a partial MP4
		// would change its length after FileServer has computed Content-Range.
		if !strings.HasSuffix(c.Request.URL.Path, ".mp4") {
			compress(c)
		}
	})
	router.Use(middleware.GlobalWebRateLimit())
	router.Use(middleware.Cache())
	router.Use(static.Serve("/", defaultFS))
	router.NoRoute(func(c *gin.Context) {
		c.Set(middleware.RouteTagKey, "web")
		// A tab from the previous deployment can request an expired chunk.
		// Never return the SPA shell or cache the miss during rolling updates.
		if strings.HasPrefix(c.Request.URL.Path, "/static/") || strings.HasPrefix(c.Request.URL.Path, "/assets/") {
			c.Header("Cache-Control", "no-store")
			c.Status(http.StatusNotFound)
			return
		}
		if strings.HasPrefix(c.Request.RequestURI, "/v1") || strings.HasPrefix(c.Request.RequestURI, "/api") {
			controller.RelayNotFound(c)
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Data(http.StatusOK, "text/html; charset=utf-8", assets.DefaultIndexPage)
	})
}
