package common

import (
	"fmt"
	"html"
	"strings"
	"time"
)

// EmailSeverity controls the visual accent and badge styling of a rendered HTML email.
type EmailSeverity string

const (
	EmailSeverityInfo    EmailSeverity = "info"
	EmailSeveritySuccess EmailSeverity = "success"
	EmailSeverityWarning EmailSeverity = "warning"
	EmailSeverityDanger  EmailSeverity = "danger"
)

// EmailKV is a single key-value summary item displayed in the metadata grid.
type EmailKV struct {
	Label string
	Value string
	Tone  EmailSeverity // optional highlight tone
}

// EmailTable renders a structured data table inside an email section.
type EmailTable struct {
	Headers []string
	Rows    [][]string
}

// EmailSection is a titled block containing optional description, bullet points, callout, or table.
type EmailSection struct {
	Title       string
	Description string
	Bullets     []string
	Callout     string
	CalloutTone EmailSeverity
	Table       *EmailTable
}

// EmailAction is a call-to-action button rendered near the bottom of the email card.
type EmailAction struct {
	Label string
	URL   string
}

// EmailTemplate describes a structured, responsive HTML email notification.
type EmailTemplate struct {
	Brand       string
	Severity    EmailSeverity
	Badge       string
	Title       string
	Subtitle    string
	Timestamp   time.Time
	Summary     []EmailKV
	Highlight   string // optional prominent code or hero callout (e.g. verification code)
	Sections    []EmailSection
	Action      *EmailAction
	FooterNotes []string
}

type emailPalette struct {
	accent    string
	badgeBg   string
	badgeText string
	softBg    string
	softBorder string
}

func paletteForSeverity(sev EmailSeverity) emailPalette {
	switch sev {
	case EmailSeverityDanger:
		return emailPalette{
			accent:     "#dc2626",
			badgeBg:    "#fef2f2",
			badgeText:  "#b91c1c",
			softBg:     "#fff5f5",
			softBorder: "#fecaca",
		}
	case EmailSeverityWarning:
		return emailPalette{
			accent:     "#d97706",
			badgeBg:    "#fffbeb",
			badgeText:  "#b45309",
			softBg:     "#fffdf5",
			softBorder: "#fde68a",
		}
	case EmailSeveritySuccess:
		return emailPalette{
			accent:     "#059669",
			badgeBg:    "#ecfdf5",
			badgeText:  "#047857",
			softBg:     "#f0fdf9",
			softBorder: "#a7f3d0",
		}
	default:
		return emailPalette{
			accent:     "#2563eb",
			badgeBg:    "#eff6ff",
			badgeText:  "#1d4ed8",
			softBg:     "#f8fafc",
			softBorder: "#cbd5e1",
		}
	}
}

func formatEmailTimestamp(ts time.Time) string {
	if ts.IsZero() {
		ts = time.Now()
	}
	cst := time.FixedZone("CST", 8*3600)
	return ts.In(cst).Format("2006-01-02 15:04:05") + " (UTC+8)"
}

func toneTextColor(tone EmailSeverity) string {
	switch tone {
	case EmailSeverityDanger:
		return "#dc2626"
	case EmailSeverityWarning:
		return "#b45309"
	case EmailSeveritySuccess:
		return "#047857"
	case EmailSeverityInfo:
		return "#1d4ed8"
	default:
		return "#0f172a"
	}
}

// RenderEmailHTML renders a clean, email-client-safe HTML notification card.
// All dynamic strings are HTML-escaped so callers can safely pass arbitrary channel names or error messages.
func RenderEmailHTML(tpl EmailTemplate) string {
	brand := strings.TrimSpace(tpl.Brand)
	if brand == "" {
		brand = strings.TrimSpace(SystemName)
	}
	if brand == "" {
		brand = "New API"
	}
	pal := paletteForSeverity(tpl.Severity)
	badge := strings.TrimSpace(tpl.Badge)
	if badge == "" {
		switch tpl.Severity {
		case EmailSeverityDanger:
			badge = "紧急告警"
		case EmailSeverityWarning:
			badge = "预警提醒"
		case EmailSeveritySuccess:
			badge = "状态恢复"
		default:
			badge = "系统通知"
		}
	}
	tsText := formatEmailTimestamp(tpl.Timestamp)

	var b strings.Builder
	b.Grow(4096)
	b.WriteString(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>`)
	b.WriteString(`<body data-email-card="v2" style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;color:#0f172a;line-height:1.6;">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">`)
	b.WriteString(`<tr><td align="center">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:680px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 2px 8px rgba(15,23,42,0.06);">`)

	// Top accent bar
	b.WriteString(fmt.Sprintf(`<tr><td style="height:4px;background-color:%s;font-size:0;line-height:0;">&nbsp;</td></tr>`, pal.accent))

	// Header
	b.WriteString(`<tr><td style="padding:24px 28px 18px 28px;border-bottom:1px solid #f1f5f9;">`)
	b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>`)
	b.WriteString(fmt.Sprintf(`<td style="font-size:13px;font-weight:600;color:#64748b;letter-spacing:0.02em;">%s</td>`, html.EscapeString(brand)))
	b.WriteString(fmt.Sprintf(`<td align="right"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:%s;color:%s;font-size:12px;font-weight:600;border:1px solid %s;">%s</span></td>`,
		pal.badgeBg, pal.badgeText, pal.softBorder, html.EscapeString(badge)))
	b.WriteString(`</tr></table>`)
	b.WriteString(fmt.Sprintf(`<h1 style="margin:12px 0 6px 0;font-size:20px;line-height:1.35;font-weight:700;color:#0f172a;">%s</h1>`, html.EscapeString(tpl.Title)))
	if strings.TrimSpace(tpl.Subtitle) != "" {
		b.WriteString(fmt.Sprintf(`<p style="margin:0 0 8px 0;font-size:14px;color:#475569;">%s</p>`, html.EscapeString(tpl.Subtitle)))
	}
	b.WriteString(fmt.Sprintf(`<div style="font-size:12px;color:#94a3b8;">触发时间：%s</div>`, html.EscapeString(tsText)))
	b.WriteString(`</td></tr>`)

	// Body container
	b.WriteString(`<tr><td style="padding:20px 28px 24px 28px;">`)

	// Optional prominent highlight box (e.g. verification code)
	if strings.TrimSpace(tpl.Highlight) != "" {
		b.WriteString(fmt.Sprintf(
			`<div style="margin:0 0 18px 0;padding:18px 20px;background-color:%s;border:1px solid %s;border-radius:10px;text-align:center;">`+
				`<div style="font-size:28px;font-weight:700;letter-spacing:6px;color:%s;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;">%s</div>`+
				`</div>`,
			pal.softBg, pal.softBorder, pal.accent, html.EscapeString(tpl.Highlight),
		))
	}

	// Summary KV grid (2 columns per row)
	if len(tpl.Summary) > 0 {
		b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;">`)
		for i := 0; i < len(tpl.Summary); i += 2 {
			b.WriteString(`<tr>`)
			for j := 0; j < 2; j++ {
				borderTop := ""
				if i > 0 {
					borderTop = "border-top:1px solid #e2e8f0;"
				}
				borderLeft := ""
				if j == 1 {
					borderLeft = "border-left:1px solid #e2e8f0;"
				}
				if i+j < len(tpl.Summary) {
					kv := tpl.Summary[i+j]
					valColor := toneTextColor(kv.Tone)
					b.WriteString(fmt.Sprintf(
						`<td width="50%%" valign="top" style="padding:11px 14px;%s%s">`+
							`<div style="font-size:11px;color:#64748b;margin-bottom:3px;">%s</div>`+
							`<div style="font-size:14px;font-weight:600;color:%s;word-break:break-word;">%s</div>`+
							`</td>`,
						borderTop, borderLeft, html.EscapeString(kv.Label), valColor, html.EscapeString(kv.Value),
					))
				} else {
					b.WriteString(fmt.Sprintf(`<td width="50%%" style="padding:11px 14px;%s%s">&nbsp;</td>`, borderTop, borderLeft))
				}
			}
			b.WriteString(`</tr>`)
		}
		b.WriteString(`</table>`)
	}

	// Sections
	for _, sec := range tpl.Sections {
		b.WriteString(`<div style="margin:0 0 18px 0;">`)
		if strings.TrimSpace(sec.Title) != "" {
			b.WriteString(fmt.Sprintf(`<h2 style="margin:0 0 8px 0;font-size:15px;font-weight:700;color:#0f172a;border-left:3px solid %s;padding-left:9px;">%s</h2>`, pal.accent, html.EscapeString(sec.Title)))
		}
		if strings.TrimSpace(sec.Description) != "" {
			b.WriteString(fmt.Sprintf(`<p style="margin:0 0 10px 0;font-size:13px;color:#475569;">%s</p>`, html.EscapeString(sec.Description)))
		}
		if strings.TrimSpace(sec.Callout) != "" {
			cp := paletteForSeverity(sec.CalloutTone)
			b.WriteString(fmt.Sprintf(
				`<div style="margin:0 0 10px 0;padding:12px 14px;background-color:%s;border:1px solid %s;border-radius:8px;font-size:13px;color:#1e293b;word-break:break-word;white-space:pre-wrap;">%s</div>`,
				cp.softBg, cp.softBorder, html.EscapeString(sec.Callout),
			))
		}
		if len(sec.Bullets) > 0 {
			b.WriteString(`<ul style="margin:0 0 10px 0;padding-left:18px;font-size:13px;color:#334155;">`)
			for _, item := range sec.Bullets {
				if strings.TrimSpace(item) == "" {
					continue
				}
				b.WriteString(fmt.Sprintf(`<li style="margin:4px 0;word-break:break-word;">%s</li>`, html.EscapeString(item)))
			}
			b.WriteString(`</ul>`)
		}
		if sec.Table != nil && len(sec.Table.Headers) > 0 && len(sec.Table.Rows) > 0 {
			b.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;margin-top:6px;">`)
			b.WriteString(`<thead><tr style="background-color:#f8fafc;">`)
			for _, h := range sec.Table.Headers {
				b.WriteString(fmt.Sprintf(`<th align="left" style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#475569;font-weight:600;white-space:nowrap;">%s</th>`, html.EscapeString(h)))
			}
			b.WriteString(`</tr></thead><tbody>`)
			for idx, row := range sec.Table.Rows {
				rowBg := "#ffffff"
				if idx%2 == 1 {
					rowBg = "#fcfdff"
				}
				b.WriteString(fmt.Sprintf(`<tr style="background-color:%s;">`, rowBg))
				for _, cell := range row {
					cellHTML := strings.ReplaceAll(html.EscapeString(cell), "\n", "<br>")
					b.WriteString(fmt.Sprintf(`<td valign="top" style="padding:9px 10px;border-bottom:1px solid #f1f5f9;color:#1e293b;word-break:break-word;line-height:1.5;">%s</td>`, cellHTML))
				}
				b.WriteString(`</tr>`)
			}
			b.WriteString(`</tbody></table>`)
		}
		b.WriteString(`</div>`)
	}

	// Optional Action Button
	if tpl.Action != nil && strings.TrimSpace(tpl.Action.URL) != "" {
		label := strings.TrimSpace(tpl.Action.Label)
		if label == "" {
			label = "前往控制台查看"
		}
		safeURL := html.EscapeString(strings.TrimSpace(tpl.Action.URL))
		b.WriteString(`<div style="margin:22px 0 8px 0;">`)
		b.WriteString(fmt.Sprintf(
			`<a href="%s" style="display:inline-block;padding:10px 20px;background-color:%s;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">%s</a>`,
			safeURL, pal.accent, html.EscapeString(label),
		))
		b.WriteString(fmt.Sprintf(`<div style="margin-top:8px;font-size:12px;color:#94a3b8;word-break:break-all;">若按钮无法点击，请复制链接打开：%s</div>`, safeURL))
		b.WriteString(`</div>`)
	}

	b.WriteString(`</td></tr>`)

	// Footer
	b.WriteString(`<tr><td style="padding:14px 28px;background-color:#f8fafc;border-top:1px solid #f1f5f9;font-size:12px;color:#64748b;">`)
	for _, note := range tpl.FooterNotes {
		if strings.TrimSpace(note) != "" {
			b.WriteString(fmt.Sprintf(`<div style="margin-bottom:4px;">%s</div>`, html.EscapeString(note)))
		}
	}
	b.WriteString(fmt.Sprintf(`<div style="color:#94a3b8;">此邮件由 %s 系统自动发送，请勿直接回复。</div>`, html.EscapeString(brand)))
	b.WriteString(`</td></tr>`)

	b.WriteString(`</table></td></tr></table></body></html>`)
	return b.String()
}

// IsStyledEmailHTML checks whether an email body has already been wrapped with the standard HTML card.
func IsStyledEmailHTML(content string) bool {
	return strings.Contains(content, `data-email-card="v2"`) || strings.Contains(strings.ToLower(content), "<!doctype html>")
}

// WrapPlainEmailHTML wraps a plain-text or simple HTML notification body into the unified branded email card.
func WrapPlainEmailHTML(title string, rawBody string, severity EmailSeverity) string {
	if IsStyledEmailHTML(rawBody) {
		return rawBody
	}
	lines := strings.Split(strings.ReplaceAll(rawBody, "\r\n", "\n"), "\n")
	var paragraphs []string
	var bullets []string
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "• ") {
			bullets = append(bullets, strings.TrimSpace(trimmed[2:]))
		} else {
			paragraphs = append(paragraphs, trimmed)
		}
	}
	var sections []EmailSection
	if len(paragraphs) > 0 {
		sections = append(sections, EmailSection{
			Title:       "通知详情",
			Callout:     strings.Join(paragraphs, "\n"),
			CalloutTone: severity,
		})
	}
	if len(bullets) > 0 {
		sections = append(sections, EmailSection{
			Title:   "变更明细",
			Bullets: bullets,
		})
	}
	return RenderEmailHTML(EmailTemplate{
		Severity: severity,
		Title:    title,
		Sections: sections,
	})
}
