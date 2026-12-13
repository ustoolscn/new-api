package service

import (
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
)

// No payment redirects, automatic POST retries or merchant credentials in URLs.
var epayRefundHTTP = &http.Client{
	Timeout:       15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type epayRefundGateway struct {
	endpoint    string
	pid         string
	merchant    string
	privateKey  *rsa.PrivateKey
	platformKey *rsa.PublicKey
}

func epayKeyBytes(key string) []byte {
	key = strings.TrimSpace(key)
	if block, _ := pem.Decode([]byte(key)); block != nil {
		return block.Bytes
	}
	raw, err := base64.StdEncoding.DecodeString(key)
	if err != nil {
		return nil
	}
	return raw
}

func currentEpayRefundGateway() (*epayRefundGateway, error) {
	common.OptionMapRWMutex.RLock()
	address, pid := operation_setting.PayAddress, operation_setting.EpayId
	settings := operation_setting.GetPaymentSetting()
	private, public := settings.EpayRefundPrivateKey, settings.EpayPlatformPublicKey
	common.OptionMapRWMutex.RUnlock()
	endpoint, err := url.Parse(address)
	if err != nil || endpoint.Scheme != "https" || endpoint.Hostname() == "" || endpoint.User != nil ||
		endpoint.RawQuery != "" || endpoint.Fragment != "" || pid == "" {
		return nil, errors.New("请配置易支付 HTTPS 网关地址和商户 ID")
	}
	privateDER := epayKeyBytes(private)
	key, err := x509.ParsePKCS1PrivateKey(privateDER)
	if err != nil {
		parsed, _ := x509.ParsePKCS8PrivateKey(privateDER)
		key, _ = parsed.(*rsa.PrivateKey)
	}
	if key == nil || key.Validate() != nil {
		return nil, errors.New("易支付 V2 商户 RSA 私钥无效")
	}
	publicDER := epayKeyBytes(public)
	platformKey, err := x509.ParsePKCS1PublicKey(publicDER)
	if err != nil {
		parsed, _ := x509.ParsePKIXPublicKey(publicDER)
		platformKey, _ = parsed.(*rsa.PublicKey)
	}
	if platformKey == nil {
		return nil, errors.New("易支付 V2 平台 RSA 公钥无效")
	}
	return &epayRefundGateway{endpoint: endpoint.String(), pid: pid, merchant: model.EpayMerchantID(endpoint.String(), pid),
		privateKey: key, platformKey: platformKey}, nil
}

func ValidateEpayRefundConfig() error {
	_, err := currentEpayRefundGateway()
	return err
}

// V2 signs unescaped scalar values in ASCII field order, including numeric 0.
func epayDigest(fields map[string]string) [sha256.Size]byte {
	keys := make([]string, 0, len(fields))
	for key, value := range fields {
		if key != "sign" && key != "sign_type" && value != "" {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, key+"="+fields[key])
	}
	return sha256.Sum256([]byte(strings.Join(parts, "&")))
}

// Only return verified replies. Never log raw gateway bodies or key material.
func (g *epayRefundGateway) post(ctx context.Context, action string, fields map[string]string) (map[string]string, error) {
	fields["pid"] = g.pid
	fields["timestamp"] = strconv.FormatInt(time.Now().Unix(), 10)
	digest := epayDigest(fields)
	signature, err := rsa.SignPKCS1v15(rand.Reader, g.privateKey, crypto.SHA256, digest[:])
	if err != nil {
		return nil, err
	}
	values := url.Values{"sign_type": {"RSA"}, "sign": {base64.StdEncoding.EncodeToString(signature)}}
	for k, v := range fields {
		values.Set(k, v)
	}
	endpoint, err := url.JoinPath(g.endpoint, "api/pay", action)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(values.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := epayRefundHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("epay http %d", resp.StatusCode)
	}
	const limit = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	var raw map[string]json.RawMessage
	if err != nil || len(body) > limit || common.Unmarshal(body, &raw) != nil {
		return nil, errors.New("invalid epay response")
	}
	reply := make(map[string]string, len(raw))
	for k, v := range raw {
		if len(v) == 0 || v[0] == '[' || v[0] == '{' || string(v) == "null" {
			continue
		}
		reply[k] = common.JsonRawMessageToString(v)
	}
	timestamp, err := strconv.ParseInt(reply["timestamp"], 10, 64)
	now := time.Now().Unix()
	if err != nil || timestamp < now-300 || timestamp > now+300 || reply["sign_type"] != "RSA" || reply["code"] == "" {
		return nil, errors.New("invalid epay response metadata")
	}
	sig, err := base64.StdEncoding.DecodeString(reply["sign"])
	digest = epayDigest(reply)
	if err != nil || rsa.VerifyPKCS1v15(g.platformKey, crypto.SHA256, digest[:], sig) != nil {
		return nil, errors.New("invalid epay signature")
	}
	return reply, nil
}

func epayAmountMatches(value string, cents int64) bool {
	if value == "" || len(value) > 24 || strings.ContainsAny(value, "eE") {
		return false
	}
	amount, err := decimal.NewFromString(value)
	return err == nil && amount.Equal(decimal.NewFromInt(cents).Shift(-2))
}

func (g *epayRefundGateway) refundResult(ctx context.Context, order *model.TopUp, refund *model.TopUpRefund, query bool) (string, string) {
	action := "refund"
	fields := map[string]string{"out_refund_no": refund.OutRefundNo}
	if query {
		action = "refundquery"
	} else {
		fields["out_trade_no"] = refund.TradeNo
		fields["money"] = decimal.NewFromInt(refund.RefundCents).Shift(-2).StringFixed(2)
	}
	result, err := g.post(ctx, action, fields)
	if err != nil {
		return model.RefundReview, ""
	}
	if result["pid"] != "" && result["pid"] != g.pid ||
		result["out_refund_no"] != "" && result["out_refund_no"] != refund.OutRefundNo ||
		result["out_trade_no"] != "" && result["out_trade_no"] != refund.TradeNo ||
		result["trade_no"] != "" && result["trade_no"] != order.EpayTradeNo ||
		result["money"] != "" && !epayAmountMatches(result["money"], refund.RefundCents) {
		return model.RefundReview, ""
	}
	if result["code"] != "0" {
		// A failed lookup says nothing about the outcome of a payment.
		if code, err := strconv.Atoi(result["code"]); err == nil && code != 0 && !query && result["refund_no"] == "" {
			return model.RefundFailed, ""
		}
		return model.RefundReview, ""
	}
	if result["out_refund_no"] != refund.OutRefundNo || result["trade_no"] != order.EpayTradeNo ||
		result["refund_no"] == "" || len(result["refund_no"]) > 128 || result["money"] == "" {
		return model.RefundReview, ""
	}
	if query {
		if result["out_trade_no"] != refund.TradeNo {
			return model.RefundReview, ""
		}
		switch result["status"] {
		case "0":
			return model.RefundFailed, result["refund_no"]
		case "1":
		default:
			return model.RefundReview, ""
		}
	}
	return model.RefundSuccess, result["refund_no"]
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
	order, err := model.EpayRefundOrder(userID, orderID, gateway.merchant)
	if err != nil {
		return "", err
	}
	// Check for a prior off-site refund, frozen order or changed merchant
	// before reserving anything. Local balances are recalculated after I/O.
	if order.RefundStatus != "" && order.RefundStatus != model.RefundFailed || order.InvoiceRequestId != 0 {
		return "", errors.New("订单已申请开票或退款")
	}
	original, err := gateway.post(ctx, "query", map[string]string{"out_trade_no": order.TradeNo})
	if err != nil || original["code"] != "0" || original["status"] != "1" || original["pid"] != gateway.pid ||
		original["trade_no"] != order.EpayTradeNo || original["out_trade_no"] != order.TradeNo ||
		!epayAmountMatches(original["money"], order.PaidCents) ||
		(original["refundmoney"] != "" && !epayAmountMatches(original["refundmoney"], 0)) {
		return "", errors.New("易支付原订单核验未通过，未发起退款，请联系管理员")
	}
	_, refund, err := model.PrepareEpayRefund(userID, orderID, gateway.merchant, &confirmation)
	if err != nil {
		return "", err
	}
	// After committing the hold, finish even if the browser disconnects.
	// A lost reply triggers only a lookup with the same merchant refund ID.
	ctx = context.WithoutCancel(ctx)
	status, number := gateway.refundResult(ctx, order, refund, false)
	if status == model.RefundReview {
		status, number = gateway.refundResult(ctx, order, refund, true)
	}
	if err := model.ResolveEpayRefund(refund.Id, status, number, 0); err != nil {
		common.SysError(fmt.Sprintf("易支付退款需核对 refund_id=%d gateway_result=%s err=%v", refund.Id, status, err))
		return model.RefundReview, nil
	}
	return status, nil
}

func CheckEpayRefund(ctx context.Context, userID, orderID int) (string, error) {
	gateway, err := currentEpayRefundGateway()
	if err != nil {
		return "", err
	}
	order, err := model.EpayRefundOrder(userID, orderID, gateway.merchant)
	if err != nil {
		return "", err
	}
	refund, err := model.UnresolvedEpayRefund(userID, orderID)
	if err != nil {
		return "", err
	}
	status, number := gateway.refundResult(ctx, order, refund, true)
	if status == model.RefundReview {
		return status, nil
	}
	return status, model.ResolveEpayRefund(refund.Id, status, number, 0)
}
