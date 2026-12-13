package service

import (
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

var (
	localSVGReference = regexp.MustCompile(`^#[a-zA-Z_][a-zA-Z0-9_-]*$`)
	animationNumbers  = regexp.MustCompile(`^[0-9.,; +%eE\s-]+$`)
	animationClock    = regexp.MustCompile(`^-?([0-9]{1,5}(\.[0-9]+)?|\.[0-9]+)m?s$`)
	motionPath        = regexp.MustCompile(`^[Mm][0-9MmZzLlHhVvCcSsQqTtAaEe.,+\s-]+$`)
	cssComments       = regexp.MustCompile(`(?s)/\*.*?\*/`)
	cssSelector       = regexp.MustCompile(`^[a-zA-Z0-9_.*#,\s>-]+$`)
	cssKeyframes      = regexp.MustCompile(`^@keyframes\s+[a-zA-Z_][a-zA-Z0-9_-]*$`)
	cssStep           = regexp.MustCompile(`^(from|to|[0-9.]+%)(\s*,\s*(from|to|[0-9.]+%))*$`)
	cssValue          = regexp.MustCompile(`^[a-zA-Z0-9_.,#%()+\s-]+$`)
)

// Only animate the element's parent. Never copy event handlers, references,
// arbitrary attribute names, or children into an animation.
func illustrationAnimation(node *html.Node) *html.Node {
	a := &html.Node{Type: html.ElementNode, Data: node.Data, Namespace: "svg"}
	if node.Data == "animateTransform" {
		a.Attr = append(a.Attr, html.Attribute{Key: "attributeName", Val: "transform"})
	}
	hasTarget := node.Data == "animateMotion"
	hasDuration, hasEnd := false, false
	for _, attr := range node.Attr {
		if attr.Namespace != "" {
			continue
		}
		v := strings.TrimSpace(attr.Val)
		switch attr.Key {
		case "attributeName":
			if node.Data != "animate" {
				continue
			}
			switch v {
			case "opacity", "fill-opacity", "stroke-opacity", "stroke-width", "stroke-dashoffset", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height":
				hasTarget = true
			default:
				return nil
			}
		case "type":
			if node.Data != "animateTransform" {
				continue
			}
			switch v {
			case "translate", "rotate", "scale", "skewX", "skewY":
				hasTarget = true
			default:
				return nil
			}
		case "path":
			if node.Data != "animateMotion" || len(v) > 4096 || !motionPath.MatchString(v) {
				return nil
			}
			hasEnd = true
		case "rotate":
			if node.Data != "animateMotion" || (v != "auto" && v != "auto-reverse" && !animationNumbers.MatchString(v)) {
				continue
			}
		case "from", "to", "by", "values", "keyTimes", "keySplines", "keyPoints":
			if len(v) > 2048 || !animationNumbers.MatchString(v) {
				return nil
			}
			if attr.Key == "to" || attr.Key == "by" || attr.Key == "values" {
				hasEnd = true
			}
		case "dur":
			if !animationClock.MatchString(v) || strings.HasPrefix(v, "-") {
				return nil
			}
			hasDuration = true
		case "begin":
			if !animationClock.MatchString(v) {
				continue
			}
		case "repeatCount":
			if v != "indefinite" && !animationNumbers.MatchString(v) {
				continue
			}
		case "additive":
			if v != "sum" {
				continue
			}
		case "calcMode":
			if v != "linear" && v != "discrete" && v != "paced" && v != "spline" {
				continue
			}
		default:
			continue
		}
		a.Attr = append(a.Attr, attr)
	}
	if !hasDuration || !hasEnd || !hasTarget {
		return nil
	}
	return a
}

// Rebuild a deliberately small CSS subset rather than passing through a
// stylesheet. Only simple SVG selectors and one level of keyframes are allowed.
func illustrationCSS(source string, steps bool) string {
	source = cssComments.ReplaceAllString(source, "")
	var out strings.Builder
	for {
		selector, rest, ok := strings.Cut(source, "{")
		if !ok {
			break
		}
		depth := 1
		end := 0
		for ; end < len(rest) && depth > 0; end++ {
			switch rest[end] {
			case '{':
				depth++
			case '}':
				depth--
			}
		}
		if depth != 0 {
			break
		}
		body := rest[:end-1]
		source = rest[end:]
		selector = strings.TrimSpace(selector)
		if len(selector) > 512 {
			continue
		}
		var rules string
		switch {
		case !steps && cssKeyframes.MatchString(selector):
			rules = illustrationCSS(body, true)
		case steps && cssStep.MatchString(selector), !steps && cssSelector.MatchString(selector):
			if !strings.Contains(body, "{") {
				rules = illustrationDeclarations(body)
			}
		}
		if rules != "" {
			out.WriteString(selector + "{" + rules + "}")
		}
	}
	return out.String()
}

func illustrationDeclarations(source string) string {
	var out strings.Builder
	for part := range strings.SplitSeq(source, ";") {
		key, value, ok := strings.Cut(part, ":")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		switch key {
		case "animation", "animation-name", "animation-duration", "animation-delay", "animation-direction", "animation-iteration-count", "animation-timing-function", "animation-fill-mode", "transform", "transform-origin", "transform-box", "opacity", "fill", "fill-opacity", "stroke", "stroke-dasharray", "stroke-dashoffset", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "color", "visibility":
		default:
			continue
		}
		if len(value) > 1024 || !cssValue.MatchString(value) || strings.Contains(strings.ToLower(value), "url") {
			continue
		}
		out.WriteString(key + ":" + value + ";")
	}
	return out.String()
}
