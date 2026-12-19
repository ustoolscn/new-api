package relay

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const (
	defaultResponsesWSHTTPBridgeThresholdBytes int64 = 15 << 20  // 15 MiB
	defaultResponsesWSBridgeHistoryLimitBytes  int64 = 64 << 20  // 64 MiB per connection
	defaultResponsesWSBridgeProcessLimitBytes  int64 = 512 << 20 // 512 MiB process-wide
	responsesWSBridgeItemOverheadBytes         int64 = 64
)

var (
	ErrResponsesWSBridgeHistoryLimit       = errors.New("responses websocket bridge replay history limit exceeded; reconnect and send full input")
	ErrResponsesWSPreviousResponseNotFound = errors.New("previous_response_id cannot be resolved on this connection; resend full input without previous_response_id")
)

var sharedResponsesWSBridgeBytes atomic.Int64

func responsesWSHTTPBridgeThresholdBytes() int64 {
	if mb := appconstant.ResponsesWSHTTPBridgeThresholdMB; mb > 0 {
		return int64(mb) << 20
	}
	return defaultResponsesWSHTTPBridgeThresholdBytes
}

func responsesWSBridgeHistoryLimitBytes() int64 {
	if mb := appconstant.ResponsesWSBridgeHistoryLimitMB; mb > 0 {
		return int64(mb) << 20
	}
	return defaultResponsesWSBridgeHistoryLimitBytes
}

func responsesWSBridgeProcessLimitBytes() int64 {
	if mb := appconstant.ResponsesWSBridgeProcessLimitMB; mb > 0 {
		return int64(mb) << 20
	}
	return defaultResponsesWSBridgeProcessLimitBytes
}

// ResponsesWSBridgeProcessBytes returns current process-wide retained bridge history bytes.
func ResponsesWSBridgeProcessBytes() int64 {
	return sharedResponsesWSBridgeBytes.Load()
}

type responsesWSBridgeBudget struct {
	held         int64
	connLimit    int64
	processLimit int64
}

func newResponsesWSBridgeBudget() responsesWSBridgeBudget {
	return responsesWSBridgeBudget{
		connLimit:    responsesWSBridgeHistoryLimitBytes(),
		processLimit: responsesWSBridgeProcessLimitBytes(),
	}
}

func (b *responsesWSBridgeBudget) Resize(target int64) bool {
	if target < 0 {
		target = 0
	}
	if target == b.held {
		return true
	}
	if target < b.held {
		diff := b.held - target
		b.held = target
		sharedResponsesWSBridgeBytes.Add(-diff)
		return true
	}
	if b.connLimit > 0 && target > b.connLimit {
		return false
	}
	delta := target - b.held
	for {
		current := sharedResponsesWSBridgeBytes.Load()
		if b.processLimit > 0 && current+delta > b.processLimit {
			return false
		}
		if sharedResponsesWSBridgeBytes.CompareAndSwap(current, current+delta) {
			b.held = target
			return true
		}
	}
}

func (b *responsesWSBridgeBudget) Close() {
	b.Resize(0)
}

var responsesWSInheritableFields = []string{
	"instructions",
	"tools",
	"tool_choice",
	"parallel_tool_calls",
	"reasoning",
	"text",
	"include",
	"truncation",
	"metadata",
	"prompt_cache_key",
	"prompt_cache_retention",
	"prompt_cache_options",
	"max_output_tokens",
	"temperature",
	"top_p",
	"service_tier",
	"user",
	"store",
	"context_management",
}

// responsesWSBridgeState tracks incremental conversation state for a client
// WebSocket connection whose turns are bridged to HTTP /v1/responses upstreams.
// All methods are called serially by the connection's turn worker.
type responsesWSBridgeState struct {
	budget          responsesWSBridgeBudget
	lastResponseID  string
	historyItems    []json.RawMessage
	inheritedFields map[string]json.RawMessage
	historyLost     bool
}

func newResponsesWSBridgeState() *responsesWSBridgeState {
	return &responsesWSBridgeState{
		budget:          newResponsesWSBridgeBudget(),
		inheritedFields: make(map[string]json.RawMessage),
	}
}

func (s *responsesWSBridgeState) Close() {
	if s == nil {
		return
	}
	s.historyItems = nil
	s.inheritedFields = nil
	s.lastResponseID = ""
	s.budget.Close()
}

type responsesWSPreparedBridgeTurn struct {
	HTTPBody        []byte
	TurnInput       []json.RawMessage
	InheritedFields map[string]json.RawMessage
	PreviousID      string
	IsPrewarm       bool
}

// PrepareTurn reconstructs a self-contained HTTP /v1/responses request body
// from a normalized response.create payload (which may carry only incremental
// input + previous_response_id).
func (s *responsesWSBridgeState) PrepareTurn(normalizedBody []byte, generateRaw json.RawMessage) (*responsesWSPreparedBridgeTurn, error) {
	return s.prepareTurnInternal(normalizedBody, generateRaw, true)
}

// PrepareShadowTurn tracks incremental inputs and inheritable fields during a
// native passthrough turn without marshaling a full HTTP body, so normal
// passthrough adds negligible CPU overhead while preserving replay history for
// mid-session hot-fallback to http_bridge.
func (s *responsesWSBridgeState) PrepareShadowTurn(normalizedBody []byte, generateRaw json.RawMessage) (*responsesWSPreparedBridgeTurn, error) {
	return s.prepareTurnInternal(normalizedBody, generateRaw, false)
}

// HasReplayableHistory reports whether the bridge state holds an intact
// committed history chain (not overflowed/lost) that can serve incremental
// follow-up turns if passthrough needs to hot-fallback to http_bridge.
func (s *responsesWSBridgeState) HasReplayableHistory() bool {
	if s == nil {
		return false
	}
	return !s.historyLost && s.lastResponseID != ""
}

// CanPrepareTurn reports whether PrepareTurn can reconstruct a valid HTTP
// request for normalizedBody without failing on missing/lost bridge history.
func (s *responsesWSBridgeState) CanPrepareTurn(normalizedBody []byte) bool {
	if s == nil {
		return false
	}
	prevRes := gjson.GetBytes(normalizedBody, "previous_response_id")
	if !prevRes.Exists() || prevRes.Type == gjson.Null {
		return true
	}
	previousID := strings.TrimSpace(prevRes.String())
	if previousID == "" {
		return true
	}
	return !s.historyLost && s.lastResponseID != "" && previousID == s.lastResponseID
}

// MarkHistoryLost discards retained history and marks the replay chain as lost.
func (s *responsesWSBridgeState) MarkHistoryLost() {
	if s == nil {
		return
	}
	s.historyItems = nil
	s.inheritedFields = make(map[string]json.RawMessage)
	s.lastResponseID = ""
	s.historyLost = true
	s.budget.Resize(0)
}

func (s *responsesWSBridgeState) prepareTurnInternal(normalizedBody []byte, generateRaw json.RawMessage, buildHTTPBody bool) (*responsesWSPreparedBridgeTurn, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(normalizedBody, &fields); err != nil {
		return nil, fmt.Errorf("invalid response.create body: %w", err)
	}
	if fields == nil {
		return nil, errors.New("response.create body must be a JSON object")
	}

	isPrewarm := isResponsesWSGenerateFalse(generateRaw)

	var previousID string
	if rawPrev, ok := fields["previous_response_id"]; ok && len(rawPrev) > 0 && string(bytes.TrimSpace(rawPrev)) != "null" {
		if err := json.Unmarshal(rawPrev, &previousID); err != nil {
			return nil, fmt.Errorf("invalid previous_response_id: %w", err)
		}
		previousID = strings.TrimSpace(previousID)
	}

	currentItems, err := extractResponsesInputItems(fields["input"])
	if err != nil {
		return nil, err
	}

	var mergedInput []json.RawMessage
	nextInherited := make(map[string]json.RawMessage)

	if previousID != "" {
		if s.historyLost {
			return nil, ErrResponsesWSBridgeHistoryLimit
		}
		if s.lastResponseID == "" || previousID != s.lastResponseID {
			return nil, ErrResponsesWSPreviousResponseNotFound
		}
		// Inherit sticky session fields omitted from the incremental frame.
		for k, v := range s.inheritedFields {
			nextInherited[k] = v
			if _, exists := fields[k]; !exists {
				fields[k] = v
			}
		}
		mergedInput = mergeResponsesItems(s.historyItems, currentItems)
	} else {
		// Self-contained request starts a fresh chain.
		mergedInput = cloneRawMessages(currentItems)
	}

	// Capture explicitly provided inheritable fields for subsequent turns.
	for _, key := range responsesWSInheritableFields {
		if raw, exists := fields[key]; exists && len(bytes.TrimSpace(raw)) > 0 {
			trimmed := bytes.TrimSpace(raw)
			if bytes.Equal(trimmed, []byte("null")) {
				delete(nextInherited, key)
			} else {
				nextInherited[key] = bytes.Clone(trimmed)
			}
		}
	}

	var httpBody []byte
	if buildHTTPBody {
		// Strip WebSocket-only and stateful fields before sending to HTTP /v1/responses.
		for _, key := range []string{"type", "event_id", "stream_id", "generate", "previous_response_id", "background"} {
			delete(fields, key)
		}

		if len(mergedInput) > 0 {
			encodedInput, err := marshalRawMessageArray(mergedInput)
			if err != nil {
				return nil, err
			}
			fields["input"] = encodedInput
		} else if _, hadInput := fields["input"]; hadInput {
			fields["input"] = json.RawMessage("[]")
		}

		fields["stream"] = json.RawMessage("true")

		httpBody, err = json.Marshal(fields)
		if err != nil {
			return nil, fmt.Errorf("marshal bridged http request failed: %w", err)
		}
	}

	return &responsesWSPreparedBridgeTurn{
		HTTPBody:        httpBody,
		TurnInput:       mergedInput,
		InheritedFields: nextInherited,
		PreviousID:      previousID,
		IsPrewarm:       isPrewarm,
	}, nil
}

// CommitTurn saves the completed turn's inputs and outputs into the bounded
// in-memory replay history. If memory limits are exceeded, the history is
// dropped cleanly and marked as historyLost (never OOMing).
func (s *responsesWSBridgeState) CommitTurn(responseID string, turn *responsesWSPreparedBridgeTurn, outputItems []json.RawMessage) {
	if s == nil || turn == nil {
		return
	}
	responseID = strings.TrimSpace(responseID)
	if responseID == "" {
		return
	}
	merged := mergeResponsesItems(turn.TurnInput, outputItems)
	clonedItems := cloneRawMessages(merged)
	clonedInherited := make(map[string]json.RawMessage, len(turn.InheritedFields))
	var totalBytes int64
	for _, item := range clonedItems {
		totalBytes += int64(len(item)) + responsesWSBridgeItemOverheadBytes
	}
	for k, v := range turn.InheritedFields {
		vc := bytes.Clone(v)
		clonedInherited[k] = vc
		totalBytes += int64(len(k)+len(vc)) + responsesWSBridgeItemOverheadBytes
	}

	if !s.budget.Resize(totalBytes) {
		s.historyItems = nil
		s.inheritedFields = make(map[string]json.RawMessage)
		s.lastResponseID = ""
		s.historyLost = true
		s.budget.Resize(0)
		return
	}
	s.historyItems = clonedItems
	s.inheritedFields = clonedInherited
	s.lastResponseID = responseID
	s.historyLost = false
}

func isResponsesWSGenerateFalse(raw json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(raw))
	return trimmed == "false"
}

func extractResponsesInputItems(raw json.RawMessage) ([]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil, nil
	}
	switch trimmed[0] {
	case '[':
		var arr []json.RawMessage
		if err := json.Unmarshal(trimmed, &arr); err != nil {
			return nil, fmt.Errorf("invalid responses input array: %w", err)
		}
		out := make([]json.RawMessage, 0, len(arr))
		for _, item := range arr {
			itemTrimmed := bytes.TrimSpace(item)
			if len(itemTrimmed) == 0 {
				continue
			}
			out = append(out, bytes.Clone(itemTrimmed))
		}
		return out, nil
	case '"':
		var text string
		if err := json.Unmarshal(trimmed, &text); err != nil {
			return nil, fmt.Errorf("invalid responses string input: %w", err)
		}
		msgObj := map[string]any{
			"type": "message",
			"role": "user",
			"content": []map[string]any{
				{
					"type": "input_text",
					"text": text,
				},
			},
		}
		encoded, err := json.Marshal(msgObj)
		if err != nil {
			return nil, err
		}
		return []json.RawMessage{encoded}, nil
	case '{':
		return []json.RawMessage{bytes.Clone(trimmed)}, nil
	default:
		return nil, errors.New("responses input must be a string, object, or array")
	}
}

func responsesItemDedupKey(raw json.RawMessage) string {
	itemType := strings.TrimSpace(gjson.GetBytes(raw, "type").String())
	if id := strings.TrimSpace(gjson.GetBytes(raw, "id").String()); id != "" {
		return itemType + "|id|" + id
	}
	if callID := strings.TrimSpace(gjson.GetBytes(raw, "call_id").String()); callID != "" {
		// Keep call_id scoped by type so function_call and function_call_output never collide.
		return itemType + "|call|" + callID
	}
	return ""
}

func mergeResponsesItems(base, addition []json.RawMessage) []json.RawMessage {
	if len(base) == 0 {
		return cloneRawMessages(addition)
	}
	if len(addition) == 0 {
		return cloneRawMessages(base)
	}
	out := make([]json.RawMessage, 0, len(base)+len(addition))
	seen := make(map[string]struct{}, len(base))
	for _, item := range base {
		if len(item) == 0 {
			continue
		}
		if key := responsesItemDedupKey(item); key != "" {
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
		}
		out = append(out, bytes.Clone(item))
	}
	for _, item := range addition {
		if len(item) == 0 {
			continue
		}
		if key := responsesItemDedupKey(item); key != "" {
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
		}
		out = append(out, bytes.Clone(item))
	}
	return out
}

func cloneRawMessages(items []json.RawMessage) []json.RawMessage {
	if len(items) == 0 {
		return nil
	}
	out := make([]json.RawMessage, len(items))
	for i, item := range items {
		out[i] = bytes.Clone(item)
	}
	return out
}

func marshalRawMessageArray(items []json.RawMessage) (json.RawMessage, error) {
	if len(items) == 0 {
		return json.RawMessage("[]"), nil
	}
	var buf bytes.Buffer
	total := 2
	for _, item := range items {
		total += len(item) + 1
	}
	buf.Grow(total)
	buf.WriteByte('[')
	for i, item := range items {
		if i > 0 {
			buf.WriteByte(',')
		}
		buf.Write(item)
	}
	buf.WriteByte(']')
	return json.RawMessage(buf.Bytes()), nil
}

// responsesWSOutputCollector collects completed output items from upstream SSE
// or JSON events so they can be replayed as input on subsequent bridged turns.
type responsesWSOutputCollector struct {
	responseID string
	items      []json.RawMessage
	seen       map[string]struct{}
}

func (c *responsesWSOutputCollector) ObserveEvent(eventJSON []byte) {
	eventType := strings.TrimSpace(gjson.GetBytes(eventJSON, "type").String())
	if id := strings.TrimSpace(gjson.GetBytes(eventJSON, "response.id").String()); id != "" {
		c.responseID = id
	}
	switch eventType {
	case "response.output_item.done":
		item := gjson.GetBytes(eventJSON, "item")
		if item.Exists() && item.IsObject() {
			c.addOutputItem([]byte(item.Raw))
		}
	case "response.completed", "response.done", "response.incomplete":
		output := gjson.GetBytes(eventJSON, "response.output")
		if output.Exists() && output.IsArray() {
			output.ForEach(func(_, item gjson.Result) bool {
				if item.IsObject() {
					c.addOutputItem([]byte(item.Raw))
				}
				return true
			})
		}
	}
}

func (c *responsesWSOutputCollector) addOutputItem(raw []byte) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return
	}
	itemType := strings.TrimSpace(gjson.GetBytes(trimmed, "type").String())
	if itemType == "" {
		return
	}
	// Skip transient in-progress items.
	if status := strings.TrimSpace(gjson.GetBytes(trimmed, "status").String()); status == "in_progress" {
		return
	}
	// Skip bare reasoning shells without encrypted_content or summary, because
	// stateless HTTP upstreams reject orphan reasoning IDs when store=false.
	if itemType == "reasoning" {
		hasEncrypted := strings.TrimSpace(gjson.GetBytes(trimmed, "encrypted_content").String()) != ""
		if !hasEncrypted {
			return
		}
	}
	key := responsesItemDedupKey(trimmed)
	if key == "" {
		key = string(trimmed)
	}
	if c.seen == nil {
		c.seen = make(map[string]struct{})
	}
	if _, exists := c.seen[key]; exists {
		return
	}
	c.seen[key] = struct{}{}
	c.items = append(c.items, bytes.Clone(trimmed))
}

func (c *responsesWSOutputCollector) ResponseID() string {
	return c.responseID
}

func (c *responsesWSOutputCollector) Items() []json.RawMessage {
	return c.items
}

// buildSyntheticPrewarmEvents builds standard response.created and
// response.completed frames for generate:false prewarm turns handled locally
// in http_bridge mode.
func buildSyntheticPrewarmEvents(modelName, responseID string) (createdEvent, completedEvent []byte, err error) {
	now := time.Now().Unix()
	respObj := map[string]any{
		"id":         responseID,
		"object":     "response",
		"created_at": now,
		"status":     "completed",
		"model":      modelName,
		"output":     []any{},
		"usage": map[string]any{
			"input_tokens":  0,
			"output_tokens": 0,
			"total_tokens":  0,
		},
	}
	inProgressObj := map[string]any{
		"id":         responseID,
		"object":     "response",
		"created_at": now,
		"status":     "in_progress",
		"model":      modelName,
		"output":     []any{},
	}
	createdEvent, err = common.Marshal(map[string]any{
		"type":            "response.created",
		"sequence_number": 0,
		"response":        inProgressObj,
	})
	if err != nil {
		return nil, nil, err
	}
	completedEvent, err = common.Marshal(map[string]any{
		"type":            "response.completed",
		"sequence_number": 1,
		"response":        respObj,
	})
	if err != nil {
		return nil, nil, err
	}
	return createdEvent, completedEvent, nil
}

// responsesSSEToWSWriter implements gin.ResponseWriter so any existing relay
// adaptor (OpenAI, Codex, Azure, Claude->Responses, Gemini->Responses, Custom)
// can stream standard SSE events directly onto a client WebSocket connection
// with zero buffering latency.
type responsesSSEToWSWriter struct {
	header      http.Header
	status      int
	written     bool
	size        int
	lineBuf     bytes.Buffer
	nonSSEBuf   bytes.Buffer
	sawSSEData  bool
	onEvent     func(eventJSON []byte) error
	firstErr    error
}

func newResponsesSSEToWSWriter(onEvent func(eventJSON []byte) error) *responsesSSEToWSWriter {
	return &responsesSSEToWSWriter{
		header:  make(http.Header),
		status:  http.StatusOK,
		onEvent: onEvent,
	}
}

func (w *responsesSSEToWSWriter) Header() http.Header {
	return w.header
}

func (w *responsesSSEToWSWriter) WriteHeader(code int) {
	if !w.written {
		w.status = code
		w.written = true
	}
}

func (w *responsesSSEToWSWriter) WriteHeaderNow() {
	if !w.written {
		w.written = true
	}
}

func (w *responsesSSEToWSWriter) Write(p []byte) (int, error) {
	w.WriteHeaderNow()
	w.size += len(p)
	if w.firstErr != nil {
		return 0, w.firstErr
	}
	if !w.sawSSEData {
		// Buffer raw bytes until we confirm whether output is SSE or plain JSON.
		if w.nonSSEBuf.Len()+len(p) <= 64<<20 {
			w.nonSSEBuf.Write(p)
		}
	}
	w.lineBuf.Write(p)
	if err := w.drainLines(); err != nil {
		w.firstErr = err
		return 0, err
	}
	return len(p), nil
}

func (w *responsesSSEToWSWriter) WriteString(s string) (int, error) {
	return w.Write([]byte(s))
}

func (w *responsesSSEToWSWriter) drainLines() error {
	for {
		data := w.lineBuf.Bytes()
		idx := bytes.IndexByte(data, '\n')
		if idx < 0 {
			return nil
		}
		line := string(bytes.TrimRight(data[:idx], "\r"))
		w.lineBuf.Next(idx + 1)
		if err := w.processLine(line); err != nil {
			return err
		}
	}
}

func (w *responsesSSEToWSWriter) processLine(line string) error {
	trimmed := strings.TrimSpace(line)
	if trimmed == "" || strings.HasPrefix(trimmed, ":") || strings.HasPrefix(trimmed, "event:") {
		if strings.HasPrefix(trimmed, "event:") {
			w.sawSSEData = true
			w.nonSSEBuf.Reset()
		}
		return nil
	}
	if strings.HasPrefix(trimmed, "data:") {
		w.sawSSEData = true
		w.nonSSEBuf.Reset()
		payload := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
		if payload == "" || payload == "[DONE]" {
			return nil
		}
		if w.onEvent != nil {
			return w.onEvent([]byte(payload))
		}
	}
	return nil
}

// FlushFinal flushes any trailing line or non-SSE JSON response body (for
// upstreams that ignore stream:true and return a single JSON response object).
func (w *responsesSSEToWSWriter) FlushFinal() error {
	if w.firstErr != nil {
		return w.firstErr
	}
	if w.lineBuf.Len() > 0 {
		rem := strings.TrimRight(w.lineBuf.String(), "\r\n")
		w.lineBuf.Reset()
		if err := w.processLine(rem); err != nil {
			w.firstErr = err
			return err
		}
	}
	if !w.sawSSEData && w.nonSSEBuf.Len() > 0 {
		raw := bytes.TrimSpace(w.nonSSEBuf.Bytes())
		w.nonSSEBuf.Reset()
		if len(raw) > 0 && raw[0] == '{' && gjson.ValidBytes(raw) {
			if gjson.GetBytes(raw, "type").Exists() && strings.HasPrefix(gjson.GetBytes(raw, "type").String(), "response.") {
				if w.onEvent != nil {
					return w.onEvent(raw)
				}
				return nil
			}
			// Wrap a plain Responses JSON object into response.created + response.completed frames.
			if gjson.GetBytes(raw, "id").Exists() || gjson.GetBytes(raw, "output").Exists() {
				var respObj map[string]any
				if err := json.Unmarshal(raw, &respObj); err == nil {
					if _, ok := respObj["status"]; !ok {
						respObj["status"] = "completed"
					}
					completed, err := common.Marshal(map[string]any{
						"type":            "response.completed",
						"sequence_number": 0,
						"response":        respObj,
					})
					if err == nil && w.onEvent != nil {
						return w.onEvent(completed)
					}
				}
			}
		}
	}
	return nil
}

func (w *responsesSSEToWSWriter) Status() int   { return w.status }
func (w *responsesSSEToWSWriter) Size() int     { return w.size }
func (w *responsesSSEToWSWriter) Written() bool { return w.written }
func (w *responsesSSEToWSWriter) Flush()        {}
func (w *responsesSSEToWSWriter) Pusher() http.Pusher {
	return nil
}
func (w *responsesSSEToWSWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	return nil, nil, errors.New("hijack not supported on SSE-to-WS bridge writer")
}
func (w *responsesSSEToWSWriter) CloseNotify() <-chan bool {
	return make(chan bool)
}

var _ gin.ResponseWriter = (*responsesSSEToWSWriter)(nil)
