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
import { Download } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

import { downloadInvoiceFile } from '../api'
import type { InvoiceRequest } from '../types'

export function InvoiceDownloadButton({
  invoice,
  admin = false,
}: {
  invoice: InvoiceRequest
  admin?: boolean
}) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const label = t('Download PDF')
  const download = async () => {
    setLoading(true)
    try {
      await downloadInvoiceFile(invoice.id, admin)
    } catch {
      toast.error(t('Failed to download invoice'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button
      render={
        invoice.has_file ? undefined : (
          <a
            href={invoice.invoice_url}
            target='_blank'
            rel='noopener noreferrer'
          />
        )
      }
      nativeButton={!!invoice.has_file}
      onClick={invoice.has_file ? download : undefined}
      disabled={loading}
      variant='outline'
      size={admin ? 'icon-sm' : 'sm'}
      title={label}
      aria-label={label}
    >
      {loading ? (
        <Spinner />
      ) : (
        <Download data-icon={admin ? undefined : 'inline-start'} />
      )}
      {!admin && label}
    </Button>
  )
}
