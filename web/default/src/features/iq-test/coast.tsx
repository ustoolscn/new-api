/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMediaQuery } from '@/hooks/use-media-query'

// Sample the two equal-length leg segments around the crank once. SVG
// interpolates the poses, so the rider needs no per-frame React updates.
function pedalPoses(hipX: number, hipY: number, direction: 1 | -1) {
  return Array.from({ length: 25 }, (_, step) => {
    const angle = (step * Math.PI) / 12
    const dx = 379 + direction * 18 * Math.cos(angle) - hipX
    const dy = 161 + direction * 18 * Math.sin(angle) - hipY
    const bend = Math.sqrt(48 ** 2 / (dx * dx + dy * dy) - 0.25)
    const kneeX = hipX + dx / 2 + dy * bend
    const kneeY = hipY + dy / 2 - dx * bend
    return `M${hipX} ${hipY}L${kneeX.toFixed(2)} ${kneeY.toFixed(2)}L${(hipX + dx).toFixed(2)} ${(hipY + dy).toFixed(2)}h13`
  }).join(';')
}

const rearLeg = pedalPoses(350, 92, -1)
const frontLeg = pedalPoses(359, 95, 1)
const cadence = '1.2s'

// Original header artwork, independent of the submitted model results.
export function Coast() {
  const moving = useMediaQuery('(prefers-reduced-motion: no-preference)')
  return (
    <svg
      aria-hidden='true'
      viewBox='0 0 650 220'
      className='pointer-events-none absolute right-0 bottom-0 h-full w-auto max-w-none [mask-image:linear-gradient(to_right,transparent_15%,black_43%)] max-sm:-right-10 max-sm:h-40 sm:max-lg:h-[82%]'
      fill='none'
    >
      <circle cx='492' cy='87' r='62' fill='#ffcf75' />
      <path
        fill='#fff9e9'
        d='M171 61q8-12 32-10c2-25 49-32 57-5 23-5 42 3 45 15zM475 70q11-13 37-10c12-25 46-24 55-2 25-4 40 4 45 12z'
      />
      <path
        d='M120 132q70-42 113-31t57 1q55-27 142 12t127-11q49-37 102-27v83H120'
        fill='#a6d6cb'
      />
      <path
        d='M52 138q97-51 158-13t123 5q49-15 98 6h224v60H52'
        fill='#76c2bb'
      />
      <path d='M65 134h600v70H65z' fill='#48afaf' />
      <path
        d='M470 141h51m-68 7h42m-6 7h24m-268-12h47m-66 11h88m246-11h82M142 162h110'
        stroke='#d7f3e9'
        strokeWidth='2'
        strokeLinecap='round'
      />
      <path d='M476 133q50 3 84-23t98-3v29z' fill='#327c76' />
      <g transform='translate(563 66) rotate(6)'>
        <path fill='#fff6df' d='M0 45 5 12h10l5 33z' />
        <path fill='#e96039' d='m3 22 14 0 1 10H2zM2 11h16V4L10-2 2 4z' />
        <path fill='#224654' d='M0 11h20v3H0zM1 4l9-7 9 7z' />
      </g>
      <path
        d='M211 80q-3 4-8 0 7 1 9 6 4-7 12-9M305 33q9-4 14 4 3-7 11-7M569 30q8-1 11 5 2-7 10-8'
        stroke='#245460'
        strokeWidth='2'
        strokeLinecap='round'
      />
      <path d='M38 194q140-43 274-23t338-12v61H38' fill='#ffedc4' />
      <path d='M0 200q171-23 341-14t309-12v46H0' fill='#f7d698' />
      <path
        d='M120 210H640'
        stroke='#dfa967'
        strokeWidth='3'
        strokeDasharray='28 96 8 96'
      >
        {moving && (
          <animate
            attributeName='stroke-dashoffset'
            from='0'
            to='228'
            dur='0.8s'
            repeatCount='indefinite'
          />
        )}
      </path>
      <ellipse cx='379' cy='199' rx='128' ry='5' fill='#c78956' opacity='.32' />
      <g strokeLinecap='round' strokeLinejoin='round'>
        {[324, 444].map((x) => (
          <g key={x} transform={`translate(${x} 161)`}>
            <circle r='36' stroke='#173947' strokeWidth='5' />
            <circle r='33' stroke='#fff9e9' strokeWidth='2' />
            <g>
              {moving && (
                <animateTransform
                  attributeName='transform'
                  type='rotate'
                  from='0'
                  to='360'
                  dur='0.8s'
                  repeatCount='indefinite'
                />
              )}
              {[0, 30, 60, 90, 120, 150].map((a) => (
                <path
                  key={a}
                  d='M0-32V32'
                  stroke='#32616a'
                  opacity='.5'
                  transform={`rotate(${a})`}
                />
              ))}
              <path d='M0 -28v8' stroke='#ffad3f' strokeWidth='4' />
            </g>
            <circle r='4' fill='#16394a' />
          </g>
        ))}
        <path
          d='M324 161l30-49 25 49h-55m55 0 48-49h-73l-6-14m96 63-23-66 16-4'
          stroke='#16394a'
          strokeWidth='7'
        />
        <path
          d='M324 161l30-49 25 49h-55m55 0 48-49h-73l-6-14m96 63-23-66'
          stroke='#fa643e'
          strokeWidth='4'
        />
        <path d='M333 100h25m71-8h12' stroke='#193746' strokeWidth='7' />
        <circle
          cx='379'
          cy='161'
          r='10'
          fill='#fff7df'
          stroke='#183d47'
          strokeWidth='3'
        />
        <path d='M361 161h36' stroke='#183d47' strokeWidth='4'>
          {moving && (
            <animateTransform
              attributeName='transform'
              type='rotate'
              from='0 379 161'
              to='360 379 161'
              dur={cadence}
              repeatCount='indefinite'
            />
          )}
        </path>
        <g stroke='#193a45' strokeWidth='2.7'>
          <path d='M350 92L388 121L361 161h13' strokeWidth='8' stroke='#df7938'>
            {moving && (
              <animate
                attributeName='d'
                values={rearLeg}
                dur={cadence}
                repeatCount='indefinite'
              />
            )}
          </path>
          <path d='M359 95L403 116L397 161h13' strokeWidth='9' stroke='#f4a139'>
            {moving && (
              <animate
                attributeName='d'
                values={frontLeg}
                dur={cadence}
                repeatCount='indefinite'
              />
            )}
          </path>
          <g>
            {moving && (
              <animateTransform
                attributeName='transform'
                type='rotate'
                values='0 350 96;-2 350 96;0 350 96'
                dur={cadence}
                repeatCount='indefinite'
              />
            )}
            <path
              d='M293 67q44-11 68 3c18-4 1-37 25-50q27-10 35 19l-11 17q-18 0-15 16c9 50-69 54-102-5Z'
              fill='#fffdf5'
            />
            <path d='M399 41q43 0 91 18-55 29-91-8z' fill='#ff9f35' />
            <path d='m400 43 90 16q-43 0-92-8' fill='#ffcf58' />
            <circle cx='399' cy='33' r='3.7' fill='#183946' />
            <path d='M373 30q1-22 24-22t26 17l-30 1z' fill='#087c78' />
            <path d='M388 12q-7 6-6 13m16-14q-7 8-5 14' stroke='#a2ddbf' />
            <path
              d='M372 61q-23-29-64-13l14 4-12 10q27-11 62 6m-3-10 28 9-3 8-29-7z'
              fill='#f46740'
            />
            <path
              d='M325 76q30-18 59 1l45 17q-11 13-54-1-22 12-50-17Z'
              fill='#e1eee7'
            />
            <path d='m333 79 13 4m-3-8 10 3' stroke='#598486' />
          </g>
        </g>
      </g>
      <path
        d='M604 220q-2-23-29-45 32 6 42 29-4-33 12-52 7 30-1 51 13-27 33-26v43z'
        fill='#1d7268'
      />
    </svg>
  )
}
