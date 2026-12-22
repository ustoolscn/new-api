package common

import (
	"io"
	"sync/atomic"

	"github.com/gin-gonic/gin"
)

const (
	contextKeyRequestByteCounter = "_traffic_req_counter"
	contextKeyRequestBytes       = "_traffic_req_bytes"
	contextKeyResponseBytes      = "_traffic_resp_bytes"
)

// CountingReadCloser wraps an io.ReadCloser and atomically counts the number of
// bytes read from the underlying stream without buffering or copying payload data.
type CountingReadCloser struct {
	rc io.ReadCloser
	n  atomic.Int64
}

// NewCountingReadCloser returns a CountingReadCloser wrapping rc.
func NewCountingReadCloser(rc io.ReadCloser) *CountingReadCloser {
	return &CountingReadCloser{rc: rc}
}

func (c *CountingReadCloser) Read(p []byte) (int, error) {
	n, err := c.rc.Read(p)
	if n > 0 {
		c.n.Add(int64(n))
	}
	return n, err
}

func (c *CountingReadCloser) Close() error {
	return c.rc.Close()
}

// Bytes returns the total number of bytes read so far.
func (c *CountingReadCloser) Bytes() int64 {
	return c.n.Load()
}

// AttachRequestTrafficCounter wraps c.Request.Body with a CountingReadCloser so
// downstream log recording can read the exact wire-level request body size even
// when DecompressRequestMiddleware later replaces c.Request.Body.
func AttachRequestTrafficCounter(c *gin.Context) {
	if c == nil || c.Request == nil || c.Request.Body == nil {
		return
	}
	if _, exists := c.Get(contextKeyRequestByteCounter); exists {
		return
	}
	counter := NewCountingReadCloser(c.Request.Body)
	c.Request.Body = counter
	c.Set(contextKeyRequestByteCounter, counter)
}

// SetRequestTrafficBytes explicitly sets the measured request byte count on c
// (used by multiplexed transports such as WebSocket turns).
func SetRequestTrafficBytes(c *gin.Context, n int64) {
	if c == nil || n < 0 {
		return
	}
	c.Set(contextKeyRequestBytes, n)
}

// SetResponseTrafficBytes explicitly sets the measured response byte count on c
// (used by multiplexed transports such as WebSocket turns).
func SetResponseTrafficBytes(c *gin.Context, n int64) {
	if c == nil || n < 0 {
		return
	}
	c.Set(contextKeyResponseBytes, n)
}

// GetTrafficBytes returns the best available inbound (reqBytes) and outbound
// (respBytes) payload byte counts for the current request or WebSocket turn.
func GetTrafficBytes(c *gin.Context) (reqBytes int64, respBytes int64) {
	return trafficBytes(c, true)
}

// MeasuredTrafficBytes excludes declared but unread request bodies.
func MeasuredTrafficBytes(c *gin.Context) (int64, int64) {
	return trafficBytes(c, false)
}

func trafficBytes(c *gin.Context, allowDeclared bool) (reqBytes int64, respBytes int64) {
	if c == nil {
		return 0, 0
	}

	if v, ok := c.Get(contextKeyRequestBytes); ok {
		if n, ok := v.(int64); ok && n >= 0 {
			reqBytes = n
		}
	} else {
		if v, ok := c.Get(contextKeyRequestByteCounter); ok {
			if counter, ok := v.(*CountingReadCloser); ok && counter != nil {
				reqBytes = counter.Bytes()
			}
		}
		if allowDeclared && reqBytes == 0 && c.Request != nil && c.Request.ContentLength > 0 {
			reqBytes = c.Request.ContentLength
		}
	}

	if v, ok := c.Get(contextKeyResponseBytes); ok {
		if n, ok := v.(int64); ok && n >= 0 {
			respBytes = n
		}
	} else if c.Writer != nil {
		if sz := c.Writer.Size(); sz > 0 {
			respBytes = int64(sz)
		}
	}

	return reqBytes, respBytes
}
