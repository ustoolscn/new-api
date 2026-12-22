package model

import "errors"

// Common errors
var (
	ErrDatabase = errors.New("database error")
)

// User auth errors
var (
	ErrInvalidCredentials   = errors.New("invalid credentials")
	ErrUserEmptyCredentials = errors.New("empty credentials")
	ErrEmailAlreadyTaken    = errors.New("email already taken")
	ErrEmailNotFound        = errors.New("email not found")
	ErrEmailAmbiguous       = errors.New("email matches multiple users")
	ErrPhoneAlreadyTaken    = errors.New("phone already taken")
	ErrPhoneNotFound        = errors.New("phone not found")
	ErrPhoneAmbiguous       = errors.New("phone matches multiple users")
	ErrUsernameReserved     = errors.New("username cannot be an email or phone number")
)

// Token auth errors
var (
	ErrTokenNotProvided = errors.New("token not provided")
	ErrTokenInvalid     = errors.New("token invalid")
)

// Redemption errors
var (
	ErrRedeemFailed             = errors.New("redeem.failed")
	ErrRedemptionAlreadyClaimed = errors.New("redemption.already_claimed")
	ErrRedemptionExhausted      = errors.New("redemption.exhausted")
	ErrRedemptionInvalidLimit   = errors.New("redemption.invalid_limit")
	ErrRedemptionKeyTaken       = errors.New("redemption.key_taken")
)

// 2FA errors
var ErrTwoFANotEnabled = errors.New("2fa not enabled")
