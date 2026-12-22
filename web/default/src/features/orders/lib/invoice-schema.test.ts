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
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  invoiceURLSchema,
  MAX_INVOICE_PDF_BYTES,
  validInvoicePDF,
} from './invoice-schema'

test('invoice selection accepts one nonempty PDF up to 10 MiB', () => {
  assert.ok(validInvoicePDF({ name: '发票.PDF', size: MAX_INVOICE_PDF_BYTES }))
  assert.ok(!validInvoicePDF({ name: 'file.pdf', size: 0 }))
  assert.ok(!validInvoicePDF({ name: 'file.pdf.html', size: 50 }))
  assert.ok(
    !validInvoicePDF({ name: 'file.pdf', size: MAX_INVOICE_PDF_BYTES + 1 })
  )
})

test('invoice delivery links require a web URL without credentials', () => {
  assert.ok(
    invoiceURLSchema.safeParse({
      invoiceURL: ' https://invoice.example/x?download=1 ',
    }).success
  )
  for (const invoiceURL of [
    'javascript:alert(1)',
    'https://name:pass@example.org',
    '',
  ]) {
    assert.ok(!invoiceURLSchema.safeParse({ invoiceURL }).success)
  }
})
