/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import {
  Check,
  ChevronRight,
  ExternalLink,
  Gift,
  Loader2,
  Receipt,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import {
  calculatePresetPricing,
  formatWalletCurrencyAmount,
  getDiscountLabel,
  getMinTopupAmount,
  getPaymentIcon,
} from '../lib'
import type { PaymentMethod, PresetAmount, TopupInfo } from '../types'

interface RechargeFormCardProps {
  topupInfo: TopupInfo | null
  presetAmounts: PresetAmount[]
  selectedPreset: number | null
  onSelectPreset: (preset: PresetAmount) => void
  topupAmount: number
  onTopupAmountChange: (amount: number) => void
  paymentAmount: number
  calculating: boolean
  selectedPaymentMethod?: PaymentMethod
  onSelectPaymentMethod?: (method: PaymentMethod) => void
  onPaymentMethodSelect: (method: PaymentMethod) => void
  paymentLoading: string | null
  redemptionCode: string
  onRedemptionCodeChange: (code: string) => void
  onRedeem: () => void
  redeeming: boolean
  topupLink?: string
  loading?: boolean
  priceRatio?: number
  topupCurrencySymbol?: string
  paymentCurrencySymbol?: string
  usdExchangeRate?: number
  onOpenOrdersTab?: () => void
}

export function RechargeFormCard({
  topupInfo,
  presetAmounts,
  selectedPreset,
  onSelectPreset,
  topupAmount,
  onTopupAmountChange,
  paymentAmount,
  calculating,
  selectedPaymentMethod,
  onSelectPaymentMethod,
  onPaymentMethodSelect,
  paymentLoading,
  redemptionCode,
  onRedemptionCodeChange,
  onRedeem,
  redeeming,
  topupLink,
  loading,
  priceRatio = 1,
  topupCurrencySymbol = '¥',
  paymentCurrencySymbol = '¥',
  usdExchangeRate = 1,
  onOpenOrdersTab,
}: RechargeFormCardProps) {
  const { t } = useTranslation()
  const [localAmount, setLocalAmount] = useState(topupAmount.toString())

  useEffect(() => {
    setLocalAmount(topupAmount.toString())
  }, [topupAmount])

  const handleAmountChange = (value: string) => {
    setLocalAmount(value)
    const numValue = Number.parseInt(value, 10) || 0
    if (numValue >= 0) {
      onTopupAmountChange(numValue)
    }
  }

  const hasConfigurableTopup = Boolean(
    topupInfo?.enable_online_topup || topupInfo?.enable_stripe_topup
  )
  const hasAnyTopup = hasConfigurableTopup
  const standardMethods = useMemo(
    () =>
      Array.isArray(topupInfo?.pay_methods)
        ? topupInfo.pay_methods.filter(
            (m) => m.type !== 'waffo_pancake' && m.type !== 'waffo' && m.type !== 'creem'
          )
        : [],
    [topupInfo?.pay_methods]
  )
  const hasStandardPaymentMethods = standardMethods.length > 0
  const minTopup = getMinTopupAmount(topupInfo)
  const redemptionEnabled = topupInfo?.enable_redemption !== false

  const activeMethod = useMemo(() => {
    if (selectedPaymentMethod) {
      return selectedPaymentMethod
    }
    return standardMethods[0]
  }, [selectedPaymentMethod, standardMethods])

  const activeDiscount = topupInfo?.discount?.[topupAmount] || 1.0
  const estimatedPricing = useMemo(
    () =>
      calculatePresetPricing(
        Math.max(0, topupAmount),
        priceRatio,
        activeDiscount,
        usdExchangeRate
      ),
    [topupAmount, priceRatio, activeDiscount, usdExchangeRate]
  )

  const effectivePaymentAmount =
    paymentAmount > 0 ? paymentAmount : estimatedPricing.actualPrice
  const effectiveOriginalPrice =
    estimatedPricing.hasDiscount && activeDiscount > 0
      ? effectivePaymentAmount / activeDiscount
      : effectivePaymentAmount
  const effectiveSavedAmount = estimatedPricing.hasDiscount
    ? Math.max(0, effectiveOriginalPrice - effectivePaymentAmount)
    : 0

  const activeMethodMinTopup = Math.max(minTopup, activeMethod?.min_topup || 0)
  const isAmountBelowMin = topupAmount < activeMethodMinTopup
  const canCheckout =
    hasConfigurableTopup &&
    hasStandardPaymentMethods &&
    Boolean(activeMethod) &&
    !isAmountBelowMin &&
    !paymentLoading

  if (loading) {
    return (
      <section
        data-hairline-surface=''
        className='bg-card divide-border/70 grid grid-cols-1 divide-y overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_360px] lg:divide-x lg:divide-y-0'
      >
        <div className='space-y-5 p-5'>
          <div className='grid grid-cols-3 gap-2 sm:grid-cols-6'>
            {Array.from({ length: 6 }, (_, i) => `s-${i}`).map((k) => (
              <Skeleton key={k} className='h-16 rounded-lg' />
            ))}
          </div>
          <Skeleton className='h-10 w-full rounded-lg' />
          <Skeleton className='h-12 w-full rounded-lg' />
        </div>
        <div className='space-y-4 p-5'>
          <Skeleton className='h-5 w-28' />
          <Skeleton className='h-24 w-full rounded-lg' />
          <Skeleton className='h-10 w-full rounded-lg' />
        </div>
      </section>
    )
  }

  return (
    /* Single Unified Hairline Split Container: Left & Right physically share top & bottom edges (0px misalignment) */
    <section
      data-hairline-surface=''
      className='bg-card divide-border/70 grid grid-cols-1 items-stretch divide-y overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_360px] lg:divide-x lg:divide-y-0'
    >
      {/* LEFT PANE: Compact single-row amount strip + custom/payment + redemption code all visible above the fold */}
      <div className='flex flex-col justify-between'>
        <div className='space-y-5 p-5'>
          {hasAnyTopup ? (
            <>
              {hasConfigurableTopup ? (
                <>
                  {/* Compact 6-column single-row preset strip — visible without pushing anything below fold */}
                  {presetAmounts.length > 0 ? (
                    <div className='space-y-2'>
                      <Label className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
                        {t('Select Top-up Amount')}
                      </Label>
                      <div className='grid grid-cols-3 gap-2 sm:grid-cols-6'>
                        {presetAmounts.map((preset) => {
                          const discount =
                            preset.discount ||
                            topupInfo?.discount?.[preset.value] ||
                            1.0
                          const { displayValue, actualPrice, hasDiscount } =
                            calculatePresetPricing(
                              preset.value,
                              priceRatio,
                              discount,
                              usdExchangeRate
                            )
                          const isSelected =
                            selectedPreset === preset.value ||
                            topupAmount === preset.value

                          return (
                            <button
                              key={preset.value}
                              type='button'
                              onClick={() => onSelectPreset(preset)}
                              className={cn(
                                'relative flex flex-col items-start justify-between rounded-lg border px-3 py-2 text-left transition-all',
                                isSelected
                                  ? 'border-primary bg-primary/[0.08] ring-primary/25 ring-1'
                                  : 'border-border/80 bg-background/40 hover:border-foreground/30 hover:bg-muted/40'
                              )}
                            >
                              <div className='flex w-full items-center justify-between gap-1'>
                                <span className='font-mono text-base font-bold tracking-tight tabular-nums'>
                                  {formatWalletCurrencyAmount(
                                    displayValue,
                                    topupCurrencySymbol
                                  )}
                                </span>
                                {hasDiscount ? (
                                  <span className='rounded bg-emerald-500/14 px-1 py-0.5 text-[10px] leading-none font-semibold text-emerald-600 dark:text-emerald-400'>
                                    -{Math.round((1 - discount) * 100)}%
                                  </span>
                                ) : null}
                              </div>
                              <span className='text-muted-foreground mt-1 font-mono text-[11px] tabular-nums'>
                                {t('Pay')}{' '}
                                {formatWalletCurrencyAmount(
                                  actualPrice,
                                  paymentCurrencySymbol
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Compact horizontal split: Custom Amount + Payment Methods side by side */}
                  <div className='grid grid-cols-1 gap-4 md:grid-cols-[220px_minmax(0,1fr)] md:items-start'>
                    <div className='space-y-1.5'>
                      <div className='flex items-center justify-between gap-2'>
                        <Label
                          htmlFor='topup-amount'
                          className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'
                        >
                          {t('Custom Amount')}
                        </Label>
                        <span className='text-muted-foreground text-[11px] tabular-nums'>
                          {t('Minimum:')} {minTopup}
                        </span>
                      </div>
                      <div className='relative'>
                        <span className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-sm font-medium'>
                          {topupCurrencySymbol}
                        </span>
                        <Input
                          id='topup-amount'
                          type='number'
                          value={localAmount}
                          onChange={(e) => handleAmountChange(e.target.value)}
                          min={minTopup}
                          placeholder={`${minTopup}`}
                          className='h-10 pl-7 font-mono text-sm font-semibold tabular-nums'
                        />
                      </div>
                    </div>

                    <div className='space-y-1.5'>
                      <Label className='text-muted-foreground text-[11px] font-medium tracking-wider uppercase'>
                        {t('Payment Method')}
                      </Label>
                      {hasStandardPaymentMethods ? (
                        <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
                          {standardMethods.map((method) => {
                            const methodMin = method.min_topup || 0
                            const disabled = methodMin > topupAmount
                            const isSelected =
                              activeMethod?.type === method.type
                            const disabledReason = disabled
                              ? t('Minimum topup amount: {{amount}}', {
                                  amount: methodMin,
                                })
                              : undefined

                            const cardButton = (
                              <button
                                key={method.type}
                                type='button'
                                onClick={() => {
                                  if (onSelectPaymentMethod) {
                                    onSelectPaymentMethod(method)
                                  } else {
                                    onPaymentMethodSelect(method)
                                  }
                                }}
                                disabled={disabled || Boolean(paymentLoading)}
                                title={disabledReason}
                                aria-pressed={isSelected}
                                className={cn(
                                  'flex h-10 min-w-0 items-center gap-2 rounded-lg border px-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50',
                                  isSelected && !disabled
                                    ? 'border-primary bg-primary/[0.08] ring-primary/25 ring-1'
                                    : 'border-border/80 bg-background/40 hover:border-foreground/30 hover:bg-muted/40'
                                )}
                              >
                                <span className='shrink-0'>
                                  {paymentLoading === method.type ? (
                                    <Loader2 className='h-4 w-4 animate-spin' />
                                  ) : (
                                    getPaymentIcon(
                                      method.type,
                                      'h-4 w-4',
                                      method.icon,
                                      method.name
                                    )
                                  )}
                                </span>
                                <span className='min-w-0 flex-1 truncate text-xs font-medium sm:text-sm'>
                                  {method.name}
                                </span>
                                {isSelected && !disabled ? (
                                  <span className='bg-primary text-primary-foreground flex size-4 shrink-0 items-center justify-center rounded-full'>
                                    <Check className='size-2.5 stroke-[3]' />
                                  </span>
                                ) : null}
                              </button>
                            )

                            return disabled ? (
                              <TooltipProvider key={method.type}>
                                <Tooltip>
                                  <TooltipTrigger render={cardButton} />
                                  <TooltipContent>
                                    {disabledReason}
                                  </TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            ) : (
                              cardButton
                            )
                          })}
                        </div>
                      ) : null}

                      {!hasStandardPaymentMethods ? (
                        <Alert>
                          <AlertDescription>
                            {t(
                              'No payment methods available. Please contact administrator.'
                            )}
                          </AlertDescription>
                        </Alert>
                      ) : null}
                    </div>
                  </div>
                </>
              ) : null}
            </>
          ) : (
            <Alert>
              <AlertDescription>
                {t(
                  'Online topup is not enabled. Please use redemption code or contact administrator.'
                )}
              </AlertDescription>
            </Alert>
          )}
        </div>

        {/* Integrated Redemption Code Footer Strip inside the left pane — always visible above the fold */}
        <div className='border-border/60 bg-muted/20 border-t px-5 py-3.5'>
          {redemptionEnabled ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                onRedeem()
              }}
              className='flex flex-wrap items-center gap-2.5'
            >
              <div className='text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs font-medium'>
                <Gift className='text-amber-500 size-3.5' />
                <Label htmlFor='redemption-code' className='text-xs'>
                  {t('Have a Code?')}
                </Label>
              </div>
              <Input
                id='redemption-code'
                value={redemptionCode}
                onChange={(e) => onRedemptionCodeChange(e.target.value)}
                placeholder={t('Enter your redemption code')}
                className='h-8 min-w-[200px] flex-1 font-mono text-xs'
              />
              <Button
                type='submit'
                disabled={redeeming || !redemptionCode.trim()}
                variant='outline'
                size='sm'
                className='h-8 px-3.5 text-xs'
              >
                {redeeming ? (
                  <Loader2 className='mr-1.5 size-3.5 animate-spin' />
                ) : null}
                {t('Redeem')}
              </Button>
              {topupLink ? (
                <a
                  href={topupLink}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='text-primary inline-flex shrink-0 items-center gap-1 text-xs font-medium hover:underline'
                >
                  {t('Get one here')}
                  <ExternalLink className='size-3' />
                </a>
              ) : null}
            </form>
          ) : (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Redemption codes are disabled until the administrator confirms compliance terms.'
              )}
            </p>
          )}
        </div>
      </div>

      {/* RIGHT PANE: Checkout Order Summary — strictly flush top & bottom with Left Pane */}
      <div className='bg-muted/15 flex flex-col justify-between p-5'>
        <div>
          <div className='flex items-center justify-between gap-2'>
            <h3 className='text-sm font-semibold'>{t('Order Summary')}</h3>
            <span className='text-muted-foreground inline-flex items-center gap-1 text-[11px]'>
              <ShieldCheck className='size-3.5 text-emerald-500' />
              {t('Instant credit')}
            </span>
          </div>

          <div className='mt-4 space-y-2.5 text-xs sm:text-sm'>
            <div className='flex h-5 items-center justify-between gap-2'>
              <span className='text-muted-foreground'>{t('Topup Amount')}</span>
              <span className='font-mono font-semibold tabular-nums'>
                {formatWalletCurrencyAmount(
                  estimatedPricing.displayValue,
                  topupCurrencySymbol
                )}
              </span>
            </div>

            {/* Always reserve discount rows so switching between discounted and non-discounted amounts never shifts card height */}
            <div className='flex h-5 items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Original Price')}
              </span>
              <span
                className={cn(
                  'font-mono tabular-nums',
                  estimatedPricing.hasDiscount
                    ? 'text-muted-foreground line-through'
                    : 'text-foreground/80'
                )}
              >
                {formatWalletCurrencyAmount(
                  effectiveOriginalPrice,
                  paymentCurrencySymbol
                )}
              </span>
            </div>
            <div className='flex h-5 items-center justify-between gap-2'>
              <span
                className={cn(
                  'inline-flex items-center gap-1',
                  estimatedPricing.hasDiscount
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-muted-foreground'
                )}
              >
                {estimatedPricing.hasDiscount ? (
                  <Sparkles className='size-3.5' />
                ) : null}
                {estimatedPricing.hasDiscount
                  ? `${t('Discount')} (${getDiscountLabel(activeDiscount)})`
                  : t('Discount')}
              </span>
              {estimatedPricing.hasDiscount ? (
                <span className='font-mono font-semibold text-emerald-600 tabular-nums dark:text-emerald-400'>
                  -
                  {formatWalletCurrencyAmount(
                    effectiveSavedAmount,
                    paymentCurrencySymbol
                  )}
                </span>
              ) : (
                <span className='text-muted-foreground font-mono text-xs'>
                  —
                </span>
              )}
            </div>

            <div className='flex h-5 items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Payment Method')}
              </span>
              {activeMethod ? (
                <span className='inline-flex items-center gap-1.5 font-medium'>
                  {getPaymentIcon(
                    activeMethod.type,
                    'h-3.5 w-3.5',
                    activeMethod.icon,
                    activeMethod.name
                  )}
                  <span className='max-w-36 truncate'>{activeMethod.name}</span>
                </span>
              ) : (
                <span className='text-muted-foreground'>—</span>
              )}
            </div>
          </div>
        </div>

        <div className='mt-5'>
          <Separator className='mb-4' />
          <div className='flex items-baseline justify-between gap-2'>
            <span className='text-sm font-medium'>{t('You Pay')}</span>
            {calculating ? (
              <Skeleton className='h-7 w-20' />
            ) : (
              <span className='text-foreground font-mono text-2xl font-bold tracking-tight tabular-nums'>
                {formatWalletCurrencyAmount(
                  effectivePaymentAmount,
                  paymentCurrencySymbol
                )}
              </span>
            )}
          </div>

          {hasConfigurableTopup && hasStandardPaymentMethods ? (
            <div className='mt-4 space-y-2'>
              <Button
                size='lg'
                className='h-10 w-full gap-2 font-semibold'
                disabled={!canCheckout}
                onClick={() => {
                  if (activeMethod) {
                    onPaymentMethodSelect(activeMethod)
                  }
                }}
              >
                {paymentLoading ? (
                  <Loader2 className='size-4 animate-spin' />
                ) : null}
                <span>
                  {activeMethod
                    ? t('Pay with {{method}}', { method: activeMethod.name })
                    : t('Confirm Payment')}
                </span>
              </Button>
              <p
                className={cn(
                  'min-h-[16px] text-center text-xs transition-opacity',
                  isAmountBelowMin
                    ? 'text-destructive opacity-100'
                    : 'pointer-events-none opacity-0 select-none'
                )}
                aria-hidden={!isAmountBelowMin}
              >
                {isAmountBelowMin
                  ? t('Minimum topup amount: {{amount}}', {
                      amount: activeMethodMinTopup,
                    })
                  : '\u00a0'}
              </p>
            </div>
          ) : null}

          {onOpenOrdersTab ? (
            <div className='mt-3 text-center'>
              <button
                type='button'
                onClick={onOpenOrdersTab}
                className='group border-border/70 bg-background/70 text-foreground/80 hover:border-primary/35 hover:bg-primary/8 hover:text-primary inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-medium transition-colors'
              >
                <Receipt className='size-3.5' />
                <span>{t('View orders & request invoices')}</span>
                <ChevronRight className='size-3 transition-transform group-hover:translate-x-0.5' />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
