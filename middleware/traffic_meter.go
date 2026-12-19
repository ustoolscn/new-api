package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

// TrafficMeter attaches a lightweight byte counter to incoming request bodies
// before decompression so admin consume logs can report accurate per-request
// inbound and outbound traffic volume.
func TrafficMeter() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request != nil && c.Request.Body != nil && c.Request.Method != http.MethodGet {
			common.AttachRequestTrafficCounter(c)
		}
		c.Next()
	}
}
