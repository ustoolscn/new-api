/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
export async function loadBatchPages<T>(
  fetchPage: (params: { p: number; page_size: number }) => Promise<{
    success: boolean
    message?: string
    data?: { items: T[]; total: number }
  }>
): Promise<T[]> {
  const rows: T[] = []
  for (let p = 1; ; p++) {
    const { success, message, data } = await fetchPage({ p, page_size: 100 })
    if (!success || !data) throw new Error(message)
    if (!data.total) return rows
    rows.push(...data.items)
    if (rows.length >= data.total) return rows
    if (!data.items.length) throw new Error('Incomplete OpenRouter sync data')
  }
}

export function selectedBatchRows<T extends { modelName: string; hasAnyChanges: boolean }>(
  rows: T[],
  selection: Set<string> | null
) {
  return rows.filter(
    (row) => row.hasAnyChanges && (!selection || selection.has(row.modelName))
  )
}

export function selectedPriceChanges(
  rows: Array<{ modelName: string; billingExpr: string | null; hasPriceChanges: boolean }>,
  pricingEnabled: boolean
) {
  if (!pricingEnabled) return []
  return rows.flatMap(({ modelName, billingExpr, hasPriceChanges }) =>
    hasPriceChanges && billingExpr?.trim() ? [{ modelName, billingExpr }] : []
  )
}
