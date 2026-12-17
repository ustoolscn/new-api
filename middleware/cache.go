package middleware

import (
	"regexp"

	"github.com/gin-gonic/gin"
)

var versionedWebAsset = regexp.MustCompile(`^/static/.+\.[a-f0-9]{8,64}\.[a-zA-Z0-9]+$`)

func Cache() func(c *gin.Context) {
	return func(c *gin.Context) {
		if !versionedWebAsset.MatchString(c.Request.URL.Path) {
			c.Header("Cache-Control", "no-cache")
		} else {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		}
		c.Header("Cache-Version", "b688f2fb5be447c25e5aa3bd063087a83db32a288bf6a4f35f2d8db310e40b14")
		c.Next()
	}
}
