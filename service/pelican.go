package service

import (
	"bytes"
	"errors"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/tidwall/gjson"
	"golang.org/x/net/html"
)

const PelicanPrompt = "Create a detailed, animated illustration of a pelican riding a bicycle along a scenic coast. Return only a complete HTML document containing one self-contained inline SVG with a 4:3 viewBox. Use SVG shapes, paths and presentation attributes. Animate the wheels and pedalling with nested animateTransform elements using rotate or translate, numeric from/to, dur in seconds and repeatCount='indefinite'. No JavaScript, external resources, CSS, or explanatory text."

// Read only visible assistant output, never reasoning, tool arguments or upstream errors.
func PelicanHTML(response []byte) (string, error) {
	var text strings.Builder
	if gjson.ValidBytes(response) {
		root := gjson.ParseBytes(response)
		text.WriteString(root.Get("choices.0.message.content").Str)
		if text.Len() == 0 {
			root.Get("output").ForEach(func(_, item gjson.Result) bool {
				if item.Get("type").Str == "message" {
					item.Get("content").ForEach(func(_, part gjson.Result) bool {
						if part.Get("type").Str == "output_text" {
							text.WriteString(part.Get("text").Str)
						}
						return true
					})
				}
				return true
			})
		}
	} else {
		for line := range bytes.Lines(response) {
			data, ok := bytes.CutPrefix(line, []byte("data:"))
			if !ok {
				continue
			}
			event := gjson.ParseBytes(bytes.TrimSpace(data))
			if event.Get("type").Str == "response.output_text.delta" {
				text.WriteString(event.Get("delta").Str)
			}
		}
	}
	if text.Len() == 0 || text.Len() > 256<<10 {
		return "", errors.New("missing or oversized pelican output")
	}
	doc, err := html.Parse(strings.NewReader(text.String()))
	if err != nil {
		return "", err
	}
	// Publish only the drawing. Rebuild nodes and attributes from a positive
	// list; never pass the generated document, links or active content through.
	var svg *html.Node
	for node := range doc.Descendants() {
		if node.Namespace == "svg" && node.Data == "svg" {
			svg = node
			break
		}
	}
	if svg == nil {
		return "", errors.New("pelican output has no inline SVG")
	}
	drawing := pelicanDrawingNode(svg, 0)
	if drawing == nil || drawing.FirstChild == nil {
		return "", errors.New("empty pelican illustration")
	}
	drawing.Attr = append(drawing.Attr, html.Attribute{Key: "xmlns", Val: "http://www.w3.org/2000/svg"})
	var buf bytes.Buffer
	if err := html.Render(&buf, drawing); err != nil {
		return "", err
	}
	result := "<html><body>" + buf.String() + "</body></html>"
	// SystemTask.result is TEXT on MySQL and JSON escapes markup.
	encoded, err := common.Marshal(result)
	if err != nil || len(encoded) > 60000 {
		return "", errors.New("pelican illustration exceeds storage limit")
	}
	return result, nil
}

func pelicanDrawingNode(n *html.Node, depth int) *html.Node {
	if depth > 48 || n.Namespace != "svg" {
		return nil
	}
	switch n.Data {
	case "animateTransform":
		// Only transform the parent element, never an arbitrary target.
		anim := &html.Node{Type: html.ElementNode, Data: n.Data, Namespace: "svg", Attr: []html.Attribute{{Key: "attributeName", Val: "transform"}}}
		for _, attr := range n.Attr {
			if attr.Namespace != "" {
				continue
			}
			switch attr.Key {
			case "type":
				if attr.Val != "rotate" && attr.Val != "translate" {
					return nil
				}
			case "from", "to", "values":
				if len(attr.Val) > 256 || !transformNumbers.MatchString(attr.Val) {
					return nil
				}
			case "dur":
				if !transformDuration.MatchString(attr.Val) {
					return nil
				}
			case "repeatCount":
				if attr.Val != "indefinite" {
					continue
				}
			default:
				continue
			}
			anim.Attr = append(anim.Attr, attr)
		}
		return anim
	case "svg", "g", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon":
	default:
		return nil
	}
	dst := &html.Node{Type: html.ElementNode, Data: n.Data, Namespace: "svg"}
	for _, a := range n.Attr {
		if a.Namespace != "" || strings.ContainsAny(a.Val, "\\<>") {
			continue
		}
		switch a.Key {
		case "viewBox", "preserveAspectRatio", "id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "rx", "ry", "r", "fx", "fy", "width", "height", "points", "d", "transform", "opacity", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "offset", "stop-color", "stop-opacity", "gradientTransform", "gradientUnits", "clip-path":
			if strings.Contains(a.Val, "(") && a.Key != "transform" && a.Key != "gradientTransform" && !localSVGPaint.MatchString(a.Val) {
				continue
			}
			dst.Attr = append(dst.Attr, a)
		}
	}
	for child := range n.ChildNodes() {
		if clean := pelicanDrawingNode(child, depth+1); clean != nil {
			dst.AppendChild(clean)
		}
	}
	return dst
}

var transformNumbers = regexp.MustCompile(`^[0-9.,; +\-]+$`)
var transformDuration = regexp.MustCompile(`^([1-9][0-9]?(\.[0-9]+)?|0\.[1-9][0-9]*)s$`)

var localSVGPaint = regexp.MustCompile(`^(url\(#[a-zA-Z0-9_-]+\)|(rgb|hsl)a?\([0-9.,% /-]+\))$`)
