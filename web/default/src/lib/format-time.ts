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
// Legacy logs store only whole seconds. An explicit zero is a valid measurement.
export function logDurationMs(seconds: number, measured?: number): number {
  if (
    typeof measured === 'number' &&
    Number.isFinite(measured) &&
    measured >= 0
  ) {
    return measured
  }
  return Math.round(seconds * 1000)
}

export function formatUseTime(seconds: number): string {
  const ms = Math.round(seconds * 1000)
  if (ms < 1000) return `${ms}ms`
  const minutes = Math.floor(ms / 60000)
  const remainder = ((ms % 60000) / 1000).toFixed(3)
  return minutes > 0 ? `${minutes}m ${remainder}s` : `${remainder}s`
}
