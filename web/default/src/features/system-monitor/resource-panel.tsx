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
import { Link } from '@tanstack/react-router'
import {
  ChevronDown,
  Cpu,
  HardDrive,
  Info,
  MemoryStick,
  Network,
  Server,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { FieldHelpTooltip } from '@/components/ui/field-help-tooltip'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

import { trendData, type Point } from './metrics'
import { NetworkRates, NodeDetails, NodeName } from './node-details'
import {
  resourceBytes,
  resourcePercent,
  summarizeNodes,
  type NodeReport,
  type ResourceKind,
} from './resources'
import { Trend } from './trend'

type Summary = ReturnType<typeof summarizeNodes>

const resourceStyle: Record<
  ResourceKind,
  { tone: IconBadgeTone; bar: string }
> = {
  cpu: {
    tone: 'chart-1',
    bar: '[&_[data-slot=progress-indicator]]:bg-chart-1',
  },
  memory: {
    tone: 'chart-3',
    bar: '[&_[data-slot=progress-indicator]]:bg-chart-3',
  },
  disk: {
    tone: 'warning',
    bar: '[&_[data-slot=progress-indicator]]:bg-warning',
  },
}

function LoadMeter({
  icon: Icon,
  label,
  kind,
  summary,
}: {
  icon: LucideIcon
  label: string
  kind: ResourceKind
  summary: Summary
}) {
  const { t } = useTranslation()
  const { value, owner } = summary[kind]
  const data = owner?.resources
  const storage = kind === 'memory' ? data?.memory : data?.storage
  const detail =
    kind === 'cpu'
      ? data && `${data.logical_cpus} ${t('Logical CPUs')}`
      : storage?.total_bytes &&
        `${resourceBytes(storage.used_bytes)} / ${resourceBytes(storage.total_bytes)}`
  const over = Boolean(data?.guard.exceeded?.includes(kind))
  const high = !over && value != null && value >= 85
  const elevated = !over && !high && value != null && value >= 70
  const style = resourceStyle[kind]
  let valueToneClass = 'text-foreground'
  if (over || high) {
    valueToneClass = 'text-destructive'
  } else if (elevated) {
    valueToneClass = 'text-warning'
  }

  return (
    <div className='space-y-2 text-xs tabular-nums'>
      <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'>
        <div className='flex min-w-0 items-center gap-2'>
          <IconBadge tone={over ? 'destructive' : style.tone} size='xs'>
            <Icon />
          </IconBadge>
          <span className='text-foreground font-medium'>{label}</span>
          {owner && summary.online > 1 && (
            <span className='bg-muted text-muted-foreground max-w-32 truncate rounded px-1.5 py-0.5 text-[11px]'>
              <NodeName node={owner} />
            </span>
          )}
        </div>
        <div className='flex flex-wrap items-baseline justify-end gap-x-2'>
          {detail ? (
            <span className='text-muted-foreground font-mono text-[11px]'>
              {detail}
            </span>
          ) : null}
          <strong
            className={cn(
              'font-mono text-sm font-semibold tracking-tight',
              valueToneClass
            )}
          >
            {resourcePercent(value)}
          </strong>
        </div>
      </div>
      {value != null ? (
        <Progress
          aria-label={label}
          value={Math.min(100, Math.max(0, value))}
          className={cn(
            '[&_[data-slot=progress-track]]:h-2',
            over || high
              ? '[&_[data-slot=progress-indicator]]:bg-destructive'
              : style.bar
          )}
        />
      ) : (
        <div className='bg-muted h-2 rounded-full' />
      )}
    </div>
  )
}

export function ResourcePanel({
  report,
  trend,
  root,
}: {
  report: NodeReport
  trend: Point[]
  root: boolean
}) {
  const { t } = useTranslation()
  const { nodes, as_of } = report
  const summary = summarizeNodes(nodes)
  const busy = summary.network.owner
  const stale = nodes.length - summary.online
  const hasAlert = stale > 0 || summary.exceeded.length > 0

  return (
    <Collapsible className='mb-6'>
      <Card
        data-card-hover='false'
        data-cinematic-card='panel'
        className='gap-0 overflow-hidden py-0'
      >
        <CardHeader className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <IconBadge tone={hasAlert ? 'destructive' : 'info'} size='sm'>
              <Server />
            </IconBadge>
            <CardTitle className='flex items-center gap-1.5 text-sm font-semibold sm:text-base'>
              {t('System status')}
              <FieldHelpTooltip ariaLabel={t('System status')}>
                {t(
                  'Disk usage refers to the cache volume. Network rates include other traffic on the host. Gateway throughput measures request and response bodies.'
                )}
              </FieldHelpTooltip>
            </CardTitle>
            <span className='bg-success/10 border-success/25 text-success inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums'>
              <span className='bg-success size-1.5 rounded-full' aria-hidden />
              {t('Online')} {summary.online}/{nodes.length}
            </span>
            {!!stale && (
              <Badge variant='destructive' className='h-5 text-[11px]'>
                {t('stale')} · {stale}
              </Badge>
            )}
            {!!summary.missing && (
              <Badge variant='secondary' className='h-5 text-[11px]'>
                {t('No recent samples')} · {summary.missing}
              </Badge>
            )}
            {!!summary.exceeded.length && (
              <Badge variant='destructive' className='h-5 text-[11px]'>
                {t('Limit exceeded')} · {summary.exceeded.length}
              </Badge>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-1.5'>
            {root && (
              <>
                <Link
                  to='/system-info'
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'sm' }),
                    'text-muted-foreground hover:text-foreground h-8 gap-1.5 px-2.5 text-xs'
                  )}
                >
                  <Info className='size-3.5' aria-hidden />
                  {t('System Info')}
                </Link>
                <Link
                  to='/system-settings/operations/$section'
                  params={{ section: 'performance' }}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'sm' }),
                    'text-muted-foreground hover:text-foreground h-8 gap-1.5 px-2.5 text-xs'
                  )}
                >
                  <SlidersHorizontal className='size-3.5' aria-hidden />
                  {t('Performance Settings')}
                </Link>
              </>
            )}
            <CollapsibleTrigger
              render={<Button size='sm' variant='outline' />}
              className='group h-8 gap-1.5 px-2.5 text-xs'
            >
              <span>{t('Node details')}</span>
              <span className='bg-muted text-muted-foreground rounded px-1.5 py-px font-mono text-[10px] tabular-nums'>
                {nodes.length}
              </span>
              <ChevronDown
                aria-hidden
                className='size-3.5 transition-transform group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
          </div>
        </CardHeader>

        <CardContent className='grid min-w-0 items-center gap-x-7 gap-y-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]'>
          <div className='min-w-0 space-y-4'>
            {summary.online > 1 && (
              <p className='text-muted-foreground text-xs'>
                {t('Busiest online node for each metric')}
              </p>
            )}
            <div className='space-y-3.5'>
              <LoadMeter
                icon={Cpu}
                label={t('CPU')}
                kind='cpu'
                summary={summary}
              />
              <LoadMeter
                icon={MemoryStick}
                label={t('Memory')}
                kind='memory'
                summary={summary}
              />
              <LoadMeter
                icon={HardDrive}
                label={t('Disk')}
                kind='disk'
                summary={summary}
              />
            </div>

            <div className='bg-muted/35 border-border/60 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2.5 text-xs'>
              <div className='flex min-w-0 items-center gap-2'>
                <IconBadge tone='chart-2' size='xs'>
                  <Network />
                </IconBadge>
                <span className='text-foreground font-medium'>
                  {t('Network interfaces')}
                </span>
                {busy && summary.online > 1 && (
                  <span className='bg-background/80 text-muted-foreground max-w-32 truncate rounded border px-1.5 py-0.5 text-[11px]'>
                    <NodeName node={busy} />
                  </span>
                )}
              </div>
              <NetworkRates network={busy?.resources?.network} />
            </div>
          </div>

          <div className='min-w-0 space-y-2.5 border-t pt-4 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-foreground text-sm font-semibold'>
                {t('Peak resource usage')}
              </h3>
            </div>
            <Trend
              data={trendData(trend, 'all', 'duration')}
              series='resources'
            />
          </div>
        </CardContent>

        <CollapsibleContent>
          <div className='bg-muted/15 space-y-3 border-t p-4 sm:p-5'>
            {nodes.map((node) => (
              <NodeDetails key={node.id} node={node} asOf={as_of} />
            ))}
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  )
}
