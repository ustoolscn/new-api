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
import { CalendarClock, Crown, Package } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  formatWalletCurrencyAmount,
  getWalletCurrencyConfig,
} from '@/features/wallet/lib'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import {
  formatBillingCurrencyFromUSD,
  formatQuotaWithCurrency,
} from '@/lib/currency'
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'
import { DEFAULT_CURRENCY_CONFIG } from '@/stores/system-config-store'

import {
  paySubscriptionBalance,
  paySubscriptionEpay,
  paySubscriptionStripe,
} from '../../api'
import {
  formatBillingOptionLabel,
  formatDurationParts,
  formatAllowance,
  formatWindowRuleSummary,
  getEffectiveBillingOptions,
} from '../../lib'
import type { PlanRecord } from '../../types'

interface PaymentMethod {
  type: string
  name?: string
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  plan: PlanRecord | null
  initialOptionKey?: string
  enableStripe?: boolean
  enableOnlineTopUp?: boolean
  epayMethods?: PaymentMethod[]
  purchaseLimit?: number
  purchaseCount?: number
  activeLimit?: number
  activeCount?: number
  userQuota?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

export function SubscriptionPurchaseDialog(props: Props) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { currency } = useSystemConfig()
  const [paying, setPaying] = useState(false)
  const [selectedEpayMethod, setSelectedEpayMethod] = useState('')
  const [selectedOptionKey, setSelectedOptionKey] = useState('')

  const plan = props.plan?.plan
  const billingOptions = useMemo(
    () => (plan ? getEffectiveBillingOptions(plan) : []),
    [plan]
  )

  useEffect(() => {
    if (props.open) {
      if (props.epayMethods && props.epayMethods.length > 0) {
        setSelectedEpayMethod(props.epayMethods[0].type)
      }
      if (billingOptions.length > 0) {
        const matched = billingOptions.find(
          (o) => o.key === props.initialOptionKey
        )
        setSelectedOptionKey(matched ? matched.key : billingOptions[0].key)
      }
    } else {
      setSelectedEpayMethod('')
      setSelectedOptionKey('')
    }
  }, [props.open, props.epayMethods, props.initialOptionKey, billingOptions])

  if (!plan || billingOptions.length === 0) return null

  const activeOption =
    billingOptions.find((o) => o.key === selectedOptionKey) || billingOptions[0]
  const optionPriceUSD = Number(
    activeOption?.price_amount ?? plan.price_amount ?? 0
  )
  const hasStripe =
    props.enableStripe && !!activeOption?.stripe_price_id?.trim()
  const hasEpay =
    props.enableOnlineTopUp && (props.epayMethods || []).length > 0
  const hasAnyPayment = hasStripe || hasEpay
  const selectedEpayMethodLabel =
    (props.epayMethods || []).find((m) => m.type === selectedEpayMethod)
      ?.name ||
    selectedEpayMethod ||
    t('Select payment method')

  const totalAmount = Number(plan.total_amount || 0)
  const quotaWindows = plan.quota_windows || []
  const allowedGroups = plan.allowed_groups || []
  const price = formatBillingCurrencyFromUSD(optionPriceUSD)
  const walletCurrency = getWalletCurrencyConfig(
    currency?.quotaDisplayType,
    currency?.usdExchangeRate,
    currency?.customCurrencySymbol,
    currency?.customCurrencyExchangeRate
  )
  const localPaymentAmount = formatWalletCurrencyAmount(
    optionPriceUSD * ((status?.price as number) || 1),
    walletCurrency.paymentSymbol
  )
  const quotaPerUnit =
    currency?.quotaPerUnit && currency.quotaPerUnit > 0
      ? currency.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  const balanceCost = Math.max(0, Math.ceil(optionPriceUSD * quotaPerUnit))
  const userQuota = Math.max(0, Number(props.userQuota || 0))
  const allowBalancePay = plan.allow_balance_pay !== false
  const insufficientBalance = userQuota < balanceCost
  const lifetimeLimitReached =
    (props.purchaseLimit || 0) > 0 &&
    (props.purchaseCount || 0) >= (props.purchaseLimit || 0)
  const activeLimitReached =
    (props.activeLimit || 0) > 0 &&
    (props.activeCount || 0) >= (props.activeLimit || 0)
  const limitReached = lifetimeLimitReached || activeLimitReached

  const handlePayStripe = async () => {
    setPaying(true)
    try {
      const res = await paySubscriptionStripe({
        plan_id: plan.id,
        billing_option_key: activeOption?.key,
      })
      if (res.message === 'success' && res.data?.pay_link) {
        window.open(res.data.pay_link, '_blank')
        toast.success(t('Payment page opened'))
        props.onOpenChange(false)
      } else {
        toast.error(
          res.message && res.message !== 'success'
            ? res.message
            : t('Payment request failed')
        )
      }
    } catch {
      toast.error(t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const isSafari =
    typeof navigator !== 'undefined' &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent)

  const handlePayEpay = async () => {
    if (!selectedEpayMethod) {
      toast.error(t('Please select a payment method'))
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionEpay({
        plan_id: plan.id,
        billing_option_key: activeOption?.key,
        payment_method: selectedEpayMethod,
      })
      if (res.message === 'success' && res.url) {
        const form = document.createElement('form')
        form.action = res.url
        form.method = 'POST'
        if (!isSafari) {
          form.target = '_blank'
        }
        Object.entries(res.data || {}).forEach(([key, value]) => {
          const input = document.createElement('input')
          input.type = 'hidden'
          input.name = key
          input.value = String(value)
          form.appendChild(input)
        })
        document.body.appendChild(form)
        form.submit()
        document.body.removeChild(form)
        toast.success(t('Payment initiated'))
        props.onOpenChange(false)
      } else {
        toast.error(
          res.message && res.message !== 'success'
            ? res.message
            : t('Payment request failed')
        )
      }
    } catch {
      toast.error(t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  const handlePayBalance = async () => {
    if (!allowBalancePay) {
      toast.error(t('This plan does not allow balance redemption'))
      return
    }
    setPaying(true)
    try {
      const res = await paySubscriptionBalance({
        plan_id: plan.id,
        billing_option_key: activeOption?.key,
      })
      if (res.success) {
        toast.success(t('Subscription purchased successfully'))
        void props.onPurchaseSuccess?.()
        props.onOpenChange(false)
      } else {
        toast.error(
          res.message && res.message !== 'success'
            ? res.message
            : t('Payment request failed')
        )
      }
    } catch {
      toast.error(t('Payment request failed'))
    } finally {
      setPaying(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={
        <>
          <Crown className='h-5 w-5' />
          {t('Purchase Subscription')}
        </>
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      titleClassName='flex items-center gap-2'
      contentHeight='auto'
      bodyClassName='space-y-4'
    >
      <div className='space-y-3 sm:space-y-4'>
        {billingOptions.length > 1 && (
          <div className='space-y-1.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Select billing duration')}
            </p>
            <div className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
              {billingOptions.map((opt) => {
                const isSelected = opt.key === activeOption?.key
                return (
                  <button
                    key={opt.key}
                    type='button'
                    onClick={() => setSelectedOptionKey(opt.key)}
                    className={cn(
                      'flex flex-col items-start rounded-lg border p-2.5 text-left transition-colors',
                      isSelected
                        ? 'border-primary bg-primary/5 ring-primary/20 ring-1'
                        : 'border-border hover:bg-muted/50'
                    )}
                  >
                    <div className='flex w-full items-center justify-between gap-1'>
                      <span className='truncate text-xs font-medium'>
                        {formatBillingOptionLabel(opt, t)}
                      </span>
                      {opt.discount_badge && (
                        <Badge
                          variant='secondary'
                          className='h-4 px-1 text-[10px]'
                        >
                          {opt.discount_badge}
                        </Badge>
                      )}
                    </div>
                    <span className='text-primary mt-1 text-sm font-bold tabular-nums'>
                      {formatBillingCurrencyFromUSD(opt.price_amount)}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div className='bg-muted/50 space-y-2.5 rounded-lg border p-3 sm:space-y-3 sm:p-4'>
          <div className='flex justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Plan Name')}
            </span>
            <span className='max-w-[200px] truncate text-sm font-medium'>
              {plan.title}
            </span>
          </div>
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-sm'>
              {t('Validity Period')}
            </span>
            <span className='flex items-center gap-1 text-sm'>
              <CalendarClock className='h-3.5 w-3.5' />
              {formatDurationParts(
                activeOption?.duration_unit,
                activeOption?.duration_value,
                activeOption?.custom_seconds,
                t
              )}
            </span>
          </div>
          {plan.billing_unit === 'requests' && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'Each matching request counts once on success, even when streamed.'
              )}
            </p>
          )}
          {plan.billing_unit === 'tokens' && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'All input and output tokens count equally. Cached input counts once.'
              )}
            </p>
          )}
          {quotaWindows.length > 0 ? (
            <div className='space-y-1'>
              <span className='text-muted-foreground text-sm'>
                {t('Quota Windows')}
              </span>
              <div className='space-y-1'>
                {quotaWindows.map((w) => (
                  <div
                    key={w.key}
                    className='flex items-center justify-between text-xs tabular-nums'
                  >
                    <span className='text-muted-foreground flex items-center gap-1'>
                      <Package className='h-3 w-3' />
                      {formatWindowRuleSummary(w, t, plan.billing_unit)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className='flex items-center justify-between'>
              <span className='text-muted-foreground text-sm'>
                {t('Plan Quota')}
              </span>
              <span className='flex items-center gap-1 text-sm'>
                <Package className='h-3.5 w-3.5' />
                {totalAmount > 0
                  ? formatAllowance(
                      totalAmount,
                      plan.billing_unit,
                      t,
                      formatQuotaWithCurrency
                    )
                  : t('Unlimited')}
              </span>
            </div>
          )}
          {allowedGroups.length > 0 && (
            <div className='flex items-start justify-between gap-2'>
              <span className='text-muted-foreground shrink-0 text-sm'>
                {t('Applicable Groups')}
              </span>
              <div className='flex flex-wrap justify-end gap-1'>
                {allowedGroups.map((g) => (
                  <GroupBadge key={g} group={g} />
                ))}
              </div>
            </div>
          )}
          <Separator />
          <div className='flex items-center justify-between'>
            <span className='text-sm font-medium'>{t('Amount Due')}</span>
            <div className='text-right'>
              <div className='text-primary text-lg font-bold'>{price}</div>
              <div className='text-muted-foreground text-xs'>
                {localPaymentAmount}
              </div>
            </div>
          </div>
        </div>

        {limitReached && (
          <Alert variant='destructive'>
            <AlertDescription>
              {activeLimitReached
                ? t('Active subscription limit reached ({{count}}/{{limit}})', {
                    count: props.activeCount || 0,
                    limit: props.activeLimit || 0,
                  })
                : `${t('Purchase limit reached')} (${props.purchaseCount}/${props.purchaseLimit})`}
            </AlertDescription>
          </Alert>
        )}

        <div className='flex flex-col gap-2 rounded-md border p-3'>
          <div className='flex items-center justify-between gap-2 text-xs'>
            <span className='text-muted-foreground'>{t('Required')}</span>
            <span>{formatQuota(balanceCost)}</span>
          </div>
          <div className='flex items-center justify-between gap-2 text-xs'>
            <span className='text-muted-foreground'>{t('Available')}</span>
            <span>{formatQuota(userQuota)}</span>
          </div>
          {!allowBalancePay ? (
            <Alert variant='destructive'>
              <AlertDescription>
                {t('This plan does not allow balance redemption')}
              </AlertDescription>
            </Alert>
          ) : (
            insufficientBalance && (
              <Alert variant='destructive'>
                <AlertDescription>{t('Insufficient balance')}</AlertDescription>
              </Alert>
            )
          )}
          <Button
            variant='outline'
            onClick={handlePayBalance}
            disabled={
              paying || limitReached || !allowBalancePay || insufficientBalance
            }
          >
            {t('Pay with Balance')}
          </Button>
        </div>

        {hasAnyPayment && (
          <div className='space-y-3'>
            <p className='text-muted-foreground text-xs'>
              {t('Select payment method')}
            </p>
            {hasStripe && (
              <div className='flex'>
                <Button
                  variant='outline'
                  className='flex-1'
                  onClick={handlePayStripe}
                  disabled={paying || limitReached}
                >
                  Stripe
                </Button>
              </div>
            )}
            {hasEpay && (
              <div className='grid grid-cols-[minmax(0,1fr)_auto] gap-2'>
                <Select
                  items={(props.epayMethods || []).map((m) => ({
                    value: m.type,
                    label: m.name || m.type,
                  }))}
                  value={selectedEpayMethod}
                  onValueChange={(v) => v !== null && setSelectedEpayMethod(v)}
                  disabled={limitReached}
                >
                  <SelectTrigger className='flex-1'>
                    <SelectValue>{selectedEpayMethodLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {(props.epayMethods || []).map((m) => (
                        <SelectItem key={m.type} value={m.type}>
                          {m.name || m.type}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button
                  onClick={handlePayEpay}
                  disabled={paying || !selectedEpayMethod || limitReached}
                >
                  {t('Pay')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  )
}
