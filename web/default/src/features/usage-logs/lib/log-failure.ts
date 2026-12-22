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
import type { LogOtherData } from '../types'

type Translate = (key: string) => string

function evidenceText(reason: string, t: Translate) {
  switch (reason) {
    case 'request_canceled':
      return t('The client or a downstream proxy canceled the request.')
    case 'client_cancel_event':
      return t('The client sent a cancellation event.')
    case 'downstream_write':
      return t('Writing the response to the client failed.')
    case 'downstream_read':
      return t('The request body ended early.')
    case 'invalid_request':
      return t('The request failed validation.')
    case 'upstream_http':
      return t(
        'The upstream returned this HTTP status before any status mapping.'
      )
    case 'upstream_canceled':
      return t('The upstream reported a canceled response.')
    case 'upstream_eof':
      return t('The upstream stream ended before its completion event.')
    case 'upstream_transport':
      return t('The connection to the upstream failed.')
    case 'upstream_read':
      return t('Reading the upstream response failed.')
    case 'upstream_response':
      return t('The upstream response was invalid or contained an error.')
    case 'upstream_ws_close':
      return t('The upstream WebSocket closed during the request.')
    case 'upstream_timeout':
      return t('The gateway timed out waiting for the upstream.')
    case 'request_deadline':
      return t('The gateway request deadline expired.')
    case 'stream_limit':
      return t('A stream event exceeded the gateway size limit.')
    case 'stream_timeout':
      return t('The gateway stream idle timeout expired.')
    case 'stream_panic':
      return t('The gateway stream handler stopped unexpectedly.')
    case 'channel_detached':
      return t('The gateway disconnected the channel.')
    case 'gateway_processing':
      return t('The gateway failed to process the request.')
    case 'gateway_policy':
      return t('A gateway policy blocked the request.')
    default:
      return t(
        'There is not enough evidence to identify which side disconnected.'
      )
  }
}

export function getFailureInfo(
  other: LogOtherData | null,
  isAdmin: boolean,
  t: Translate
) {
  if (!isAdmin || !other) return null
  const failure = other.admin_info?.failure
  if (!failure && other.status_code !== 499) return null
  const reason = failure?.reason ?? 'unconfirmed'
  let label = t('Unknown source')
  if (failure?.source === 'client') label = t('Client side')
  if (failure?.source === 'upstream') label = t('Upstream')
  if (failure?.source === 'gateway') label = t('Gateway')
  return {
    source: failure?.source ?? 'unknown',
    label,
    reason: evidenceText(reason, t),
    upstreamStatus: failure?.upstream_status,
    status: other.status_code,
  }
}
