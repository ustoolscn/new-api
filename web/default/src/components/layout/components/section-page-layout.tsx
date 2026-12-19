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
import {
  Children,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

import { Main } from './main'
import { PageFooterProvider } from './page-footer'

type SlotProps = { children?: ReactNode }

function SectionPageLayoutTitle(_props: SlotProps) {
  return null
}
SectionPageLayoutTitle.displayName = 'SectionPageLayout.Title'

function SectionPageLayoutDescription(_props: SlotProps) {
  return null
}
SectionPageLayoutDescription.displayName = 'SectionPageLayout.Description'

function SectionPageLayoutActions(_props: SlotProps) {
  return null
}
SectionPageLayoutActions.displayName = 'SectionPageLayout.Actions'

function SectionPageLayoutContent(_props: SlotProps) {
  return null
}
SectionPageLayoutContent.displayName = 'SectionPageLayout.Content'

function SectionPageLayoutBreadcrumb(_props: SlotProps) {
  return null
}
SectionPageLayoutBreadcrumb.displayName = 'SectionPageLayout.Breadcrumb'

export type SectionPageLayoutProps = {
  children: ReactNode
  fixedContent?: boolean
  hideHeader?: boolean
}

export function SectionPageLayout(props: SectionPageLayoutProps) {
  const [footerContainer, setFooterContainer] = useState<HTMLDivElement | null>(
    null
  )

  let title: ReactNode = null
  let description: ReactNode = null
  let actions: ReactNode = null
  let content: ReactNode = null
  let breadcrumb: ReactNode = null

  Children.forEach(props.children, (node) => {
    if (!isValidElement(node)) return
    const child = node as ReactElement<SlotProps>
    if (child.type === SectionPageLayoutTitle) {
      title = child.props.children
    } else if (child.type === SectionPageLayoutDescription) {
      description = child.props.children
    } else if (child.type === SectionPageLayoutActions) {
      actions = child.props.children
    } else if (child.type === SectionPageLayoutContent) {
      content = child.props.children
    } else if (child.type === SectionPageLayoutBreadcrumb) {
      breadcrumb = child.props.children
    }
  })

  const showHeader = !props.hideHeader && (title != null || actions != null || breadcrumb != null)

  return (
    <PageFooterProvider container={footerContainer}>
      <Main>
        <div className='mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-4 sm:px-6 lg:px-8'>
          {showHeader && (
            <div
              data-cinematic-page-head=''
              className='mb-4 shrink-0'
            >
              {breadcrumb != null && (
                <div className='mb-1.5'>{breadcrumb}</div>
              )}
              <div className='flex min-h-8 items-center justify-between gap-4'>
                <div className='flex min-w-0 flex-1 items-baseline gap-x-3'>
                  {title != null && (
                    <h1
                      data-cinematic-page-title=''
                      className='shrink-0 truncate text-lg leading-7 font-semibold tracking-tight sm:text-xl sm:leading-7'
                    >
                      {title}
                    </h1>
                  )}
                  {description != null && (
                    <p className='text-muted-foreground hidden min-w-0 truncate text-xs sm:block sm:text-sm'>
                      {description}
                    </p>
                  )}
                </div>
                {actions != null && (
                  <div className='flex shrink-0 items-center justify-end gap-2'>
                    {actions}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className='w-full'>{content}</div>

          <div
            ref={setFooterContainer}
            data-cinematic-footer='console'
            className='mt-4 shrink-0 empty:hidden'
          />
        </div>
      </Main>
    </PageFooterProvider>
  )
}

SectionPageLayout.Title = SectionPageLayoutTitle
SectionPageLayout.Description = SectionPageLayoutDescription
SectionPageLayout.Actions = SectionPageLayoutActions
SectionPageLayout.Content = SectionPageLayoutContent
SectionPageLayout.Breadcrumb = SectionPageLayoutBreadcrumb
