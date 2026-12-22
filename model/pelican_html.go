package model

import (
	"io"
	"strings"

	"golang.org/x/net/html"
)

// PelicanHTMLComplete checks for interrupted documents without building a DOM
// (which would silently close unfinished elements) or serializing any markup.
// The tokenizer treats script/style contents as text, including JS comparisons
// and strings containing fake SVG tags. Standalone artwork is also supported.
func PelicanHTMLComplete(source string) bool {
	tokens := html.NewTokenizer(strings.NewReader(source))
	var open []string
	hasMarkup := false
	for {
		kind := tokens.Next()
		switch kind {
		case html.ErrorToken:
			// EOF partway through a tag leaves its unfinished bytes in Raw.
			return tokens.Err() == io.EOF && len(tokens.Raw()) == 0 && hasMarkup && len(open) == 0
		case html.SelfClosingTagToken:
			hasMarkup = true
			tokens.NextIsNotRawText()
		case html.StartTagToken, html.EndTagToken:
			name, _ := tokens.TagName()
			if kind == html.StartTagToken {
				hasMarkup = true
			}
			switch string(name) {
			case "html", "svg", "canvas", "script", "style":
				if kind == html.StartTagToken {
					open = append(open, string(name))
				} else if len(open) > 0 && open[len(open)-1] == string(name) {
					open = open[:len(open)-1]
				}
			}
		}
	}
}
