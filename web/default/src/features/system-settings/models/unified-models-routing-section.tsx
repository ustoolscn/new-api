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
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import { SettingsPageProvider } from '../components/settings-page-context'
import { ChannelAffinitySection } from '../general/channel-affinity'
import type { ModelSettings } from '../types'
import { ClaudeSettingsCard } from './claude-settings-card'
import { GeminiSettingsCard } from './gemini-settings-card'
import { GlobalSettingsCard } from './global-settings-card'
import { RoutingReliabilitySection } from './routing-reliability-section'

function formatJsonForEditor(value: string, fallback: string) {
  const raw = (value ?? '').toString().trim()
  if (!raw) return fallback
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return fallback
  }
}

type AdvancedTab = 'protocol' | 'affinity' | 'claude' | 'gemini'

export function UnifiedModelsRoutingSection({
  settings,
  initialAdvancedTab,
}: {
  settings: ModelSettings
  initialAdvancedTab?: AdvancedTab
}) {
  const { t } = useTranslation()
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(initialAdvancedTab))
  const [advancedTab, setAdvancedTab] = useState<AdvancedTab>(
    initialAdvancedTab ?? 'protocol'
  )
  const [advancedActionsContainer, setAdvancedActionsContainer] =
    useState<HTMLDivElement | null>(null)

  return (
    <div className='space-y-6'>
      {/* Core everyday settings: retry, SSE keep-alive ping, health probes & auto-disable */}
      <RoutingReliabilitySection
        defaultValues={{
          RetryTimes: settings.RetryTimes,
          ChannelDisableThreshold: settings.ChannelDisableThreshold,
          AutomaticDisableChannelEnabled:
            settings.AutomaticDisableChannelEnabled,
          AutomaticEnableChannelEnabled: settings.AutomaticEnableChannelEnabled,
          AutomaticDisableKeywords: settings.AutomaticDisableKeywords,
          AutomaticDisableStatusCodes: settings.AutomaticDisableStatusCodes,
          AutomaticRetryStatusCodes: settings.AutomaticRetryStatusCodes,
          'monitor_setting.auto_test_channel_enabled':
            settings['monitor_setting.auto_test_channel_enabled'],
          'monitor_setting.auto_test_channel_minutes':
            settings['monitor_setting.auto_test_channel_minutes'],
          'monitor_setting.channel_test_mode':
            settings['monitor_setting.channel_test_mode'],
          'general_setting.ping_interval_enabled':
            settings['general_setting.ping_interval_enabled'],
          'general_setting.ping_interval_seconds':
            settings['general_setting.ping_interval_seconds'],
        }}
      />

      {/* Collapsible Advanced Protocol Compatibility & Cache Affinity */}
      <section
        data-hairline-surface=''
        className='bg-card border-border/75 overflow-hidden rounded-xl border'
      >
        <button
          type='button'
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className='hover:bg-muted/30 flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors'
        >
          <div className='flex min-w-0 items-center gap-3'>
            <span className='bg-muted/70 text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg border'>
              <SlidersHorizontal className='size-4' />
            </span>
            <div className='min-w-0'>
              <div className='text-foreground text-sm font-semibold'>
                {t('Advanced Protocol Compatibility & Cache Affinity')}
              </div>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Optional overrides for request passthrough, channel sticky sessions, and Claude / Gemini specific quirks. Most deployments leave these at defaults.'
                )}
              </p>
            </div>
          </div>
          <ChevronDown
            className={cn(
              'text-muted-foreground size-4 shrink-0 transition-transform duration-200',
              advancedOpen && 'rotate-180'
            )}
          />
        </button>

        {advancedOpen ? (
          <div className='border-border/60 border-t p-5'>
            <SettingsPageProvider
              actionsContainer={advancedActionsContainer}
              titleStatusContainer={null}
            >
              <Tabs
                value={advancedTab}
                onValueChange={(v) => setAdvancedTab(v as AdvancedTab)}
                className='space-y-4'
              >
                <div className='border-border/70 flex flex-wrap items-center justify-between gap-3 border-b pb-1'>
                  <TabsList
                    variant='line'
                    className='h-9 w-fit max-w-full flex-wrap justify-start gap-1 rounded-none bg-transparent p-0'
                  >
                    <TabsTrigger
                      value='protocol'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Passthrough & Compatibility')}
                    </TabsTrigger>
                    <TabsTrigger
                      value='affinity'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Channel Affinity')}
                    </TabsTrigger>
                    <TabsTrigger
                      value='claude'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Claude')}
                    </TabsTrigger>
                    <TabsTrigger
                      value='gemini'
                      className='flex-none rounded-none px-3 py-2 text-xs font-medium after:bg-primary after:bottom-0'
                    >
                      {t('Gemini')}
                    </TabsTrigger>
                  </TabsList>
                  <div
                    ref={setAdvancedActionsContainer}
                    className='flex shrink-0 items-center gap-2 pb-1'
                  />
                </div>

                <TabsContent value='protocol'>
                  <GlobalSettingsCard
                    hidePingSection
                    defaultValues={{
                      global: {
                        pass_through_request_enabled:
                          settings['global.pass_through_request_enabled'],
                        thinking_model_blacklist: formatJsonForEditor(
                          settings['global.thinking_model_blacklist'],
                          '[]'
                        ),
                        chat_completions_to_responses_policy:
                          formatJsonForEditor(
                            settings[
                              'global.chat_completions_to_responses_policy'
                            ],
                            '{}'
                          ),
                      },
                      general_setting: {
                        ping_interval_enabled:
                          settings['general_setting.ping_interval_enabled'],
                        ping_interval_seconds:
                          settings['general_setting.ping_interval_seconds'],
                      },
                    }}
                  />
                </TabsContent>

                <TabsContent value='affinity'>
                  <ChannelAffinitySection
                    defaultValues={{
                      'channel_affinity_setting.enabled':
                        settings['channel_affinity_setting.enabled'],
                      'channel_affinity_setting.switch_on_success':
                        settings['channel_affinity_setting.switch_on_success'],
                      'channel_affinity_setting.keep_on_channel_disabled':
                        settings[
                          'channel_affinity_setting.keep_on_channel_disabled'
                        ],
                      'channel_affinity_setting.max_entries':
                        settings['channel_affinity_setting.max_entries'],
                      'channel_affinity_setting.default_ttl_seconds':
                        settings[
                          'channel_affinity_setting.default_ttl_seconds'
                        ],
                      'channel_affinity_setting.rules':
                        settings['channel_affinity_setting.rules'],
                    }}
                  />
                </TabsContent>

                <TabsContent value='claude'>
                  <ClaudeSettingsCard
                    defaultValues={{
                      claude: {
                        model_headers_settings:
                          settings['claude.model_headers_settings'],
                        default_max_tokens:
                          settings['claude.default_max_tokens'],
                        thinking_adapter_enabled:
                          settings['claude.thinking_adapter_enabled'],
                        thinking_adapter_budget_tokens_percentage:
                          settings[
                            'claude.thinking_adapter_budget_tokens_percentage'
                          ],
                      },
                    }}
                  />
                </TabsContent>

                <TabsContent value='gemini'>
                  <GeminiSettingsCard
                    defaultValues={{
                      gemini: {
                        safety_settings: settings['gemini.safety_settings'],
                        version_settings: settings['gemini.version_settings'],
                        supported_imagine_models:
                          settings['gemini.supported_imagine_models'],
                        thinking_adapter_enabled:
                          settings['gemini.thinking_adapter_enabled'],
                        thinking_adapter_budget_tokens_percentage:
                          settings[
                            'gemini.thinking_adapter_budget_tokens_percentage'
                          ],
                        function_call_thought_signature_enabled:
                          settings[
                            'gemini.function_call_thought_signature_enabled'
                          ],
                        remove_function_response_id_enabled:
                          settings[
                            'gemini.remove_function_response_id_enabled'
                          ],
                      },
                    }}
                  />
                </TabsContent>
              </Tabs>
            </SettingsPageProvider>
          </div>
        ) : null}
      </section>
    </div>
  )
}
