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

const PelicanPrompt = "Animate a pelican riding a bicycle. Return a single self-contained inline SVG in HTML."

// Keep the administrator's test question intact. Explain the rendering environment separately.
const IllustrationInstructions = "The viewer displays one self-contained SVG as an image. Return one inline SVG with a viewBox inside HTML. For motion use looping SVG animateTransform, animate or animateMotion on the element being animated, with explicit durations and repeatCount=indefinite. Include all visible geometry in the SVG. JavaScript, canvas, external files and HTML controls are unavailable."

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
	// Models often put the SVG animation rules in the HTML head.
	var styles strings.Builder
	for node := range doc.Descendants() {
		if node.Data != "style" || node.Type != html.ElementNode {
			continue
		}
		for child := range node.ChildNodes() {
			if child.Type == html.TextNode {
				styles.WriteString(illustrationCSS(child.Data, false))
			}
		}
	}
	if styles.Len() > 0 {
		style := &html.Node{Type: html.ElementNode, Namespace: "svg", Data: "style"}
		style.AppendChild(&html.Node{Type: html.TextNode, Data: styles.String()})
		drawing.InsertBefore(style, drawing.FirstChild)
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
	case "animateTransform", "animate", "animateMotion":
		return illustrationAnimation(n)
	case "svg", "g", "use", "symbol", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon":
	default:
		return nil
	}
	dst := &html.Node{Type: html.ElementNode, Data: n.Data, Namespace: "svg"}
	for _, a := range n.Attr {
		if n.Data == "use" && a.Key == "href" && (a.Namespace == "" || a.Namespace == "xlink") && localSVGReference.MatchString(a.Val) {
			dst.Attr = append(dst.Attr, html.Attribute{Key: "href", Val: a.Val})
			continue
		}
		if a.Namespace != "" || strings.ContainsAny(a.Val, "\\<>") {
			continue
		}
		switch a.Key {
		case "style":
			if value := illustrationDeclarations(a.Val); value != "" {
				dst.Attr = append(dst.Attr, html.Attribute{Key: "style", Val: value})
			}
		case "class", "viewBox", "preserveAspectRatio", "id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "rx", "ry", "r", "fx", "fy", "width", "height", "points", "d", "transform", "opacity", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "offset", "stop-color", "stop-opacity", "gradientTransform", "gradientUnits", "clip-path":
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

var localSVGPaint = regexp.MustCompile(`^(url\(#[a-zA-Z0-9_-]+\)|(rgb|hsl)a?\([0-9.,% /-]+\))$`)
