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
import type { ResourcePeak } from './resources'

export type Scope = 'all' | 'api' | 'web' | 'relay'
export type Timing = 'duration' | 'first_byte' | 'ttft'
type Distribution = { samples: number; p50: number; p75: number; p90: number }
export type Metrics = Record<Timing, Distribution | null> & {
  requests: number
  errors: number
  http_4xx: number
  http_5xx: number
  status_499: number
  client: number
  upstream: number
  gateway: number
  unknown: number
  in_bytes: number
  out_bytes: number
}
export type Point = Record<Scope, Metrics> & {
  start: number
  seconds: number
  resources?: ResourcePeak
}

export type Report = {
  as_of: number
  window: number
  nodes: number
  active: number
  summary: Point
  trend: Point[]
}

export function perSecond(total: number, seconds: number) {
  return seconds > 0 ? total / seconds : 0
}

export function latency(value: number | null | undefined) {
  if (value == null) return '—'
  if (value === 0) return '<1 ms'
  if (value >= 60000) return `${(value / 60000).toFixed(2)} min`
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`
  return `${value} ms`
}

export function trendData(points: Point[], scope: Scope, timing: Timing) {
  return points.map((point) => {
    const stats = point[scope]
    const times = stats[timing]
    return {
      start: point.start,
      cpu: point.resources?.cpu ?? null,
      memory: point.resources?.memory ?? null,
      disk: point.resources?.disk ?? null,
      p50: times?.p50 ?? null,
      p75: times?.p75 ?? null,
      p90: times?.p90 ?? null,
      inbound: perSecond(stats.in_bytes, point.seconds),
      outbound: perSecond(stats.out_bytes, point.seconds),
      rps: perSecond(stats.requests, point.seconds),
      failed: perSecond(stats.errors, point.seconds),
    }
  })
}
