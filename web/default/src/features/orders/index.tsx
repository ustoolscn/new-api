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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { InvoiceFolderTab } from './components/invoice-folder-tab'
import { OrdersTab } from './components/orders-tab'

export function OrdersContent({ onTransfer }: { onTransfer?: () => void }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('orders')

  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className='mb-4'>
        <TabsTrigger value='orders'>{t('Orders')}</TabsTrigger>
        <TabsTrigger value='invoices'>{t('Invoice folder')}</TabsTrigger>
      </TabsList>
      <TabsContent value='orders'>
        <OrdersTab onTransfer={onTransfer} />
      </TabsContent>
      <TabsContent value='invoices'>
        <InvoiceFolderTab />
      </TabsContent>
    </Tabs>
  )
}

export function Orders() {
  const { t } = useTranslation()

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('My Orders')}</SectionPageLayout.Title>
      <SectionPageLayout.Description>
        {t(
          'Review recharge orders, combine eligible payments into invoice requests, and download issued invoices.'
        )}
      </SectionPageLayout.Description>
      <SectionPageLayout.Content>
        <div className='mx-auto w-full max-w-7xl'>
          <OrdersContent />
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
