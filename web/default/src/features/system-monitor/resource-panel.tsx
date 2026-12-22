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
  MemoryStick,
  Network,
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

const bars = {
  cpu: '[&_[data-slot=progress-indicator]]:bg-cyan-600',
  memory: '[&_[data-slot=progress-indicator]]:bg-violet-500',
  disk: '[&_[data-slot=progress-indicator]]:bg-amber-500',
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
  const over = data?.guard.exceeded?.includes(kind)
  return (
    <div className='grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-xs tabular-nums sm:grid-cols-[7rem_minmax(0,1fr)]'>
      <span className='inline-flex items-center gap-2 font-medium'>
        <Icon className='text-muted-foreground size-4 shrink-0' aria-hidden />
        {label}
      </span>
      <div className='flex flex-wrap items-baseline justify-between gap-x-2'>
        <strong className={cn('text-base', over && 'text-destructive')}>
          {resourcePercent(value)}
        </strong>
        {detail ? (
          <span className='text-muted-foreground'>{detail}</span>
        ) : null}
      </div>
      {owner && summary.online > 1 ? (
        <span className='text-muted-foreground'>
          <NodeName node={owner} />
        </span>
      ) : null}
      {value != null ? (
        <Progress
          aria-label={label}
          value={value}
          className={cn(
            'col-start-2',
            over
              ? '[&_[data-slot=progress-indicator]]:bg-destructive'
              : bars[kind]
          )}
        />
      ) : (
        <div className='bg-muted col-start-2 h-1 rounded-full' />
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
  return (
    <Collapsible className='mb-5'>
      <Card className='gap-4 py-4'>
        <CardHeader className='flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5'>
          <div className='flex flex-wrap items-center gap-2'>
            <CardTitle className='flex items-center gap-1'>
              {t('System status')}
              <FieldHelpTooltip ariaLabel={t('System status')}>
                {t(
                  'Disk usage refers to the cache volume. Network rates include other traffic on the host. Gateway throughput measures request and response bodies.'
                )}
              </FieldHelpTooltip>
            </CardTitle>
            <Badge variant='outline'>
              {t('Online')} · {summary.online}/{nodes.length}
            </Badge>
            {!!stale && (
              <Badge variant='destructive'>
                {t('stale')} · {stale}
              </Badge>
            )}
            {!!summary.missing && (
              <Badge variant='secondary'>
                {t('No recent samples')} · {summary.missing}
              </Badge>
            )}
            {!!summary.exceeded.length && (
              <Badge variant='destructive'>
                {t('Limit exceeded')} · {summary.exceeded.length}
              </Badge>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-1'>
            {root && (
              <>
                <Link
                  to='/system-info'
                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                >
                  {t('System Info')}
                </Link>
                <Link
                  to='/system-settings/operations/$section'
                  params={{ section: 'performance' }}
                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                >
                  {t('Performance Settings')}
                </Link>
              </>
            )}
            <CollapsibleTrigger
              render={<Button size='sm' variant='outline' />}
              className='group'
            >
              {t('Node details')}
              <ChevronDown
                aria-hidden
                className='size-4 transition-transform group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
          </div>
        </CardHeader>
        <CardContent className='grid min-w-0 items-center gap-x-7 gap-y-4 px-4 sm:px-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]'>
          <div className='min-w-0 space-y-3'>
            {summary.online > 1 && (
              <p className='text-muted-foreground text-xs'>
                {t('Busiest online node for each metric')}
              </p>
            )}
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
            <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t pt-3 text-xs'>
              <span className='inline-flex items-center gap-2 font-medium'>
                <Network
                  aria-hidden
                  className='text-muted-foreground size-4 shrink-0'
                />
                {t('Network interfaces')}
              </span>
              {busy && summary.online > 1 && (
                <span className='text-muted-foreground'>
                  <NodeName node={busy} />
                </span>
              )}
              <NetworkRates network={busy?.resources?.network} />
            </div>
          </div>
          <div className='min-w-0 space-y-2 border-t pt-4 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0'>
            <h3 className='text-sm font-medium'>{t('Peak resource usage')}</h3>
            <Trend
              data={trendData(trend, 'all', 'duration')}
              series='resources'
            />
          </div>
        </CardContent>
        <CollapsibleContent>
          <div className='mx-4 divide-y border-t pt-4 sm:mx-5'>
            {nodes.map((node) => (
              <NodeDetails key={node.id} node={node} asOf={as_of} />
            ))}
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  )
}
