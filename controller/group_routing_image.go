package controller

import (
	"encoding/base64"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// A successful submission is not evidence that the upstream generated an image.
func imageProbeOutcome(result testResult, ctxErr error) (bool, bool) {
	if ctxErr != nil || result.probeError != nil || result.newAPIError != nil || result.localErr != nil {
		return probeOutcome(result, ctxErr)
	}
	var response struct {
		Error  any    `json:"error"`
		Status string `json:"status"`
		Data   []struct {
			URL    string `json:"url"`
			Base64 string `json:"b64_json"`
			Error  any    `json:"error"`
		} `json:"data"`
	}
	if common.Unmarshal(result.responseBody, &response) != nil || response.Error != nil {
		return false, true
	}
	switch strings.ToLower(response.Status) {
	case "", "success", "succeeded", "completed", "done":
	default:
		return false, true
	}
	for _, item := range response.Data {
		if item.Error != nil {
			continue
		}
		if u, err := url.Parse(item.URL); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil {
			return true, true
		}
		payload := item.Base64
		if strings.HasPrefix(item.URL, "data:image/") {
			_, payload, _ = strings.Cut(item.URL, ";base64,")
		}
		if payload != "" {
			data, err := base64.StdEncoding.DecodeString(payload)
			if err == nil && strings.HasPrefix(http.DetectContentType(data), "image/") {
				return true, true
			}
		}
	}
	return false, true
}
