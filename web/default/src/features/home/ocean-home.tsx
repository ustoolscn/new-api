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
import { Link } from '@tanstack/react-router'
import { ArrowRight, Check, Copy, Download } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { getPricing } from '@/features/pricing/api'
import type { PricingData } from '@/features/pricing/types'
import { useStatus } from '@/hooks/use-status'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { getLobeIcon } from '@/lib/lobe-icon'

import antigravity from './assets/antigravity.png'
import claude from './assets/claude.svg'
import codex from './assets/codex.svg'
import deepseek from './assets/deepseek.svg'
import launcher from './assets/hi-ai.webp'
import workbuddy from './assets/workbuddy.png'
import { OceanGuide } from './ocean-guide'
import { OceanScene } from './ocean-scene'

import '@fontsource/cormorant-garamond/latin-500.css'
import './ocean-type.css'
import './ocean.css'

const clients = [
  ['Codex', codex],
  ['Claude', claude],
  ['DeepSeek', deepseek],
  ['WorkBuddy', workbuddy],
  ['Antigravity', antigravity],
] as const
const order = [
  'OpenAI',
  'Anthropic',
  'Google',
  'DeepSeek',
  'Moonshot',
  'Qwen',
  'Doubao',
  'Zhipu',
  'Minimax',
]
const collator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
})

function modelRank(name: string) {
  if (/^(gpt-\d|claude-opus|gemini-|deepseek-v)/i.test(name)) return 0
  if (/^(text-embedding|codex-auto)/i.test(name)) return 2
  return 1
}

function catalog(data: PricingData) {
  if (
    !data.success ||
    !Array.isArray(data.vendors) ||
    !Array.isArray(data.data)
  ) {
    return []
  }
  // Only three models per vendor are shown. Keep the same stable ordering
  // without scanning the entire catalog again for every vendor.
  const byVendor = new Map<number, string[]>()
  for (const { vendor_id, model_name } of data.data) {
    if (vendor_id == null || !model_name) continue
    const names = byVendor.get(vendor_id)
    if (!names) {
      byVendor.set(vendor_id, [model_name])
      continue
    }
    const rank = modelRank(model_name)
    const index = names.findIndex(
      (name) =>
        (rank - modelRank(name) || collator.compare(name, model_name)) < 0
    )
    if (index >= 0) names.splice(index, 0, model_name)
    else if (names.length < 3) names.push(model_name)
    if (names.length > 3) names.pop()
  }
  return data.vendors
    .map((v) => {
      const icon = v.icon?.split('.')[0] || v.name
      const rank = order.indexOf(order.includes(v.name) ? v.name : icon)
      const models = byVendor.get(v.id) ?? []
      return { ...v, icon, models, rank: rank < 0 ? order.length : rank }
    })
    .filter((v) => v.models.length)
    .sort((a, b) => a.rank - b.rank)
}

function publicLink(value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return ''
  try {
    const url = new URL(value)
    return url.username || url.password ? '' : url.href
  } catch {
    return ''
  }
}

function Chapter({ number }: { number: string }) {
  return (
    <span className='ocean-number' aria-hidden='true'>
      {number}
    </span>
  )
}

function Launcher() {
  const { status } = useStatus()
  const download = publicLink(status?.home_download_url)
  const group =
    typeof status?.home_qq_group === 'string' ? status.home_qq_group : ''
  const invite = publicLink(status?.home_qq_invite_url)
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  async function copy() {
    const ok = await copyToClipboard(group)
    setCopied(ok)
    if (ok) toast.success(t('Copied'))
    else toast.error(t('Copy failed'))
  }
  return (
    <section className='ocean-launch' id='hi-ai' tabIndex={-1}>
      <div className='ocean-kit'>
        <div className='ocean-tool-title'>
          <p className='ocean-kicker'>
            <Chapter number='03' />
            <img
              className='ocean-app'
              src={launcher}
              alt=''
              width='62'
              height='62'
            />
            {t('Hi AI')}
          </p>
          <h2>{t('One-click setup')}</h2>
        </div>

        <ul className='ocean-clients'>
          {clients.map(([name, src]) => (
            <li key={name}>
              <img src={src} width='52' height='52' alt='' />
              {name}
            </li>
          ))}
        </ul>
        <div className='ocean-actions'>
          {download && (
            <a
              className='ocean-button'
              href={download}
              target='_blank'
              rel='noopener noreferrer'
            >
              <Download size={18} />
              {t('Download Hi AI')}
            </a>
          )}
          {invite && (
            <a
              className='ocean-button'
              href={invite}
              target='_blank'
              rel='noopener noreferrer'
            >
              {t('Join QQ group')} <ArrowRight size={16} />
            </a>
          )}
          {group && (
            <button
              className='ocean-button ocean-ghost'
              type='button'
              onClick={copy}
              title={t('Copy to clipboard')}
            >
              {t('QQ group')} {group}
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

function OceanTitle() {
  const { status } = useStatus()
  const { t } = useTranslation()
  const name =
    typeof status?.system_name === 'string' ? status.system_name.trim() : ''
  const brand = name.match(/^(.+?)[ -]+(API)$/i)
  return (
    <h1
      className={name.length > 14 ? 'ocean-long-title' : undefined}
      aria-label={name || undefined}
    >
      {brand ? (
        <>
          {brand[1]} <span>{brand[2]}</span>
        </>
      ) : (
        name || t('API aggregation')
      )}
    </h1>
  )
}

export function OceanHome({
  isAuthenticated,
  terrain,
}: {
  isAuthenticated: boolean
  terrain?: ReactNode
}) {
  const { t } = useTranslation()
  const catalogRef = useRef<HTMLElement>(null)
  const [nearCatalog, setNearCatalog] = useState(false)
  useEffect(() => {
    const section = catalogRef.current
    if (!section) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      setNearCatalog(true)
      observer.disconnect()
    })
    observer.observe(section)
    return () => observer.disconnect()
  }, [])
  const {
    data: vendors = [],
    isPending,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['pricing'],
    queryFn: getPricing,
    select: catalog,
    staleTime: 300000,
    retry: false,
  })
  const [selected, setSelected] = useState<number>()
  const active = vendors.find((v) => v.id === selected) ?? vendors[0]
  return (
    <main className={terrain ? 'ocean-home bulls-home' : 'ocean-home'}>
      {terrain ?? <OceanScene />}
      <section className='ocean-hero' id='ocean-surface' tabIndex={-1}>
        <div className='ocean-heading'>
          <p className='ocean-kicker'>
            <Chapter number='01' />
            {t('Fast, reliable API aggregation')}
          </p>
          <OceanTitle />
          <div className='ocean-actions'>
            <Link
              className='ocean-button'
              to={isAuthenticated ? '/dashboard' : '/sign-up'}
            >
              {isAuthenticated ? t('Go to Dashboard') : t('Get Started')}
              <ArrowRight size={18} />
            </Link>
          </div>
        </div>
      </section>
      <OceanGuide overland={!!terrain} />
      <section
        ref={catalogRef}
        className='ocean-catalog'
        id='ocean-models'
        tabIndex={-1}
      >
        <div className='ocean-panel'>
          <h2 className='ocean-kicker'>
            <Chapter number='02' />
            {t('Text, image and video models')}
          </h2>
          <div className='ocean-vendors'>
            {vendors.map((v) => (
              <button
                type='button'
                key={v.id}
                title={v.name}
                aria-label={v.name}
                aria-pressed={v.id === active?.id}
                onClick={() => setSelected(v.id)}
              >
                {nearCatalog ? (
                  getLobeIcon(v.icon, 30)
                ) : (
                  <span aria-hidden style={{ width: 30, height: 30 }} />
                )}
                <span>{v.name}</span>
              </button>
            ))}
          </div>
          {isPending && <p>{t('Loading')}</p>}
          {!isPending && (isError || !vendors.length) && (
            <button type='button' onClick={() => void refetch()}>
              {t('Refresh')}
            </button>
          )}
          {active && (
            <div className='ocean-list' aria-live='polite'>
              <h3 key={active.id}>{active.name}</h3>
              {active.models.map((name) => (
                <Link
                  key={name}
                  to='/pricing/$modelId'
                  params={{ modelId: name }}
                >
                  {name}
                </Link>
              ))}
            </div>
          )}
          <Link className='ocean-more' to='/pricing'>
            {t('See all models and pricing')}
            <ArrowRight size={17} />
          </Link>
        </div>
      </section>
      <Launcher />
    </main>
  )
}
