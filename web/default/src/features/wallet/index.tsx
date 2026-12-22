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
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Crown, Receipt, WalletCards } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { OrdersContent } from '@/features/orders'
import { getReferralOverview } from '@/features/referrals/api'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { getSelf } from '@/lib/api'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import { PaymentConfirmDialog } from './components/dialogs/payment-confirm-dialog'
import { RechargeFormCard } from './components/recharge-form-card'
import { SubscriptionPlansCard } from './components/subscription-plans-card'
import { WalletStatsCard } from './components/wallet-stats-card'
import { DEFAULT_DISCOUNT_RATE } from './constants'
import { usePayment, useRedemption, useTopupInfo } from './hooks'
import {
  getDefaultPaymentType,
  getMinTopupAmount,
  getWalletCurrencyConfig,
} from './lib'
import type { PaymentMethod, PresetAmount, UserWalletData } from './types'

export type WalletTab = 'recharge' | 'subscriptions' | 'orders'

interface WalletProps {
  initialShowHistory?: boolean
  initialTab?: WalletTab
  onTabChange?: (tab: WalletTab) => void
}

export function Wallet(props: WalletProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<WalletTab>(
    props.initialTab ?? (props.initialShowHistory ? 'orders' : 'recharge')
  )
  const [user, setUser] = useState<UserWalletData | null>(null)
  const [userLoading, setUserLoading] = useState(true)
  const [topupAmount, setTopupAmount] = useState(0)
  const [selectedPreset, setSelectedPreset] = useState<number | null>(null)
  const [selectedPaymentMethod, setSelectedPaymentMethod] =
    useState<PaymentMethod>()
  const [paymentLoading, setPaymentLoading] = useState<string | null>(null)
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false)
  const [redemptionCode, setRedemptionCode] = useState('')
  const [subscriptionAvailable, setSubscriptionAvailable] = useState(true)

  const { status } = useStatus()
  const { currency } = useSystemConfig()
  const { topupInfo, presetAmounts, loading: topupLoading } = useTopupInfo()

  useEffect(() => {
    if (props.initialTab && props.initialTab !== activeTab) {
      setActiveTab(props.initialTab)
    }
  }, [props.initialTab, activeTab])

  const handleTabChange = useCallback(
    (next: string) => {
      const nextTab = next as WalletTab
      setActiveTab(nextTab)
      props.onTabChange?.(nextTab)
    },
    [props]
  )

  const walletCurrency = useMemo(() => {
    return getWalletCurrencyConfig(
      currency?.quotaDisplayType,
      currency?.usdExchangeRate,
      currency?.customCurrencySymbol,
      currency?.customCurrencyExchangeRate
    )
  }, [
    currency?.quotaDisplayType,
    currency?.usdExchangeRate,
    currency?.customCurrencySymbol,
    currency?.customCurrencyExchangeRate,
  ])

  const effectiveUsdExchangeRate = walletCurrency.rate
  const {
    amount: paymentAmount,
    calculating,
    processing,
    calculatePaymentAmount,
    processPayment,
  } = usePayment()

  const referralOverviewQuery = useQuery({
    queryKey: ['referrals', 'wallet-summary'],
    queryFn: async () => {
      const response = await getReferralOverview(1, 1)
      if (!response.success || !response.data) {
        throw new Error(
          response.message || t('Failed to load referral information')
        )
      }
      return response.data
    },
  })

  const pendingReferralQuota = useMemo(() => {
    const invitePending =
      referralOverviewQuery.data?.invite_reward_pending_quota ?? 0
    const commissionPending = referralOverviewQuery.data?.pending_quota ?? 0
    return invitePending + Math.max(0, commissionPending)
  }, [referralOverviewQuery.data])

  const { redeeming, redeemCode } = useRedemption()

  const fetchUser = useCallback(async () => {
    try {
      setUserLoading(true)
      const response = await getSelf()
      if (response.success && response.data) {
        setUser(response.data as UserWalletData)
        const auth = useAuthStore.getState().auth
        if (auth.user?.id === response.data.id) {
          auth.setUser(response.data as AuthUser)
        }
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to fetch user data:', error)
    } finally {
      setUserLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchUser()
  }, [fetchUser])

  useEffect(() => {
    if (props.initialShowHistory && !props.initialTab) {
      setActiveTab('orders')
    }
  }, [props.initialShowHistory, props.initialTab])

  // Initialize default payment method and initial topup amount
  useEffect(() => {
    if (!topupInfo) return

    if (!selectedPaymentMethod && topupInfo.pay_methods?.length > 0) {
      setSelectedPaymentMethod(topupInfo.pay_methods[0])
    }

    if (topupAmount === 0) {
      const defaultPreset = presetAmounts[0]?.value
      const minTopup = getMinTopupAmount(topupInfo)
      const initialAmount =
        defaultPreset && defaultPreset >= minTopup ? defaultPreset : minTopup
      setTopupAmount(initialAmount)
      if (defaultPreset && defaultPreset === initialAmount) {
        setSelectedPreset(defaultPreset)
      }

      const defaultPaymentType = getDefaultPaymentType(topupInfo)
      calculatePaymentAmount(initialAmount, defaultPaymentType)
    }
  }, [
    topupInfo,
    presetAmounts,
    topupAmount,
    selectedPaymentMethod,
    calculatePaymentAmount,
  ])

  const getCurrentPaymentType = useCallback(() => {
    return selectedPaymentMethod?.type || getDefaultPaymentType(topupInfo)
  }, [selectedPaymentMethod, topupInfo])

  const handleSelectPreset = (preset: PresetAmount) => {
    setTopupAmount(preset.value)
    setSelectedPreset(preset.value)
    calculatePaymentAmount(preset.value, getCurrentPaymentType())
  }

  const handleTopupAmountChange = (amount: number) => {
    setTopupAmount(amount)
    setSelectedPreset(null)
    calculatePaymentAmount(amount, getCurrentPaymentType())
  }

  // Selecting a payment method updates the checkout summary without prematurely opening modal
  const handleSelectPaymentMethod = (method: PaymentMethod) => {
    setSelectedPaymentMethod(method)
    if (topupAmount > 0) {
      calculatePaymentAmount(topupAmount, method.type)
    }
  }

  // Triggered when clicking the checkout CTA in the right summary panel
  const handlePaymentMethodCheckout = async (method: PaymentMethod) => {
    setSelectedPaymentMethod(method)
    setPaymentLoading(method.type)

    try {
      const minTopup = Math.max(
        getMinTopupAmount(topupInfo),
        method.min_topup || 0
      )
      if (topupAmount < minTopup) {
        return
      }

      await calculatePaymentAmount(topupAmount, method.type)
      setConfirmDialogOpen(true)
    } finally {
      setPaymentLoading(null)
    }
  }

  const handlePaymentConfirm = async () => {
    if (!selectedPaymentMethod) return

    const success = await processPayment(
      topupAmount,
      selectedPaymentMethod.type
    )

    if (success) {
      setConfirmDialogOpen(false)
      await fetchUser()
    }
  }

  const handleRedeem = async () => {
    if (!redemptionCode.trim()) return

    const success = await redeemCode(redemptionCode.trim())
    if (success) {
      setRedemptionCode('')
      await fetchUser()
    }
  }

  const getDiscountRate = useCallback(() => {
    return topupInfo?.discount?.[topupAmount] || DEFAULT_DISCOUNT_RATE
  }, [topupInfo, topupAmount])

  const handleSubscriptionAvailabilityChange = useCallback(
    (available: boolean) => {
      setSubscriptionAvailable(available)
    },
    []
  )

  return (
    <>
      <SectionPageLayout hideHeader>
        <SectionPageLayout.Title>{t('Wallet')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='flex w-full flex-col gap-4'>
            <WalletStatsCard
              user={user}
              loading={userLoading}
              pendingReferralQuota={pendingReferralQuota}
              onOpenReferrals={() => void navigate({ to: '/referrals' })}
            />

            <Tabs
              value={activeTab}
              onValueChange={handleTabChange}
              className='w-full gap-4'
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <TabsList className='h-auto flex-wrap justify-start gap-1 p-1'>
                  <TabsTrigger
                    value='recharge'
                    className='gap-1.5 px-3.5 py-1.5'
                  >
                    <WalletCards className='size-3.5' />
                    <span>{t('Add Funds')}</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value='subscriptions'
                    className='gap-1.5 px-3.5 py-1.5'
                  >
                    <Crown className='size-3.5' />
                    <span>{t('Subscription Plans')}</span>
                  </TabsTrigger>
                  <TabsTrigger value='orders' className='gap-1.5 px-3.5 py-1.5'>
                    <Receipt className='size-3.5' />
                    <span>{t('Orders & Invoices')}</span>
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value='recharge' className='mt-0'>
                <div id='wallet-add-funds' className='scroll-mt-4'>
                  <RechargeFormCard
                    topupInfo={topupInfo}
                    presetAmounts={presetAmounts}
                    selectedPreset={selectedPreset}
                    onSelectPreset={handleSelectPreset}
                    topupAmount={topupAmount}
                    onTopupAmountChange={handleTopupAmountChange}
                    paymentAmount={paymentAmount}
                    calculating={calculating}
                    selectedPaymentMethod={selectedPaymentMethod}
                    onSelectPaymentMethod={handleSelectPaymentMethod}
                    onPaymentMethodSelect={handlePaymentMethodCheckout}
                    paymentLoading={paymentLoading}
                    redemptionCode={redemptionCode}
                    onRedemptionCodeChange={setRedemptionCode}
                    onRedeem={handleRedeem}
                    redeeming={redeeming}
                    topupLink={topupInfo?.topup_link}
                    loading={topupLoading}
                    priceRatio={(status?.price as number) || 1}
                    topupCurrencySymbol={walletCurrency.symbol}
                    paymentCurrencySymbol={walletCurrency.paymentSymbol}
                    usdExchangeRate={effectiveUsdExchangeRate}
                    onOpenOrdersTab={() => handleTabChange('orders')}
                  />
                </div>
              </TabsContent>

              <TabsContent value='subscriptions' className='mt-0'>
                <SubscriptionPlansCard
                  topupInfo={topupInfo}
                  onAvailabilityChange={handleSubscriptionAvailabilityChange}
                  userQuota={user?.quota}
                  onPurchaseSuccess={fetchUser}
                />
                {!subscriptionAvailable ? (
                  <div
                    data-cinematic-card='panel'
                    className='bg-card flex flex-col items-center justify-center gap-3 rounded-xl border px-6 py-14 text-center'
                  >
                    <Crown className='text-muted-foreground/50 size-8' />
                    <div className='space-y-1'>
                      <p className='text-sm font-semibold'>
                        {t('No subscription plans available')}
                      </p>
                      <p className='text-muted-foreground text-xs'>
                        {t(
                          'You can top up your balance directly for pay-as-you-go usage.'
                        )}
                      </p>
                    </div>
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => handleTabChange('recharge')}
                    >
                      {t('Go to Add Funds')}
                    </Button>
                  </div>
                ) : null}
              </TabsContent>

              <TabsContent value='orders' className='mt-0'>
                <OrdersContent onTransfer={fetchUser} />
              </TabsContent>
            </Tabs>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <PaymentConfirmDialog
        open={confirmDialogOpen}
        onOpenChange={setConfirmDialogOpen}
        onConfirm={handlePaymentConfirm}
        topupAmount={topupAmount}
        paymentAmount={paymentAmount}
        paymentMethod={selectedPaymentMethod}
        calculating={calculating}
        processing={processing}
        discountRate={getDiscountRate()}
        topupCurrencySymbol={walletCurrency.symbol}
        paymentCurrencySymbol={walletCurrency.paymentSymbol}
        usdExchangeRate={effectiveUsdExchangeRate}
      />
    </>
  )
}
