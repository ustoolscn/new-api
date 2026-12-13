package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
)

// Never forward a merchant key to a redirect target or retry a money transfer.
var epayRefundHTTP = &http.Client{
	Timeout:       15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type epayRefundGateway struct {
	endpoint string
	pid      string
	key      string
	merchant string
}

func currentEpayRefundGateway() (*epayRefundGateway, error) {
	common.OptionMapRWMutex.RLock()
	address, pid, key := operation_setting.PayAddress, operation_setting.EpayId, operation_setting.EpayKey
	common.OptionMapRWMutex.RUnlock()
	base, err := url.Parse(address)
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil ||
		base.RawQuery != "" || base.Fragment != "" || base.ForceQuery {
		return nil, errors.New("请配置易支付 HTTPS 网关根地址")
	}
	if id, err := strconv.ParseUint(pid, 10, 64); err != nil || id == 0 || strings.TrimSpace(key) == "" {
		return nil, errors.New("请配置易支付商户 ID 和商户密钥")
	}
	endpoint := base.JoinPath("api.php")
	endpoint.RawQuery = "act=refund"
	return &epayRefundGateway{
		endpoint: endpoint.String(), pid: pid, key: key,
		merchant: model.EpayMerchantID(base.String(), pid),
	}, nil
}

func ValidateEpayRefundConfig() error {
	_, err := currentEpayRefundGateway()
	return err
}

// V1 has neither a merchant refund ID nor a refund-status lookup. Use the
// original merchant order number and net amount from the committed reservation.
// Only an explicit nonzero response code permits releasing the reservation.
func (g *epayRefundGateway) refund(ctx context.Context, attempt *model.TopUpRefund) string {
	form := url.Values{
		"pid":          {g.pid},
		"key":          {g.key},
		"out_trade_no": {attempt.TradeNo},
		"money":        {decimal.NewFromInt(attempt.RefundCents).Shift(-2).StringFixed(2)},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return model.RefundReview
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := epayRefundHTTP.Do(req)
	if err != nil {
		return model.RefundReview
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return model.RefundReview
	}
	// Never log the form, raw response or gateway message. Missing/null codes
	// must not be interpreted as the zero value (success).
	const limit = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	var result struct {
		Code json.RawMessage `json:"code"`
	}
	if err != nil || len(body) > limit || common.Unmarshal(body, &result) != nil {
		return model.RefundReview
	}
	raw := common.JsonRawMessageToString(result.Code)
	code, err := strconv.Atoi(raw)
	if err != nil || strconv.Itoa(code) != raw {
		return model.RefundReview
	}
	if code != 0 {
		return model.RefundFailed
	}
	return model.RefundSuccess
}

func PreviewEpayRefund(userID, orderID int) (*model.RefundQuote, error) {
	if !model.EpayRefundsEnabled() {
		return nil, errors.New("未启用易支付自助退款")
	}
	gateway, err := currentEpayRefundGateway()
	if err != nil {
		return nil, err
	}
	quote, _, err := model.PrepareEpayRefund(userID, orderID, gateway.merchant, nil)
	return quote, err
}

func SubmitEpayRefund(ctx context.Context, userID, orderID int, confirmation model.RefundQuote) (string, error) {
	if !model.EpayRefundsEnabled() {
		return "", errors.New("未启用易支付自助退款")
	}
	gateway, err := currentEpayRefundGateway()
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	_, attempt, err := model.PrepareEpayRefund(userID, orderID, gateway.merchant, &confirmation)
	if err != nil {
		return "", err
	}
	// After committing the hold, finish even if the browser disconnects.
	status := gateway.refund(context.WithoutCancel(ctx), attempt)
	if err := model.ResolveEpayRefund(attempt.Id, status, 0); err != nil {
		common.SysError(fmt.Sprintf("易支付退款需核对 refund_id=%d gateway_result=%s err=%v", attempt.Id, status, err))
		return model.RefundReview, nil
	}
	return status, nil
}
